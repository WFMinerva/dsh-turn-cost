/** Host-side price editor contract: validation, write, hot reload and model lookup. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TurnCostService } from "../lib/index.js";

function makeService(events = []) {
  const ctx = {
    reflect: { provide() { return () => {}; } },
    effect() {},
    on() { return () => {}; },
    get(key) {
      if (key !== "sessionQuery") return undefined;
      return { async readSession() { return { events }; } };
    },
    logger() { return { warn() {}, info() {}, error() {}, debug() {} }; },
    sessions: { get() { return undefined; }, list() { return []; } },
  };
  return new TurnCostService(ctx, {});
}

function tempEditor(t) {
  const dir = mkdtempSync(join(tmpdir(), "dsh-rates-editor-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "turn-cost-rates.json");
  return file;
}

let seq = 0;
function event(type, time, data) { seq += 1; return { type, seq, time, data }; }
function header(time, model, provider = "deepseek-official") {
  return event("request/header", time, { header: { config: { provider, model } }, reason: "initial" });
}
function message(turn, step, time, model, inputTokens = 1_000_000, outputTokens = 0) {
  return event("assistant/message", time, {
    turn, step, stream: [],
    message: { id: `m-${turn}-${step}`, role: "assistant" },
    usage: { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
  });
}

test("ratesWrite stores flat CNY prices and the next query uses them", async (t) => {
  const service = makeService([header(100, "my-model"), message(1, 1, 1000, "my-model")]);
  service.editorRatesFile = tempEditor(t);
  service.reloadRates();
  const before = await service.query({ sessionId: "s1", turn: 1 });
  assert.equal(before.unpriced, 1);
  assert.equal(before.cost, 0);

  const result = await service.ratesWrite({ rates: { version: 1, currency: "CNY", models: {
    "my-model": { input: 2.5, cacheRead: 0.25, output: 10 },
  } } });
  assert.deepEqual(result, { ok: true });
  assert.equal(service.rates.models["my-model"].input, 2.5);
  const saved = JSON.parse(readFileSync(service.editorRatesFile, "utf8"));
  assert.deepEqual(saved, { version: 1, currency: "CNY", models: { "my-model": { input: 2.5, cacheRead: 0.25, output: 10 } } });

  const after = await service.query({ sessionId: "s1", turn: 1 });
  assert.equal(after.priced, 1);
  assert.equal(after.unpriced, 0);
  assert.equal(after.cost, 2.5);
});

test("ratesWrite rejects a tiered entry with only one tier filled", async (t) => {
  const service = makeService();
  service.editorRatesFile = tempEditor(t);
  service.reloadRates();
  for (const entry of [{ peak: { input: 1, output: 2 } }, { offPeak: { input: 1 } }, { peak: {}, offPeak: { input: 1 } }]) {
    const result = await service.ratesWrite({ rates: { version: 1, currency: "CNY", models: { m: entry } } });
    assert.equal(result.ok, false);
    assert.match(result.error, /peak|offPeak|price/);
  }
  const result = await service.ratesWrite({ rates: { version: 1, currency: "CNY", models: {
    m: { peak: { input: 1, output: 2 }, offPeak: { input: 0.5, output: 1 } },
  } } });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(service.rates.models.m.offPeak, { input: 0.5, output: 1 });
});

test("ratesWrite rejects bad ids and negative/non-numeric prices", async (t) => {
  const service = makeService();
  service.editorRatesFile = tempEditor(t);
  service.reloadRates();
  const protoRates = JSON.parse('{"version":1,"currency":"CNY","models":{"__proto__":{"input":1}}}');
  assert.equal((await service.ratesWrite({ rates: protoRates })).ok, false);
  const bad = [
    { models: { "/leading": { input: 1 } } },
    { models: { "m": { input: -1 } } },
    { models: { "m": { input: "1" } } },
    { models: { "m": {} } },
  ];
  for (const rates of bad) {
    const result = await service.ratesWrite({ rates });
    assert.equal(result.ok, false);
  }
});

test("ratesEffective lists built-ins and the saved custom entries; ratesRead returns the parsed file", async (t) => {
  const service = makeService();
  service.editorRatesFile = tempEditor(t);
  service.reloadRates();
  const empty = await service.ratesEffective({});
  assert.ok(empty.builtin.length > 0);
  assert.deepEqual(empty.custom, []);
  assert.equal(await service.ratesRead({}), null);
  await service.ratesWrite({ rates: { version: 1, currency: "CNY", models: { x: { input: 1 } } } });
  const after = await service.ratesEffective({});
  assert.deepEqual(after.custom, [{ id: "x", entry: { input: 1 } }]);
  assert.equal((await service.ratesRead({})).models.x.input, 1);
});

test("modelsSeen returns distinct provider/model pairs, most used first", async () => {
  const events = [
    header(100, "model-a"), message(1, 1, 1000, "model-a"), message(1, 2, 2000, "model-a"),
    header(3000, "model-b", "provider-b"), message(2, 1, 4000, "model-b"),
  ];
  const seen = await makeService(events).modelsSeen({ sessionId: "s1" });
  assert.deepEqual(seen.models, [
    { model: "model-a", provider: "deepseek-official", count: 2 },
    { model: "model-b", provider: "provider-b", count: 1 },
  ]);
  assert.equal(await makeService(events).modelsSeen({ sessionId: "../bad" }), null);
});

test("ratesWrite keeps other top-level fields such as fx, quota and aliases", async (t) => {
  const service = makeService();
  service.editorRatesFile = tempEditor(t);
  const original = {
    version: 1,
    currency: "CNY",
    models: { old: { input: 9 } },
    fx: { USD: 7.2 },
    quota: { routes: { custom: { kind: "kimi-usages" } } },
    aliases: { "old-alias": "old" },
    futureField: { keep: true },
  };
  writeFileSync(service.editorRatesFile, JSON.stringify(original, null, 2), "utf8");
  service.reloadRates();

  const result = await service.ratesWrite({ rates: { version: 1, currency: "CNY", models: { fresh: { input: 2 } } } });
  assert.deepEqual(result, { ok: true });
  const saved = JSON.parse(readFileSync(service.editorRatesFile, "utf8"));
  assert.deepEqual(saved, {
    version: 1,
    currency: "CNY",
    models: { fresh: { input: 2 } },
    fx: { USD: 7.2 },
    quota: { routes: { custom: { kind: "kimi-usages" } } },
    aliases: { "old-alias": "old" },
    futureField: { keep: true },
  });
  // The live table follows the saved models while keeping the preserved alias.
  assert.equal(service.rates.models.fresh.input, 2);
  assert.equal(service.rates.models.old, undefined);
  assert.equal(service.rates.aliases["old-alias"], "old");
});

test("only a missing overlay starts empty; invalid files survive both reads and writes", async (t) => {
  const service = makeService();
  service.editorRatesFile = tempEditor(t);
  const { revision } = await service.ratesEffective();
  for (const raw of ["{ not json", "", "null", "[]", '{"models":[]}', '{"models":{"x":null}}',
    '{"models":{"x":{"input":"2"}}}', '{"version":2}', '{"currency":"USD"}']) {
    writeFileSync(service.editorRatesFile, raw);
    assert.ok((await service.ratesEffective()).error);
    await assert.rejects(service.ratesRead());
    const result = await service.ratesWrite({ revision, rates: { models: {} } });
    assert.equal(result.ok, false);
    assert.equal(readFileSync(service.editorRatesFile, "utf8"), raw);
  }
});

test("a rejected editor file cannot silently replace the active CNY card", async t => {
  const service = makeService([header(100, "test"), message(1, 1, 1000, "test")]);
  service.editorRatesFile = tempEditor(t);
  service.ratesPathConfigured = tempEditor(t);
  writeFileSync(service.ratesPathConfigured, '\uFEFF{"models":{"test":{"input":5}}}');
  for (const raw of ['{"models":{"test":{"input":-2}}}', '{"currency":"USD","models":{"test":{"input":12}}}']) {
    writeFileSync(service.editorRatesFile, raw);
    service.reloadRates();
    assert.ok((await service.ratesEffective()).error);
    assert.equal((await service.sessionTotals({ sessionId: "s1" })).cost, 5);
    assert.equal(readFileSync(service.editorRatesFile, "utf8"), raw);
  }
});

test("a price validation error never enables a disabled subscription route", t => {
  const service = makeService();
  service.editorRatesFile = tempEditor(t);
  const quota = { "kimi-coding": { enabled: false }, "qwen-token-plan-cn": { enabled: false } };
  writeFileSync(service.editorRatesFile, JSON.stringify({ models: { typo: { input: "2" } }, quota }));
  service.reloadRates();
  assert.deepEqual(service.quotaRoutes, {});
  assert.equal(service.rates.models.typo, undefined);
});

test("malformed historical prices cannot corrupt other rates or be overwritten", async t => {
  const service = makeService([header(100, "m"), message(1, 1, 1000, "m")]);
  service.editorRatesFile = tempEditor(t);
  service.ratesPathConfigured = tempEditor(t);
  for (const past of [{ input: -20 }, {}, { peak: null, offPeak: { input: 1 } }, { input: 1, before: "never" }]) {
    const raw = JSON.stringify({ models: {
      m: { input: 2, history: [{ before: 2000, ...past }] }, sibling: { output: 7 },
    } });
    for (const path of [service.ratesPathConfigured, service.editorRatesFile]) {
      writeFileSync(path, raw);
      service.reloadRates();
      assert.equal((await service.sessionTotals({ sessionId: "s1" })).unpriced, 1);
      assert.equal(service.rates.models.sibling.output, 7);
    }
    assert.equal((await service.ratesWrite({ rates: { models: {} } })).ok, false);
    assert.equal(readFileSync(service.editorRatesFile, "utf8"), raw);
    writeFileSync(service.editorRatesFile, "{}");
  }
});

test("editing B keeps A's cache write charge, history and metadata; clearing and deleting are intentional", async (t) => {
  const step = message(1, 1, 1000, "A", 0);
  step.data.usage.cacheWriteTokens = 1_000_000;
  const service = makeService([header(100, "A"), step]);
  service.editorRatesFile = tempEditor(t);
  const A = { input: 1, cacheWrite: 6, note: "保留", history: [{ before: 500, input: 4 }], extra: { custom: 1 } };
  const B = { peak: { input: 1, cacheWrite: 4, output: 2, unit: "test" }, offPeak: { cacheWrite: 0, output: 1 } };
  writeFileSync(service.editorRatesFile, JSON.stringify({ models: { A, B, old: { input: 2 } } }));
  service.reloadRates();
  const charge = async () => (await service.sessionTotals({ sessionId: "s1" })).cost;
  assert.equal(await charge(), 6);
  const result = await service.ratesWrite({ rates: { models: {
    A: { input: 1 }, B: { peak: { output: 3 }, offPeak: { output: 1 } },
  } } });
  assert.equal(result.ok, true);
  assert.equal(await charge(), 6);
  assert.deepEqual((await service.ratesRead()).models, {
    A, B: { peak: { cacheWrite: 4, output: 3, unit: "test" }, offPeak: B.offPeak },
  });
});

test("renaming a row moves its hidden fields, and stale editors cannot overwrite other model edits", async (t) => {
  const service = makeService();
  service.editorRatesFile = tempEditor(t);
  const file = service.editorRatesFile;
  const original = { models: { a: { cacheWrite: 2, input: 1, note: "original" } } };
  writeFileSync(file, JSON.stringify(original));
  const { revision } = await service.ratesEffective();
  writeFileSync(file, JSON.stringify({ ...original, aliases: { alias: "b" } }));
  const rates = { models: { b: { input: 2 }, a: { output: 4 } } };
  const saved = await service.ratesWrite({ rates, revision, sourceIds: { b: "a", a: null } });
  assert.equal(saved.ok, true);
  assert.notEqual(saved.revision, revision);
  assert.equal((await service.ratesEffective()).revision, saved.revision);
  const before = readFileSync(file, "utf8");
  assert.deepEqual(JSON.parse(before), {
    version: 1, currency: "CNY", aliases: { alias: "b" },
    models: { b: { cacheWrite: 2, input: 2, note: "original" }, a: { output: 4 } },
  });
  assert.deepEqual(await service.ratesWrite({ revision, rates: { models: {} } }), { ok: false, error: "rates-changed" });
  assert.equal(readFileSync(file, "utf8"), before);
});

test("ratesWrite keeps the session-fold cache and re-prices from it", async (t) => {
  const events = [header(100, "my-model"), message(1, 1, 1000, "my-model")];
  const service = makeService(events);
  service.editorRatesFile = tempEditor(t);
  service.reloadRates();
  // A live session with a stable length: the fold cache is valid by liveSeq.
  service.ctx.sessions.get = () => ({ seq: events.length });
  let reads = 0;
  service.ctx.get = (key) => key === "sessionQuery"
    ? { async readSession() { reads += 1; return { events }; } }
    : undefined;

  const before = await service.sessionTotals({ sessionId: "s1" });
  assert.equal(before.unpriced, 1);
  assert.equal(reads, 1);

  const result = await service.ratesWrite({ rates: { version: 1, currency: "CNY", models: { "my-model": { input: 2.5 } } } });
  assert.deepEqual(result, { ok: true });
  assert.equal(service.cache.has("s1"), true, "saving a price must not drop the folded usage");

  const after = await service.sessionTotals({ sessionId: "s1" });
  assert.equal(reads, 1, "the priced query reuses the cached fold instead of reading the log again");
  assert.equal(after.priced, 1);
  assert.equal(after.unpriced, 0);
  assert.equal(after.cost, 2.5);
});
