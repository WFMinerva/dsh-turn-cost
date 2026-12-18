/**
 * dsh-turn-cost host plugin.
 *
 * A Typert Remote service (`turnCost`) answering the per-turn cost
 * (`turnCost/query`), whole-session totals (`turnCost/sessionTotals`) and
 * subscription-window quota (`turnCost/quota`) from provider-reported usage
 * in the durable session logs merged with the live in-memory session events.
 * Pricing uses the built-in official DeepSeek CNY card, optionally overlaid
 * with a custom rate table (`ratesPath` config — JSON, never committed, see
 * README).
 *
 * Subscription quota (Kimi / Aliyun Token Plan) is read from the official
 * local services: the Kimi Code loopback OAuth server (`127.0.0.1:58627`)
 * and the Model Studio CLI (`bl`). When the Kimi loopback server is not
 * running on the default port, this plugin starts it itself (and shuts down
 * only the instance it started); the Aliyun `bl` command defaults to the
 * pinned private copy under `~/.dsh/turn-cost-tools` so a directly-launched
 * DSH (without the launcher script) can still read quota.
 * The web GUI reaches the service through the standard `/api` Remote
 * gateway (SRC discovery — no generated typert manifest).
 */
import { existsSync, readFileSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { Service } from "@deepseek-ai/cordis";
import { dshHomePath } from "@deepseek-ai/dsh-home-paths";
import z from "@deepseek-ai/schemastery";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { builtinQuotaRoutes, builtinRates, costOfSession, costOfTurn, findSessionFile, foldEvents, foldSessionEvents, isValidSessionId, mergeQuotaRoutes, mergeRates, messageTurnsOf, readSessionSamples, sessionLogSignature } from "./fold.js";
import { normalizeAliyunBl, normalizeKimiLocalUsage } from "./quota.js";

const execFileAsync = promisify(execFile);

/**
 * The complete event log of an in-memory `Session`, through the only official
 * accessor that exposes it (`snapshotEvents()`). A missing session, or any
 * shape without that method, yields an empty log: `Session` keeps its events in
 * a private `log` field and has no `events` property, so reading one by name
 * would silently produce nothing.
 */
function liveSnapshotEvents(session) {
  try {
    const events = session?.snapshotEvents?.();
    return Array.isArray(events) ? events : [];
  } catch {
    return [];
  }
}

/**
 * Whether one stream chunk carries a token the official statistic counts as
 * the first: non-empty text/reasoning, or a tool-call delta announcing a
 * name or arguments. Mirrors `isTokenDelta` in `@deepseek-ai/dsh-llm`.
 */
function isTokenDeltaChunk(chunk) {
  if (chunk === null || typeof chunk !== "object") return false;
  switch (chunk.type) {
    case "text-delta":
    case "reasoning-delta":
      return chunk.text !== "";
    case "tool-call-delta":
      return chunk.argumentsDelta !== "" || chunk.name !== undefined;
    default:
      return false;
  }
}

/** First non-empty member time of one packed delta run (official `firstRunMemberTime`). */
function firstPackedMemberTime(fragments, run) {
  if (!Array.isArray(fragments) || typeof run.time0 !== "number") return null;
  const dt = Array.isArray(run.dt) ? run.dt : [];
  let time = run.time0;
  for (let index = 0; index < fragments.length; index += 1) {
    if (index > 0) time += typeof dt[index - 1] === "number" ? dt[index - 1] : 0;
    if (fragments[index] !== "") return time;
  }
  return null;
}

/** First token time of one packed run (official `runFirstTokenTime`). */
function firstPackedRunTime(run) {
  if (run === null || typeof run !== "object") return null;
  if (run.type === "tool-call-chunks") {
    if (run.name !== undefined && typeof run.time0 === "number") return run.time0;
    return firstPackedMemberTime(run.args, run);
  }
  return firstPackedMemberTime(run.texts, run);
}

/** Time of the first token in one compact assistant stream, or null. */
function assistantStreamFirstTokenTime(stream) {
  if (!Array.isArray(stream)) return null;
  for (const record of stream) {
    if (record === null || typeof record !== "object") continue;
    if (record.type === "chunk") {
      if (isTokenDeltaChunk(record.chunk) && typeof record.time === "number") return record.time;
      continue;
    }
    const time = firstPackedRunTime(record);
    if (time !== null) return time;
  }
  return null;
}

/**
 * Per-turn decode totals folded with the shipped `sessionStats` rules: a step
 * opens at `step/start`, its first token (from the stream on `assistant/attempt`
 * or embedded in `assistant/message`) starts the decode span, and
 * `assistant/message` closes it. Decode time is `message time - first token`;
 * decode tokens are the provider-reported `usage.outputTokens` of that message.
 * Steps that never assembled a message contribute nothing, exactly like the
 * official fold.
 *
 * @param events - the session's event log.
 * @returns a Map of turn number to `{ decodeMs, decodeTokens }`.
 */
function decodeByTurn(events) {
  const byTurn = new Map();
  if (!Array.isArray(events)) return byTurn;
  let open = null;
  for (const event of events) {
    if (event === null || typeof event !== "object") continue;
    if (event.type === "step/start") {
      open = { turn: event.data?.turn, step: event.data?.step, firstTokenTime: null };
      continue;
    }
    if (event.type === "step/end") {
      open = null;
      continue;
    }
    if (event.type === "assistant/attempt") {
      if (open === null || open.turn !== event.data?.turn || open.step !== event.data?.step) continue;
      if (open.firstTokenTime !== null) continue;
      const first = assistantStreamFirstTokenTime(event.data?.stream);
      if (first !== null) open.firstTokenTime = first;
      continue;
    }
    if (event.type !== "assistant/message") continue;
    if (open === null || open.turn !== event.data?.turn || open.step !== event.data?.step) continue;
    const turn = open.turn;
    const first = open.firstTokenTime ?? assistantStreamFirstTokenTime(event.data?.stream);
    const reportedOutput = event.data?.usage?.outputTokens;
    const outputTokens = typeof reportedOutput === "number" && Number.isFinite(reportedOutput) && reportedOutput >= 0
      ? reportedOutput
      : null;
    open = null;
    if (typeof turn !== "number" || first === null || outputTokens === null || typeof event.time !== "number") continue;
    const entry = byTurn.get(turn) ?? { decodeMs: 0, decodeTokens: 0 };
    entry.decodeMs += Math.max(0, event.time - first);
    entry.decodeTokens += outputTokens;
    byTurn.set(turn, entry);
  }
  return byTurn;
}

/**
 * Effective plugin file: rate table (built-in card overlaid with the user's
 * rates file) plus the optional `quota` block living in the same JSON. An
 * unreadable/malformed file degrades to the built-in card and an empty quota
 * table (with a log line) — the plugin keeps working rather than dying.
 */
function loadPluginFile(ratesPath, warn) {
  const loaded = { rates: builtinRates(), quota: builtinQuotaRoutes() };
  if (typeof ratesPath !== "string" || ratesPath.length === 0) return loaded;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(ratesPath, "utf8"));
  } catch (error) {
    warn?.(`rates file unreadable (${String(error?.message ?? error)}); built-in CNY card only`);
    return loaded;
  }
  loaded.rates = mergeRates(loaded.rates, parsed);
  loaded.quota = mergeQuotaRoutes(loaded.quota, parsed);
  return loaded;
}

function readLocalBearerToken(tokenFile) {
  try {
    const token = readFileSync(tokenFile, "utf8").trim();
    return token.length > 0 && token.length <= 1024 && /^[\x21-\x7e]+$/.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

/** fetch JSON with a hard timeout; rejects on transport or non-2xx. */
async function fetchJson(url, { method = "GET", headers = {}, body, timeoutMs = 8000 } = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method, headers, body, signal: abort.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pinned private-tools bin dir (`<dshHome>/turn-cost-tools/node_modules/.bin`),
 * or undefined when the install layout is absent. The launcher installs the
 * Kimi / Model Studio CLIs here pinned by lockfile; pointing at it directly
 * lets a directly-launched DSH read quota without the launcher script.
 */
function dshToolsBin() {
  try {
    const bin = join(dirname(dshHomePath("sessions")), "turn-cost-tools", "node_modules", ".bin");
    return existsSync(bin) ? bin : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the Kimi loopback server answers its health endpoint. */
async function probeKimiHealth(baseUrl) {
  try {
    const body = await fetchJson(`${baseUrl}/api/v1/healthz`, { timeoutMs: 1000 });
    return body !== null && typeof body === "object";
  } catch {
    return false;
  }
}

/** Whether any TCP listener is bound to 127.0.0.1:port (best-effort). */
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const done = (value) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(value);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(1000, () => done(false));
  });
}

// ── decorator support (stage-3 decorators, transpiled — Node has none) ─────
var __esDecorate = function(ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
  function accept(f) {
    if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected");
    return f;
  }
  var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
  var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
  var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
  var _, done = false;
  for (var i = decorators.length - 1; i >= 0; i--) {
    var context = {};
    for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
    for (var p in contextIn.access) context.access[p] = contextIn[p];
    context.addInitializer = function(f) {
      if (done) throw new TypeError("Cannot add initializers after decoration has completed");
      extraInitializers.push(accept(f || null));
    };
    var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
    if (kind === "accessor") {
      if (result === void 0) continue;
      if (result === null || typeof result !== "object") throw new TypeError("Object expected");
      if (_ = accept(result.get)) descriptor.get = _;
      if (_ = accept(result.set)) descriptor.set = _;
      if (_ = accept(result.init)) initializers.unshift(_);
    } else if (_ = accept(result)) {
      if (kind === "field") initializers.unshift(_);
      else descriptor[key] = _;
    }
  }
  if (target) Object.defineProperty(target, contextIn.name, descriptor);
  done = true;
};
var __runInitializers = function(thisArg, initializers, value) {
  var useValue = arguments.length > 2;
  for (var i = 0; i < initializers.length; i++) {
    value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
  }
  return useValue ? value : void 0;
};

/**
 * Per-turn cost lookup for the web UI.
 *
 * Registered as `ctx.turnCost`; the Remote gateway discovers the
 * `turnCost/query` endpoint through the typertRemote binding + Remote
 * markers (SRC discovery), so no generated descriptor files are needed.
 */
let TurnCostService = (() => {
  let _classSuper = TypertRemoteService;
  let _instanceExtraInitializers = [];
  let _query_decorators;
  let _sessionTotals_decorators;
  let _quota_decorators;
  return class TurnCostService extends _classSuper {
    static {
      const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
      _query_decorators = [Remote("query")];
      __esDecorate(this, null, _query_decorators, {
        kind: "method",
        name: "query",
        static: false,
        private: false,
        access: { has: (obj) => "query" in obj, get: (obj) => obj.query },
        metadata: _metadata
      }, null, _instanceExtraInitializers);
      _sessionTotals_decorators = [Remote("sessionTotals")];
      __esDecorate(this, null, _sessionTotals_decorators, {
        kind: "method",
        name: "sessionTotals",
        static: false,
        private: false,
        access: { has: (obj) => "sessionTotals" in obj, get: (obj) => obj.sessionTotals },
        metadata: _metadata
      }, null, _instanceExtraInitializers);
      _quota_decorators = [Remote("quota")];
      __esDecorate(this, null, _quota_decorators, {
        kind: "method",
        name: "quota",
        static: false,
        private: false,
        access: { has: (obj) => "quota" in obj, get: (obj) => obj.quota },
        metadata: _metadata
      }, null, _instanceExtraInitializers);
      if (_metadata) Object.defineProperty(this, Symbol.metadata, {
        enumerable: true,
        configurable: true,
        writable: true,
        value: _metadata
      });
    }

    /**
     * Required services: the live-session registry, used by the fallback log
     * path and always present in the shipped composition.
     *
     * `sessionQuery` is deliberately NOT in this list. It is the preferred
     * source (see {@link TurnCostService.foldFor}) but it is mounted by a
     * backend plugin, so declaring it here would make a composition without
     * that backend hold this whole plugin inactive — including the fallback
     * that exists precisely for that case. Official guidance: "omit inject and
     * query with `ctx.get()` at the use site".
     */
    static inject = ["sessions"];

    /** `ratesPath`: optional path to a custom rate-table JSON (overlays the built-in CNY card). */
    // schemastery (not zod): object fields are optional by default and there is no `.optional()`
    // method — calling it crashes the whole dsh plugin tree at boot. Keep this zod-ism out.
    static Config = z.object({ ratesPath: z.string() });

    /**
     * The composed official session-history service, or undefined when no
     * backend is mounted. Optional by design (see {@link TurnCostService.inject}):
     * the guard keeps the log fallback reachable instead of holding the plugin
     * inactive, and also absorbs a `ctx.get` that refuses the lookup.
     */
    sessionQuery() {
      try {
        return this.ctx.get("sessionQuery");
      } catch {
        return undefined;
      }
    }

    sessionsRoot;
    /** Effective rate table (built-in card overlaid with the rates file). */
    rates;
    /** Quota route config from the rates file (`quota` block). */
    quotaRoutes = {};
    /** Official Kimi Code local-server bearer token (value never logged). */
    kimiServerTokenFile;
    /** Pinned private tools bin dir (`~/.dsh/turn-cost-tools/node_modules/.bin`) when present. */
    toolsBin;
    /** Kimi loopback child process started by this plugin (only ever shut down if we started it). */
    kimiChild = null;
    /** Cache of one session's latest fold, keyed by session id. */
    cache = new Map();
    /** `routeId -> { at, result }` TTL cache for platform quota reads. */
    quotaCache = new Map();

    /**
     * @param ctx - host context.
     * @param config - validated plugin configuration.
     */
    constructor(ctx, config = {}) {
      super(ctx, "turnCost");
      __runInitializers(this, _instanceExtraInitializers);
      this.sessionsRoot = dshHomePath("sessions");
      const configuredKimiHome = process.env.KIMI_CODE_HOME;
      const kimiHome = typeof configuredKimiHome === "string" && isAbsolute(configuredKimiHome)
        ? configuredKimiHome : join(homedir(), ".kimi-code");
      this.kimiServerTokenFile = join(kimiHome, "server.token");
      this.toolsBin = dshToolsBin();
      const loaded = loadPluginFile(config?.ratesPath, (line) => {
        try { ctx.logger?.("dsh-turn-cost")?.warn?.(line); } catch { /* logging is best-effort */ }
      });
      this.rates = loaded.rates;
      this.quotaRoutes = loaded.quota;
      // Drop the cached folds when the plugin is reconfigured/reloaded, and
      // shut down only a Kimi loopback server this plugin started itself.
      ctx.effect(() => () => {
        this.cache = new Map();
        this.quotaCache = new Map();
        void this.stopSelfKimiServer();
      }, "dsh-turn-cost: reset caches and stop self-started Kimi server on unload");
    }

    /**
     * Latest fold of one session.
     *
     * The complete log always comes from the official session-history read
     * (`ctx.sessionQuery.readSession`), which is live-preferred: for a session
     * this host still holds it returns the in-memory snapshot, and for a
     * historical session it reads the durable log — both detached and
     * replay-validated. Reusing it is deliberate: the in-memory `Session` keeps
     * its events in a private `log` exposed only through `snapshotEvents()`
     * (`Session.events` does not exist), so a hand-rolled live path silently
     * folds nothing at all — which is exactly the defect this replaced.
     *
     * Two caches sit on top of that read, both keyed by official data:
     *
     * 1. `ctx.sessions.get(id).seq` is the live log's length by contract
     *    (`seq === log.length`). An unchanged `seq` proves nothing was appended,
     *    so the cached fold is served without the read. It is a validity key
     *    only — never a data source.
     * 2. `sessionLogSignature(events)` (count + highest `seq`) lets a read that
     *    returns an identical log reuse the previous fold instead of re-pricing
     *    every step.
     *
     * Without a composed session-query backend (and when the official read
     * refuses), the log scan is the fallback; there the plugin owns log naming,
     * decompression and the durable/live merge.
     */
    async foldFor(sessionId) {
      const sessionQuery = this.sessionQuery();
      if (sessionQuery === undefined) return this.foldFromLog(sessionId);
      const liveSeq = this.liveSeq(sessionId);
      const cached = this.cache.get(sessionId);
      if (cached !== undefined && liveSeq !== undefined && cached.liveSeq === liveSeq) return cached;
      let snapshot;
      try {
        snapshot = await sessionQuery.readSession(sessionId);
      } catch {
        // Unknown session, persistence hiccup, or a surface that refuses the
        // read: keep the readout alive through the log fallback.
        return this.foldFromLog(sessionId);
      }
      return this.foldFromEvents(sessionId, snapshot?.events, { liveSeq });
    }

    /**
     * The live session with this id, when this host still holds it in memory.
     * Official accessor: `ctx.sessions.get(id)`.
     */
    liveSession(sessionId) {
      try {
        return this.ctx.sessions.get(sessionId);
      } catch {
        return undefined;
      }
    }

    /**
     * The live log length, when this host holds the session. `Session.seq` is
     * `log.length` by the official contiguity contract, so it is a free
     * "has anything been appended?" key. Anything else (no live session, a
     * shape we do not recognize) answers `undefined`, which only disables the
     * short-circuit — never a result.
     */
    liveSeq(sessionId) {
      const live = this.liveSession(sessionId);
      const seq = live?.seq;
      return typeof seq === "number" && Number.isFinite(seq) ? seq : undefined;
    }

    /**
     * Fold one official event log into the cache.
     *
     * @param sessionId - cache key.
     * @param events - official-shape events (`{ type, seq, time, data }`).
     * @param options.liveSeq - the live log length this read observed, recorded
     *   as the fold's cache key (see {@link TurnCostService.foldFor}).
     */
    foldFromEvents(sessionId, events, { liveSeq } = {}) {
      const list = Array.isArray(events) ? events : [];
      const cached = this.cache.get(sessionId);
      // Signature first: reuse needs one cheap pass, not a re-priced fold.
      if (cached !== undefined && cached.signature === sessionLogSignature(list)) {
        cached.liveSeq = liveSeq;
        return cached;
      }
      const folded = { ...foldSessionEvents(list), liveSeq, decode: decodeByTurn(list) };
      this.cache.set(sessionId, folded);
      return folded;
    }

    /**
     * Fallback fold: scan the durable log and merge the live session's own
     * snapshot. The live merge uses the official `snapshotEvents()` accessor —
     * the only complete-log view an in-memory `Session` exposes.
     */
    async foldFromLog(sessionId) {
      const liveEvents = liveSnapshotEvents(this.liveSession(sessionId));
      const found = await findSessionFile(this.sessionsRoot, sessionId);
      const signature = `log:${found === undefined ? "missing" : `${found.size}:${found.mtimeMs}`}|live:${liveEvents.length}`;
      const cached = this.cache.get(sessionId);
      if (cached !== undefined && cached.signature === signature) return cached;
      const durable = found === undefined
        ? { samples: [], title: undefined, messageTurns: {} }
        : await readSessionSamples(this.sessionsRoot, sessionId);
      const merged = new Map();
      for (const sample of durable.samples) merged.set(`${sample.turn}:${sample.step}`, sample);
      // Live events fold through the same helper the official path uses, so a
      // live-only session (no durable log yet) still prices.
      for (const sample of foldEvents(liveEvents)) merged.set(`${sample.turn}:${sample.step}`, sample);
      const fold = {
        signature,
        liveSeq: this.liveSeq(sessionId),
        samples: [...merged.values()],
        title: durable.title,
        messageTurns: { ...durable.messageTurns, ...messageTurnsOf(liveEvents) },
        decode: decodeByTurn(liveEvents),
      };
      this.cache.set(sessionId, fold);
      return fold;
    }

    /**
     * Estimated CNY cost of one turn of one session.
     *
     * @param request - `{ sessionId, turn }` or `{ sessionId, messageId }`. A
     *   message id is resolved against the session's own log, so a per-message
     *   surface never has to re-derive the conversation tree in the browser.
     *   No default value: the gateway derives parameters from the method
     *   signature.
     * @returns the turn aggregate (pure JSON) or null when there is nothing
     *   to price.
     */
    async query(request) {
      const sessionId = request?.sessionId;
      const messageId = request?.messageId;
      let turn = request?.turn;
      if (!isValidSessionId(sessionId)) return null;
      if (typeof turn !== "number" && typeof messageId !== "string") return null;
      let fold;
      try {
        fold = await this.foldFor(sessionId);
      } catch {
        return null;
      }
      if (typeof turn !== "number") {
        const located = fold.messageTurns?.[messageId];
        if (located === undefined) return null;
        turn = located.turn;
      }
      const turnSamples = fold.samples.filter((sample) => sample.turn === turn);
      const result = costOfTurn(turnSamples, turn, this.rates);
      if (result === null) return null;
      // Which provider route served this turn (usually exactly one). The
      // client uses it to pick the right readout: ¥ for pay-as-you-go
      // DeepSeek, quota share for the subscription routes.
      const providers = [...new Set(turnSamples.map((sample) => sample.provider).filter((p) => typeof p === "string"))];
      const decode = fold.decode?.get(turn);
      return {
        sessionId, turn, provider: providers[0], requests: turnSamples.length, ...result,
        ...(decode === undefined ? {} : { decodeMs: decode.decodeMs, decodeTokens: decode.decodeTokens }),
      };
    }

    /**
     * Whole-session aggregate (all turns) for the composer-dock readout.
     *
     * @param request - `{ sessionId }`.
     * @returns `{ sessionId, title, cost, buckets…, cacheHitRate, steps, priced, unpriced, models, firstTime, lastTime }`
     *   or null when the session has no usage at all.
     */
    async sessionTotals(request) {
      const sessionId = request?.sessionId;
      if (!isValidSessionId(sessionId)) return null;
      let fold;
      try {
        fold = await this.foldFor(sessionId);
      } catch {
        return null;
      }
      const result = costOfSession(fold.samples, this.rates);
      if (result === null) return null;
      return { sessionId, title: fold.title, ...result };
    }

    // ── quota (v2): official subscription-window readings ────────────────

    /**
     * Platform quota read for one configured route, TTL-cached (60s; errors
     * cached 10s so a flapping endpoint is not hammered). Never throws.
     */
    async quotaForRoute(routeId, routeCfg) {
      const cached = this.quotaCache.get(routeId);
      const now = Date.now();
      if (cached !== undefined && now - cached.at < cached.ttl) return cached.result;
      let result;
      try {
        if (routeCfg.kind === "kimi-usages") result = await this.fetchKimiQuota(routeCfg);
        else if (routeCfg.kind === "aliyun-bl") result = await this.fetchAliyunQuota(routeCfg);
        else result = { kind: routeCfg.kind, ok: false, error: "unknown-kind" };
      } catch {
        // Provider/CLI errors may contain URLs, account metadata, headers or
        // echoed command output. Only stable error codes cross the Remote/UI
        // boundary; detailed diagnostics stay out of the browser entirely.
        result = { kind: routeCfg.kind, ok: false, error: `${routeCfg.kind}-failed` };
      }
      this.quotaCache.set(routeId, { at: now, ttl: result.ok ? 60_000 : 10_000, result });
      return result;
    }

    /** Kimi subscription windows via the official loopback OAuth usage API. */
    async fetchKimiQuota(routeCfg) {
      const token = readLocalBearerToken(this.kimiServerTokenFile);
      if (token === undefined) return { kind: routeCfg.kind, ok: false, error: "kimi-server-token-not-found" };
      const baseUrl = (routeCfg.baseUrl ?? "http://127.0.0.1:58627").replace(/\/+$/, "");
      // A directly-launched DSH (no launcher script) leaves the loopback
      // server down. Try once to start the pinned private Kimi CLI so the
      // quota readout works without the launcher; failure degrades quietly.
      try {
        await this.ensureKimiServer(baseUrl);
      } catch {
        // nothing to add — the fetch below reports the concrete error
      }
      let payload;
      try {
        payload = await fetchJson(`${baseUrl}/api/v1/oauth/usage`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        return { kind: routeCfg.kind, ok: false, error: "kimi-server-unavailable" };
      }
      const normalized = normalizeKimiLocalUsage(payload);
      if (normalized === null) return { kind: routeCfg.kind, ok: false, error: "kimi-output-unrecognized" };
      return { kind: routeCfg.kind, ok: true, ...normalized };
    }

    /**
     * Start the Kimi Code loopback OAuth server on the default port when it
     * is not already answering, using the pinned private CLI under
     * `~/.dsh/turn-cost-tools`. Only ever starts a server we own, only on
     * the default port, and only when a valid bearer token is present; the
     * child is recorded in `kimiChild` and shut down by `stopSelfKimiServer`
     * on plugin unload. Never throws on provider failure — the caller's
     * fetch reports the concrete error instead.
     */
    async ensureKimiServer(baseUrl) {
      // Already healthy on this port? Nothing to do.
      const healthy = await probeKimiHealth(baseUrl);
      if (healthy) return;
      if (baseUrl !== "http://127.0.0.1:58627") return; // only manage the default loopback server
      if (await portInUse(58627)) return; // someone else owns the port — never kill it
      const kimiCli = this.toolsBin === undefined ? undefined : join(this.toolsBin, "kimi.cmd");
      if (kimiCli === undefined || !existsSync(kimiCli)) return;
      if (this.kimiChild !== null) return; // we already tried once this session
      // Windows npm shims are .cmd files, so run through the system command
      // processor explicitly; fixed arguments are not shell data.
      const child = spawn(
        process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : kimiCli,
        process.platform === "win32"
          ? ["/d", "/s", "/c", `"${kimiCli}" web --no-open --port 58627`]
          : ["web", "--no-open", "--port", "58627"],
        { windowsHide: true, stdio: "ignore" },
      );
      this.kimiChild = child;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        if (await probeKimiHealth(baseUrl)) return;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      // Never leave a half-dead child behind: stop what we started.
      void this.stopSelfKimiServer();
    }

    /** Shut down only a Kimi loopback server this plugin started. */
    async stopSelfKimiServer() {
      const child = this.kimiChild;
      this.kimiChild = null;
      if (child === null || child === undefined) return;
      try {
        const token = readLocalBearerToken(this.kimiServerTokenFile);
        if (token !== undefined) {
          await fetchJson("http://127.0.0.1:58627/api/v1/shutdown", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: "{}",
            timeoutMs: 3000,
          });
        }
      } catch {
        // fall through to killing the child directly
      }
      if (typeof child.kill === "function") child.kill();
    }

    /**
     * Aliyun Token Plan via the official Model Studio CLI
     * (`bl usage token-plan --output json`; 门二 v2 path B). The CLI owns the
     * console session — this plugin never touches cookies. Not installed /
     * not logged in / unrecognized output all degrade to ok:false.
     */
    async fetchAliyunQuota(routeCfg) {
      const command = routeCfg.command ?? (this.toolsBin !== undefined && existsSync(join(this.toolsBin, "bl.cmd")) ? join(this.toolsBin, "bl.cmd") : "bl");
      const blArgs = ["usage", "token-plan", "--output", "json"];
      // Windows npm shims are .cmd files, so invoke the system command
      // processor explicitly. `command` has already passed quotaConfigOf's
      // strict executable-name allowlist; fixed arguments are not shell data.
      const executable = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : command;
      const args = process.platform === "win32"
        ? ["/d", "/s", "/c", `${command} ${blArgs.join(" ")}`]
        : blArgs;
      let stdout;
      try {
        ({ stdout } = await execFileAsync(executable, args, {
          timeout: 20_000, windowsHide: true, maxBuffer: 1024 * 1024,
        }));
      } catch (error) {
        const notFound = error?.code === "ENOENT" || /不是内部或外部命令|is not recognized/i.test(String(error?.stderr ?? error?.message ?? ""));
        return { kind: routeCfg.kind, ok: false, error: notFound ? "bl-not-found" : "bl-failed" };
      }
      let parsed;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        return { kind: routeCfg.kind, ok: false, error: "bl-output-not-json" };
      }
      const normalized = normalizeAliyunBl(parsed);
      if (normalized === null) {
        return { kind: routeCfg.kind, ok: false, error: "bl-output-unrecognized" };
      }
      return { kind: routeCfg.kind, ok: true, ...normalized };
    }

    /**
     * Subscription quota snapshot for the composer-dock readout and the
     * header panel (门二 v2): platform-side used/limit/remaining per
     * configured route. Platform reads are TTL-cached; a failing route never
     * blocks the others or the UI. Session providers are returned only so the
     * client can select the matching display lane.
     *
     * @param request - `{}` or `{ sessionId }` to attribute one session.
     * @returns `{ fetchedAt, session, routes }`.
     */
    async quota(request) {
      const sessionId = isValidSessionId(request?.sessionId) ? request.sessionId : undefined;
      let samples = [];
      if (sessionId !== undefined) {
        try {
          samples = (await this.foldFor(sessionId)).samples;
        } catch {
          samples = [];
        }
      }
      const sessionProviders = [...new Set(samples.map((sample) => sample.provider).filter((p) => typeof p === "string"))];
      const now = Date.now();
      const routes = {};
      for (const routeId of Object.keys(this.quotaRoutes)) {
        if (!Object.hasOwn(this.quotaRoutes, routeId)) continue;
        const result = await this.quotaForRoute(routeId, this.quotaRoutes[routeId]);
        const entry = { ...result };
        routes[routeId] = entry;
      }
      return {
        fetchedAt: now,
        session: sessionId === undefined ? null : { sessionId, providers: sessionProviders },
        routes,
      };
    }
  };
})();

export { TurnCostService, TurnCostService as default };
