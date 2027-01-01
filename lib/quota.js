const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

// Number(null), Number("") and Number(false) would all report zero usage.
function amount(value) {
  if (typeof value === "string" && /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    value = Number(value);
  }
  return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
}

function cny(value) {
  const cents = amount(value);
  return Number.isInteger(cents) ? cents / 100 : null;
}

const UNIT_MS = { minute: MINUTE_MS, hour: HOUR_MS, day: DAY_MS, week: 7 * DAY_MS };

function kimiWindowMs({ window, label }) {
  const duration = amount(window?.duration);
  const raw = window?.timeUnit ?? window?.unit;
  const unit = typeof raw === "string" ? raw.replace(/^TIME_UNIT_/, "").toLowerCase() : "";
  if (duration && Object.hasOwn(UNIT_MS, unit)) return duration * UNIT_MS[unit];
  if (typeof label !== "string") return null;
  const hours = label.match(/(\d+(?:\.\d+)?)\s*h\b/i);
  if (hours !== null) return Number(hours[1]) * HOUR_MS;
  if (/week/i.test(label)) return 7 * DAY_MS;
  const days = label.match(/(\d+(?:\.\d+)?)\s*d\b/i);
  return days === null ? null : Number(days[1]) * DAY_MS;
}

function resetAtFromHint(hint, nowMs) {
  if (typeof hint !== "string") return undefined;
  let delta = 0;
  for (const match of hint.matchAll(/(\d+)\s*([dhm])\b/gi)) {
    const unit = match[2].toLowerCase();
    delta += Number(match[1]) * (unit === "d" ? DAY_MS : unit === "h" ? HOUR_MS : MINUTE_MS);
  }
  return delta > 0 && Number.isFinite(nowMs) ? new Date(nowMs + delta).toJSON() ?? undefined : undefined;
}

function localUsageWindow(row, nowMs) {
  const limit = amount(row?.limit);
  const used = amount(row?.used);
  if (!Number.isInteger(limit) || limit === 0 || !Number.isInteger(used)) return null;
  const durationMs = kimiWindowMs(row);
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) return null;
  const hours = durationMs / HOUR_MS;
  return {
    name: durationMs === 7 * DAY_MS ? "7d" : Number.isInteger(hours) ? `${hours}h` : `${durationMs / MINUTE_MS}min`,
    durationMs,
    limit,
    used,
    remaining: Math.max(0, limit - used),
    resetAt: typeof row.reset_at === "string" && row.reset_at.trim() ? row.reset_at : resetAtFromHint(row.reset_hint, nowMs),
  };
}

/**
 * Normalize the official local Kimi Code server's
 * `GET /api/v1/oauth/usage` envelope. This is an internal seam only.
 */
export function normalizeKimiLocalUsage(payload, nowMs = Date.now()) {
  const data = payload?.data;
  if (data?.kind !== "ok") return null;
  const limits = Array.isArray(data.limits) ? data.limits : [];
  const windows = [data.summary, ...limits].map(row => localUsageWindow(row, nowMs)).filter(Boolean);
  if (!windows.length) return null;
  const extra = data.extra_usage;
  const booster = extra === null || typeof extra !== "object" ? undefined : {
    balanceCny: cny(extra.balance_cents),
    monthlyUsedCny: cny(extra.monthly_used_cents),
    monthlyLimitCny: cny(extra.monthly_charge_limit_cents),
  };
  return { windows, booster };
}

/**
 * Normalize `bl usage token-plan --output json` output. The live CLI shape is
 * `{ per1WeekPercentage, per1WeekResetTime }`; an unrecognized shape returns
 * null so the caller can isolate it as an unavailable route.
 */
export function normalizeAliyunBl(payload) {
  if (payload === null || typeof payload !== "object") return null;
  const pct = amount(payload.per1WeekPercentage);
  if (pct !== null && pct <= 1) {
    const resetMs = amount(payload.per1WeekResetTime);
    return {
      usedPercent: pct,
      remainingPercent: 1 - pct,
      expireAt: resetMs === null ? undefined : new Date(resetMs).toJSON() ?? undefined,
    };
  }
  // Infer missing fields only. A contradictory reading must not become a plausible share.
  function pick(...keys) {
    const key = keys.find(k => Object.hasOwn(payload, k) && payload[k] != null);
    return key === undefined ? undefined : payload[key];
  }
  const credit = raw => raw == null ? null : amount(raw) ?? NaN;
  const used = credit(pick("used", "usedValue", "UsedValue"));
  let remaining = credit(pick("remaining", "surplus", "totalSurplusValue", "TotalSurplusValue"));
  let total = credit(pick("total", "totalValue", "TotalValue", "limit"));
  if ([used, remaining, total].some(Number.isNaN)) return null;
  if (used !== null && remaining !== null) total ??= amount(used + remaining);
  if (!total || (used === null && remaining === null)) return null;
  remaining ??= total - used;
  if (remaining < 0 || remaining > total || used > total) return null;
  if (used !== null && Math.abs(used + remaining - total) > total * Number.EPSILON) return null;
  const expireRaw = pick("expireAt", "nearestExpireDate", "NearestExpireDate");
  return {
    usedPercent: used === null ? null : used / total,
    remainingPercent: remaining / total,
    expireAt: typeof expireRaw === "string" && expireRaw.trim() ? expireRaw : undefined,
  };
}
