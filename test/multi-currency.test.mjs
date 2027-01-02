/** Multi-currency: the whole save → read → re-price chain, per #7's acceptance note. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TurnCostService } from "../lib/index.js";
import { builtinRates, costOfSession, mergeRates } from "../lib/fold.js";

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
  const dir = mkdtempSync(join(tmpdir(), "dsh-multicurrency-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "turn-cost-rates.json");
  return file;
}

function withEditor(service, file) {
  service.editorRatesFile = file;
  return service;
}

// One sample: 1M input tokens of `model` at `time`, nothing else.
const step = (model, time = Date.UTC(2026, 11, 15, 2, 0, 0), provider = "relay") => ({
  model, provider, inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, time, turn: 1,
});

test("the whole chain: save $2 with fx 7.2, read it back, re-price to ¥14.40", async (t) => {
  const service = withEditor(makeService(), tempEditor(t));
  const payload = {
    version: 1, currency: "CNY",
    fx: { USD: 7.2 },
    models: { "relay-model": { input: 2, output: 8, currency: "USD" } },
  };
  const write = await service.ratesWrite({ rates: payload });
  assert.equal(write.ok, true, JSON.stringify(write));

  // Saved file keeps the native currency — the whole point of option B.
  const file = JSON.parse(readFileSync(service.editorRatesFile, "utf8"));
  assert.equal(file.models["relay-model"].currency, "USD");
  assert.equal(file.fx.USD, 7.2);

  // ratesRead returns the entry with its currency intact.
  const read = await service.ratesRead({});
  assert.equal(read.models["relay-model"].currency, "USD");

  // ratesEffective exposes the fx table for the editor, with a revision.
  const effective = await service.ratesEffective({});
  assert.equal(effective.ok !== false, true);
  assert.equal(effective.fx.USD, 7.2);
  assert.equal(effective.custom[0].entry.currency, "USD");

  // And a fresh fold prices the sample at 2 × 7.2 = 14.4 CNY.
  service.reloadRates();
  const aggregate = costOfSession([step("relay-model")], service.rates);
  assert.equal(aggregate.cost, 14.4);
  assert.equal(aggregate.priced, 1);
  assert.equal(aggregate.unpriced, 0);
});

test("round-trip keeps currency, fx, cacheWrite, history and note on every layer", async (t) => {
  const service = withEditor(makeService(), tempEditor(t));
  const entry = {
    input: 2, cacheRead: 0.2, cacheWrite: 6, output: 8,
    currency: "USD",
    history: [{ before: Date.UTC(2026, 0, 1), input: 1, cacheRead: 0.1, cacheWrite: 3, output: 4 }],
    note: "relay usd pricing",
  };
  // Seed the file directly: ratesWrite validates editor payloads, and `history`
  // snapshots are hand-maintained legacy data the editor must not disturb.
  writeFileSync(service.editorRatesFile, JSON.stringify({
    version: 1, currency: "CNY", fx: { USD: 7.2, EUR: 7.8 },
    models: { "usd-model": entry, "cny-model": { input: 1, cacheWrite: 2, note: "domestic" } },
  }), "utf8");
  const read = await service.ratesRead({});
  assert.deepEqual(read.models["usd-model"], entry);
  assert.equal(read.models["cny-model"].note, "domestic");
  assert.deepEqual(read.fx, { USD: 7.2, EUR: 7.8 });

  // An edit of one model must not disturb the other's hidden fields (#10 lesson).
  const edit = await service.ratesWrite({
    rates: {
      version: 1, currency: "CNY", fx: { USD: 7.2, EUR: 7.8 },
      models: { "usd-model": { input: 3, currency: "USD" }, "cny-model": { input: 1, cacheWrite: 2, note: "domestic" } },
    },
    sourceIds: { "usd-model": "usd-model", "cny-model": "cny-model" },
  });
  assert.equal(edit.ok, true);
  const after = JSON.parse(readFileSync(service.editorRatesFile, "utf8"));
  assert.equal(after.models["usd-model"].cacheWrite, 6, "the untouched cacheWrite survives");
  assert.equal(after.models["usd-model"].currency, "USD");
  assert.deepEqual(after.models["usd-model"].history, entry.history);
  assert.equal(after.models["cny-model"].currency, undefined, "a CNY row does not grow a currency key");
});

test("validation: missing fx, non-positive fx, bad codes and CNY are all refused", async (t) => {
  const service = withEditor(makeService(), tempEditor(t));
  const base = { version: 1, currency: "CNY", models: {} };
  for (const [name, rates] of [
    ["entry currency without a rate", { ...base, fx: {}, models: { m: { input: 1, currency: "USD" } } }],
    ["zero rate", { ...base, fx: { USD: 0 }, models: {} }],
    ["negative rate", { ...base, fx: { USD: -1 }, models: {} }],
    ["non-numeric rate", { ...base, fx: { USD: "7.2" }, models: {} }],
    ["CNY in the fx table", { ...base, fx: { CNY: 1 }, models: {} }],
    ["code with spaces", { ...base, fx: { "US D": 7.2 }, models: {} }],
    ["prototype code", JSON.parse('{"version":1,"currency":"CNY","fx":{"__proto__":2},"models":{}}')],
  ]) {
    const write = await service.ratesWrite({ rates });
    assert.equal(write.ok, false, `${name} should be refused`);
    assert.match(String(write.error), /fx|currency|rate/i, name);
  }
  // The file is untouched by refused writes.
  assert.equal(await service.ratesRead({}), null);
});

test("a mixed session adds CNY and converted-USD steps; unknown currencies stay unpriced", async (t) => {
  const rates = mergeRates(builtinRates(), {
    fx: { USD: 7.2 },
    models: {
      "usd-flat": { input: 2, currency: "USD" },
      "usd-tiered": { peak: { input: 4 }, offPeak: { input: 2 }, currency: "USD" },
      "eur-no-rate": { input: 2, currency: "EUR" },
    },
  });
  const time = Date.UTC(2026, 11, 15, 2, 0, 0); // Beijing 10:00 → peak
  const aggregate = costOfSession(
    [step("usd-flat", time), step("usd-tiered", time), step("eur-no-rate", time), step("deepseek-flash", time, "deepseek-official")],
    rates,
  );
  // 2×7.2 + 4×7.2 + (EUR unpriced) + official flash peak input 2.0
  assert.equal(aggregate.cost, 14.4 + 28.8 + 2.0);
  assert.equal(aggregate.priced, 3);
  assert.equal(aggregate.unpriced, 1);
});

test("a hand-edited file with a rateless currency reads as unpriced, not a crash", async (t) => {
  const file = tempEditor(t);
  const service = withEditor(makeService(), file);
  writeFileSync(file, JSON.stringify({
    version: 1, currency: "CNY", fx: { USD: 7.2 },
    models: { "orphan": { input: 2, currency: "EUR" }, "domestic": { input: 1 } },
  }), "utf8");
  // mergeRates must not lose fx so the engine can convert the good entries.
  service.reloadRates();
  const aggregate = costOfSession([step("orphan"), step("domestic")], service.rates);
  assert.equal(aggregate.unpriced, 1, "the EUR entry has no rate");
  assert.equal(aggregate.priced, 1);
  // The editor surfaces the broken file as a readable error (fix-and-retry),
  // never as a silently emptied table.
  const effective = await service.ratesEffective({});
  assert.ok(effective.error !== undefined, "the rateless currency is reported, not hidden");
});

test("changing a rate re-prices from the same overlay (fold cache compatibility)", async (t) => {
  const service = withEditor(makeService(), tempEditor(t));
  assert.equal((await service.ratesWrite({ rates: {
    version: 1, currency: "CNY", fx: { USD: 7.2 },
    models: { "relay-model": { input: 2, currency: "USD" } },
  } })).ok, true);
  service.reloadRates();
  assert.equal(costOfSession([step("relay-model")], service.rates).cost, 14.4);
  assert.equal((await service.ratesWrite({ rates: {
    version: 1, currency: "CNY", fx: { USD: 7.4 },
    models: { "relay-model": { input: 2, currency: "USD" } },
  } })).ok, true);
  service.reloadRates();
  assert.equal(costOfSession([step("relay-model")], service.rates).cost, 14.8);
});
