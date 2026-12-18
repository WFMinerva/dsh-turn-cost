/**
 * dsh-turn-cost browser bundle.
 *
 * Two surfaces, both fed by provider-reported usage priced at the host's
 * effective rate table (built-in official DeepSeek CNY card, optionally
 * overlaid by the user's rates.json):
 *
 * 1. `conversation.chat.assistant-actions` — per-turn gray cost line under
 *    every closing assistant message (the original badge).
 * 2. `conversation.composer.dock` — whole-session readout beside the shipped
 *    stats line ("本会话 ¥X.XX · N token · 缓存读 N%").
 *
 * Subscription-route sessions (Kimi / Aliyun Token Plan) append the live
 * official window readout (Kimi: 7-day weekly remaining + booster wallet
 * balance in CNY; Qwen: 7-day quota remaining share).
 *
 * Failures render nothing — the plugin is informational and never blocks
 * the UI. Built by hand in the client module format (lazy CJS factory
 * registered through window.__ModuleLoader__) — no bundler step is needed.
 */
window.__ModuleLoader__.load({
	id: "dsh-turn-cost",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");

		//#region lib/client/locales
		/** Dictionary namespace owned by this plugin. */
		const NS = "turnCost";
		/** Simplified Chinese dictionary (the key-set source of truth). */
		const zh = {
			"badge.line": "本轮 {cost} · {tokens} token · 缓存读 {cache}",
			"badge.tokensOnly": "本轮 {tokens} token · 缓存读 {cache}",
			"badge.speed": "{tps} tok/s",
			"badge.title": "本轮预计费用（人民币，本地费率表，不构成账单）；订阅路由按 0 价登记只显 token",
			"badge.quota": "本轮 {tokens} token · 7 天还剩 {remaining} 次 · 余额 ¥{balance}",
			"badge.quotaNoBooster": "本轮 {tokens} token · 7 天还剩 {remaining} 次",
			"badge.quotaTitle": "Kimi 订阅：7 天周额度剩余次数 + 加油包余额（人民币）来自本机 Kimi Code OAuth 服务；官方未提供可靠的单轮消耗归因，故不显示消耗百分比",
			"badge.qwen": "本轮 {tokens} token · 剩余 {remaining}",
			"display.fields": "底栏显示 · dsh-turn-cost",
			"display.cost": "会话费用",
			"display.models": "模型名",
			"display.tokens": "Token 数",
			"display.cache": "缓存命中率",
			"display.quota": "Kimi 额度",
			"display.only": "仅费用",
			"display.all": "全部显示",
			"display.amount": "本会话 {cost}",
			"display.usage": "{tokens} token",
			"display.hit": "缓存读 {cache}",
			"display.error": "费用查询失败",
			"display.missing": "未计价",
			"display.loading": "查询中",
			"badge.qwenTitle": "阿里 Token Plan：7 天限额剩余比例（官方读数）；单轮 Credits 无法精确归因，故不显示消耗百分比",
			"dock.line": "{models} · 本会话 {cost} · {tokens} token · 缓存读 {cache}",
			"dock.tokensOnly": "{models} · 本会话 {tokens} token · 缓存读 {cache}",
			"dock.title": "本会话累计（模型名读自对话日志，token 口径与官方统计条一致）；官方按量路由显示金额，订阅路由只显 token",
			"dock.failed": "费用查询失败 · 本会话 {tokens} token · 缓存读 {cache}",
			"dock.failedTitle": "本插件没能从宿主取到费用（{code}）；此行的 token 与缓存读来自官方统计条，不是本插件的计费结果。失败详情已打印到浏览器控制台",
			"dock.unpriced": "未计费 · 本会话 {tokens} token · 缓存读 {cache}",
			"dock.unpricedTitle": "宿主读到了该会话，但其中没有任何可计费的用量样本（空会话，或日志里没有 provider 上报的 usage）",
			"dock.pending": "查询中 · 本会话 {tokens} token · 缓存读 {cache}",
			"dock.pendingTitle": "正在向宿主查询本会话费用…",
			"dock.quota": " · 7 天还剩 {remaining} 次 · 余额 ¥{balance}",
			"dock.quotaNoBooster": " · 7 天还剩 {remaining} 次",
			"dock.quotaTitle": "Kimi 订阅 7 天周额度：剩余次数与加油包余额来自本机 Kimi Code OAuth 服务，不把请求次数伪装成额度消耗",
		};
		/** English dictionary (same key set). */
		const en = {
			"badge.line": "Turn {cost} · {tokens} tokens · {cache} cached",
			"badge.tokensOnly": "Turn {tokens} tokens · {cache} cached",
			"badge.speed": "{tps} tok/s",
			"badge.title": "Estimated turn cost (CNY, local rate table — not a bill); subscription routes are registered at 0 and only count tokens",
			"badge.quota": "Turn {tokens} tokens · 7d {remaining} left · ¥{balance} balance",
			"badge.quotaNoBooster": "Turn {tokens} tokens · 7d {remaining} left",
			"badge.quotaTitle": "Kimi subscription: 7-day weekly remaining count and booster wallet balance (CNY) come from the local Kimi Code OAuth service; no reliable per-turn attribution is available, so no consumption share is shown",
			"badge.qwen": "Turn {tokens} tokens · {remaining} left",
			"badge.qwenTitle": "Alibaba Token Plan: 7-day quota remaining share (official reading); per-turn Credits can't be attributed, so no consumption share is shown",
			"display.fields": "Session bar · dsh-turn-cost",
			"display.cost": "Cost",
			"display.models": "Models",
			"display.tokens": "Tokens",
			"display.cache": "Cache hit rate",
			"display.quota": "Kimi quota",
			"display.only": "Cost only",
			"display.all": "Show all",
			"display.amount": "Session {cost}",
			"display.usage": "{tokens} tokens",
			"display.hit": "{cache} cached",
			"display.error": "Cost query failed",
			"display.missing": "Not priced",
			"display.loading": "Checking cost",
			"dock.line": "{models} · Session {cost} · {tokens} tokens · {cache} cached",
			"dock.tokensOnly": "{models} · Session {tokens} tokens · {cache} cached",
			"dock.title": "Whole-session totals (model names read from the conversation log; token accounting matches the shipped stats line); pay-as-you-go routes show money, subscription routes show tokens only",
			"dock.failed": "Cost query failed · Session {tokens} tokens · {cache} cached",
			"dock.failedTitle": "This plugin could not obtain the cost from the host ({code}); the tokens and cache share on this line come from the shipped stats bar, not from this plugin's pricing. The failure is reported on the browser console",
			"dock.unpriced": "Not priced · Session {tokens} tokens · {cache} cached",
			"dock.unpricedTitle": "The host read this session but found no priceable usage samples (empty session, or no provider-reported usage in its log)",
			"dock.pending": "Querying · Session {tokens} tokens · {cache} cached",
			"dock.pendingTitle": "Querying the host for this session's cost…",
			"dock.quota": " · 7d {remaining} left · ¥{balance} balance",
			"dock.quotaNoBooster": " · 7d {remaining} left",
			"dock.quotaTitle": "Kimi subscription 7-day weekly window: remaining count and booster balance come from the local Kimi Code OAuth service; request counts are not presented as quota consumption",
		};
		//#endregion

		//#region lib/client/styles
		// Use the same secondary text metrics as the DSH conversation statistics.
		const css = `
		.dsh-turn-cost-badge,.dsh-turn-cost-dock {
			color:var(--dsw-alias-label-tertiary,#8b949e);
			font-size:calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
			line-height:calc(20px + var(--dsh-content-font-delta-secondary, 0px));
			font-variant-numeric:tabular-nums;
			overflow-wrap:anywhere;
		}
		.dsh-turn-cost-badge {margin:0 8px}
		.dsh-turn-cost-settings {display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;padding:14px 0;font-size:var(--dsh-content-font-size,14px)}
		.dsh-turn-cost-settings strong {flex-basis:100%;font-weight:500}
		.dsh-turn-cost-settings label {display:inline-flex;align-items:center;gap:5px;cursor:pointer}
		.dsh-turn-cost-settings button {font:inherit;color:inherit;background:transparent;border:1px solid var(--dsw-alias-label-tertiary,#8b949e);padding:3px 9px;border-radius:6px;cursor:pointer}
		.dsh-turn-cost-settings button:hover {background:var(--dsw-alias-interactive-bg-hover)}
		`;
		function injectStyles() {
			if (typeof document === "undefined") return () => {};
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-turn-cost";
			tag.textContent = css;
			document.head.appendChild(tag);
			return () => {
				tag.remove();
			};
		}
		//#endregion

		//#region lib/client/format
		/** CNY amount: two decimals, tiny amounts shown as <¥0.01. */
		function formatCost(cost) {
			if (!Number.isFinite(cost) || cost <= 0) return "¥0.00";
			if (cost < 0.005) return "<¥0.01";
			return `¥${cost.toFixed(2)}`;
		}
		/** Token count: 万 unit at 10k and above. */
		function formatTokens(tokens) {
			if (tokens >= 10000) {
				const wan = tokens / 10000;
				return `${wan >= 100 ? Math.round(wan) : Math.round(wan * 10) / 10}万`;
			}
			return String(Math.round(tokens));
		}
		/**
		 * Cache-hit ratio as a percent string, or null when unknown. A real miss
		 * is never rounded up to a flat `100%` (nor a real hit down to `0%`): an
		 * approximate figure must not claim an exact extreme it did not reach,
		 * and the shipped stats bar shows the same share with one decimal.
		 */
		function formatCacheHit(rate) {
			if (typeof rate !== "number" || !Number.isFinite(rate)) return null;
			const pct = rate * 100;
			if (pct > 99 && pct < 100) return `${pct.toFixed(1)}%`;
			if (pct > 0 && pct < 1) return "<1%";
			return `${Math.round(pct)}%`;
		}
		/**
		 * Decode throughput formatted like the shipped stats pill: whole numbers
		 * from ten up, one decimal below, with a floor label for tiny positive
		 * speeds that would round to zero. Null when the turn reported no decode
		 * span or no output tokens, so the caller omits the reading instead of
		 * inventing one.
		 */
		function formatTokensPerSecond(tokens, ms) {
			if (!Number.isFinite(tokens) || !Number.isFinite(ms) || ms <= 0 || tokens <= 0) return null;
			const tps = tokens / (ms / 1000);
			if (!Number.isFinite(tps)) return null;
			const rounded = tps >= 10 ? Math.round(tps) : Math.round(tps * 10) / 10;
			return rounded === 0 ? "<0.1" : String(rounded);
		}
		/** Window share as a percent string ("<1%" for tiny nonzero shares). */
		function formatShare(share) {
			if (typeof share !== "number" || !Number.isFinite(share)) return "--";
			const pct = share * 100;
			if (pct > 0 && pct < 1) return "<1%";
			return `${Math.round(pct)}%`;
		}
		/** CNY figure from the quota endpoints (booster wallet etc.). */
		function formatCny(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return "--";
			return value.toFixed(2);
		}
		//#endregion

		//#region lib/client/TurnCostBadge
		/** Per-(session, message) RPC promise cache: the badge remounts often. */
		const rpcCache = new Map();

		/**
		 * The badge component: reads the turn that produced this assistant
		 * message (resolved host-side from the session log) and renders one gray
		 * metadata line. `messageId` is the slot owner's own currency — the host
		 * maps it to its turn, so the browser never re-derives the chat tree.
		 */
		function TurnCostBadge({ messageId, sessionId, t, queryCost, queryQuota }) {
			const [outcome, setOutcome] = react.useState(null);
			const [quota, setQuota] = react.useState(null);
			react.useEffect(() => {
				if (messageId === undefined || sessionId === undefined) {
					setOutcome(null);
					setQuota(null);
					return;
				}
				const key = `${sessionId}\u0000${messageId}`;
				let pending = rpcCache.get(key);
				if (pending === undefined) {
					// Failure (or a not-yet-ready null) is not cached, so a later
					// remount retries instead of pinning the badge invisible.
					pending = queryCost(sessionId, messageId).then((value) => {
						if (value.ok !== true || value.value === null) rpcCache.delete(key);
						return value;
					});
					rpcCache.set(key, pending);
					if (rpcCache.size > 200) {
						const oldest = rpcCache.keys().next().value;
						if (oldest !== undefined) rpcCache.delete(oldest);
					}
				}
				let live = true;
				pending.then((value) => {
					if (live) setOutcome(value);
				});
				// Quota is session-level and host TTL-cached; needed only for the
				// subscription routes to append the window readout.
				queryQuota(sessionId).then((value) => {
					if (live && value.ok === true && value.value !== null) setQuota(value.value);
				});
				return () => {
					live = false;
				};
			}, [messageId, sessionId, queryCost, queryQuota]);
			// The badge stays quiet when the host cannot price this turn (the
			// failure is reported on the console by `rpc`), so a metadata row is
			// never added for nothing.
			if (outcome === null || outcome.ok !== true || outcome.value === null) return null;
			const result = outcome.value;
			const tokens = formatTokens(result.inputTokens + result.cacheReadTokens + result.outputTokens);
			const cache = formatCacheHit(result.cacheHitRate) ?? "--";
			const speed = formatTokensPerSecond(result.decodeTokens, result.decodeMs);
			const speedSuffix = speed === null ? "" : ` · ${t("badge.speed", { tps: speed })}`;
			// Subscription routes read the quota windows; pay-as-you-go routes
			// (DeepSeek official) keep the money line.
			if (result.provider === "kimi-coding") {
				const route = quota?.routes?.["kimi-coding"];
				if (route?.ok === true) {
					const win7d = (route.windows ?? []).find((w) => w.name === "7d");
					const balance = route.booster?.balanceCny;
					if (win7d !== undefined) {
						const remaining = win7d.remaining;
						const title = t("badge.quotaTitle");
						if (typeof balance === "number" && Number.isFinite(balance)) {
							return react_jsx_runtime.jsx("span", {
								className: "dsh-turn-cost-badge",
								title,
								children: t("badge.quota", { tokens, remaining, balance: formatCny(balance) }) + speedSuffix,
							});
						}
						return react_jsx_runtime.jsx("span", {
							className: "dsh-turn-cost-badge",
							title,
							children: t("badge.quotaNoBooster", { tokens, remaining }) + speedSuffix,
						});
					}
				}
			}
			// Legacy sessions may carry the older provider id `qwen-token-plan`
			// (pre-rename); treat both as the same Token Plan route.
			if (result.provider === "qwen-token-plan-cn" || result.provider === "qwen-token-plan") {
				const route = quota?.routes?.["qwen-token-plan-cn"];
				if (route?.ok === true && typeof route.remainingPercent === "number") {
					return react_jsx_runtime.jsx("span", {
						className: "dsh-turn-cost-badge",
						title: t("badge.qwenTitle"),
						children: t("badge.qwen", { tokens, remaining: formatShare(route.remainingPercent) }) + speedSuffix,
					});
				}
			}
			const line = result.cost > 0
				? t("badge.line", { cost: formatCost(result.cost), tokens, cache })
				: t("badge.tokensOnly", { tokens, cache });
			return react_jsx_runtime.jsx("span", {
				className: "dsh-turn-cost-badge",
				title: t("badge.title"),
				children: line + speedSuffix,
			});
		}
		//#endregion

		// Only display choices are stored here. Never persist session or RPC data.
		const preferenceKey = "dsh-turn-cost.dock.v1";
		const fieldNames = ["cost", "models", "tokens", "cache", "quota"];
		function parseFields(raw) {
			try {
				const saved = JSON.parse(raw);
				if (Array.isArray(saved) && saved.every(name => fieldNames.includes(name))) return [...new Set(saved)];
			} catch { /* Use defaults for malformed preferences. */ }
			return fieldNames;
		}
		let fields = fieldNames;
		try { fields = parseFields(window.localStorage.getItem(preferenceKey)); } catch { /* storage disabled */ }
		const listeners = new Set();
		function publishFields(next) {
			fields = next;
			for (const notify of listeners) notify();
		}
		function saveFields(next) {
			try { window.localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* in-memory only */ }
			publishFields(next);
		}
		function onStorage(event) {
			if (event.key === preferenceKey || event.key === null) publishFields(parseFields(event.newValue));
		}
		function subscribe(notify) {
			if (!listeners.size) window.addEventListener("storage", onStorage);
			listeners.add(notify);
			return () => {
				listeners.delete(notify);
				if (!listeners.size) window.removeEventListener("storage", onStorage);
			};
		}
		function useFields() {
			return react.useSyncExternalStore(subscribe, () => fields);
		}
		function DockSettings({ t }) {
			const selected = useFields();
			const { jsx, jsxs } = react_jsx_runtime;
			return jsxs("div", {
				className: "dsh-turn-cost-settings", role: "group", "aria-label": t("display.fields"),
				children: [
					jsx("strong", { children: t("display.fields") }),
					fieldNames.map(name => jsxs("label", {
						children: [
							jsx("input", {
								type: "checkbox", checked: selected.includes(name),
								onChange: event => saveFields(event.target.checked
									? [...selected, name] : selected.filter(key => key !== name)),
							}),
							t("display." + name),
						],
					}, name)),
					jsx("button", { type: "button", onClick: () => saveFields(["cost"]), children: t("display.only") }),
					jsx("button", { type: "button", onClick: () => saveFields(fieldNames), children: t("display.all") }),
				],
			});
		}

		//#region lib/client/SessionDockLine
		/** Sum the four disjoint tokenUsage buckets (projection or host row). */
		function usageTotal(u) {
			if (u === null || typeof u !== "object") return 0;
			return (Number(u.uncachedInputTokens ?? u.inputTokens) || 0)
				+ (Number(u.cacheReadTokens) || 0)
				+ (Number(u.cacheWriteTokens) || 0)
				+ (Number(u.outputTokens) || 0);
		}
		/** Cache-hit share of prompt-side input, matching the shipped stats line. */
		function cacheRateOf(u) {
			if (u === null || typeof u !== "object") return null;
			const input = Number(u.uncachedInputTokens ?? u.inputTokens) || 0;
			const read = Number(u.cacheReadTokens) || 0;
			return input + read > 0 ? read / (input + read) : null;
		}

		/**
		 * Whole-session readout for the composer dock (the band the shipped
		 * stats line lives in): priced totals from the host
		 * (`turnCost/sessionTotals`), model names from the session's own log,
		 * and — for sessions on a Kimi subscription route — the live window
		 * readout appended from `turnCost/quota`.
		 *
		 * The figure is only ever the host's answer. Whenever that answer is
		 * missing the line says so instead of borrowing the official token
		 * counts as if they were priced: a token-only row must never be mistaken
		 * for a successful cost query (see `rpc` for the console report).
		 * Re-fetched when the live `tokenUsage` projection moves, debounced, and
		 * immediately on a session switch so a streaming turn cannot starve the
		 * first read.
		 */
		function SessionDockLine({ sessionId, useProjection, t, querySessionTotals, queryQuota }) {
			// useProjection is framework-provided for session-scope slots; the
			// guard only matters in a stripped-down assembly (absent forever,
			// never mid-life, so hook order stays constant).
			const usage = typeof useProjection === "function" ? useProjection("tokenUsage") : undefined;
			const selected = useFields();
			const showQuota = selected.includes("quota");
			const visible = selected.length > 0;
			const stamp = usageTotal(usage);
			const [outcome, setOutcome] = react.useState(null);
			const [quota, setQuota] = react.useState(null);
			const prevSession = react.useRef(undefined);
			react.useEffect(() => {
				if (!visible || sessionId === undefined) return;
				// A session switch must not show the previous session's figure
				// while the new fetch is in flight — and must not wait out the
				// debounce meant for streaming refreshes.
				const switched = prevSession.current !== sessionId;
				if (switched) {
					prevSession.current = sessionId;
					setOutcome(null);
					setQuota(null);
				}
				let live = true;
				const timer = setTimeout(() => {
					querySessionTotals(sessionId).then((value) => {
						if (live) setOutcome(value);
					});
					if (showQuota) queryQuota(sessionId).then((value) => {
						if (live && value.ok === true && value.value !== null) setQuota(value.value);
					});
				}, switched ? 0 : 1200);
				return () => {
					live = false;
					clearTimeout(timer);
				};
			}, [sessionId, stamp, querySessionTotals, queryQuota, showQuota, visible]);
			const totals = outcome !== null && outcome.ok === true ? outcome.value : null;
			// Fallback figures for the token buckets only: the shipped
			// `tokenUsage` projection, explicitly NOT a price.
			const projection = usage !== undefined && usage !== null ? {
				inputTokens: usage.uncachedInputTokens ?? usage.inputTokens,
				outputTokens: usage.outputTokens,
				cacheReadTokens: usage.cacheReadTokens,
				cacheWriteTokens: usage.cacheWriteTokens,
				cacheHitRate: cacheRateOf(usage),
			} : null;
			const source = totals ?? projection;
			if (source === null) return null;
			const tokens = formatTokens(usageTotal({
				inputTokens: source.inputTokens,
				cacheReadTokens: source.cacheReadTokens,
				cacheWriteTokens: source.cacheWriteTokens,
				outputTokens: source.outputTokens,
			}));
			if (tokens === "0") return null;
			const cache = formatCacheHit(source.cacheHitRate ?? cacheRateOf(source)) ?? "--";
			const models = Array.isArray(totals?.models) && totals.models.length > 0 ? totals.models.join("/") : "?";
			let line;
			let lineTitle;
			if (totals !== null) {
				lineTitle = t("dock.title");
				line = typeof totals.cost === "number" && totals.cost > 0
					? t("dock.line", { models, cost: formatCost(totals.cost), tokens, cache })
					: t("dock.tokensOnly", { models, tokens, cache });
			} else if (outcome !== null && outcome.ok !== true) {
				// The host refused or the carrier failed: say so, and name the
				// failure so it can be reported without opening the console.
				lineTitle = t("dock.failedTitle", { code: outcome.code });
				line = t("dock.failed", { tokens, cache });
			} else if (outcome !== null) {
				// The host answered: this session has no priceable usage.
				lineTitle = t("dock.unpricedTitle");
				line = t("dock.unpriced", { tokens, cache });
			} else {
				// Still in flight (the projection moved and restarted the read).
				lineTitle = t("dock.pendingTitle");
				line = t("dock.pending", { tokens, cache });
			}
			// Kimi-route sessions get the live 7d window + booster balance
			// appended; the official account service does not expose reliable
			// per-session attribution.
			let quotaText = null;
			let quotaTitle = null;
			const sessionProviders = showQuota ? quota?.session?.providers ?? [] : [];
			for (const routeId of sessionProviders) {
				const route = quota?.routes?.[routeId];
				if (route?.kind !== "kimi-usages" || route.ok !== true) continue;
				const window7d = (route.windows ?? []).find((w) => w.name === "7d");
				if (window7d === undefined) continue;
				const balance = route.booster?.balanceCny;
				quotaTitle = t("dock.quotaTitle");
				if (typeof balance === "number" && Number.isFinite(balance)) {
					quotaText = t("dock.quota", {
						remaining: window7d.remaining,
						balance: formatCny(balance),
					});
				} else {
					quotaText = t("dock.quotaNoBooster", { remaining: window7d.remaining });
				}
				break;
			}
			// Custom selections never substitute a zero amount for an unavailable price.
			if (selected.length !== fieldNames.length) {
				const parts = [];
				if (selected.includes("models") && totals?.models?.length) parts.push(models);
				if (selected.includes("cost")) {
					if (totals?.cost > 0) parts.push(t("display.amount", { cost: formatCost(totals.cost) }));
					else parts.push(t(outcome === null ? "display.loading" : outcome.ok ? "display.missing" : "display.error"));
				}
				if (selected.includes("tokens")) parts.push(t("display.usage", { tokens }));
				if (selected.includes("cache")) parts.push(t("display.hit", { cache }));
				line = parts.join(" · ");
			}
			if (!line && !quotaText) return null;
			return react_jsx_runtime.jsxs("span", {
				className: "dsh-turn-cost-dock",
				children: [
					react_jsx_runtime.jsx("span", { title: lineTitle, children: line }),
					quotaText !== null
						? react_jsx_runtime.jsx("span", { title: quotaTitle, children: line ? quotaText : quotaText.replace(/^ · /, "") })
						: null,
				],
			});
		}
		//#endregion

		//#region plugin body
		/** Required services: the slot registry, the RPC carrier, and the locale service. */
		const inject = [
			"slots",
			"locale",
			"connection",
		];

		/**
		 * Client plugin body: register dictionaries and styles, then the two
		 * surfaces (assistant-actions badge, composer-dock session line).
		 * @param ctx - client root context.
		 */
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-turn-cost: dictionaries");
			ctx.effect(() => injectStyles(), "dsh-turn-cost: styles");
			// One RPC carrier for the host endpoints. The gateway's SRC
			// descriptor exposes the single `request` parameter by its wire
			// name; the envelope is `{ args: { request } }` and the response is
			// `{ ok, value | error }`.
			//
			// Every failure is reported instead of swallowed: the caller is told
			// (`{ ok: false, code }`, so the row can say the figure is missing)
			// and the console carries the gateway's stable code and message. A
			// silent fallback is how a token-only row used to look like a
			// working cost readout.
			const rpc = async (method, request) => {
				let result;
				try {
					result = await ctx.connection.rpc.call("/api", method, { args: { request } });
				} catch (cause) {
					const message = String(cause?.message ?? cause);
					console.warn(`[dsh-turn-cost] ${method} transport failure: ${message}`);
					return { ok: false, code: "transport", message };
				}
				if (result !== null && typeof result === "object" && result.ok === true) {
					return { ok: true, value: result.value ?? null };
				}
				const error = result !== null && typeof result === "object" ? result.error : undefined;
				const code = typeof error?.code === "string" ? error.code : "unknown";
				const message = typeof error?.message === "string" ? error.message : "empty RPC result";
				console.warn(`[dsh-turn-cost] ${method} failed: ${code} — ${message}`);
				return { ok: false, code, message };
			};
			const queryCost = (sessionId, messageId) => rpc("turnCost/query", { sessionId, messageId });
			const querySessionTotals = (sessionId) => rpc("turnCost/sessionTotals", { sessionId });
			const queryQuota = (sessionId) => rpc("turnCost/quota", typeof sessionId === "string" ? { sessionId } : {});
			ctx.slots.inject("settings.general.item", () => ctx.slots.register({
				name: "settings.general.item", id: "turn-cost-display", order: 50, locale: NS,
			}, DockSettings));
			ctx.slots.inject("conversation.chat.assistant-actions", () => {
				const dispose = ctx.slots.register({
					name: "conversation.chat.assistant-actions",
					id: "turn-cost",
					order: -100,
					locale: NS,
					inject: () => ({
						queryCost,
						queryQuota,
					}),
				}, TurnCostBadge);
				return dispose;
			});
			ctx.slots.inject("conversation.composer.dock", () => {
				const dispose = ctx.slots.register({
					name: "conversation.composer.dock",
					id: "turn-cost-dock",
					order: 100,
					locale: NS,
					inject: () => ({
						querySessionTotals,
						queryQuota,
					}),
				}, SessionDockLine);
				return dispose;
			});
		}
		//#endregion

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
