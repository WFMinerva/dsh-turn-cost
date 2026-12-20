/** `sessionTotals.lastModel` feeds the dock's current-model readout and alias. */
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
function header(time, model, provider = "deepseek-official") {
  return event("request/header", time, { header: { config: { provider, model } }, reason: "initial" });
}
function message(turn, step, time, output) {
  return event("assistant/message", time, {
    turn, step,
    message: { id: `m-${turn}-${step}`, role: "assistant" },
    stream: [],
    usage: { inputTokens: 100, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0 },
  });
}

test("sessionTotals reports the model of the latest sample, not the first", async () => {
  const totals = await makeService([
    header(100, "model-a"), message(1, 1, 1000, 10),
    header(2000, "model-b"), message(2, 1, 3000, 10),
    header(4000, "model-c"),
  ]).sessionTotals({ sessionId: "last-model" });
  assert.equal(totals.lastModel, "model-b");
  assert.equal(totals.lastProvider, "deepseek-official");
  assert.deepEqual(totals.models.sort(), ["model-a", "model-b"]);
});

test("sessionTotals reports the provider of the latest sample alongside lastModel", async () => {
  const totals = await makeService([
    header(100, "model-a", "provider-a"), message(1, 1, 1000, 10),
    header(2000, "model-b", "provider-b"), message(2, 1, 3000, 10),
    header(4000, "model-c", "provider-c"),
  ]).sessionTotals({ sessionId: "last-provider" });
  assert.equal(totals.lastModel, "model-b");
  assert.equal(totals.lastProvider, "provider-b");
  assert.equal(totals.kimiRoute, undefined);
});

test("a mixed session keeps its configured Kimi dock route even after switching away", async () => {
  const service = makeService([
    header(100, "model-a", "kimi-custom"), message(1, 1, 1000, 10),
    header(2000, "model-b", "deepseek-official"), message(2, 1, 3000, 10),
  ]);
  service.quotaRoutes["kimi-custom"] = { kind: "kimi-usages" };
  const totals = await service.sessionTotals({ sessionId: "mixed" });
  assert.equal(totals.lastProvider, "deepseek-official");
  assert.equal(totals.kimiRoute, "kimi-custom");
});

test("sessionTotals.lastModel is undefined when no sample recorded a model", async () => {
  const totals = await makeService([message(1, 1, 1000, 10)]).sessionTotals({ sessionId: "last-model" });
  assert.equal("lastModel" in totals, true);
  assert.equal(totals.lastModel, undefined);
  assert.equal(totals.lastProvider, undefined);
});
