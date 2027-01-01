/**
 * dsh-turn-cost — pure-function tests for lib/quota.js.
 * No deps, no network: `node --test` from the repo root.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeKimiLocalUsage, normalizeAliyunBl } from "../lib/quota.js";

test("normalizeKimiLocalUsage: loopback OAuth envelope → windows; garbage → null", () => {
  const payload = {
    data: {
      kind: "ok",
      summary: { limit: 100, used: 53, window: { duration: 5, timeUnit: "hour" }, reset_at: "2026-08-25T05:39:26Z" },
      limits: [{ limit: 100, used: 2, window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" } }],
      extra_usage: { balance_cents: 2879, monthly_used_cents: 87121, monthly_charge_limit_cents: 100000 },
    },
  };
  const out = normalizeKimiLocalUsage(payload, Date.UTC(2026, 7, 25, 4, 0, 0));
  assert.ok(out !== null);
  assert.deepEqual(out.windows.map((w) => w.name), ["5h", "5h"]);
  assert.equal(out.windows[0].remaining, 47);
  assert.equal(out.booster.balanceCny, 28.79);
  assert.equal(normalizeKimiLocalUsage({ data: { kind: "err" } }), null);
  assert.equal(normalizeKimiLocalUsage(null), null);
});

test("normalizeAliyunBl: per-week percentage shape and Credits fallback", () => {
  const pct = normalizeAliyunBl({ per1WeekPercentage: 0.155, per1WeekResetTime: 1786022400000 });
  assert.ok(pct !== null);
  assert.equal(pct.usedPercent, 0.155);
  assert.equal(pct.remainingPercent, 0.845);
  assert.ok(typeof pct.expireAt === "string");
  const credits = normalizeAliyunBl({ total: 1000, used: 400, remaining: 600, expireAt: "2026-08-31" });
  assert.equal(credits.usedPercent, 0.4);
  assert.equal(credits.remainingPercent, 0.6);
  assert.equal(credits.expireAt, "2026-08-31");
  assert.equal(normalizeAliyunBl({}), null);
  assert.equal(normalizeAliyunBl(null), null);
});

test("missing or malformed numbers never mean zero usage or a full quota", () => {
  for (const value of [null, "", "   ", false, [], [0], {}, { toString: 1 }, -1, "0x0"]) {
    assert.equal(normalizeAliyunBl({ per1WeekPercentage: value }), null);
    assert.equal(normalizeAliyunBl({ total: 100, used: value }), null);
    assert.equal(normalizeKimiLocalUsage({
      data: { kind: "ok", summary: { label: "Weekly limit", limit: 100, used: value } },
    }), null);
  }
  assert.equal(normalizeAliyunBl({ per1WeekPercentage: " 0 " }).remainingPercent, 1);
  assert.equal(normalizeAliyunBl({ per1WeekPercentage: 1 }).remainingPercent, 0);
});

test("Kimi retains valid windows without inventing a balance or reset time", () => {
  const data = {
    kind: "ok", limits: {}, extra_usage: { balance_cents: null, monthly_used_cents: "0" },
    summary: { label: "Weekly limit", limit: "100", used: "10", reset_hint: "in 9999999999999d" },
  };
  const out = normalizeKimiLocalUsage({ data });
  assert.equal(out.windows[0].remaining, 90);
  assert.equal(out.windows[0].resetAt, undefined);
  assert.equal(out.booster.balanceCny, null);
  assert.equal(out.booster.monthlyUsedCny, 0);
  data.summary.used = 0.5;
  assert.equal(normalizeKimiLocalUsage({ data }), null);
  data.limits = [{ limit: 40, used: 50, window: { duration: 1, timeUnit: "TIME_UNIT_WEEK" } }];
  assert.equal(normalizeKimiLocalUsage({ data }).windows[0].remaining, 0);
});

test("Aliyun accepts valid partial Credits data and rejects impossible shares", () => {
  for (const per1WeekResetTime of [null, "", false, 8_640_000_000_000_001, Number.MAX_VALUE]) {
    const out = normalizeAliyunBl({ per1WeekPercentage: "0.25", per1WeekResetTime });
    assert.equal(out.remainingPercent, 0.75);
    assert.equal(out.expireAt, undefined);
  }
  assert.equal(normalizeAliyunBl({ per1WeekPercentage: null, total: 10, used: 2.5 }).remainingPercent, 0.75);
  assert.equal(normalizeAliyunBl({ usedValue: "3", surplus: 1 }).remainingPercent, 0.25);
  assert.equal(normalizeAliyunBl({ TotalValue: 5, TotalSurplusValue: 0 }).remainingPercent, 0);
  for (const credit of [{ used: 2 }, { total: 0, used: 0 }, { total: 10, used: 11 },
    { total: 10, remaining: 11 }, { total: 10, used: 9, remaining: 9 },
    { total: 10, used: 0, remaining: -1 }, { total: -1, used: 0, remaining: 10 }]) {
    assert.equal(normalizeAliyunBl(credit), null);
  }
});
