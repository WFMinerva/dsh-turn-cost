// node tools/bench-readouts.mjs [path-to-trusted-baseline-checkout]
// In-memory host calls. No profile, network, browser, log I/O or gateway.
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

process.env.DSH_HOME = join(tmpdir(), randomUUID());
process.env.KIMI_CODE_HOME = process.env.DSH_HOME;
const builds = [await import("../lib/index.js")];
if (process.argv[2]) builds.unshift(await import(pathToFileURL(resolve(process.argv[2], "lib/index.js"))));

function fixture(turns, steps) {
  const config = { provider: "deepseek-official", model: "deepseek-flash" };
  const events = [];
  const add = (type, data) => events.push({ type, data, seq: events.length, time: 1799028000000 + events.length });
  add("request/header", { header: { config } });
  for (let turn = 1; turn <= turns; turn++) {
    for (let step = 1; step <= steps; step++) {
      add("assistant/message", {
        turn, step, message: { id: `m${turn}-${step}`, role: "assistant" },
        usage: { inputTokens: 1000 + turn, outputTokens: 200 + step, cacheReadTokens: 500, cacheWriteTokens: 0 },
      });
    }
  }
  return events;
}

function runner({ TurnCostService }, events, turns) {
  const sessionId = "bench";
  const live = { id: sessionId, seq: events.length };
  const readSession = async () => ({ events });
  const data = {};
  const source = {
    readSession,
    async observeSession(id) {
      return id === sessionId
        ? { source: "live", events, cursor: events.length - 1, [Symbol.dispose]() {} }
        : { source: "prepared", data, revision: "r1", events, [Symbol.dispose]() {} };
    },
  };
  let backend = source;
  const service = new TurnCostService({
    reflect: { provide: () => () => {} }, effect() {}, on: () => () => {},
    get: key => key === "sessionQuery" ? backend : undefined, sessions: { get: id => id === sessionId ? live : undefined },
  });
  const page = Array.from({ length: 40 }, (_, i) => ({ sessionId, messageId: `m${turns - i}-1` }));
  const base = service.rates;
  const changed = { ...base, models: { "deepseek-flash": { input: 3, output: 12 } } };
  const total = () => service.sessionTotals({ sessionId });
  const show = () => Promise.all([...page.map(request => service.query(request)), total()]);
  let next = 0;
  const history = () => service.query({ sessionId: "history", turn: 1 + next++ % turns });
  return {
    cold() { service.cache.clear(); service.rates = base; return show(); },
    page: show,
    total,
    reprice() { service.rates = service.rates === base ? changed : base; return show(); },
    history,
    legacy() { backend = { readSession }; return history(); },
  };
}

const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
for (const [turns, steps] of [[150, 3], [1000, 10]]) {
  const events = fixture(turns, steps);
  const runs = builds.map(build => runner(build, events, turns));
  console.log(`${turns} turns x ${steps} steps, median ms per call or page (40 badges + dock)`);
  const results = await Promise.all(runs.map(async run => {
    const before = await run.cold();
    const after = await run.reprice();
    assert.notEqual(after.at(-1).cost, before.at(-1).cost);
    assert.deepEqual(await run.reprice(), before);
    assert.ok(before.every(Boolean));
    return [before, after];
  }));
  if (runs.length === 2) assert.deepEqual(...results);
  for (const task of ["cold", "page", "total", "reprice", "history", "legacy"]) {
    const times = runs.map(() => []);
    const n = (turns === 150 ? 20 : 1) * ({ total: 24, page: 12, history: 40 }[task] ?? 4);
    for (let round = 0; round < 11; round++) {
      let expected;
      for (let j = 0; j < runs.length; j++) {
        const i = (round + j) % runs.length;
        const run = runs[i][task];
        const start = performance.now();
        let result;
        for (let k = 0; k < n; k++) result = await run();
        if (round >= 2) times[i].push((performance.now() - start) / n);
        const expectedSteps = ["history", "legacy"].includes(task) ? steps : turns * steps;
        assert.equal((result.at?.(-1) ?? result).steps, expectedSteps);
        if (expected) assert.deepEqual(result, expected);
        expected = result;
      }
    }
    const ms = times.map(median);
    console.log(task, ...ms.map(v => v.toFixed(5)), ms.length === 2 ? (ms[0] / ms[1]).toFixed(2) + "x" : "");
  }
}
