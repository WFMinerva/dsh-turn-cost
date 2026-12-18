import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

function loadClient(localStorage) {
  let factory;
  const context = {
    window: {
      localStorage,
      __ModuleLoader__: {
        load(definition) {
          factory = definition.factory;
        },
      },
    },
  };
  vm.runInNewContext(source, context, { filename: "lib/client.js" });
  assert.equal(typeof factory, "function", "the real client bundle must register a factory");

  const registrations = [];
  const react = {
    useSyncExternalStore(_subscribe, read) { return read(); },
    states: [],
    useState() {
      return [this.states.shift(), () => {}];
    },
    useEffect() {},
    useRef() {
      return { current: undefined };
    },
  };
  const jsxRuntime = {
    jsx(type, props) {
      return { type, props };
    },
    jsxs(type, props) {
      return { type, props };
    },
  };
  const exports = factory((name) => {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return jsxRuntime;
    throw new Error(`unexpected client dependency: ${name}`);
  });
  const ctx = {
    effect() {},
    locale: { register() {} },
    connection: { rpc: { call: async () => ({ ok: false }) } },
    slots: {
      inject(_name, callback) {
        callback();
      },
      register(descriptor, component) {
        registrations.push({ descriptor, component });
        return () => {};
      },
    },
  };
  exports.apply(ctx);
  const component = (id) => {
    const found = registrations.find(({ descriptor }) => descriptor.id === id)?.component;
    assert.equal(typeof found, "function", `the client must register its actual ${id} component`);
    return found;
  };
  return { react, badge: component("turn-cost"), dock: component("turn-cost-dock"), settings: component("turn-cost-display") };
}

const t = (key, values) => `${key} ${JSON.stringify(values)}`;

/**
 * Render the real assistant badge. `states` are the two `useState` values the
 * component holds: the RPC outcome (`{ ok, value }` / `{ ok: false, code }`)
 * and the quota snapshot.
 */
function renderBadge(outcome, quota) {
  const { badge, react } = loadClient();
  react.states = [outcome, quota];
  return badge({
    messageId: "redacted-message",
    sessionId: "redacted-session",
    t,
    queryCost: async () => outcome,
    queryQuota: async () => ({ ok: true, value: quota }),
  });
}

/** Render the real composer-dock line. `projection` stands in for `tokenUsage`. */
function renderDock(outcome, { projection, quota, client = loadClient() } = {}) {
  const { dock, react } = client;
  react.states = [outcome, quota ?? null];
  return dock({
    sessionId: "redacted-session",
    useProjection: () => projection,
    t,
    querySessionTotals: async () => outcome,
    queryQuota: async () => ({ ok: true, value: quota ?? null }),
  });
}

const baseResult = {
  inputTokens: 100,
  cacheReadTokens: 20,
  outputTokens: 30,
  cacheHitRate: 0.5,
  requests: 2,
  cost: 0,
};

test("real client badge selects Kimi 7d data for kimi-coding", () => {
  const view = renderBadge(
    { ok: true, value: { ...baseResult, provider: "kimi-coding" } },
    { routes: { "kimi-coding": { ok: true, windows: [{ name: "7d", limit: 100, used: 20, remaining: 80 }] } } },
  );
  assert.match(view.props.title, /^badge\.quotaTitle/);
  assert.match(view.props.children, /^badge\.quotaNoBooster /);
  assert.doesNotMatch(view.props.children, /"used":/);
  assert.match(view.props.children, /"remaining":80/);
});

test("real client badge shows Kimi booster balance when present", () => {
  const view = renderBadge(
    { ok: true, value: { ...baseResult, provider: "kimi-coding" } },
    {
      routes: {
        "kimi-coding": {
          ok: true,
          windows: [{ name: "7d", limit: 100, used: 20, remaining: 80 }],
          booster: { balanceCny: 28.79 },
        },
      },
    },
  );
  assert.match(view.props.title, /^badge\.quotaTitle/);
  assert.match(view.props.children, /^badge\.quota /);
  assert.match(view.props.children, /"remaining":80/);
  assert.match(view.props.children, /"balance":"28\.79"/);
});

for (const provider of ["qwen-token-plan-cn", "qwen-token-plan"]) {
  test(`real client badge selects Qwen remaining data for ${provider}`, () => {
    const view = renderBadge(
      { ok: true, value: { ...baseResult, provider } },
      { routes: { "qwen-token-plan-cn": { ok: true, remainingPercent: 0.625 } } },
    );
    assert.match(view.props.title, /^badge\.qwenTitle/);
    assert.match(view.props.children, /^badge\.qwen /);
    assert.match(view.props.children, /"remaining":"63%"/);
  });
}

test("real client badge renders nothing when the cost query failed", () => {
  // A failed RPC must not be dressed up as a priced row. The console report is
  // the rpc helper's job (asserted separately); here the surface stays quiet.
  const view = renderBadge({ ok: false, code: "gateway/invocation-unavailable", message: "nope" }, null);
  assert.equal(view, null, "a failed cost query must render no badge at all");
});

test("real client badge renders the money line from a successful query", () => {
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, models: ["deepseek-flash"] } }, null);
  assert.match(view.props.title, /^badge\.title/);
  assert.match(view.props.children, /^badge\.line /);
  assert.match(view.props.children, /"cost":"¥1\.25"/);
});

test("real dock line renders the host figure for a priced session", () => {
  const view = renderDock({
    ok: true,
    value: { cost: 4.97, inputTokens: 578_756, outputTokens: 278_308, cacheReadTokens: 163_934_720, cacheWriteTokens: 0, cacheHitRate: 0.9964820146405514, models: ["deepseek-flash"] },
  });
  assert.match(view.props.children[0].props.title, /^dock\.title/);
  assert.match(view.props.children[0].props.children, /^dock\.line /);
  assert.match(view.props.children[0].props.children, /"cost":"¥4\.97"/);
  assert.match(view.props.children[0].props.children, /"models":"deepseek-flash"/);
  // 99.65% must not be flattened to a flat 100%: the same session's shipped
  // stats bar reads 99.6%, and an approximate share must not claim an extreme.
  assert.match(view.props.children[0].props.children, /"cache":"99\.6%"/);
});

test("real dock line never presents the official token counts as its own figure", () => {
  // The projection is available, so the row can still show tokens — but it must
  // say the cost is missing instead of printing a bare "?" that reads like a
  // successful (zero-cost) query.
  const projection = { uncachedInputTokens: 578_756, outputTokens: 278_308, cacheReadTokens: 163_934_720, cacheWriteTokens: 0 };
  const failed = renderDock({ ok: false, code: "gateway/definition-unavailable", message: "withdrawn" }, { projection });
  assert.match(failed.props.children[0].props.children, /^dock\.failed /);
  assert.match(failed.props.children[0].props.title, /^dock\.failedTitle /);
  assert.match(failed.props.children[0].props.title, /gateway\/definition-unavailable/);
  assert.doesNotMatch(failed.props.children[0].props.children, /^dock\.line /);

  const unpriced = renderDock({ ok: true, value: null }, { projection });
  assert.match(unpriced.props.children[0].props.children, /^dock\.unpriced /);
  assert.match(unpriced.props.children[0].props.title, /^dock\.unpricedTitle/);

  const pending = renderDock(null, { projection });
  assert.match(pending.props.children[0].props.children, /^dock\.pending /);
});

test("dock controls update the current session and persist only the chosen fields", () => {
  const storage = new Map();
  const store = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  const client = loadClient(store);
  const controls = () => client.settings({ t }).props.children;
  const priced = { ok: true, value: { ...baseResult, cost: 1.25, models: ["example"] } };
  const quota = { session: { providers: ["kimi"] }, routes: {
    kimi: { kind: "kimi-usages", ok: true, windows: [{ name: "7d", remaining: 80 }] },
  } };
  controls()[2].props.onClick();
  for (const current of [client, loadClient(store)]) {
    const view = renderDock(priced, { client: current, quota });
    assert.equal(view.props.children[0].props.children, 'display.amount {"cost":"¥1.25"}');
    assert.equal(view.props.children[1], null);
  }
  assert.deepEqual([...storage.values()], ['["cost"]']);
  const toggle = (idx, checked) => controls()[1][idx].props.children[0].props.onChange({ target: { checked } });
  toggle(2, true);
  assert.match(renderDock(priced, { client }).props.children[0].props.children, /display\.usage/);
  toggle(0, false);
  assert.doesNotMatch(renderDock(priced, { client }).props.children[0].props.children, /¥|cache|example/);
  toggle(2, false);
  assert.equal(renderDock(priced, { client }), null);
  toggle(4, true);
  assert.match(renderDock(priced, { client, quota }).props.children[1].props.children, /remaining/);
  controls()[3].props.onClick();
  assert.match(renderDock(priced, { client }).props.children[0].props.children, /dock\.line/);
});

test("cost only preserves pending, unpriced and failure states even when storage is blocked", () => {
  const blocked = () => { throw Error("unavailable"); };
  const client = loadClient({ getItem: blocked, setItem: blocked });
  client.settings({ t }).props.children[2].props.onClick();
  const line = outcome => renderDock(outcome, { client, projection: baseResult }).props.children[0].props.children;
  assert.match(line(null), /display\.loading/);
  assert.match(line({ ok: false }), /display\.error/);
  assert.match(line({ ok: true, value: baseResult }), /display\.missing/);
  assert.doesNotMatch(line({ ok: true, value: null }), /¥|tokens|cache/);
});

test("invalid saved fields fall back to all fields", () => {
  for (const raw of ["bad", "null", '["unknown"]']) {
    const client = loadClient({ getItem: () => raw });
    assert.ok(client.settings({ t }).props.children[1].every(label => label.props.children[0].props.checked));
  }
});

test("real client badge appends the per-turn output speed when a decode span is reported", () => {
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, decodeMs: 500, decodeTokens: 75 } }, null);
  assert.match(view.props.children, /badge\.line /);
  assert.match(view.props.children, / · badge\.speed \{"tps":"150"\}$/);
});

test("positive throughput never rounds down to a zero reading", () => {
  for (const [decodeMs, expected] of [[30_000, "<0.1"], [20_001, "<0.1"], [20_000, "0.1"], [10_000, "0.1"]]) {
    const view = renderBadge({ ok: true, value: { ...baseResult, decodeMs, decodeTokens: 1 } }, null);
    assert.ok(view.props.children.endsWith(t("badge.speed", { tps: expected })), view.props.children);
  }
});

test("real client badge omits the speed reading when the decode data is missing or unusable", () => {
  for (const extra of [{}, { decodeMs: 0, decodeTokens: 30 }, { decodeMs: 500, decodeTokens: 0 }, { decodeMs: Infinity, decodeTokens: 1 }]) {
    const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, ...extra } }, null);
    assert.doesNotMatch(view.props.children, /badge\.speed/);
  }
});

test("real client badge appends the speed to subscription-route readouts too", () => {
  const view = renderBadge(
    { ok: true, value: { ...baseResult, provider: "kimi-coding", decodeMs: 2000, decodeTokens: 5 } },
    { routes: { "kimi-coding": { ok: true, windows: [{ name: "7d", limit: 100, used: 20, remaining: 80 }] } } },
  );
  assert.match(view.props.children, /^badge\.quotaNoBooster /);
  assert.match(view.props.children, / · badge\.speed \{"tps":"2\.5"\}$/);
});
