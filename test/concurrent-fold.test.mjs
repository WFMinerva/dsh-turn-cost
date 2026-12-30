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

for (const olderFirst of [false, true]) {
  test(`a growing live log gets a new read even when the ${olderFirst ? "older" : "newer"} read finishes first`, async () => {
    const { service } = makeService([]);
    const events = log(2);
    events[1].data.usage.outputTokens = 5;
    events[3].data.usage.outputTokens = 20;
    const reads = [];
    let length = 2;
    service.ctx.sessions.get = () => ({ seq: length });
    service.ctx.get = () => ({
      readSession() {
        const snapshot = events.slice(0, length);
        return new Promise(resolve => reads.push(() => resolve({ events: snapshot })));
      },
    });
    const totals = () => service.sessionTotals({ sessionId: "growing" });
    const first = totals();
    length = 4;
    const second = totals();
    const third = totals();
    assert.equal(reads.length, 2, "share only the same live version");
    if (olderFirst) {
      reads[0]();
      assert.equal((await first).outputTokens, 5);
      assert.equal(service.pendingFolds.size, 1, "the newer read is still in flight");
    }
    reads[1]();
    assert.equal((await second).outputTokens, 25);
    assert.equal((await third).outputTokens, 25);
    if (!olderFirst) {
      reads[0]();
      await first;
    }
    assert.equal(service.pendingFolds.size, 0);
    assert.equal(service.cache.get("growing").liveSeq, 4, "a late result cannot replace a newer fold");
    assert.equal((await totals()).outputTokens, 25);
    assert.equal(reads.length, 2);
  });
}

test("fallback snapshots retain the sequence observed before file I/O", async () => {
  const { service } = makeService([]);
  const events = log(2);
  let length = 2;
  service.ctx.get = () => undefined;
  service.ctx.sessions.get = () => ({ seq: length, snapshotEvents: () => events.slice(0, length) });
  const first = service.sessionTotals({ sessionId: "fallback-growing" });
  length = 4;
  assert.equal((await first).steps, 1);
  assert.equal(service.cache.get("fallback-growing").liveSeq, 2);
  assert.equal((await service.sessionTotals({ sessionId: "fallback-growing" })).steps, 2);
});

test("scoped quota reads share platform work across callers and keep the existing TTLs", async () => {
  const { service, state } = makeService([]);
  let kimi = 0;
  let qwen = 0;
  service.fetchKimiQuota = async () => { kimi++; throw Error("private"); };
  service.fetchAliyunQuota = async () => { qwen++; return { kind: "aliyun-bl", ok: true, remainingPercent: 0.5 }; };
  const read = routeId => service.quota({ routeId });
  for (const route of ["missing", "__proto__", null, ""]) assert.deepEqual((await read(route)).routes, {});
  const snapshots = await Promise.all(Array.from({ length: 40 }, () => read("kimi-coding")));
  assert.deepEqual([kimi, qwen, state.reads], [1, 0, 0]);
  for (const snapshot of snapshots) {
    assert.deepEqual(Object.keys(snapshot.routes), ["kimi-coding"]);
    assert.equal(snapshot.routes["kimi-coding"].error, "kimi-usages-failed");
  }
  const all = await service.quota({});
  assert.equal(all.routes["qwen-token-plan-cn"].remainingPercent, 0.5);
  assert.deepEqual([kimi, qwen], [1, 1]);
  service.quotaCache.get("kimi-coding").at -= 11_000;
  service.quotaCache.get("qwen-token-plan-cn").at -= 11_000;
  await service.quota({});
  assert.deepEqual([kimi, qwen], [2, 1]);
  service.quotaCache.get("qwen-token-plan-cn").at -= 60_000;
  await Promise.all([read("qwen-token-plan-cn"), read("qwen-token-plan-cn")]);
  assert.deepEqual([kimi, qwen], [2, 2]);
});

test("the fold cache holds at most 16 sessions and evicts the least recently used", async () => {
  const { service, state } = makeService(log(2));
  const total = (sessionId) => service.sessionTotals({ sessionId });
  for (let i = 1; i <= 16; i += 1) await total(`cache-session-${i}`);
  assert.equal(service.cache.size, 16);

  // Using the oldest entry again makes it the most recently used.
  const readsBefore = state.reads;
  await total("cache-session-1");
  assert.ok(state.reads > readsBefore, "a cached historical read still goes through the signature check");

  await total("cache-session-17");
  assert.equal(service.cache.size, 16, "the cache never grows past the cap");
  assert.equal(service.cache.has("cache-session-1"), true, "a recently used session survives");
  assert.equal(service.cache.has("cache-session-2"), false, "the least recently used session is dropped");
  assert.equal(service.cache.has("cache-session-17"), true, "the newest session is kept");
});
