/**
 * Opening a long session mounts one per-turn readout per visible turn. Those
 * queries must share a single session read instead of each decompressing the
 * whole log, which is what made the first paint of a historical session slow.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { TurnCostService } from "../lib/index.js";

let seq = 0;
function event(type, time, data) {
  seq += 1;
  return { type, seq, time, data };
}
function log(turns) {
  const events = [];
  for (let turn = 1; turn <= turns; turn += 1) {
    events.push(event("request/header", turn * 1000, { header: { config: { provider: "deepseek-official", model: "deepseek-flash" } }, reason: "initial" }));
    events.push(event("assistant/message", turn * 1000 + 5, {
      turn, step: 1, stream: [],
      message: { id: `m-${turn}`, role: "assistant" },
      usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500, cacheWriteTokens: 0 },
    }));
  }
  return events;
}

/** A historical session: nothing is held in memory, so `liveSeq` is undefined. */
function makeService(events, { delayMs = 15 } = {}) {
  const state = { reads: 0 };
  const ctx = {
    reflect: { provide() { return () => {}; } },
    effect() {},
    on() { return () => {}; },
    get(key) {
      if (key !== "sessionQuery") return undefined;
      return {
        async readSession() {
          state.reads += 1;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          return { events };
        },
      };
    },
    logger() { return { warn() {}, info() {}, error() {}, debug() {} }; },
    sessions: { get() { return undefined; }, list() { return []; } },
  };
  return { service: new TurnCostService(ctx, {}), state };
}

test("concurrent per-turn queries share one session read", async () => {
  const { service, state } = makeService(log(6));
  const results = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((turn) => service.query({ sessionId: "burst-session", turn })),
  );
  assert.equal(state.reads, 1, "six per-turn queries must trigger exactly one readSession");
  assert.deepEqual(results.map((result) => result === null), [false, false, false, false, false, false]);
  assert.equal(results[0].turn, 1);
});

test("the in-flight entry is dropped once the fold settles", async () => {
  const { service, state } = makeService(log(2));
  await service.query({ sessionId: "settled-session", turn: 1 });
  assert.equal(state.reads, 1);
  assert.equal(service.pendingFolds.size, 0, "a settled fold must not stay registered");
  await service.query({ sessionId: "settled-session", turn: 2 });
  assert.equal(state.reads, 2, "a later query reads again rather than serving a stale in-flight entry");
});

test("a failed read still drops the in-flight entry so a retry can run", async () => {
  const ctx = {
    reflect: { provide() { return () => {}; } },
    effect() {},
    on() { return () => {}; },
    get(key) {
      if (key !== "sessionQuery") return undefined;
      return { async readSession() { throw new Error("read refused"); } };
    },
    logger() { return { warn() {}, info() {}, error() {}, debug() {} }; },
    sessions: { get() { return undefined; }, list() { return []; } },
  };
  const service = new TurnCostService(ctx, {});
  assert.equal(await service.query({ sessionId: "failing-session", turn: 1 }), null);
  assert.equal(service.pendingFolds.size, 0);
});
