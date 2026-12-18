/**
 * Per-turn output speed folded with the shipped `sessionStats` rules:
 * step/start opens a span, the first token (assistant/attempt or the
 * assistant/message stream) starts it, and assistant/message closes it with
 * the provider-reported output tokens. Values below are hand-derived from
 * `@deepseek-ai/dsh-session-stats/src/projection.ts` (0.3.0-rc.4).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { TurnCostService } from "../lib/index.js";

let seq = 0;
function event(type, time, data) {
  seq += 1;
  return { type, seq, time, data };
}
function makeService(events) {
  const services = new Map();
  const ctx = {
    reflect: { provide(name, value) { services.set(name, value); return () => services.delete(name); } },
    effect(callback) { return typeof callback === "function" ? () => {} : undefined; },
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
function start(turn, step, time) { return event("step/start", time, { turn, step }); }
function attempt(turn, step, time, stream) { return event("assistant/attempt", time, { turn, step, stream }); }
function end(turn, step, time) { return event("step/end", time, { turn, step }); }
function msg(turn, step, time, output = 20, stream = []) {
  const usage = { inputTokens: 100, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0 };
  if (output === null) delete usage.outputTokens;
  return event("assistant/message", time, {
    turn, step, stream, message: { id: `m-${turn}-${step}`, role: "assistant" }, usage,
  });
}
function textChunks(time0, texts, dt) {
  return { type: "text-chunks", time0, index: 0, dt, texts };
}
async function speedOf(events, turn = 1) {
  return makeService(events).query({ sessionId: "speed-test", turn });
}

test("decode fields follow the official step/start -> first token -> message fold", async () => {
  const result = await speedOf([
    start(1, 1, 1000),
    attempt(1, 1, 1100, [textChunks(1200, ["", "", "hello"], [30, 20])]), // first token at 1250
    msg(1, 1, 1500, 40),
  ]);
  assert.equal(result.decodeMs, 250);
  assert.equal(result.decodeTokens, 40);
});

test("the stream embedded in assistant/message is the fallback first-token source", async () => {
  const stream = [{ type: "chunk", time: 1800, chunk: { type: "text-delta", index: 0, text: "x" } }];
  const result = await speedOf([start(1, 1, 1000), msg(1, 1, 2000, 20, stream)]);
  assert.equal(result.decodeMs, 200);
  assert.equal(result.decodeTokens, 20);
});

test("the first token of an earlier attempt survives a later attempt", async () => {
  const result = await speedOf([
    start(1, 1, 1000),
    attempt(1, 1, 1100, [textChunks(1200, ["a"], [])]),
    attempt(1, 1, 1300, [textChunks(1250, ["b"], [])]),
    msg(1, 1, 2000, 10),
  ]);
  assert.equal(result.decodeMs, 800);
});

test("a later attempt can supply the first token when the first attempt had none", async () => {
  const result = await speedOf([
    start(1, 1, 1000),
    attempt(1, 1, 1100, [textChunks(1150, [""], [])]),
    attempt(1, 1, 1400, [textChunks(1500, ["x"], [])]),
    msg(1, 1, 2000, 10),
  ]);
  assert.equal(result.decodeMs, 500);
});

test("a name-bearing packed tool-call run starts decode at its first member", async () => {
  // A name-bearing run starts at time0, even when its arguments are empty.
  const run = { type: "tool-call-chunks", time0: 1300, index: 0, id: "call-1", name: "read", dt: [], args: [""] };
  const result = await speedOf([start(1, 1, 1000), attempt(1, 1, 1100, [run]), msg(1, 1, 1600, 5)]);
  assert.equal(result.decodeMs, 300);
  assert.equal(result.decodeTokens, 5);
});

test("a raw tool-call-delta with a name starts decode too", async () => {
  const stream = [{ type: "chunk", time: 1400, chunk: { type: "tool-call-delta", index: 0, id: "c", name: "read", argumentsDelta: "" } }];
  const result = await speedOf([start(1, 1, 1000), attempt(1, 1, 1100, stream), msg(1, 1, 1600, 5)]);
  assert.equal(result.decodeMs, 200);
});

test("a step with no first token reports no decode fields", async () => {
  const result = await speedOf([start(1, 1, 1000), msg(1, 1, 1500, 20)]);
  assert.equal("decodeMs" in result, false);
  assert.equal("decodeTokens" in result, false);
});

test("a step with no provider output tokens reports no decode fields", async () => {
  const result = await speedOf([
    start(1, 1, 1000),
    attempt(1, 1, 1100, [textChunks(1200, ["a"], [])]),
    msg(1, 1, 1500, null),
  ]);
  assert.equal("decodeMs" in result, false);
  assert.equal("decodeTokens" in result, false);
});

test("multiple assembled steps in one turn are summed", async () => {
  const result = await speedOf([
    start(1, 1, 1000), attempt(1, 1, 1100, [textChunks(1200, ["a"], [])]), msg(1, 1, 1500, 20), end(1, 1, 1600),
    start(1, 2, 2000), msg(1, 2, 2500, 30, [{ type: "chunk", time: 2200, chunk: { type: "text-delta", index: 0, text: "b" } }]),
  ]);
  assert.equal(result.decodeMs, 600); // (1500-1200) + (2500-2200)
  assert.equal(result.decodeTokens, 50);
});

test("untimed steps count towards usage but do not inflate throughput", async () => {
  const result = await speedOf([
    start(1, 1, 1000), msg(1, 1, 1400, 80), end(1, 1, 1500),
    start(1, 2, 1600), msg(1, 2, 2200, 20, [textChunks(1700, ["ok"], [])]),
  ]);
  assert.equal(result.outputTokens, 100);
  assert.equal(result.decodeTokens, 20);
  assert.equal(result.decodeMs, 500);
});

test("a cancelled step that never assembled a message contributes nothing", async () => {
  const result = await speedOf([
    start(1, 1, 1000), attempt(1, 1, 1100, [textChunks(1150, ["x"], [])]), end(1, 1, 1300),
    start(1, 2, 2000), attempt(1, 2, 2050, [textChunks(2100, ["a"], [])]), msg(1, 2, 2400, 10),
  ]);
  assert.equal(result.decodeMs, 300);
  assert.equal(result.decodeTokens, 10);
});

test("a message for another turn does not close the open decode span", async () => {
  const result = await speedOf([
    start(1, 1, 1000), attempt(1, 1, 1100, [textChunks(1200, ["a"], [])]),
    msg(2, 1, 1300, 99), msg(1, 1, 1500, 10),
  ]);
  assert.equal(result.decodeMs, 300);
  assert.equal(result.decodeTokens, 10);
});

test("step/end closes the span so a stray later message cannot accrue decode time", async () => {
  const result = await speedOf([
    start(1, 1, 1000), attempt(1, 1, 1100, [textChunks(1200, ["a"], [])]), end(1, 1, 1300), msg(1, 1, 1500, 10),
  ]);
  assert.equal("decodeMs" in result, false);
});
