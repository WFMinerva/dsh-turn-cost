/**
 * Type declarations for the dsh-turn-cost host half.
 *
 * The implementation is plain JavaScript (`lib/index.js`), so these declarations
 * are maintained by hand rather than generated. They cover the public surface a
 * host consumes: the Cordis plugin entry (class form), its injected services,
 * and the Typert Remote methods the Web client calls through `ctx.remote`.
 */
import type { Context } from "@deepseek-ai/cordis";
import type Schema from "@deepseek-ai/schemastery";

/** One step's provider-reported usage, priced at the rate in force at `time`. */
export interface TurnCostBuckets {
  /** Input tokens billed at the uncached input rate. */
  inputTokens: number;
  /** Output/completion tokens. */
  outputTokens: number;
  /** Prompt tokens served from the provider's cache. */
  cacheReadTokens: number;
  /** Prompt tokens written to cache. Priced when the card sets cacheWrite. */
  cacheWriteTokens: number;
}

/** Aggregate for one turn or one whole session. */
export interface TurnCostAggregate extends TurnCostBuckets {
  /** Estimated cost in the rate table's currency. Never a bill. */
  cost: number;
  /** Cache-read share of prompt-side input, or null when there was no input. */
  cacheHitRate: number | null;
  /** Total steps considered, including those without a price. */
  steps: number;
  /** Steps that had a rate entry. */
  priced: number;
  /** Steps excluded from `cost` because no rate entry matched. */
  unpriced: number;
  /** Model names observed across the steps. */
  models: string[];
  /** Earliest step timestamp, when recorded. */
  firstTime?: number;
  /** Latest step timestamp, when recorded. */
  lastTime?: number;
}

/** Result of `turnCost/query`. */
export interface TurnCostQueryResult extends TurnCostAggregate {
  sessionId: string;
  turn: number;
  /** Provider route that served the turn, when the log recorded one. */
  provider?: string;
  /** Provider requests the turn folded into. */
  requests: number;
  /** Summed decode time over the turn's assembled steps, ms. Present only when a decode span was recorded. */
  decodeMs?: number;
  /** Provider-reported output tokens over the same steps. Present with a decode span. */
  decodeTokens?: number;
}

/** Result of `turnCost/sessionTotals`. */
export interface TurnCostSessionTotals extends TurnCostAggregate {
  sessionId: string;
  /** Durable session title, when the log recorded one. */
  title?: string;
  /** Model of the latest provider-reported sample (most recent request), when recorded. */
  lastModel?: string;
  /** Provider of the latest provider-reported sample, when recorded. */
  lastProvider?: string;
  /** First configured Kimi route used anywhere in the session, for the dock. */
  kimiRoute?: string;
}

/** Stable failure codes the quota endpoint reports instead of throwing. */
export type QuotaErrorCode =
  | "kimi-server-token-not-found"
  | "kimi-server-unavailable"
  | "kimi-output-unrecognized"
  | "bl-not-found"
  | "bl-failed"
  | "bl-output-not-json"
  | "bl-output-unrecognized";

/** One subscription route's live reading. */
export interface QuotaRouteResult {
  kind: string;
  ok: boolean;
  error?: string | QuotaErrorCode;
  windows?: Array<{ name: string; remaining?: number; [key: string]: unknown }>;
  booster?: { balanceCny?: number; [key: string]: unknown };
  remainingPercent?: number;
  [key: string]: unknown;
}

/** Result of `turnCost/quota`. */
export interface QuotaSnapshot {
  fetchedAt: number;
  session: { sessionId: string; providers: string[] } | null;
  routes: Record<string, QuotaRouteResult>;
}

/** CNY per-million-token prices for one flat or peak/off-peak bucket. */
export interface TurnCostRatePrices {
  input?: number;
  cacheRead?: number;
  cacheWrite?: number;
  output?: number;
}

/** One editable rate entry: flat prices, or tiered with both peak and offPeak buckets. */
export interface TurnCostRateEntry extends TurnCostRatePrices {
  peak?: TurnCostRatePrices;
  offPeak?: TurnCostRatePrices;
  /** Handwritten previous cards, each with an exclusive end time in epoch milliseconds. */
  history?: Array<Omit<TurnCostRateEntry, "history"> & { before: number }>;
  /**
   * The currency of this entry's prices. Absent (or "CNY") means yuan;
   * anything else needs a matching `fx` rate, and pricing converts to CNY
   * at cost time. History snapshots share the entry's currency.
   */
  currency?: string;
  note?: string;
}

/** fx rates: `1 unit of <code> = <rate> CNY`. */
export type TurnCostFxTable = Record<string, number>;

/** The editor-managed overlay file (`~/.dsh/turn-cost-rates.json`). */
export interface TurnCostRatesFile {
  version: 1;
  /** The display currency; amounts always convert to and show as CNY. */
  currency: "CNY";
  fx?: TurnCostFxTable;
  models: Record<string, TurnCostRateEntry>;
}

/** One model entry in a rates list. */
export interface TurnCostRateListItem {
  id: string;
  entry: TurnCostRateEntry;
}

/** Result of `turnCost/ratesEffective`. */
export interface TurnCostRatesEffective {
  /** Send back on save to protect edits made in another window. */
  revision: string;
  /** Built-in read-only DeepSeek CNY card entries. */
  builtin: TurnCostRateListItem[];
  /** Entries currently in the editor-managed overlay. */
  custom: TurnCostRateListItem[];
  /** The overlay's fx table, normalized to positive numbers. */
  fx: TurnCostFxTable;
}

/** One `(provider, model)` pair observed in a session, with how often it appeared. */
export interface TurnCostModelSeen {
  model: string;
  provider: string;
  count: number;
}

/** Result of `turnCost/modelsSeen`. */
export interface TurnCostModelsSeen {
  sessionId: string;
  /** Most used first. */
  models: TurnCostModelSeen[];
}

/** Result value of `turnCost/ratesWrite`. */
export interface TurnCostRatesWriteResult {
  ok: boolean;
  error?: string;
  revision?: string;
}

/** Validated plugin configuration (`ratesPath` is optional). */
export interface TurnCostConfig {
  /** Absolute path to a custom rate-table JSON overlaid on the built-in card. */
  ratesPath?: string;
}

/**
 * The `turnCost` host service.
 *
 * Registered as `ctx.turnCost`; the Remote gateway discovers `turnCost/query`,
 * `turnCost/sessionTotals` and `turnCost/quota` through the Typert SRC binding,
 * so no generated descriptor is needed.
 */
export declare class TurnCostService {
  static readonly inject: readonly string[];
  static readonly Config: Schema<TurnCostConfig>;

  constructor(ctx: Context, config?: TurnCostConfig);

  /**
   * Estimated cost of one turn, or null when the turn has no usage.
   *
   * Address the turn either by number (`turn`) or by the id of an assistant
   * message inside it (`messageId`), which the host resolves against the
   * session's own log.
   */
  query(request: { sessionId: string; turn?: number; messageId?: string }): Promise<TurnCostQueryResult | null>;
  /** Whole-session aggregate, or null when the session has no usage. */
  sessionTotals(request: { sessionId: string }): Promise<TurnCostSessionTotals | null>;
  /** Live reading for one configured route, or all routes if routeId is omitted. */
  quota(request?: { sessionId?: string; routeId?: string }): Promise<QuotaSnapshot>;
  /** Read the parsed editor overlay file, or null when none is saved. */
  ratesRead(request?: Record<string, never>): Promise<TurnCostRatesFile | null>;
  /** Validate and write the editor overlay; returns validation/IO failure in-band. */
  ratesWrite(request: {
    rates: TurnCostRatesFile;
    revision?: string;
    /** Original model id for each edited row, null for new rows. */
    sourceIds?: Record<string, string | null>;
  }): Promise<TurnCostRatesWriteResult>;
  /** Distinct `(provider, model)` pairs a session used, most used first. */
  modelsSeen(request: { sessionId: string }): Promise<TurnCostModelsSeen | null>;
  /** Built-in read-only card plus the current editor overlay. */
  ratesEffective(request?: Record<string, never>): Promise<TurnCostRatesEffective | { error: string }>;
}

export default TurnCostService;
