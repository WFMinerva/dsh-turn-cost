/**
 * Client + host integration: the client mounts one readout per visible turn and
 * the host must read the session log once for the whole burst, not once per
 * readout. This wires the real `TurnCostService` into the real client component
 * instead of testing each half against a stub.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { TurnCostService } from "../lib/index.js";

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

/** Minimal client harness: enough to mount the badge and run its effects. */
function loadClient({ call = async () => ({ ok: false }), turn } = {}) {
  let factory;
  let timerId = 0;
  const timers = new Map();
  const react = {
    useSyncExternalStore(_subscribe, read) { return read(); },
    states: [],
    stateCalls: [],
    effects: [],
    useState() {
      return [this.states.shift(), (next) => { this.stateCalls.push(next); }];
    },
    useEffect(fn) { this.effects.push(fn); },
    useRef(initial) { return { current: initial }; },
  };
  const jsxRuntime = {
    jsx(type, props) { return typeof type === "function" ? type(props) : { type, props }; },
    jsxs(type, props) { return { type, props }; },
  };
  const store = new Map();
  if (turn) store.set("dsh-turn-cost.prefs.v1", JSON.stringify({ turn }));
  const context = {
    window: {
      localStorage: {
        getItem(key) { return store.has(key) ? store.get(key) : null; },
        setItem(key, value) { store.set(key, String(value)); },
      },
      addEventListener() {},
      removeEventListener() {},
      innerWidth: 1200,
      innerHeight: 800,
      __ModuleLoader__: { load(definition) { factory = definition.factory; } },
    },
    setTimeout(fn, delay) {
      timerId += 1;
      timers.set(timerId, { fn, delay });
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  vm.runInNewContext(source, context, { filename: "lib/client.js" });
  assert.equal(typeof factory, "function", "the client bundle must register a factory");

  const registrations = [];
  factory((name) => {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return jsxRuntime;
    throw new Error(`unexpected client dependency: ${name}`);
  }).apply({
    effect() {},
    locale: { register() {} },
    connection: { rpc: { call } },
    slots: {
      inject(_name, callback) { callback(); },
      register(descriptor, component) {
        registrations.push({ descriptor, component });
        return () => {};
      },
    },
  });
  const component = (id) => registrations.find(({ descriptor }) => descriptor.id === id)?.component;
  return {
    react,
    badge: component("turn-cost"),
    inject: registrations.find(({ descriptor }) => descriptor.id === "turn-cost").descriptor.inject,
    timers,
    /** Run the effects the last render recorded, as a commit would. */
    flushEffects() {
      for (const fn of react.effects.splice(0)) fn();
    },
  };
}

/** A historical session: nothing is in memory, so each read is a full log read. */
function makeHost(turns, delayMs = 10, provider = "deepseek-official") {
  let seq = 0;
  const events = [];
  for (let turn = 1; turn <= turns; turn += 1) {
    seq += 1;
    events.push({ type: "request/header", seq, time: turn * 1000, data: { header: { config: { provider, model: "deepseek-flash" } }, reason: "initial" } });
    seq += 1;
    events.push({
      type: "assistant/message", seq, time: turn * 1000 + 5,
      data: {
        turn, step: 1, stream: [],
        message: { id: `m-${turn}`, role: "assistant" },
        usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500, cacheWriteTokens: 0 },
      },
    });
  }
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

/** Render `count` badges at once, the way opening a long session does. */
async function mountBurst(client, service, sessionId, turnIds) {
  client.react.states = turnIds.flatMap(() => [null, null, false, false, 0]);
  client.react.stateCalls.length = 0;
  for (const turnId of turnIds) {
    client.badge({
      messageId: `m-${turnId}`,
      sessionId,
      t: (key) => key,
      queryCost: async (sid, mid) => ({ ok: true, value: await service.query({ sessionId: sid, messageId: mid }) }),
      queryQuota: async () => ({ ok: false }),
    });
  }
  client.flushEffects();
  await new Promise((resolve) => setTimeout(resolve, 60));
}

test("forty readouts opened together share one session read", async () => {
  const { service, state } = makeHost(40);
  const client = loadClient();
  const turns = Array.from({ length: 40 }, (_, index) => index + 1);

  await mountBurst(client, service, "sync-session", turns);

  assert.equal(state.reads, 1, "forty per-turn readouts must read the log once, not forty times");
  assert.equal(client.react.stateCalls.length, 40, "every readout must receive an answer");
  assert.ok(
    client.react.stateCalls.every((value) => value?.ok === true && value.value !== null),
    "no readout may stay empty",
  );
  assert.deepEqual(
    client.react.stateCalls.map((value) => value.value.turn).sort((a, b) => a - b),
    turns,
    "each readout must resolve to its own turn",
  );
});

test("a second session reads again instead of reusing the first", async () => {
  const { service, state } = makeHost(12);
  const client = loadClient();
  const turns = Array.from({ length: 12 }, (_, index) => index + 1);

  await mountBurst(client, service, "session-a", turns);
  assert.equal(state.reads, 1);

  await mountBurst(client, service, "session-b", turns);
  assert.equal(state.reads, 2, "another session must not be served from the first session's read");
});

for (const [provider, turn, expected] of [
  ["deepseek-official", undefined, []],
  ["kimi-coding", ["tokens"], []],
  ["kimi-coding", ["quota"], ["kimi-coding"]],
  ["qwen-token-plan", undefined, ["qwen-token-plan-cn"]],
  ["qwen-token-plan-cn", undefined, ["qwen-token-plan-cn"]],
  ["kimi-coding", [], []],
]) {
  test(`40 badges: ${provider}, fields=${turn?.join(",") ?? "default"} only query displayed routes`, async () => {
    const { service, state } = makeHost(40, 0, provider);
    const fetched = [];
    const requests = [];
    const pending = [];
    service.fetchKimiQuota = async () => { fetched.push("kimi-coding"); return { ok: true, kind: "kimi-usages" }; };
    service.fetchAliyunQuota = async () => { fetched.push("qwen-token-plan-cn"); return { ok: true, kind: "aliyun-bl" }; };
    const client = loadClient({ turn, call(_path, method, { args: { request } }) {
      requests.push({ method, request });
      const result = service[method.split("/")[1]](request).then(value => ({ ok: true, value }));
      pending.push(result);
      return result;
    } });
    const mount = (i, outcome) => {
      client.react.states = [outcome, null, false, false, 0];
      client.badge({ ...client.inject(), sessionId: "history", messageId: `m-${i}`, t: key => key });
    };
    for (let i = 1; i <= 40; i++) mount(i, null);
    client.flushEffects();
    await Promise.all(pending);
    await new Promise(resolve => setImmediate(resolve));
    if (turn?.length === 0) {
      assert.equal(client.timers.size, 0);
      assert.equal(requests.length, 0);
      assert.equal(state.reads, 0);
      return;
    }
    const answers = client.react.stateCalls.filter(item => item?.value?.turn);
    assert.equal(answers.length, 40);
    for (const answer of answers) mount(answer.value.turn, answer);
    client.flushEffects();
    await Promise.all(pending);
    assert.equal(state.reads, 1, "quota should not replay the log");
    assert.equal(requests.filter(r => r.method === "turnCost/query").length, 40);
    assert.deepEqual(requests.filter(r => r.method === "turnCost/quota").map(r => r.request.routeId), expected);
    assert.deepEqual(fetched, expected);
  });
}
