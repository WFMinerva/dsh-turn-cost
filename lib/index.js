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
import { existsSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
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

/** How many sessions' folded summaries the host keeps in memory (least recently used is dropped first). */
const MAX_CACHED_SESSIONS = 16;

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

/** Only timed steps contribute to either side of the throughput ratio. */
function turnDecodeTotals(samples) {
  let decodeMs = 0;
  let decodeTokens = 0;
  let measured = false;
  for (const sample of samples) {
    if (sample.decodeMs === undefined) continue;
    measured = true;
    decodeMs += sample.decodeMs;
    decodeTokens += sample.outputTokens;
  }
  return measured ? { decodeMs, decodeTokens } : {};
}

/**
 * Validate one editor rate payload into the file shape `{ version: 1,
 * currency: "CNY", models: { <id>: entry } }`. Prices are CNY per million
 * tokens: finite and non-negative. Model ids may carry a `provider/` prefix;
 * control characters, dangling separators, and prototype hazards are rejected.
 * A tiered entry needs both `peak` and `offPeak` buckets, each with at least
 * one price — a single filled tier would otherwise bill the other tier as 0.
 */
function sanitizeRates(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "rates must be an object" };
  const rawModels = input.models;
  if (rawModels === null || typeof rawModels !== "object" || Array.isArray(rawModels)) return { ok: false, error: "models must be an object" };
  const models = Object.create(null);
  const fields = ["input", "cacheRead", "cacheWrite", "output"];
  for (const [id, entry] of Object.entries(rawModels)) {
    if (id.trim() !== id || id.length === 0 || id.length > 160
      || id === "__proto__" || id === "constructor" || id === "prototype"
      || /[\u0000-\u001f]/.test(id) || id.startsWith("/") || id.endsWith("/")) {
      return { ok: false, error: `invalid model id: ${JSON.stringify(id)}` };
    }
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, error: `${id}: entry must be an object` };
    const out = {};
    if (entry.peak !== undefined || entry.offPeak !== undefined) {
      if (entry.peak === undefined || entry.offPeak === undefined) {
        return { ok: false, error: `${id}: both peak and offPeak prices are required` };
      }
      for (const bucket of ["peak", "offPeak"]) {
        const source = entry[bucket];
        if (source === null || typeof source !== "object" || Array.isArray(source)) return { ok: false, error: `${id}.${bucket}: must be an object` };
        const prices = {};
        for (const key of fields) {
          const value = source[key];
          if (value === undefined) continue;
          if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return { ok: false, error: `${id}.${bucket}.${key}: must be a non-negative number` };
          prices[key] = value;
        }
        if (Object.keys(prices).length === 0) return { ok: false, error: `${id}.${bucket}: at least one price is required` };
        out[bucket] = prices;
      }
    } else {
      for (const key of fields) {
        const value = entry[key];
        if (value === undefined) continue;
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return { ok: false, error: `${id}.${key}: must be a non-negative number` };
        out[key] = value;
      }
      if (Object.keys(out).length === 0) return { ok: false, error: `${id}: at least one price is required` };
    }
    if (typeof entry.note === "string" && entry.note.length > 0 && entry.note.length <= 200) out.note = entry.note;
    models[id] = out;
  }
  return { ok: true, value: { version: 1, currency: "CNY", models } };
}

// Only a missing file means "start empty". A failed read must never become a deletion.
function readOverlay(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  let data;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Invalid JSON in turn-cost-rates.json");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)
    || (data.version !== undefined && data.version !== 1)
    || (data.currency !== undefined && data.currency !== "CNY")) {
    throw new Error("Expected a version 1 CNY rate file");
  }
  if (data.models !== undefined) {
    const check = sanitizeRates(data);
    if (!check.ok) throw new Error(check.error);
  }
  return data;
}

function modelRevision(data) {
  return createHash("sha256").update(JSON.stringify(data?.models ?? {})).digest("hex");
}

// A missing visible price was cleared. Keep everything outside the form on its original row.
function withSavedFields(saved, prices) {
  const { input, cacheRead, output, peak, offPeak, ...extra } = saved ?? {};
  if (!prices.peak) return { ...extra, ...prices };
  return { ...extra, ...prices, peak: withSavedFields(peak, prices.peak), offPeak: withSavedFields(offPeak, prices.offPeak) };
}

function writeOverlay(file, data, exists) {
  const target = exists ? realpathSync(file) : file;
  const temp = `${target}.${randomUUID()}.tmp`;
  const mode = exists ? statSync(target).mode : 0o600;
  try {
    writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { flag: "wx", mode, flush: true });
    renameSync(temp, target);
  } catch (error) {
    if (error.code !== "EEXIST") {
      try { unlinkSync(temp); } catch { /* Preserve the write error. */ }
    }
    throw error;
  }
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
  let _ratesRead_decorators;
  let _ratesWrite_decorators;
  let _modelsSeen_decorators;
  let _ratesEffective_decorators;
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
      _ratesRead_decorators = [Remote("ratesRead")];
      __esDecorate(this, null, _ratesRead_decorators, {
        kind: "method",
        name: "ratesRead",
        static: false,
        private: false,
        access: { has: (obj) => "ratesRead" in obj, get: (obj) => obj.ratesRead },
        metadata: _metadata
      }, null, _instanceExtraInitializers);
      _ratesWrite_decorators = [Remote("ratesWrite")];
      __esDecorate(this, null, _ratesWrite_decorators, {
        kind: "method",
        name: "ratesWrite",
        static: false,
        private: false,
        access: { has: (obj) => "ratesWrite" in obj, get: (obj) => obj.ratesWrite },
        metadata: _metadata
      }, null, _instanceExtraInitializers);
      _modelsSeen_decorators = [Remote("modelsSeen")];
      __esDecorate(this, null, _modelsSeen_decorators, {
        kind: "method",
        name: "modelsSeen",
        static: false,
        private: false,
        access: { has: (obj) => "modelsSeen" in obj, get: (obj) => obj.modelsSeen },
        metadata: _metadata
      }, null, _instanceExtraInitializers);
      _ratesEffective_decorators = [Remote("ratesEffective")];
      __esDecorate(this, null, _ratesEffective_decorators, {
        kind: "method",
        name: "ratesEffective",
        static: false,
        private: false,
        access: { has: (obj) => "ratesEffective" in obj, get: (obj) => obj.ratesEffective },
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
    /**
     * In-flight folds keyed by session id. Opening a long session mounts one
     * per-turn readout per visible turn, so without this every one of them
     * would start its own full log read (decompress + parse + replay check).
     */
    pendingFolds = new Map();
    /** One pending read or a settled { at, ttl, result } per quota route. */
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
      // The editor-managed CNY overlay: `~/.dsh/turn-cost-rates.json`, written
      // by the settings panel through `turnCost/ratesWrite`. Always an extra
      // layer over the built-in card and the configured `ratesPath`, and
      // hot-reloaded so a saved price applies within a second — no restart.
      this.ratesPathConfigured = typeof config?.ratesPath === "string" && config.ratesPath.length > 0 ? config.ratesPath : undefined;
      this.editorRatesFile = join(dshHomePath(), "turn-cost-rates.json");
      this.reloadRates();
      // Drop the cached folds when the plugin is reconfigured/reloaded, and
      // shut down only a Kimi loopback server this plugin started itself.
      ctx.effect(() => () => {
        this.cache = new Map();
        this.pendingFolds = new Map();
        this.quotaCache = new Map();
        void this.stopSelfKimiServer();
      }, "dsh-turn-cost: reset caches and stop self-started Kimi server on unload");
      // watchFile survives a not-yet-existing file (the state before the
      // panel's first save), unlike watch().
      ctx.effect(() => {
        const reload = () => this.reloadRates();
        watchFile(this.editorRatesFile, { interval: 1000 }, reload);
        if (this.ratesPathConfigured !== undefined) watchFile(this.ratesPathConfigured, { interval: 1000 }, reload);
        return () => {
          unwatchFile(this.editorRatesFile, reload);
          if (this.ratesPathConfigured !== undefined) unwatchFile(this.ratesPathConfigured, reload);
        };
      }, "dsh-turn-cost: watch rate files and hot-reload the effective table");
    }

    /**
     * Re-read built-in card -> configured `ratesPath` -> editor overlay.
     * Folded samples do not depend on prices (costing applies `this.rates` at
     * query time), so the session-fold cache is kept: the next query simply
     * re-prices from it. Only the quota cache is dropped, because the quota
     * routes come from this file. An unreadable file degrades to the layer
     * under it; bad JSON never kills the plugin.
     */
    reloadRates() {
      const warn = (line) => {
        try { this.ctx.logger?.("dsh-turn-cost")?.warn?.(line); } catch { /* logging is best-effort */ }
      };
      const loaded = loadPluginFile(this.ratesPathConfigured, warn);
      let editor = null;
      try {
        editor = JSON.parse(readFileSync(this.editorRatesFile, "utf8").replace(/^\uFEFF/, ""));
      } catch {
        editor = null; // not saved yet (or unreadable): the layers below stand
      }
      if (editor !== null && typeof editor === "object" && !Array.isArray(editor)) {
        loaded.rates = mergeRates(loaded.rates, editor);
        loaded.quota = mergeQuotaRoutes(loaded.quota, editor);
      }
      this.rates = loaded.rates;
      this.quotaRoutes = loaded.quota;
      this.quotaCache = new Map();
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
      const liveSeq = this.liveSeq(sessionId);
      const inflight = this.pendingFolds.get(sessionId);
      if (inflight !== undefined && inflight.liveSeq === liveSeq) return inflight.run;
      const entry = { liveSeq, run: this.foldOnce(sessionId, liveSeq) };
      this.pendingFolds.set(sessionId, entry);
      try {
        const fold = await entry.run;
        // Only the latest read may publish a fold, even if a newer read
        // already finished and removed its entry or the plugin unloaded.
        if (this.pendingFolds.get(sessionId) === entry) this.rememberFold(sessionId, fold);
        return fold;
      } finally {
        if (this.pendingFolds.get(sessionId) === entry) this.pendingFolds.delete(sessionId);
      }
    }

    /**
     * Remember a session's fold as the most recently used entry. The cache is
     * bounded: once more than {@link MAX_CACHED_SESSIONS} sessions are held, the
     * least recently used one is dropped (and folded again if it comes back).
     */
    rememberFold(sessionId, fold) {
      this.cache.delete(sessionId);
      this.cache.set(sessionId, fold);
      while (this.cache.size > MAX_CACHED_SESSIONS) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.cache.delete(oldest);
      }
    }

    /** A cache hit counts as use, so re-insert it as the newest entry. */
    touchFold(sessionId) {
      const hit = this.cache.get(sessionId);
      if (hit === undefined) return;
      this.cache.delete(sessionId);
      this.cache.set(sessionId, hit);
    }

    /**
     * One uncached fold: the body of {@link TurnCostService.foldFor}, which
     * shares the result of a read that is still in flight.
     */
    async foldOnce(sessionId, liveSeq) {
      const sessionQuery = this.sessionQuery();
      if (sessionQuery === undefined) return this.foldFromLog(sessionId);
      const cached = this.cache.get(sessionId);
      if (cached !== undefined && liveSeq !== undefined && cached.liveSeq === liveSeq) {
        this.touchFold(sessionId);
        return cached;
      }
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
     * Fold one official event log without mutating the shared cache.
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
        this.touchFold(sessionId);
        return cached.liveSeq === liveSeq ? cached : { ...cached, liveSeq };
      }
      return { ...foldSessionEvents(list), liveSeq };
    }

    /**
     * Fallback fold: scan the durable log and merge the live session's own
     * snapshot. The live merge uses the official `snapshotEvents()` accessor —
     * the only complete-log view an in-memory `Session` exposes.
     */
    async foldFromLog(sessionId) {
      const liveSeq = this.liveSeq(sessionId);
      const liveEvents = liveSnapshotEvents(this.liveSession(sessionId));
      const found = await findSessionFile(this.sessionsRoot, sessionId);
      const signature = `log:${found === undefined ? "missing" : `${found.size}:${found.mtimeMs}`}|live:${liveEvents.length}`;
      const cached = this.cache.get(sessionId);
      if (cached !== undefined && cached.signature === signature) {
        this.touchFold(sessionId);
        return cached;
      }
      const durable = found === undefined
        ? { samples: [], title: undefined, messageTurns: {} }
        : await readSessionSamples(this.sessionsRoot, sessionId);
      const merged = new Map();
      for (const sample of durable.samples) merged.set(`${sample.turn}:${sample.step}`, sample);
      // Live events fold through the same helper the official path uses, so a
      // live-only session (no durable log yet) still prices.
      for (const sample of foldEvents(liveEvents)) merged.set(`${sample.turn}:${sample.step}`, sample);
      return {
        signature,
        liveSeq,
        samples: [...merged.values()],
        title: durable.title,
        messageTurns: { ...durable.messageTurns, ...messageTurnsOf(liveEvents) },
      };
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
      return {
        sessionId, turn, provider: providers[0], requests: turnSamples.length, ...result,
        ...turnDecodeTotals(turnSamples),
      };
    }

    /**
     * Whole-session aggregate (all turns) for the composer-dock readout.
     *
     * @param request - `{ sessionId }`.
     * @returns `{ sessionId, title, cost, buckets…, cacheHitRate, steps, priced, unpriced, models, firstTime, lastTime, lastModel, lastProvider }`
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
      // The most recent model this session actually used: the dock shows that
      // one (with its local alias), while the full history stays in the panel.
      let lastModel;
      let lastProvider;
      let lastTime;
      let kimiRoute;
      for (const sample of fold.samples) {
        // The dock keeps the session's Kimi window after a model switch.
        // Identify it here so the client needn't request a second log read.
        if (kimiRoute === undefined && typeof sample.provider === "string"
          && this.quotaRoutes[sample.provider]?.kind === "kimi-usages") kimiRoute = sample.provider;
        if (typeof sample.model !== "string") continue;
        const at = typeof sample.time === "number" ? sample.time : Number.NEGATIVE_INFINITY;
        if (lastTime === undefined || at >= lastTime) {
          lastTime = at;
          lastModel = sample.model;
          lastProvider = typeof sample.provider === "string" && sample.provider.length > 0 ? sample.provider : undefined;
        }
      }
      return { sessionId, title: fold.title, lastModel, lastProvider, kimiRoute, ...result };
    }

    // ── rates editor: read/write the hot-reloaded overlay file ───────────

    /**
     * Distinct `(provider, model)` pairs this session actually reported, most
     * used first — the editor's "read from this conversation" picker, so the
     * user never has to guess the provider's exact spelling.
     */
    async modelsSeen(request) {
      const sessionId = request?.sessionId;
      if (!isValidSessionId(sessionId)) return null;
      let fold;
      try {
        fold = await this.foldFor(sessionId);
      } catch {
        return null;
      }
      const counts = new Map();
      for (const sample of fold.samples) {
        const model = typeof sample.model === "string" && sample.model.length > 0 ? sample.model : undefined;
        if (model === undefined) continue;
        const provider = typeof sample.provider === "string" ? sample.provider : "";
        const key = `${provider}\u0000${model}`;
        const previous = counts.get(key);
        counts.set(key, { model, provider, count: (previous?.count ?? 0) + 1 });
      }
      return { sessionId, models: [...counts.values()].sort((a, b) => b.count - a.count) };
    }

    /**
     * The effective price picture for the settings panel: the built-in
     * DeepSeek CNY card (read-only — it ships with the plugin and follows
     * upstream pricing) and the editable overlay actually saved by the panel.
     */
    async ratesEffective(request) {
      const builtin = Object.entries(builtinRates().models ?? {}).map(([id, entry]) => ({ id, entry }));
      try {
        const data = readOverlay(this.editorRatesFile);
        const custom = Object.entries(data?.models ?? {}).map(([id, entry]) => ({ id, entry }));
        return { builtin, custom, revision: modelRevision(data) };
      } catch (error) {
        return { error: String(error?.message ?? error) };
      }
    }

    /**
     * Read the editor-managed rate overlay (`~/.dsh/turn-cost-rates.json`).
     * @returns the parsed JSON object, or null when nothing was saved yet.
     */
    async ratesRead(request) {
      return readOverlay(this.editorRatesFile);
    }

    /**
     * Validate and write the editor-managed rate overlay. The file watcher
     * (and the immediate reload below) lets a saved price reach the next
     * `query`/`sessionTotals` without any restart.
     */
    async ratesWrite(request) {
      const parsed = sanitizeRates(request?.rates);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      try {
        const existing = readOverlay(this.editorRatesFile);
        if (request.revision !== undefined && request.revision !== modelRevision(existing)) {
          return { ok: false, error: "rates-changed" };
        }
        const next = { ...existing, ...parsed.value };
        for (const [id, prices] of Object.entries(next.models)) {
          // Renames carry hidden fields. Deleted rows must not leave them behind.
          const source = request.sourceIds === undefined ? id : request.sourceIds?.[id];
          if (typeof source === "string" && Object.hasOwn(existing?.models ?? {}, source)) {
            next.models[id] = withSavedFields(existing.models[source], prices);
          }
        }
        writeOverlay(this.editorRatesFile, next, existing !== null);
        this.reloadRates();
        return request.revision === undefined ? { ok: true } : { ok: true, revision: modelRevision(next) };
      } catch (error) {
        return { ok: false, error: String(error?.message ?? error) };
      }
    }

    // ── quota (v2): official subscription-window readings ────────────────

    /**
     * Platform quota read for one configured route, TTL-cached (60s; errors
     * cached 10s so a flapping endpoint is not hammered). Never throws.
     */
    async quotaForRoute(routeId, routeCfg) {
      const cached = this.quotaCache.get(routeId);
      if (cached?.pending) return cached.pending;
      if (cached && Date.now() - cached.at < cached.ttl) return cached.result;
      const pending = (async () => {
        try {
          if (routeCfg.kind === "kimi-usages") return await this.fetchKimiQuota(routeCfg);
          if (routeCfg.kind === "aliyun-bl") return await this.fetchAliyunQuota(routeCfg);
          return { kind: routeCfg.kind, ok: false, error: "unknown-kind" };
        } catch {
          // Only stable codes cross the Remote boundary, never provider errors.
          return { kind: routeCfg.kind, ok: false, error: `${routeCfg.kind}-failed` };
        }
      })();
      this.quotaCache.set(routeId, { pending });
      const result = await pending;
      if (this.quotaCache.get(routeId)?.pending === pending) {
        this.quotaCache.set(routeId, { at: Date.now(), ttl: result.ok ? 60_000 : 10_000, result });
      }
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
     * @param request - Optional routeId limits reads to one configured route.
     *   Optional sessionId adds session attribution for older callers.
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
        if (request?.routeId !== undefined && request.routeId !== routeId) continue;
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
