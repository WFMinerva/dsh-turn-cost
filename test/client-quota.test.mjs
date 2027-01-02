import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

function loadClient(localStorage, document, call = async () => ({ ok: false })) {
  let factory;
  // The detail panel follows scroll/resize, so the harness has to record window
  // listeners instead of dropping them.
  const windowListeners = new Map();
  // A virtual clock: tests run the retry backoff without waiting.
  let timerId = 0;
  const timers = new Map();
  const schedule = (fn, delay) => {
    timerId += 1;
    timers.set(timerId, { fn, delay });
    return timerId;
  };
  const context = {
    window: {
      localStorage,
      addEventListener(type, fn) {
        const listeners = windowListeners.get(type) ?? new Set();
        listeners.add(fn);
        windowListeners.set(type, listeners);
      },
      removeEventListener(type, fn) {
        windowListeners.get(type)?.delete(fn);
      },
      innerWidth: 1200,
      innerHeight: 800,
      __ModuleLoader__: {
        load(definition) {
          factory = definition.factory;
        },
      },
    },
    setTimeout: schedule,
    clearTimeout: (id) => { timers.delete(id); },
  };
  if (document !== undefined) context.document = document;
  vm.runInNewContext(source, context, { filename: "lib/client.js" });
  assert.equal(typeof factory, "function", "the real client bundle must register a factory");

  const registrations = [];
  const react = {
    useSyncExternalStore(_subscribe, read) { return read(); },
    states: [],
    stateCalls: [],
    useState() {
      return [this.states.shift(), (next) => { this.stateCalls.push(next); }];
    },
    effects: [],
    useEffect(fn) {
      this.effects.push(fn);
    },
    useRef(initial) {
      return { current: initial };
    },
  };
  const jsxRuntime = {
    jsx(type, props, key) {
      if (typeof type === "function") {
        react.readoutKey = key;
        return type(props);
      }
      return { type, props, key };
    },
    jsxs(type, props, key) {
      return { type, props, key };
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
    connection: { rpc: { call } },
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
  const fireWindow = (type) => {
    for (const fn of [...(windowListeners.get(type) ?? [])]) fn({ type });
  };
  /** Run the effects the last render recorded, the way a commit would. */
  const flushEffects = () => {
    const cleanups = [];
    for (const fn of react.effects.splice(0)) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
    return cleanups;
  };
  /** Fire every pending timer whose delay is within `maxDelay`. */
  const runTimers = (maxDelay = Infinity) => {
    const due = [...timers.entries()].filter(([, timer]) => timer.delay <= maxDelay);
    for (const [id, timer] of due) {
      timers.delete(id);
      timer.fn();
    }
    return due.length;
  };
  const inject = (id) => registrations.find(({ descriptor }) => descriptor.id === id).descriptor.inject();
  return {
    react, inject, badge: component("turn-cost"), dock: component("turn-cost-dock"), settings: component("turn-cost-display"),
    windowListeners, fireWindow, timers, flushEffects, runTimers,
  };
}

const t = (key, values) => (values === undefined ? key : `${key} ${JSON.stringify(values)}`);

function textOf(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" | ");
  if (typeof node === "object" && node.props !== undefined) return textOf(node.props.children);
  return "";
}

function firstButton(node) {
  if (node === null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = firstButton(child);
      if (found !== null) return found;
    }
    return null;
  }
  if (node.type === "button") return node;
  return firstButton(node.props?.children);
}

/**
 * Render the real assistant badge. `states` are the component's useState
 * values in order: the RPC outcome, the quota snapshot, then the open flag.
 */
function renderBadge(outcome, quota, client = loadClient()) {
  client.react.states = [outcome, quota, false];
  return client.badge({
    messageId: "redacted-message",
    sessionId: "redacted-session",
    t,
    queryCost: async () => outcome,
    queryQuota: async () => ({ ok: true, value: quota }),
  });
}

/** Render the real composer-dock line. `projection` stands in for `tokenUsage`. */
function renderDock(outcome, { projection, modelSelection, quota, client = loadClient(), querySessionTotals } = {}) {
  // outcome, quota snapshot, open flag, retry tick
  client.react.states = [outcome, quota ?? null, false, 0];
  return client.dock({
    sessionId: "redacted-session",
    useProjection: (key) => (key === "modelSelection" ? modelSelection : projection),
    t,
    querySessionTotals: querySessionTotals ?? (async () => outcome),
    queryQuota: async () => ({ ok: true, value: quota ?? null }),
  });
}

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { map, getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)) };
}

/** The settings block wraps the switches and the price editor, so look deeper. */
function findSettingsRows(node, out = []) {
  if (node === null || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findSettingsRows(child, out);
    return out;
  }
  if (node.props?.className === "dsh-turn-cost-settings-row") {
    out.push(node);
    return out;
  }
  return findSettingsRows(node.props?.children, out);
}

function fieldInputs(client) {
  const rows = findSettingsRows(client.settings({ t }));
  const result = {};
  for (const row of rows) {
    const group = row.props["aria-label"].replace("settings.", "");
    result[group] = {};
    for (const child of row.props.children) {
      if (child?.type !== "label") continue;
      const input = child.props.children[0];
      const name = input.props.name;
      result[group][name] = input;
    }
  }
  return result;
}

function toggleField(client, group, field) {
  const input = fieldInputs(client)[group][field];
  assert.ok(input, `missing ${group}.${field} switch`);
  input.props.onChange({ target: { checked: !input.props.checked } });
}

function settingsButton(client, label) {
  const view = client.settings({ t });
  function find(node) {
    if (node === null || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = find(child);
        if (found !== null) return found;
      }
      return null;
    }
    if (node.type === "button" && node.props?.children === label) return node;
    return find(node.props?.children);
  }
  return find(view);
}

const baseResult = {
  inputTokens: 100,
  cacheReadTokens: 20,
  outputTokens: 30,
  cacheHitRate: 0.5,
  requests: 2,
  cost: 0,
};

const kimiQuota = { routes: { "kimi-coding": { ok: true, windows: [{ name: "7d", limit: 100, used: 20, remaining: 80 }] } } };

test("real client badge selects Kimi 7d data for kimi-coding", () => {
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "kimi-coding" } }, kimiQuota);
  assert.match(firstButton(view).props.title, /^badge\.quotaTitle/);
  const text = textOf(view);
  assert.match(text, /turn\.quotaKimi/);
  assert.match(text, /"remaining":80/);
  assert.doesNotMatch(text, /"used":/);
  assert.doesNotMatch(text, /¥0\.00/);
});

test("real client badge shows Kimi booster balance when present", () => {
  const quota = {
    routes: {
      "kimi-coding": {
        ok: true,
        windows: [{ name: "7d", limit: 100, used: 20, remaining: 80 }],
        booster: { balanceCny: 28.79 },
      },
    },
  };
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "kimi-coding" } }, quota);
  const text = textOf(view);
  assert.match(text, /turn\.quotaKimi/);
  assert.match(text, /turn\.quotaBalance/);
  assert.match(text, /"balance":"28\.79"/);
});

for (const provider of ["qwen-token-plan-cn", "qwen-token-plan"]) {
  test(`real client badge selects Qwen remaining data for ${provider}`, () => {
    const view = renderBadge(
      { ok: true, value: { ...baseResult, provider } },
      { routes: { "qwen-token-plan-cn": { ok: true, remainingPercent: 0.625 } } },
    );
    const text = textOf(view);
    assert.match(firstButton(view).props.title, /^badge\.qwenTitle/);
    assert.match(text, /turn\.quotaQwen/);
    assert.match(text, /"remaining":"63%"/);
  });
}

test("real client badge renders nothing when the cost query failed", () => {
  const view = renderBadge({ ok: false, code: "gateway/invocation-unavailable", message: "nope" }, null);
  assert.equal(view, null, "a failed cost query must render no badge at all");
});

test("real client badge renders the money line from a successful query", () => {
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, models: ["deepseek-flash"] } }, null);
  const text = textOf(view);
  assert.match(text, /turn\.tokens/);
  assert.match(text, /¥1\.25/);
  assert.match(text, /turn\.cache/);
});

test("real client badge appends the per-turn output speed when a decode span is reported", () => {
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, decodeMs: 500, decodeTokens: 75 } }, null);
  const text = textOf(view);
  assert.match(view.type, /span/);
  assert.match(text, /turn\.speed \{"tps":"150"\}/);
});

test("positive throughput never rounds down to a zero reading", () => {
  for (const [decodeMs, expected] of [[30_000, "<0.1"], [20_001, "<0.1"], [20_000, "0.1"], [10_000, "0.1"]]) {
    const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, decodeMs, decodeTokens: 1 } }, null);
    assert.ok(textOf(view).includes(t("turn.speed", { tps: expected })));
  }
});

test("real client badge omits the speed reading when the decode data is missing or unusable", () => {
  for (const extra of [{}, { decodeMs: 0, decodeTokens: 30 }, { decodeMs: 500, decodeTokens: 0 }, { decodeMs: Infinity, decodeTokens: 1 }]) {
    const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, ...extra } }, null);
    assert.doesNotMatch(textOf(view), /turn\.speed/);
  }
});

test("real client badge appends the speed to subscription-route readouts too", () => {
  const view = renderBadge(
    { ok: true, value: { ...baseResult, provider: "kimi-coding", decodeMs: 2000, decodeTokens: 5 } },
    kimiQuota,
  );
  const text = textOf(view);
  assert.match(text, /turn\.quotaKimi/);
  assert.match(text, /turn\.speed \{"tps":"2\.5"\}/);
});

test("a turn field switch filters the badge line", () => {
  const store = makeStorage();
  const client = loadClient(store);
  const outcome = { ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25, decodeMs: 500, decodeTokens: 75 } };
  assert.match(textOf(renderBadge(outcome, null, client)), /¥1\.25/);
  toggleField(client, "turn", "cost");
  assert.doesNotMatch(textOf(renderBadge(outcome, null, client)), /¥1\.25/);
  assert.match(textOf(renderBadge(outcome, null, client)), /turn\.speed/);
});

test("turning every turn field off hides the badge", () => {
  const client = loadClient(makeStorage());
  for (const field of ["tokens", "cost", "speed", "cache", "quota"]) toggleField(client, "turn", field);
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "deepseek-official", cost: 1.25 } }, null, client);
  assert.equal(view, null);
});

test("all turn fields off suppresses even a pending placeholder, retries and RPCs", () => {
  const client = loadClient(makeStorage({ "dsh-turn-cost.prefs.v1": '{"turn":[]}' }));
  client.react.states = [null, null, false, true, 0];
  const unexpected = () => assert.fail("a hidden badge should not query");
  assert.equal(client.badge({ sessionId: "s", messageId: "m", t, queryCost: unexpected, queryQuota: unexpected }), null);
  client.flushEffects();
  assert.equal(client.timers.size, 0);
});

test("recycling a message or switching sessions remounts the stateful readout", () => {
  const client = loadClient(makeStorage());
  function key(sessionId, messageId) {
    client.react.states = [null, null, false, false, 0];
    if (messageId) client.badge({ sessionId, messageId, t });
    else client.dock({ sessionId, t });
    return client.react.readoutKey;
  }
  assert.equal(key("a", "m"), key("a", "m"));
  assert.notEqual(key("a", "m"), key("a", "n"));
  assert.notEqual(key("a", "m"), key("b", "m"));
  assert.notEqual(key("a"), key("b"));
});

test("an unpriced turn never prints ¥0.00 as its price", () => {
  const view = renderBadge({ ok: true, value: { ...baseResult, provider: "unknown-provider", cost: 0, priced: 0, unpriced: 1 } }, null);
  const text = textOf(view);
  assert.match(text, /turn\.tokens/);
  assert.doesNotMatch(text, /¥0\.00/);
});

test("an alias only renames the dock's current model", () => {
  const store = makeStorage({
    "dsh-turn-cost.prefs.v1": JSON.stringify({ turn: ["tokens", "cost", "speed", "cache", "quota"], dock: ["cost", "models", "tokens", "cache", "quota"], aliases: { "deepseek-flash": "我的模型" } }),
  });
  const client = loadClient(store);
  const view = renderDock({ ok: true, value: { ...baseResult, cost: 4.97, models: ["deepseek-flash"], lastModel: "deepseek-flash" } }, { client });
  const text = textOf(view);
  assert.ok(text.startsWith("我的模型 · "), text);
  assert.doesNotMatch(text, /"models":"deepseek-flash"/);
});

test("the 0.6.3 dock preference is migrated instead of being discarded", () => {
  const store = makeStorage({ "dsh-turn-cost.dock.v1": JSON.stringify(["cost", "quota"]) });
  const client = loadClient(store);
  const fields = fieldInputs(client);
  assert.equal(fields.dock.cost.props.checked, true);
  assert.equal(fields.dock.quota.props.checked, true);
  assert.equal(fields.dock.models.props.checked, false);
  assert.equal(fields.turn.tokens.props.checked, true);
  const migrated = JSON.parse(store.getItem("dsh-turn-cost.prefs.v1"));
  assert.deepEqual(migrated.dock, ["cost", "quota"]);
  assert.deepEqual(migrated.turn, ["tokens", "cost", "speed", "cache", "quota"]);
  assert.equal(store.getItem("dsh-turn-cost.dock.v1"), JSON.stringify(["cost", "quota"]));
});

test("the per-turn quota switch hides only the subscription-window reading", () => {
  const client = loadClient(makeStorage());
  const outcome = { ok: true, value: { ...baseResult, provider: "kimi-coding" } };
  let text = textOf(renderBadge(outcome, kimiQuota, client));
  assert.match(text, /turn\.quotaKimi/);
  assert.match(text, /turn\.tokens/);
  toggleField(client, "turn", "quota");
  text = textOf(renderBadge(outcome, kimiQuota, client));
  assert.doesNotMatch(text, /turn\.quotaKimi/);
  assert.match(text, /turn\.tokens/);
});

test("the dock keeps the 0.6.3 Kimi quota reading and its switch", () => {
  const client = loadClient(makeStorage());
  const outcome = { ok: true, value: { ...baseResult, cost: 1.25, models: ["example"], lastModel: "example", kimiRoute: "kimi-coding" } };
  const quota = {
    session: { providers: ["kimi-coding"] },
    routes: { "kimi-coding": { kind: "kimi-usages", ok: true, windows: [{ name: "7d", remaining: 80 }] } },
  };
  let text = textOf(renderDock(outcome, { client, quota }));
  assert.match(text, /dock\.quota/);
  assert.match(text, /"remaining":80/);
  toggleField(client, "dock", "quota");
  text = textOf(renderDock(outcome, { client, quota }));
  assert.doesNotMatch(text, /dock\.quota/);
});

test("real dock line renders the host figure for a priced session", () => {
  const view = renderDock({
    ok: true,
    value: { cost: 4.97, inputTokens: 578_756, outputTokens: 278_308, cacheReadTokens: 163_934_720, cacheWriteTokens: 0, cacheHitRate: 0.9964820146405514, models: ["deepseek-flash"], lastModel: "deepseek-flash" },
  });
  const text = textOf(view);
  assert.match(text, /^deepseek-flash · display\.amount /);
  assert.match(text, /"cost":"¥4\.97"/);
  assert.match(text, /"cache":"99\.6%"/);
});

test("real dock line never presents the official token counts as its own figure", () => {
  const projection = { uncachedInputTokens: 578_756, outputTokens: 278_308, cacheReadTokens: 163_934_720, cacheWriteTokens: 0 };
  const failed = renderDock({ ok: false, code: "gateway/definition-unavailable", message: "withdrawn" }, { projection });
  assert.match(textOf(failed), /display\.error/);
  assert.match(failed.props.children[0].props.title, /^dock\.failedTitle/);
  assert.match(failed.props.children[0].props.title, /gateway\/definition-unavailable/);

  const unpriced = renderDock({ ok: true, value: null }, { projection });
  assert.match(textOf(unpriced), /display\.unpriced/);
  assert.match(unpriced.props.children[0].props.title, /^dock\.unpricedTitle/);

  const pending = renderDock(null, { projection });
  assert.match(textOf(pending), /dock\.costLoading/);
});

test("dock controls update the current session, keep quota and persist the chosen fields", () => {
  const store = makeStorage();
  const client = loadClient(store);
  const priced = { ok: true, value: { ...baseResult, cost: 1.25, models: ["example"], lastModel: "example", kimiRoute: "kimi-coding" } };
  const quota = {
    session: { providers: ["kimi-coding"] },
    routes: { "kimi-coding": { kind: "kimi-usages", ok: true, windows: [{ name: "7d", remaining: 80 }] } },
  };
  settingsButton(client, "display.only").props.onClick();
  for (const current of [client, loadClient(store)]) {
    const view = renderDock(priced, { client: current, quota });
    assert.match(textOf(view), /display\.amount \{"cost":"¥1\.25"\}/);
    assert.doesNotMatch(textOf(view), /dock\.quota/);
  }
  const saved = JSON.parse(store.getItem("dsh-turn-cost.prefs.v1"));
  assert.deepEqual(saved.dock, ["cost"]);
  assert.equal(saved.turn.length, 5);

  toggleField(client, "dock", "tokens");
  assert.match(textOf(renderDock(priced, { client, quota })), /display\.usage/);
  toggleField(client, "dock", "cost");
  assert.doesNotMatch(textOf(renderDock(priced, { client, quota })), /¥|display\.amount|example|dock\.quota/);
  toggleField(client, "dock", "tokens");
  assert.equal(renderDock(priced, { client, quota }), null);
  toggleField(client, "dock", "quota");
  assert.match(textOf(renderDock(priced, { client, quota })), /dock\.quota/);
  settingsButton(client, "display.all").props.onClick();
  assert.match(textOf(renderDock(priced, { client })), /display\.amount \{"cost":"¥1\.25"\}/);
});

test("cost only preserves pending, unpriced and failure states even when storage is blocked", () => {
  const blocked = () => { throw Error("unavailable"); };
  const client = loadClient({ getItem: blocked, setItem: blocked });
  settingsButton(client, "display.only").props.onClick();
  const line = outcome => textOf(renderDock(outcome, { client, projection: baseResult }));
  assert.match(line(null), /display\.loading/);
  assert.match(line({ ok: false }), /display\.error/);
  assert.match(line({ ok: true, value: baseResult }), /display\.missing/);
  assert.match(line({ ok: true, value: { ...baseResult, priced: 1, unpriced: 0 } }), /¥0\.00/);
  assert.match(line({ ok: true, value: { ...baseResult, priced: 1, unpriced: 1 } }), /display\.missing/);
  assert.match(line({ ok: true, value: { ...baseResult, priced: 0, unpriced: 1 } }), /display\.missing/);
  assert.doesNotMatch(line({ ok: true, value: null }), /¥|tokens|cache/);
});

test("the dock derives the cache share from DSH's official projection buckets", () => {
  const client = loadClient(makeStorage());
  const view = renderDock(null, {
    client,
    projection: { uncachedInputTokens: 1000, cacheReadTokens: 3000, cacheWriteTokens: 0, outputTokens: 4000 },
  });
  // The projection names the uncached bucket `uncachedInputTokens`; reading
  // `inputTokens` instead would count the prompt as zero and print 100%.
  assert.match(textOf(view), /75%/);
  assert.doesNotMatch(textOf(view), /100%/);
});

test("the dock keeps model, cost, tokens and cache in order while loading", () => {
  const client = loadClient(makeStorage());
  const view = renderDock(null, {
    client,
    projection: { uncachedInputTokens: 1000, cacheReadTokens: 3000, cacheWriteTokens: 0, outputTokens: 4000 },
    modelSelection: { next: { provider: "probe-provider", model: "probe-model" } },
  });
  const text = textOf(view);
  assert.ok(text.includes("probe-model"), "the projected model is on the first frame");
  const iModel = text.indexOf("probe-model");
  const iCost = text.indexOf("dock.costLoading");
  const iTokens = text.indexOf("display.usage");
  const iCache = text.indexOf("display.hit");
  assert.ok(iModel >= 0 && iModel < iCost, `model before cost: ${text}`);
  assert.ok(iCost < iTokens, `cost before tokens: ${text}`);
  assert.ok(iTokens < iCache, `tokens before cache: ${text}`);
});

test("invalid saved fields fall back to all fields", () => {
  for (const raw of ["bad", "null", '["unknown"]']) {
    const client = loadClient({ getItem: () => raw });
    const fields = fieldInputs(client);
    for (const group of Object.values(fields)) {
      assert.ok(Object.values(group).every(input => input.props.checked));
    }
  }
});

test("the dock presets sit in the dock group after its five field switches", () => {
  const client = loadClient(makeStorage());
  const rows = findSettingsRows(client.settings({ t }));
  assert.equal(rows.length, 2);
  const dock = rows[1];
  const children = dock.props.children;
  const actions = children[children.length - 1];
  assert.equal(actions.props.className, "dsh-turn-cost-settings-actions");
  assert.equal(actions.props.children[0].props.children, "display.only");
  assert.equal(actions.props.children[1].props.children, "display.all");
  assert.equal(children.filter(child => child?.type === "label").length, 5);
});

/** Minimal DOM for the native detail panel (document.body + nodes + events). */
function fakeDocument() {
  function node(tagName) {
    return {
      tagName,
      className: "",
      style: {},
      attributes: {},
      children: [],
      parentNode: null,
      textContent: "",
      value: "",
      _listeners: {},
      setAttribute(name, value) { this.attributes[name] = String(value); },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      remove() {
        if (this.parentNode === null) return;
        this.parentNode.children = this.parentNode.children.filter(child => child !== this);
        this.parentNode = null;
      },
      contains(target) { return target === this || this.children.some(child => child.contains(target)); },
      addEventListener(type, fn) { (this._listeners[type] ??= []).push(fn); },
      removeEventListener(type, fn) { this._listeners[type] = (this._listeners[type] ?? []).filter(item => item !== fn); },
      dispatch(type, event = {}) { for (const fn of this._listeners[type] ?? []) fn(event); },
      getBoundingClientRect() { return { left: 100, top: 100, right: 300, bottom: 120 }; },
      offsetWidth: 300,
      offsetHeight: 120,
    };
  }
  const document = {
    body: node("body"),
    head: node("head"),
    createElement: node,
    addEventListener() {},
    removeEventListener() {},
  };
  return { document };
}

function domText(node) {
  return `${node.textContent ?? ""} | ${node.children.map(domText).join(" | ")}`;
}

function domFind(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children) {
    const found = domFind(child, predicate);
    if (found !== null) return found;
  }
  return null;
}

test("clicking the turn readout opens a detail panel on document.body and closes it again", () => {
  const dom = fakeDocument();
  const client = loadClient(makeStorage(), dom.document);
  const view = renderBadge({
    ok: true,
    value: { ...baseResult, provider: "deepseek-official", cost: 1.25, models: ["deepseek-flash"], unpriced: 2, decodeMs: 500, decodeTokens: 75 },
  }, null, client);
  const button = firstButton(view);
  button.props.ref.current = dom.document.createElement("button");
  button.props.onClick();
  assert.equal(dom.document.body.children.length, 1);
  const panel = dom.document.body.children[0];
  assert.equal(panel.className, "dtc-panel");
  assert.equal(panel.attributes.role, "dialog");
  assert.equal(panel.style.width, undefined, "the panel width must come from CSS max-content, not a fixed JS width");
  assert.match(source, /\.dtc-panel\{[^}]*width:max-content/);
  assert.match(source, /\.dtc-rows dd\{[^}]*overflow-wrap:anywhere/);
  assert.match(source, /\.dtc-rows dd\{[^}]*max-width:190px/, "long model lists must not push the panel to its 440px cap");
  assert.match(source, /\.dtc-rows-note\{[^}]*grid-column:1\/-1/);
  const text = domText(panel);
  assert.match(text, /panel\.turn\.title/);
  assert.match(text, /panel\.speed/);
  assert.match(text, /¥1\.25/);
  const list = domFind(panel, node => node.className === "dtc-rows");
  const note = domFind(panel, node => node.className === "dtc-rows-note");
  assert.ok(list && note, "the unpriced count must render as a full-width note");
  assert.equal(note.tagName, "div");
  assert.match(note.textContent, /panel\.unpriced/);
  assert.equal(list.children.includes(note), true);
  assert.equal(list.children.filter(child => child.tagName === "dt").length, 10);
  button.props.onClick();
  assert.equal(dom.document.body.children.length, 0);
});

test("the dock detail panel edits the local alias and restores the real model id", () => {
  const dom = fakeDocument();
  const store = makeStorage();
  const client = loadClient(store, dom.document);
  const outcome = { ok: true, value: { ...baseResult, cost: 1.25, models: ["deepseek-flash"], lastModel: "deepseek-flash" } };
  const view = renderDock(outcome, { client });
  const button = firstButton(view);
  button.props.ref.current = dom.document.createElement("button");
  button.props.onClick();
  const panel = dom.document.body.children[0];
  const input = domFind(panel, node => node.tagName === "input");
  assert.ok(input, "the dock panel must have the alias input");
  assert.equal(input.value, "deepseek-flash");
  input.value = "我的模型";
  input.dispatch("input");
  assert.equal(JSON.parse(store.getItem("dsh-turn-cost.prefs.v1")).aliases["deepseek-flash"], "我的模型");
  assert.match(textOf(renderDock(outcome, { client })), /我的模型/);
  const restore = domFind(panel, node => node.tagName === "button");
  assert.ok(restore, "the dock panel must have the restore-default button");
  restore.dispatch("click");
  const saved = JSON.parse(store.getItem("dsh-turn-cost.prefs.v1"));
  assert.equal("deepseek-flash" in saved.aliases, false);
  assert.equal(input.value, "deepseek-flash");
});

test("the dock detail panel shows the provider above the current model", () => {
  const dom = fakeDocument();
  const client = loadClient(makeStorage(), dom.document);
  const outcome = { ok: true, value: { ...baseResult, cost: 1.25, models: ["deepseek-flash"], lastModel: "deepseek-flash", lastProvider: "custom-provider" } };
  const view = renderDock(outcome, { client });
  const button = firstButton(view);
  button.props.ref.current = dom.document.createElement("button");
  button.props.onClick();
  const text = domText(dom.document.body.children[0]);
  assert.match(text, /panel\.provider/);
  assert.match(text, /custom-provider/);
  assert.ok(text.indexOf("panel.provider") < text.indexOf("panel.modelsNow"));
});

test("the dock details never pair a selected model with the last call's provider", () => {
  for (const next of [{ model: "B", provider: "new-route" }, { model: "A", provider: "new-route" }, { model: "B" }]) {
    const dom = fakeDocument();
    const client = loadClient(makeStorage(), dom.document);
    const outcome = { ok: true, value: { ...baseResult, models: ["A"], lastModel: "A", lastProvider: "old-route" } };
    const button = firstButton(renderDock(outcome, { client, modelSelection: { next } }));
    button.props.ref.current = dom.document.createElement("button");
    button.props.onClick();
    const text = domText(dom.document.body.children[0]);
    assert.doesNotMatch(text, /old-route/);
    assert.match(text, new RegExp(`panel\\.modelsNow[ |]+${next.model}`));
    if (next.provider) assert.match(text, /panel\.provider[ |]+new-route/);
    else assert.doesNotMatch(text, /panel\.provider/);
  }
});

test("the turn detail panel follows scrolling, hides off screen and cleans up on close", () => {
  const dom = fakeDocument();
  const client = loadClient(makeStorage(), dom.document);
  const view = renderBadge({
    ok: true,
    value: { ...baseResult, provider: "deepseek-official", cost: 1.25, models: ["deepseek-flash"] },
  }, null, client);
  const button = firstButton(view);
  const anchor = dom.document.createElement("button");
  let rect = { left: 100, top: 100, right: 300, bottom: 120 };
  anchor.getBoundingClientRect = () => rect;
  button.props.ref.current = anchor;
  button.props.onClick();

  const panel = dom.document.body.children[0];
  assert.equal(panel.style.visibility, "visible", "the panel is measured before it is shown");
  assert.equal(panel.style.left, "100px");
  const firstTop = panel.style.top;

  // Scrolling keeps the panel next to its readout instead of scrolling away.
  rect = { left: 100, top: 300, right: 300, bottom: 320 };
  client.fireWindow("scroll");
  assert.equal(panel.style.visibility, "visible");
  assert.notEqual(panel.style.top, firstTop, "the panel must follow the anchor while scrolling");

  // Once the readout leaves the viewport the panel hides instead of floating.
  rect = { left: 100, top: -400, right: 300, bottom: -380 };
  client.fireWindow("scroll");
  assert.equal(panel.style.visibility, "hidden");

  // A resize repositions it exactly like a scroll does once the anchor is back.
  rect = { left: 100, top: 100, right: 300, bottom: 120 };
  client.fireWindow("resize");
  assert.equal(panel.style.visibility, "visible");

  // Closing drops the listeners and the panel itself.
  assert.equal((client.windowListeners.get("scroll") ?? new Set()).size, 1);
  assert.equal((client.windowListeners.get("resize") ?? new Set()).size, 1);
  button.props.onClick();
  assert.equal(dom.document.body.children.length, 0);
  assert.equal((client.windowListeners.get("scroll") ?? new Set()).size, 0);
  assert.equal((client.windowListeners.get("resize") ?? new Set()).size, 0);
});

test("a slow per-turn read shows a calculating pill instead of nothing", () => {
  const client = loadClient(makeStorage());
  const props = {
    messageId: "redacted-message",
    sessionId: "redacted-session",
    t,
    queryCost: () => new Promise(() => {}),
    queryQuota: () => assert.fail("no quota while the cost query is pending"),
  };
  // Pending, but not long enough to announce: a live turn never flashes a pill.
  client.react.states = [null, null, false, false];
  assert.equal(client.badge(props), null);
  // Pending past the delay: a muted, non-clickable label explains the wait.
  client.react.states = [null, null, false, true];
  const placeholder = client.badge(props);
  assert.ok(placeholder, "a long pending read must render a placeholder");
  const pill = placeholder.props.children;
  assert.equal(pill.type, "span", "the placeholder must not look like a button");
  assert.equal(pill.props.className, "dtc-pill dtc-pill--pending");
  assert.match(textOf(placeholder), /turn\.pending/);
  assert.match(source, /\.dtc-pill--pending\{[^}]*cursor:default/);
});

test("a turn the host cannot place yet is retried instead of staying blank", async () => {
  const client = loadClient(makeStorage());
  let calls = 0;
  const props = {
    messageId: "new-message",
    sessionId: "new-session",
    t,
    // The first answer is null (the closing message is not in the log yet).
    queryCost: async () => {
      calls += 1;
      return { ok: true, value: null };
    },
    queryQuota: () => assert.fail("no quota during retries"),
  };
  client.react.states = [null, null, false, false, 0];
  assert.equal(client.badge(props), null, "the first render shows nothing yet");
  client.flushEffects();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(client.timers.size, 2, "one placeholder timer plus the 300 ms retry");
  assert.ok(
    [...client.timers.values()].some((timer) => timer.delay === 300),
    "the retry must use the first backoff step",
  );
  client.react.stateCalls.length = 0;
  client.runTimers(300);
  assert.deepEqual(client.react.stateCalls, [1], "the retry bumps the attempt so the effect re-queries");
});

test("a turn that never resolves stops pretending after the last retry", () => {
  const client = loadClient(makeStorage());
  const answeredNull = { ok: true, value: null };
  const props = {
    messageId: "gone-message",
    sessionId: "gone-session",
    t,
    queryCost: async () => answeredNull,
    queryQuota: async () => ({ ok: false }),
  };
  // Attempt 1 of 3: still retrying, so the placeholder is honest.
  client.react.states = [answeredNull, null, false, true, 1];
  assert.match(textOf(client.badge(props)), /turn\.pending/);
  // All three attempts used: hide instead of claiming progress forever.
  client.react.states = [answeredNull, null, false, true, 3];
  assert.equal(client.badge(props), null);
  assert.match(source, /TURN_RETRY_DELAYS = \[300, 900, 2000\]/);
});

function findButtonByText(node, label) {
  if (node === null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByText(child, label);
      if (found !== null) return found;
    }
    return null;
  }
  if (node.type === "button" && node.props?.children === label) return node;
  return findButtonByText(node.props?.children, label);
}

function renderRateEditor(client, rows, writes) {
  // The harness renders function components inline, so the settings block
  // mounts the real editor; its five state slots are seeded here.
  client.react.states = [rows, [], null, false, null, false, null, null, null];
  return client.settings({
    t,
    readEffective: async () => ({ ok: true, value: { builtin: [], custom: [] } }),
    writeRates: async (rates) => { writes.push(rates); return { ok: true, value: { ok: true } }; },
    readModels: async () => ({ ok: true, value: { models: [] } }),
  });
}

test("the price editor saves a CNY-only flat and tiered payload", async () => {
  const client = loadClient(makeStorage());
  const writes = [];
  const rows = [
    { id: "flat-model", mode: "flat", input: "2", cacheRead: "0.5", output: "8", peak: { input: "", cacheRead: "", output: "" }, offPeak: { input: "", cacheRead: "", output: "" } },
    { id: "tier-model", mode: "tiered", input: "", cacheRead: "", output: "", peak: { input: "2", cacheRead: "0.04", output: "8" }, offPeak: { input: "1", cacheRead: "0.02", output: "4" } },
  ];
  const tree = renderRateEditor(client, rows, writes);
  const save = findButtonByText(tree, "rates.save");
  assert.ok(save);
  save.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writes.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(writes[0])), {
    version: 1,
    currency: "CNY",
    models: {
      "flat-model": { input: 2, cacheRead: 0.5, output: 8, currency: "CNY" },
      "tier-model": { peak: { input: 2, cacheRead: 0.04, output: 8 }, offPeak: { input: 1, cacheRead: 0.02, output: 4 }, currency: "CNY" },
    },
  });
});

test("the editor blocks writes and row creation on failed reads and offers a retry", async () => {
  for (const reply of [{ ok: false, code: "offline" }, { ok: true, value: { error: "invalid file" } },
    { ok: true, value: null }, { ok: true, value: { custom: [] } }]) {
    const client = loadClient(makeStorage());
    const props = { t, readEffective: async () => reply, writeRates: () => assert.fail("unexpected save") };
    const render = (rows, status) => {
      client.react.states = [rows, [], status, false, null, false, null, 0];
      return client.settings(props);
    };
    const pending = render(null, null);
    assert.equal(findButtonByText(pending, "rates.add").props.disabled, true);
    client.flushEffects();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(client.react.stateCalls[0], null, "never publish a writable empty table");
    const error = client.react.stateCalls.find((v) => v?.kind === "error");
    assert.match(error.text, /rates\.loadFailed/);
    const failed = render(null, error);
    client.react.stateCalls.length = 0;
    for (const label of ["rates.add", "rates.addTiered", "rates.pick", "rates.save"]) {
      const button = findButtonByText(failed, label);
      assert.equal(button.props.disabled, true);
      button.props.onClick();
    }
    assert.deepEqual(client.react.stateCalls, []);
    findButtonByText(failed, "rates.retry").props.onClick();
    assert.ok(client.react.stateCalls.includes(1));
  }
});

test("duplicate trimmed ids are rejected across price modes; scoped ids and case stay distinct", () => {
  const client = loadClient(makeStorage());
  const writes = [];
  const flat = { mode: "flat", id: "model", input: "1" };
  const tiered = { mode: "tiered", id: " model ", peak: { output: "4" }, offPeak: { output: "2" } };
  findButtonByText(renderRateEditor(client, [flat, tiered], writes), "rates.save").props.onClick();
  assert.equal(writes.length, 0);
  assert.match(JSON.stringify(client.react.stateCalls), /rates\.duplicate.*model/);
  const rows = [flat, { ...tiered, id: "provider/model" }, { ...flat, id: "Model" }];
  findButtonByText(renderRateEditor(client, rows, writes), "rates.save").props.onClick();
  assert.deepEqual(Object.keys(writes[0].models), ["model", "provider/model", "Model"]);
});

test("cache-write-only prices survive loading, renaming and saving, even at zero", async () => {
  const client = loadClient(makeStorage());
  const custom = [
    { id: "A", entry: { cacheWrite: 6 } },
    { id: "B", entry: { peak: { cacheWrite: 0 }, offPeak: { cacheWrite: 2 } } },
  ];
  const writes = [];
  const props = {
    t, readEffective: async () => ({ ok: true, value: { custom, revision: "r1" } }),
    writeRates: async (rates, revision, sourceIds) => {
      writes.push({ rates, revision, sourceIds });
      return { ok: true, value: { ok: true, revision: "r2" } };
    },
  };
  const refs = [{ current: null }, { current: 0 }, { current: false }];
  let index = 0;
  client.react.useRef = () => refs[index++];
  client.react.states = [null, [], null, false, null, false, null, null, null];
  client.settings(props);
  client.flushEffects();
  await new Promise((resolve) => setImmediate(resolve));
  const rows = client.react.stateCalls.find((v) => Array.isArray(v) && v.length === 2);
  index = 0;
  client.react.states = [[{ ...rows[0], id: "new" }, rows[1]], [], null, false, null, false, null, null, null];
  findButtonByText(client.settings(props), "rates.save").props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [{
    rates: { version: 1, currency: "CNY", models: { new: { ...custom[0].entry, currency: "CNY" }, B: { ...custom[1].entry, currency: "CNY" } } },
    revision: "r1", sourceIds: { new: "A", B: "B" },
  }]);
  assert.equal(refs[0].current, "r2");
});

test("the price editor blocks a tiered row whose off-peak bucket is empty", () => {
  const client = loadClient(makeStorage());
  const writes = [];
  const rows = [
    { id: "tier-model", mode: "tiered", input: "", cacheRead: "", output: "", peak: { input: "2", cacheRead: "", output: "" }, offPeak: { input: "", cacheRead: "", output: "" } },
  ];
  const tree = renderRateEditor(client, rows, writes);
  client.react.stateCalls = [];
  findButtonByText(tree, "rates.save").props.onClick();
  assert.equal(writes.length, 0);
  assert.match(JSON.stringify(client.react.stateCalls), /rates\.needBothTiers/);
});

test("reading the session models says so at once and disables the buttons", async () => {
  const client = loadClient(makeStorage());
  // The dock owns the "last session" the price editor borrows.
  renderDock(null, { client });
  let answer;
  const pending = new Promise((resolve) => { answer = resolve; });
  client.react.states = [[], [], null, false, null, false, null, null, null];
  client.react.stateCalls = [];
  const tree = client.settings({
    t,
    readEffective: async () => ({ ok: true, value: { builtin: [], custom: [] } }),
    writeRates: async () => ({ ok: true, value: { ok: true } }),
    readModels: () => pending,
  });

  const pick = findButtonByText(tree, "rates.pick");
  pick.props.onClick();

  assert.equal(client.react.stateCalls[0], true, "the picker is marked busy first");
  assert.equal(client.react.stateCalls[1].kind, "info");
  assert.equal(client.react.stateCalls[1].text, "rates.picking", "the click must announce the read at once");

  answer({ ok: true, value: { models: [{ model: "picked-model", provider: "p", count: 3 }] } });
  await new Promise((resolve) => setImmediate(resolve));

  const seen = client.react.stateCalls.find(Array.isArray);
  assert.equal(seen[0].id, "picked-model");
  assert.equal(client.react.stateCalls.filter((value) => value === false).length, 1, "the busy flag is released");
});

test("a failed dock read retries by itself and recovers on a later success", async () => {
  const client = loadClient(makeStorage());
  const failed = { ok: false, code: "transport", message: "host reloading" };
  const succeeded = { ok: true, value: { ...baseResult, cost: 1.25, models: ["m"], lastModel: "m" } };
  let calls = 0;
  renderDock(null, {
    client,
    querySessionTotals: async () => {
      calls += 1;
      return calls === 1 ? failed : succeeded;
    },
  });
  client.flushEffects();
  assert.equal(client.runTimers(0), 1, "the first read goes out immediately");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(client.react.stateCalls.at(-1), failed);
  assert.ok(
    [...client.timers.values()].some((timer) => timer.delay === 1000),
    "a failed read schedules the first bounded retry",
  );

  client.runTimers(1000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.equal(client.react.stateCalls.at(-1), succeeded, "the retry's success replaces the failed outcome");
  assert.equal(
    [...client.timers.values()].some((timer) => timer.delay === 3000),
    false,
    "no further retry is armed after a success",
  );
});

test("the dock stops after three retries and the failure stays clickable", async () => {
  const client = loadClient(makeStorage());
  const failed = { ok: false, code: "transport", message: "gone" };
  let calls = 0;
  renderDock(null, { client, querySessionTotals: async () => { calls += 1; return failed; } });
  client.flushEffects();
  client.runTimers(0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  for (const delay of [1000, 3000, 8000]) {
    assert.equal(client.runTimers(delay), 1, `retry after ${delay} ms`);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(calls, 4, "the initial read plus three retries");
  assert.equal(client.timers.size, 0, "no retry is left armed after the last failure");

  const failedView = renderDock(failed, {
    client,
    projection: { uncachedInputTokens: 1000, cacheReadTokens: 3000, cacheWriteTokens: 0, outputTokens: 4000 },
  });
  const button = firstButton(failedView);
  assert.ok(button, "the failed readout is still a button, not a dead span");
  assert.match(button.props.className, /dtc-pill/);
  assert.match(button.props.title, /^dock\.failedTitle/);
  client.react.stateCalls.length = 0;
  button.props.onClick();
  assert.deepEqual(client.react.stateCalls, [1], "a click bumps the retry tick");
  assert.match(source, /\[sessionId, stamp, querySessionTotals, pricing, retryTick\]/, "the tick must re-run the read effect");
});

test("a rejected dock request is reported as a failure and retried", async () => {
  const client = loadClient(makeStorage());
  let calls = 0;
  renderDock(null, {
    client,
    querySessionTotals: async () => {
      calls += 1;
      throw new Error("connection dropped");
    },
  });
  client.flushEffects();
  client.runTimers(0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  const outcome = client.react.stateCalls.at(-1);
  assert.equal(outcome.ok, false, "a rejection must surface as a failure outcome, not stay pending forever");
  assert.match(String(outcome.message), /connection dropped/);
  assert.ok([...client.timers.values()].some((timer) => timer.delay === 1000), "a rejection schedules the retry too");
});

function findNodeByClass(node, className) {
  if (node === null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNodeByClass(child, className);
      if (found !== null) return found;
    }
    return null;
  }
  if (node.props?.className === className) return node;
  return findNodeByClass(node.props?.children, className);
}

test("the seen-model chips merge the same model name from several providers", async () => {
  const client = loadClient(makeStorage());
  renderDock(null, { client }); // the dock owns the session the editor borrows
  client.react.states = [[], [], null, false, null, false, null, null, null];
  client.react.stateCalls = [];
  const tree = client.settings({
    t,
    readEffective: async () => ({ ok: true, value: { builtin: [], custom: [] } }),
    writeRates: async () => ({ ok: true, value: { ok: true } }),
    readModels: async () => ({ ok: true, value: { models: [
      { model: "deepseek-flash", provider: "deepseek-account", count: 129 },
      { model: "deepseek-flash", provider: "qwenwork", count: 19 },
      { model: "deepseek-v4.1-flash-1214", provider: "custom-maas-api-antdigital", count: 417 },
      { model: "deepseek-v4.1-flash-1214", provider: "tokenrhythm", count: 13 },
      { model: "SCNet-Max", provider: "scnet", count: 476 },
    ] } }),
  });
  findButtonByText(tree, "rates.pick").props.onClick();
  await new Promise((resolve) => setImmediate(resolve));

  const seen = client.react.stateCalls.find(Array.isArray);
  assert.deepEqual(
    Array.from(seen, (item) => item.id).sort(),
    ["SCNet-Max", "deepseek-flash", "deepseek-v4.1-flash-1214"],
    "one chip per model name, not one per provider",
  );
  const flash = seen.find((item) => item.id === "deepseek-flash");
  assert.equal(flash.count, 148, "the counts from both providers add up");
  assert.deepEqual(Array.from(flash.providers).sort(), ["deepseek-account", "qwenwork"]);
  assert.equal(new Set(seen.map((item) => item.id)).size, seen.length, "no duplicate keys left");
});

test("every rate editor child carries a unique key so a new row cannot shift the rest", () => {
  const client = loadClient(makeStorage());
  const seen = [
    { id: "deepseek-flash", provider: "deepseek-account", count: 129, providers: ["deepseek-account", "qwenwork"] },
    { id: "GLM-5.3-Flash", provider: "scnet", count: 53, providers: ["scnet"] },
  ];
  client.react.states = [[], [], null, false, seen, false, null, null, null];
  const tree = client.settings({
    t,
    readEffective: async () => ({ ok: true, value: { builtin: [], custom: [] } }),
    writeRates: async () => ({ ok: true, value: { ok: true } }),
    readModels: async () => ({ ok: true, value: { models: [] } }),
  });
  const root = findNodeByClass(tree, "dtc-settings");
  assert.ok(root, "the editor root must be rendered");
  const children = root.props.children.filter((child) => child !== null && child !== undefined);
  const keys = children.map((child) => child.key);
  assert.ok(keys.every((key) => typeof key === "string" && key.length > 0), `every child needs a key: ${JSON.stringify(keys)}`);
  assert.equal(new Set(keys).size, keys.length, "the keys must be unique");
  const chips = findNodeByClass(tree, "dtc-chips");
  assert.deepEqual(chips.props.children.map((chip) => chip.key), ["deepseek-flash", "GLM-5.3-Flash"]);
});

test("the save button is quiet until something is edited, then green until saved", async () => {
  const client = loadClient(makeStorage());
  const writes = [];
  const props = {
    t,
    readEffective: async () => ({ ok: true, value: { builtin: [], custom: [{ id: "m", entry: { input: 1 } }], revision: "r1" } }),
    writeRates: async (rates) => { writes.push(rates); return { ok: true, value: { ok: true } }; },
    readModels: async () => ({ ok: true, value: { models: [] } }),
  };
  client.react.states = [null, [], null, false, null, false, null, null, null];
  client.react.stateCalls = [];
  client.settings(props);
  client.flushEffects();
  await new Promise((resolve) => setImmediate(resolve));
  const loadedRows = client.react.stateCalls.find((value) => Array.isArray(value) && value.length > 0);
  // The editor records the fx-table draft and the rows draft; the rows draft is the last one.
  const savedDraft = client.react.stateCalls.filter((value) => typeof value === "string").at(-1);
  assert.ok(loadedRows !== undefined && typeof savedDraft === "string", "loading records the baseline draft");

  // Loaded, untouched: idle (gray) class, no green.
  client.react.states = [loadedRows, [], null, false, null, false, savedDraft, null, null];
  let save = findButtonByText(client.settings(props), "rates.save");
  assert.match(save.props.className, /dtc-btn--idle/);
  assert.doesNotMatch(save.props.className, /dtc-btn--primary/);

  // Edited one value, not saved: turns green right away.
  const editedRows = loadedRows.map((row) => ({ ...row, input: "2" }));
  client.react.states = [editedRows, [], null, false, null, false, savedDraft, null, null];
  save = findButtonByText(client.settings(props), "rates.save");
  assert.match(save.props.className, /dtc-btn--primary/, "an unsaved edit highlights the save button");

  // Save succeeds: the new draft becomes the baseline and the button goes gray again.
  client.react.stateCalls.length = 0;
  save.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writes.length, 1);
  const newDraft = client.react.stateCalls.filter((value) => typeof value === "string" && value !== savedDraft).at(-1);
  assert.ok(newDraft !== undefined, "a successful save stores the new baseline");
  client.react.states = [editedRows, [], null, false, null, false, newDraft, null, null];
  save = findButtonByText(client.settings(props), "rates.save");
  assert.match(save.props.className, /dtc-btn--idle/, "after saving the button is quiet again");
  assert.doesNotMatch(save.props.className, /dtc-btn--primary/);
});

test("the model picker reuses the names the dock's sessionTotals reply already carried", async () => {
  const client = loadClient(makeStorage());
  const totals = { ok: true, value: { ...baseResult, cost: 1.25, models: ["deepseek-flash", "GLM-5.3-Flash"], lastModel: "deepseek-flash" } };
  renderDock(totals, { client });
  client.flushEffects();
  client.runTimers(0);
  await new Promise((resolve) => setImmediate(resolve));

  let calls = 0;
  client.react.states = [[], [], null, false, null, false, null, null, null];
  client.react.stateCalls = [];
  const tree = client.settings({
    t,
    readEffective: async () => ({ ok: true, value: { builtin: [], custom: [] } }),
    writeRates: async () => ({ ok: true, value: { ok: true } }),
    readModels: async () => { calls += 1; return { ok: true, value: { models: [] } }; },
  });
  findButtonByText(tree, "rates.pick").props.onClick();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(calls, 0, "no modelsSeen RPC when the dock already reported the model names");
  assert.equal(client.react.stateCalls.includes(true), false, "no loading state is shown for the instant list");
  const seen = client.react.stateCalls.find(Array.isArray);
  assert.deepEqual(Array.from(seen, (item) => item.id), ["deepseek-flash", "GLM-5.3-Flash"]);
});

test("the turn builds details only on click and unmount removes its panel", () => {
  const { document } = fakeDocument();
  const client = loadClient(makeStorage(), document);
  const translations = [];
  client.react.states = [{ ok: true, value: { ...baseResult, cost: 2 } }, null, false, false, 0];
  const button = firstButton(client.badge({
    sessionId: "s", messageId: "m", queryCost: () => new Promise(() => {}),
    t(key, values) { translations.push(key); return t(key, values); },
  }));
  const cleanups = client.flushEffects();
  assert.equal(translations.some((key) => key.startsWith("panel.")), false);
  button.props.ref.current = document.createElement("button");
  button.props.onClick();
  assert.ok(translations.includes("panel.total"));
  for (const cleanup of cleanups) cleanup();
  assert.equal(document.body.children.length, 0);
  assert.equal(client.windowListeners.get("scroll").size, 0);
});

test("a near-perfect cache hit rate never claims all input tokens were cached", () => {
  for (const render of [renderBadge, renderDock]) {
    const view = (rate) => textOf(render({ ok: true, value: { ...baseResult, cacheHitRate: rate } }));
    assert.match(view(0.99999), />99\.9%/);
    assert.match(view(1), /100%/);
  }
});

test("two rapid switches preserve each other even before the settings rerender", () => {
  const client = loadClient(makeStorage());
  const { cost, speed } = fieldInputs(client).turn;
  cost.props.onChange();
  speed.props.onChange();
  const current = fieldInputs(client).turn;
  assert.equal(current.cost.props.checked, false);
  assert.equal(current.speed.props.checked, false);
});

test("a rejected turn query cannot poison its cache or leave a timer after unmount", async () => {
  const client = loadClient(makeStorage());
  let calls = 0;
  const mount = () => {
    client.react.states = [null, null, false, false, 0];
    client.badge({
      sessionId: "s", messageId: "m", t,
      async queryCost() {
        if (++calls === 1) throw new Error("disconnected");
        return { ok: true, value: baseResult };
      },
    });
    return client.flushEffects();
  };
  const cleanups = mount();
  await new Promise(setImmediate);
  assert.equal(client.react.stateCalls.at(-1).ok, false);
  for (const cleanup of cleanups) cleanup();
  assert.equal(client.timers.size, 0);
  mount();
  await new Promise(setImmediate);
  assert.equal(calls, 2);
  assert.equal(client.react.stateCalls.at(-1).value, baseResult);
});

test("identical dock requests share one RPC, a bucket correction with the same total starts another", async () => {
  const requests = [];
  const client = loadClient(makeStorage(), undefined, (path, method, { args }) => {
    assert.equal(path, "/api");
    assert.equal(method, "turnCost/sessionTotals");
    assert.deepEqual(Object.keys(args.request), ["sessionId"]);
    return new Promise((resolve) => requests.push(resolve));
  });
  const { querySessionTotals } = client.inject("turn-cost-dock");
  const mount = (input, read) => {
    renderDock(null, { client, querySessionTotals, projection: { uncachedInputTokens: input, cacheReadTokens: read } });
    const cleanups = client.flushEffects();
    client.runTimers(0);
    return () => cleanups.forEach((fn) => fn());
  };
  const first = mount(60, 40);
  const second = mount(60, 40);
  assert.equal(requests.length, 1);
  first();
  second();
  mount(40, 60);
  assert.equal(requests.length, 2);
  requests[1]({ ok: true, value: { cost: 1 } });
  await new Promise(setImmediate);
  requests[0]({ ok: true, value: { cost: 2 } });
  await new Promise(setImmediate);
  assert.deepEqual(client.react.stateCalls.map((r) => r.value.cost), [1]);
  mount(40, 60);
  assert.equal(requests.length, 3, "completed totals must not pin a live session");
  requests[2]({ ok: true, value: null });
});

test("the model picker ignores stale answers after switching conversations and only sends one request", async () => {
  const client = loadClient(makeStorage());
  renderDock(null, { client });
  const requests = [];
  client.react.states = [[], [], null, false, null, false, null];
  const settings = client.settings({ t, readModels: () => new Promise((resolve) => requests.push(resolve)) });
  const click = findButtonByText(settings, "rates.pick").props.onClick;
  const work = click();
  click();
  assert.equal(requests.length, 1);
  client.react.states = [null, null, false, 0];
  client.dock({ sessionId: "different", t });
  requests[0]({ ok: true, value: { models: [{ model: "obsolete" }] } });
  await work;
  assert.equal(client.react.stateCalls.some(Array.isArray), false);
  assert.ok(client.react.stateCalls.includes(false), "picker must unlock for the new session");
});

test("an active save excludes another click, then a rejected save unlocks the editor", async () => {
  const client = loadClient(makeStorage());
  const rows = [{ id: "A", mode: "flat", input: "1" }];
  const requests = [];
  client.react.states = [rows, [], null, false, null, false, null];
  const tree = client.settings({ t, writeRates: () => new Promise((resolve, reject) => requests.push({ resolve, reject })) });
  const click = findButtonByText(tree, "rates.save").props.onClick;
  const work = click();
  click();
  assert.equal(requests.length, 1);
  requests[0].reject(new Error("offline"));
  await work;
  assert.ok(client.react.stateCalls.some((value) => value?.kind === "error"));
  const retry = click();
  assert.equal(requests.length, 2);
  requests[1].resolve({ ok: true, value: { ok: true, revision: "recovered" } });
  await retry;
  assert.match(client.react.stateCalls.at(-1).text, /rates\.saved/);
});

test("a pending turn cannot publish a pre-save price or remove the replacement read", async () => {
  const client = loadClient(makeStorage());
  const requests = [];
  const mount = () => {
    client.react.states = [null, null, false, false, 0];
    client.badge({ sessionId: "s", messageId: "m", t, queryCost: () => new Promise((resolve) => requests.push(resolve)) });
    client.flushEffects();
  };
  mount();
  const editor = renderRateEditor(client, [{ id: "A", mode: "flat", input: "2" }], []);
  await findButtonByText(editor, "rates.save").props.onClick();
  client.react.stateCalls.length = 0;
  mount();
  assert.equal(requests.length, 2);
  requests[1]({ ok: true, value: { cost: 2 } });
  await new Promise(setImmediate);
  requests[0]({ ok: true, value: { cost: 1 } });
  await new Promise(setImmediate);
  assert.deepEqual(client.react.stateCalls.filter((v) => v?.ok).map((v) => v.value.cost), [2]);
  mount();
  assert.equal(requests.length, 2);
});

test("editing a tier preserves the other prices, including the hidden cache-write field", async () => {
  const client = loadClient(makeStorage());
  const writes = [];
  const rows = [{ key: "r1", id: "A", mode: "tiered", peak: { input: "1", cacheWrite: 3 }, offPeak: { input: "2" } }];
  const grid = findNodeByClass(renderRateEditor(client, rows, writes), "dtc-tiered");
  const inputs = grid.props.children[1].props.children;
  inputs[4].props.onChange({ target: { value: "4" } });
  const edit = client.react.stateCalls.find((value) => typeof value === "function");
  const updated = edit(rows);
  assert.equal(updated[0].key, "r1");
  assert.equal(updated[0].offPeak, rows[0].offPeak);
  assert.equal(rows[0].peak.output, undefined, "do not modify the original row");
  await findButtonByText(renderRateEditor(client, updated, writes), "rates.save").props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(writes[0].models.A)), {
    peak: { input: 1, cacheWrite: 3, output: 4 }, offPeak: { input: 2 }, currency: "CNY",
  });
});
