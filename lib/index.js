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
import { dshHomePath } from "@deepseek-ai/dsh-home-paths";
import z from "@deepseek-ai/schemastery";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import {
  builtinQuotaRoutes, builtinRates, costOfSession, findSessionFile, foldSessionEvents,
  isValidSessionId, mergeQuotaRoutes, mergeRates, normalizeFx, readSessionEntry,
} from "./fold.js";
import { normalizeAliyunBl, normalizeKimiLocalUsage } from "./quota.js";

const execFileAsync = promisify(execFile);

// The command is an allowlisted name or our private npm shim. Arguments are
// fixed literals. cmd /s strips the outer pair, preserving quotes on the path.
function toolInvocation(command, args, options) {
  if (process.platform !== "win32") return [command, args, options];
  if (/["%\r\n]/.test(command)) throw new Error("Invalid command path");
  return [
    process.env.ComSpec ?? "cmd.exe",
    ["/d", "/v:off", "/s", "/c", `""${command}" ${args.join(" ")}"`],
    { ...options, windowsHide: true, windowsVerbatimArguments: true },
  ];
}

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

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pricesOf(source, name) {
  if (!isRecord(source)) throw new Error(`${name}: expected a price object`);
  const prices = {};
  for (const key of ["input", "cacheRead", "cacheWrite", "output"]) {
    const value = source[key];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name}.${key}: must be a non-negative number`);
    prices[key] = value;
  }
  if (!Object.keys(prices).length) throw new Error(`${name}: at least one price is required`);
  return prices;
}

function rateCard(entry, id) {
  if (!isRecord(entry)) throw new Error(`${id}: entry must be an object`);
  if (entry.peak === undefined && entry.offPeak === undefined) return pricesOf(entry, id);
  return { peak: pricesOf(entry.peak, id + ".peak"), offPeak: pricesOf(entry.offPeak, id + ".offPeak") };
}

// The fx table: `<code>: <CNY per unit>`. Short alphanumeric codes, positive
// finite rates, CNY never listed (it is the display currency, implicit 1).
function validateFx(input) {
  if (input === undefined) return undefined;
  if (!isRecord(input)) throw new Error("fx must be an object");
  const fx = Object.create(null);
  for (const [code, rate] of Object.entries(input)) {
    if (!/^[A-Za-z0-9]{1,12}$/.test(code) || ["__proto__", "constructor", "prototype"].includes(code)) {
      throw new Error(`invalid currency code: ${JSON.stringify(code)}`);
    }
    if (code === "CNY") throw new Error("CNY needs no fx rate (it is the display currency)");
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(`${code}: the fx rate must be a positive number`);
    }
    fx[code] = rate;
  }
  return fx;
}

// Validate historical cards on file load, never on the per-step hot path.
// Only visible prices are written back. withSavedFields preserves hand edits.
function checkedModels(models, onInvalid, fx = {}) {
  if (!isRecord(models)) throw new Error("models must be an object");
  const checked = Object.create(null);
  for (const [id, entry] of Object.entries(models)) {
    try {
      if (id.trim() !== id || !id || id.length > 160 || ["__proto__", "constructor", "prototype"].includes(id)
        || /[\u0000-\u001f]/.test(id) || id.startsWith("/") || id.endsWith("/")) {
        throw new Error(`invalid model id: ${JSON.stringify(id)}`);
      }
      if (entry?.currency !== undefined) {
        if (typeof entry.currency !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(entry.currency)) {
          throw new Error(`${id}: invalid currency code`);
        }
        if (entry.currency !== "CNY" && !Object.hasOwn(fx, entry.currency)) {
          throw new Error(`${id}: ${entry.currency} has no fx rate`);
        }
      }
      const prices = rateCard(entry, id);
      if (entry.currency !== undefined) prices.currency = entry.currency;
      if (entry.history !== undefined) {
        if (!Array.isArray(entry.history)) throw new Error(`${id}: expected a history list`);
        const seen = new Set();
        for (const past of entry.history) {
          if (!Number.isFinite(past?.before) || seen.has(past.before)) throw new Error(`${id}: invalid history cutoff`);
          seen.add(past.before);
          rateCard(past, id + ".history");
        }
      }
      if (typeof entry.note === "string" && entry.note.length > 0 && entry.note.length <= 200) prices.note = entry.note;
      checked[id] = onInvalid ? entry : prices;
    } catch (error) {
      if (!onInvalid) throw error;
      onInvalid("Skipping an invalid model price");
    }
  }
  return checked;
}

// Only a missing file means "start empty". A failed read must never become a deletion.
function readRateFile(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Invalid JSON in turn-cost-rates.json");
  }
}

function validateOverlay(data, onInvalid) {
  if (!isRecord(data) || (data.version !== undefined && data.version !== 1)
    || (data.currency !== undefined && data.currency !== "CNY")) {
    throw new Error("Expected a version 1 CNY rate file");
  }
  const fx = validateFx(data.fx);
  if (data.models === undefined) return data;
  const models = checkedModels(data.models, onInvalid, fx ?? {});
  return onInvalid ? { ...data, models } : data;
}

function readOverlay(file) {
  const data = readRateFile(file);
  return data === undefined ? null : validateOverlay(data);
}

function modelRevision(data) {
  // fx participates in the revision too: two windows editing rates (fx is
  // part of the editor's form since multi-currency) must not overwrite
  // each other silently.
  return createHash("sha256").update(JSON.stringify({ models: data?.models ?? {}, fx: normalizeFx(data?.fx) })).digest("hex");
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
  const response = await fetch(url, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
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

// Stage-3 decorators for public instance methods. DSH registers the Remote
// marker during instance initialization in both supported Typert versions.
const initializers = [];
function __esDecorate(ctor, name, metadata) {
  const method = ctor.prototype[name];
  if (typeof method !== "function") throw new TypeError(`Missing Remote method: ${name}`);
  const replacement = Remote(name)(method, {
    kind: "method", name, static: false, private: false, metadata,
    access: { has: obj => name in obj, get: obj => obj[name] },
    addInitializer: fn => initializers.push(fn),
  });
  if (replacement !== undefined) ctor.prototype[name] = replacement;
}

function __runInitializers(instance) {
  for (const init of initializers) init.call(instance);
}

class TurnCostService extends TypertRemoteService {
    static {
      const metadata = Symbol.metadata ? Object.create(TypertRemoteService[Symbol.metadata] ?? null) : undefined;
      for (const name of ["query", "sessionTotals", "quota", "ratesRead", "ratesWrite", "modelsSeen", "ratesEffective"]) {
        __esDecorate(this, name, metadata);
      }
      if (metadata) Object.defineProperty(this, Symbol.metadata, { value: metadata, configurable: true, writable: true });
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

    sessionQuery() {
      try {
        return this.ctx.get("sessionQuery");
      } catch {
        return undefined;
      }
    }

    kimiChild = null;
    cache = new Map();
    pendingFolds = new Map();
    quotaCache = new Map();

    constructor(ctx, config = {}) {
      super(ctx, "turnCost");
      __runInitializers(this);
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
        this.disposed = true;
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
      let rates = builtinRates();
      let routes = builtinQuotaRoutes();
      for (const path of new Set([this.ratesPathConfigured, this.editorRatesFile])) {
        if (!path) continue;
        try {
          const data = readRateFile(path);
          if (data == null) continue;
          // A broken price must never silently re-enable a disabled quota route.
          routes = mergeQuotaRoutes(routes, data);
          rates = mergeRates(rates, validateOverlay(data, warn));
        } catch {
          warn("Unreadable or invalid rate file, using the underlying price layer");
        }
      }
      this.rates = rates;
      this.quotaRoutes = routes;
      this.quotaCache.clear();
    }

    // A session read costs a replay. Share concurrent reads only for the same
    // live sequence. A fallback is never proof the official read has recovered.
    async foldFor(sessionId) {
      const live = this.liveSession(sessionId);
      const liveSeq = Number.isFinite(live?.seq) ? live.seq : undefined;
      const owner = live?.id === sessionId ? live : undefined;
      const pending = this.pendingFolds.get(sessionId);
      if (pending && pending.liveSeq === liveSeq && pending.owner === owner) return pending.run;
      const cached = this.cache.get(sessionId);
      if (liveSeq !== undefined && cached?.official && cached.liveSeq === liveSeq
          && cached.owner?.deref() === owner) {
        if (this.cache.size > 1) this.rememberFold(sessionId, cached);
        return cached;
      }
      const entry = { liveSeq, owner, run: this.foldOnce(sessionId, live, liveSeq) };
      this.pendingFolds.set(sessionId, entry);
      try {
        const fold = await entry.run;
        // A late result must not replace a newer read or survive unload.
        if (this.pendingFolds.get(sessionId) === entry) {
          if (owner && fold.official) fold.owner = new WeakRef(owner);
          this.rememberFold(sessionId, fold);
        }
        return fold;
      } finally {
        if (this.pendingFolds.get(sessionId) === entry) this.pendingFolds.delete(sessionId);
      }
    }

    rememberFold(sessionId, fold) {
      this.cache.delete(sessionId);
      this.cache.set(sessionId, fold);
      if (this.cache.size > MAX_CACHED_SESSIONS) this.cache.delete(this.cache.keys().next().value);
    }

    liveSession(sessionId) {
      try {
        return this.ctx.sessions.get(sessionId);
      } catch {
        return undefined;
      }
    }

    async foldOnce(sessionId, live, liveSeq) {
      const backend = this.sessionQuery();
      if (!backend) return this.foldFromLog(sessionId, live, liveSeq);
      if (typeof backend.observeSession === "function") {
        try {
          const lease = await backend.observeSession(sessionId, { projectionMode: "none" });
          try {
            // An unchanged revision may still refer to a replacement persistence
            // provider. Compare both keys without retaining the host's event log.
            if (lease.source === "prepared" && lease.data && lease.revision !== undefined) {
              const cached = this.cache.get(sessionId);
              if (cached?.revision === lease.revision && cached.data?.deref() === lease.data) return cached;
              const events = lease.events;
              if (Array.isArray(events)) {
                return { ...foldSessionEvents(events), data: new WeakRef(lease.data), revision: lease.revision };
              }
            } else if (lease.source === "live") {
              const events = lease.events;
              if (Array.isArray(events)) {
                return { ...foldSessionEvents(events), official: true, liveSeq: lease.cursor + 1 };
              }
            }
          } finally {
            lease[Symbol.dispose]();
          }
        } catch {
          // Older backends may support exact reads but not cold observations.
        }
      }
      let snapshot;
      try {
        snapshot = await backend.readSession(sessionId);
      } catch {
        // A missing backend or failed read falls back to disk + live events.
      }
      if (Array.isArray(snapshot?.events)) {
        // A historical replacement can have the same count and highest seq.
        if (liveSeq === undefined) {
          return foldSessionEvents(snapshot.events, { verify: true, previous: this.cache.get(sessionId) });
        }
        return { ...foldSessionEvents(snapshot.events), liveSeq, official: true };
      }
      const latest = this.liveSession(sessionId);
      return this.foldFromLog(sessionId, latest, Number.isFinite(latest?.seq) ? latest.seq : undefined);
    }

    async foldFromLog(sessionId, live, liveSeq) {
      const events = liveSnapshotEvents(live);
      const found = await findSessionFile(this.sessionsRoot, sessionId);
      if (!found) return { ...foldSessionEvents(events), liveSeq };
      const signature = `${found.file}:${found.size}:${found.mtimeMs}`;
      const cached = this.cache.get(sessionId);
      if (cached?.signature === signature && (live == null || (liveSeq !== undefined && cached.owner?.deref() === live))
          && cached.liveSeq === liveSeq && cached.liveCount === events.length) return cached;
      const current = foldSessionEvents(events);
      const disk = await readSessionEntry(found);
      const merged = new Map();
      for (const source of [disk, current]) {
        for (const sample of source.samples) merged.set(`${sample.turn}:${sample.step}`, sample);
      }
      return {
        signature, liveSeq, owner: live ? new WeakRef(live) : undefined,
        liveCount: events.length, samples: [...merged.values()],
        title: current.title ?? disk.title,
        messageTurns: { ...disk.messageTurns, ...current.messageTurns },
      };
    }

    // Derived results live only as long as the owning fold. Price changes
    // invalidate amounts without rebuilding the turn index or reading the log.
    async readouts(sessionId) {
      if (!isValidSessionId(sessionId)) return null;
      let fold;
      try {
        fold = await this.foldFor(sessionId);
      } catch {
        return null;
      }
      if (fold.view?.rates !== this.rates || fold.view?.routes !== this.quotaRoutes) {
        fold.view = { rates: this.rates, routes: this.quotaRoutes, turns: new Map() };
      }
      return fold;
    }

    async query(request) {
      const { sessionId, messageId } = request ?? {};
      if (typeof request?.turn !== "number" && typeof messageId !== "string") return null;
      const fold = await this.readouts(sessionId);
      if (!fold) return null;
      const turn = typeof request.turn === "number" ? request.turn : fold.messageTurns[messageId]?.turn;
      if (!Number.isFinite(turn)) return null;
      const { view } = fold;
      let result = view.turns.get(turn);
      if (!result) {
        fold.byTurn ??= Map.groupBy(fold.samples, sample => sample.turn);
        const samples = fold.byTurn.get(turn);
        if (!samples) return null;
        const provider = samples.find(sample => typeof sample.provider === "string")?.provider;
        result = {
          sessionId, turn, provider, requests: samples.length,
          ...costOfSession(samples, view.rates), ...turnDecodeTotals(samples),
        };
        view.turns.set(turn, result);
      }
      return { ...result, models: [...result.models] };
    }

    async sessionTotals(request) {
      const sessionId = request?.sessionId;
      const fold = await this.readouts(sessionId);
      if (!fold?.samples.length) return null;
      const { view } = fold;
      if (!view.total) {
        let last, kimiRoute;
        for (const sample of fold.samples) {
          if (kimiRoute === undefined && typeof sample.provider === "string"
              && view.routes[sample.provider]?.kind === "kimi-usages") kimiRoute = sample.provider;
          if (typeof sample.model === "string" && (!last || (sample.time ?? -Infinity) >= (last.time ?? -Infinity))) {
            last = sample;
          }
        }
        view.total = {
          sessionId, title: fold.title, lastModel: last?.model,
          lastProvider: typeof last?.provider === "string" && last.provider ? last.provider : undefined,
          kimiRoute, ...costOfSession(fold.samples, view.rates),
        };
      }
      return { ...view.total, models: [...view.total.models] };
    }

    // ── rates editor: read/write the hot-reloaded overlay file ───────────

    /**
     * Distinct `(provider, model)` pairs this session actually reported, most
     * used first — the editor's "read from this conversation" picker, so the
     * user never has to guess the provider's exact spelling.
     */
    async modelsSeen(request) {
      const sessionId = request?.sessionId;
      const fold = await this.readouts(sessionId);
      if (!fold) return null;
      if (!fold.modelCounts) {
        const counts = new Map();
        for (const { provider = "", model } of fold.samples) {
          if (typeof model !== "string" || !model) continue;
          const key = JSON.stringify([provider, model]);
          const row = counts.get(key);
          if (row) row.count++;
          else counts.set(key, { model, provider, count: 1 });
        }
        fold.modelCounts = [...counts.values()].sort((a, b) => b.count - a.count);
      }
      return { sessionId, models: fold.modelCounts.map(row => ({ ...row })) };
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
        return { builtin, custom, fx: normalizeFx(data?.fx), revision: modelRevision(data) };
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
      try {
        const fx = validateFx(request?.rates?.fx);
        const existing = readOverlay(this.editorRatesFile);
        // An old client that sends no fx table keeps the file's table; a
        // multi-currency editor always sends its table, so removals stick.
        const effectiveFx = fx ?? existing?.fx ?? {};
        const models = checkedModels(request?.rates?.models, undefined, effectiveFx);
        if (request.revision !== undefined && request.revision !== modelRevision(existing)) {
          return { ok: false, error: "rates-changed" };
        }
        const next = { ...existing, version: 1, currency: "CNY", models };
        if (fx !== undefined) next.fx = fx;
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
      if (this.disposed || this.kimiChild !== null) return;
      const child = spawn(...toolInvocation(kimiCli, ["web", "--no-open", "--port", "58627"], { stdio: "ignore" }));
      this.kimiChild = child;
      const forget = () => { if (this.kimiChild === child) this.kimiChild = null; };
      child.once("error", forget);
      child.once("exit", forget);
      const deadline = Date.now() + 20_000;
      while (this.kimiChild === child && Date.now() < deadline) {
        if (await probeKimiHealth(baseUrl)) return;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      // Never leave a half-dead child behind: stop what we started.
      if (this.kimiChild === child) await this.stopSelfKimiServer();
    }

    /** Shut down only a Kimi loopback server this plugin started. */
    async stopSelfKimiServer() {
      const child = this.kimiChild;
      this.kimiChild = null;
      if (!child || child.exitCode != null || child.signalCode != null) return;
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
      if (child.exitCode == null && child.signalCode == null) child.kill?.();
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
      let stdout;
      try {
        ({ stdout } = await execFileAsync(...toolInvocation(command, blArgs, { timeout: 20_000, maxBuffer: 1024 * 1024 })));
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
      const fetchedAt = Date.now();
      const routes = {};
      for (const id of Object.keys(this.quotaRoutes)) {
        if (request?.routeId !== undefined && request.routeId !== id) continue;
        const config = this.quotaRoutes[id];
        if (config) routes[id] = { ...await this.quotaForRoute(id, config) };
      }
      return {
        fetchedAt, routes,
        session: sessionId === undefined ? null : { sessionId, providers: sessionProviders },
      };
    }
}

export { TurnCostService, TurnCostService as default };
