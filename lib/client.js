/**
 * dsh-turn-cost browser bundle.
 *
 * Two readouts, styled and behaving exactly like the shipped conversation
 * statistics (same font metrics, same hover highlight, same click-through
 * detail panel):
 *
 * 1. `conversation.chat.assistant-actions` — the per-turn pill under every
 *    closing assistant message: token usage, cost, decode speed, cache read.
 * 2. `conversation.composer.dock` — the whole-session pill beside the shipped
 *    stats line: cost, token usage, cache read, model names.
 *
 * Every field has its own switch (Settings → General → 本轮/底栏显示). Long
 * model ids can be clipped to a configurable length; the full id stays in the
 * tooltip and in the detail panel.
 *
 * Built by hand in the client module format (lazy CJS factory registered
 * through window.__ModuleLoader__) — no bundler step is needed.
 */
window.__ModuleLoader__.load({
	id: "dsh-turn-cost",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");

		const { jsx: h, jsxs: hs } = react_jsx_runtime;

		//#region lib/client/locales
		/** Dictionary namespace owned by this plugin. */
		const NS = "turnCost";
		const zh = {
			"turn.cost": "{cost}",
			"turn.tokens": "{tokens} tok",
			"turn.speed": "{tps} tok/s",
			"turn.cache": "缓存读 {cache}",
			"turn.title": "本轮预计费用（人民币，本地费率表，不构成账单）；点击查看明细",
			"dock.cost": "本会话 {cost}",
			"dock.tokens": "{tokens} tok",
			"dock.cache": "缓存读 {cache}",
			"dock.title": "本会话累计（人民币，本地费率表推算）；点击查看明细",
			"panel.turn.title": "本轮明细",
			"panel.dock.title": "本会话明细",
			"panel.turnNo": "轮次",
			"panel.cost": "费用",
			"panel.input": "输入",
			"panel.cacheRead": "缓存读",
			"panel.cacheWrite": "缓存写",
			"panel.output": "输出",
			"panel.total": "合计 token",
			"panel.hit": "缓存命中率",
			"panel.speed": "输出速度",
			"panel.requests": "请求次数",
			"panel.steps": "步数",
			"panel.models": "模型",
			"panel.modelsNow": "当前使用",
			"panel.modelsHistory": "历史使用",
			"panel.provider": "来源",
			"panel.unpriced": "未计价请求 {count}",
			"panel.failed": "费用查询失败（{code}）",
			"panel.pending": "查询中…",
			"panel.empty": "本轮没有可显示的用量",
			"panel.footnote": "估算值，非账单；单价来自内置 DeepSeek 价目或你的自定义费率表。",
			"settings.title": "本轮与底栏显示 · dsh-turn-cost",
			"settings.turn": "本轮显示",
			"settings.dock": "底栏显示",
			"settings.modelChars": "模型名最多显示",
			"settings.charsUnit": "个字符",
			"settings.field.tokens": "Token",
			"settings.field.cost": "费用",
			"settings.field.speed": "速度",
			"settings.field.cache": "缓存读",
			"settings.field.models": "模型名",
			"settings.currency": "显示货币",
			"settings.currencyHint": "对话里所有金额统一用这个符号；数值由人民币折算而来",
			"rates.title": "模型费率",
			"rates.hint": "模型 id 必须与 provider 上报的写法完全一致（区分大小写）。价格单位：元 / 百万 token，留空按 0 计。保存后立即生效。",
			"rates.colModel": "模型 id",
			"rates.colCurrency": "货币",
			"rates.fxTitle": "汇率",
			"rates.fxUnit": "CNY",
			"rates.newCode": "自定义代码",
			"rates.addCode": "添加货币",
			"rates.removeCurrency": "删除这个货币",
			"rates.badFx": "{code} 的汇率必须是正数",
			"rates.colInput": "输入",
			"rates.colCacheRead": "缓存读",
			"rates.colOutput": "输出",
			"rates.add": "添加模型",
			"rates.addTiered": "添加峰谷模型",
			"rates.tieredHint": "按 DeepSeek 峰谷时段计价",
			"rates.seenCollapse": "收起",
			"rates.seenExpand": "展开",
			"rates.seenHidden": "{count} 个模型已收起",
			"rates.pick": "读取当前打开的会话用过的模型",
			"rates.seenTitle": "当前打开的会话用过的模型：",
			"rates.seenAdd": "点击加入费率表",
			"rates.seenConfigured": "已在费率表中",
			"rates.picked": "已加入 {count} 个模型",
			"rates.pickEmpty": "本会话里还没有可读的模型记录",
			"rates.pickNoSession": "还没有可用的会话：先打开一个对话，再回来点这个",
			"rates.pickFailed": "读取模型失败（{code}）",
			"rates.save": "保存费率",
			"rates.saving": "保存中…",
			"rates.saved": "已保存 {count} 个模型，已生效",
			"rates.needModel": "有一行填了价格但没填模型 id",
			"rates.badNumber": "{model}：价格必须是非负数",
			"rates.needPrice": "{model}：至少填一个价格",
			"rates.failed": "保存失败（{error}）",
			"rates.loaded": "现有 {count} 个自定义模型",
			"rates.remove": "删除这一行",
			"rates.file": "存放于 ~/.dsh/turn-cost-rates.json，叠加在内置 DeepSeek 价目之上。",
			"rates.loadFailed": "读取费率失败（{error}）",
			"rates.builtinTitle": "内置 DeepSeek 价目（只读）",
			"rates.builtinHint": "随插件内置、按官方峰谷自动分档；如需改价，编辑插件自己的价目文件或等上游更新，这里不能改。",
			"rates.builtinUnit": "单位：元 / 百万 token，格式为 输入/缓存读/输出",
			"rates.peak": "峰",
			"rates.offPeak": "谷",
			"dock.aliasPlaceholder": "自定义显示名（留空恢复）",
			"dock.aliasRestore": "恢复默认",
		};
		const en = {
			"turn.cost": "{cost}",
			"turn.tokens": "{tokens} tok",
			"turn.speed": "{tps} tok/s",
			"turn.cache": "{cache} cached",
			"turn.title": "Estimated turn cost (CNY, local rate table - not a bill); click for details",
			"dock.cost": "Session {cost}",
			"dock.tokens": "{tokens} tok",
			"dock.cache": "{cache} cached",
			"dock.title": "Whole-session totals (CNY, local rate table); click for details",
			"panel.turn.title": "This turn",
			"panel.dock.title": "This session",
			"panel.turnNo": "Turn",
			"panel.cost": "Cost",
			"panel.input": "Input",
			"panel.cacheRead": "Cache read",
			"panel.cacheWrite": "Cache write",
			"panel.output": "Output",
			"panel.total": "Total tokens",
			"panel.hit": "Cache hit rate",
			"panel.speed": "Decode speed",
			"panel.requests": "Requests",
			"panel.steps": "Steps",
			"panel.models": "Models",
			"panel.modelsNow": "In use",
			"panel.modelsHistory": "Used earlier",
			"panel.provider": "Provider",
			"panel.unpriced": "{count} unpriced request(s)",
			"panel.failed": "Cost query failed ({code})",
			"panel.pending": "Querying...",
			"panel.empty": "No usage to show for this turn",
			"panel.footnote": "Estimate, not a bill; prices come from the built-in DeepSeek card or your own rate file.",
			"settings.title": "Turn and session readouts · dsh-turn-cost",
			"settings.turn": "Per turn",
			"settings.dock": "Session bar",
			"settings.modelChars": "Model name length",
			"settings.charsUnit": "characters",
			"settings.field.tokens": "Tokens",
			"settings.field.cost": "Cost",
			"settings.field.speed": "Speed",
			"settings.field.cache": "Cache read",
			"settings.field.models": "Model",
			"settings.currency": "Display currency",
			"settings.currencyHint": "Every amount in the conversation uses this symbol; values are converted from CNY",
			"rates.title": "Model prices",
			"rates.hint": "The model id must match the provider-reported string exactly (case-sensitive). Prices are CNY per million tokens; a blank field prices as 0. Saves apply immediately.",
			"rates.colModel": "Model id",
			"rates.colCurrency": "Currency",
			"rates.fxTitle": "Exchange rates",
			"rates.fxUnit": "CNY",
			"rates.newCode": "Custom code",
			"rates.addCode": "Add currency",
			"rates.removeCurrency": "Remove this currency",
			"rates.badFx": "{code}: the rate must be a positive number",
			"rates.colInput": "Input",
			"rates.colCacheRead": "Cache read",
			"rates.colOutput": "Output",
			"rates.add": "Add model",
			"rates.addTiered": "Add peak/off-peak model",
			"rates.tieredHint": "Billed by the DeepSeek peak schedule",
			"rates.seenCollapse": "Collapse",
			"rates.seenExpand": "Expand",
			"rates.seenHidden": "{count} model(s) collapsed",
			"rates.pick": "Read models used by the open conversation",
			"rates.seenTitle": "Models used by the open conversation:",
			"rates.seenAdd": "Click to add to the price list",
			"rates.seenConfigured": "Already in the price list",
			"rates.picked": "Added {count} model(s)",
			"rates.pickEmpty": "No model record in this conversation yet",
			"rates.pickNoSession": "No conversation yet: open one, then come back",
			"rates.pickFailed": "Reading models failed ({code})",
			"rates.save": "Save prices",
			"rates.saving": "Saving...",
			"rates.saved": "Saved {count} model(s); live now",
			"rates.needModel": "A row has prices but no model id",
			"rates.badNumber": "{model}: prices must be non-negative numbers",
			"rates.needPrice": "{model}: at least one price is required",
			"rates.failed": "Save failed ({error})",
			"rates.loaded": "{count} custom model(s) configured",
			"rates.remove": "Remove this row",
			"rates.file": "Lives in ~/.dsh/turn-cost-rates.json, layered over the built-in DeepSeek card.",
			"rates.loadFailed": "Could not read prices ({error})",
			"rates.builtinTitle": "Built-in DeepSeek prices (read-only)",
			"rates.builtinHint": "Ships with the plugin and follows the official peak/off-peak schedule; edit the plugin's own rate file or wait for an upstream update — they cannot be changed here.",
			"rates.builtinUnit": "CNY per million tokens, as input/cache-read/output",
			"rates.peak": "peak",
			"rates.offPeak": "off-peak",
			"dock.aliasPlaceholder": "Display name (blank restores)",
			"dock.aliasRestore": "Restore default",
		};
		//#endregion

		//#region lib/client/styles
		// Metrics copied from the shipped StatsPills / stat-dialog modules so the
		// pill, its hover state, and the panel are indistinguishable from the
		// official readouts.
		const css = `
		.dtc-anchor{min-width:0;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));display:inline-flex}
		.dtc-pill{box-sizing:border-box;border-radius:var(--dsw-radius-sm);max-width:100%;color:var(--dsw-alias-label-tertiary);font:inherit;font-variant-numeric:tabular-nums;line-height:inherit;white-space:nowrap;background:0 0;border:none;align-items:center;gap:6px;padding:1px 8px;display:inline-flex;cursor:pointer}
		.dtc-pill[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
		.dtc-anchor--action .dtc-pill{height:calc(28px + var(--dsh-content-font-delta,0px));padding:6px 8px;line-height:calc(24px + var(--dsh-content-font-delta,0px));gap:4px}
		.dtc-anchor--action .dtc-pill:hover,.dtc-anchor--action .dtc-pill[aria-expanded=true]{color:var(--dsw-alias-label-tertiary)}
		@media (hover:hover){.dtc-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
		.dtc-label{text-overflow:ellipsis;min-width:0;overflow:hidden}
		.dtc-muted{color:var(--dsw-alias-label-tertiary)}
		.dtc-panel{position:fixed;z-index:1100;box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);border:0;color:var(--dsw-alias-label-secondary);padding:16px;font-size:12px;line-height:18px;min-width:min(300px,calc(100vw - 24px));max-width:min(440px,calc(100vw - 24px));max-height:min(60vh,420px);overflow:hidden auto;cursor:default}
		.dtc-panelTitle{display:flex;justify-content:space-between;gap:16px;margin-bottom:8px;color:var(--dsw-alias-label-primary);font-weight:500;align-items:center}
		.dtc-rule{border-top:.5px solid var(--dsw-alias-border-l2);margin-bottom:10px}
		.dtc-rows{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 18px;margin:0}
		.dtc-rows dt{color:var(--dsw-alias-label-tertiary);white-space:nowrap}
		.dtc-rows dd{margin:0;text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
		.dtc-foot{margin:10px 0 0;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
		.dtc-alias{display:flex;gap:8px;align-items:center;margin-top:10px;padding-top:10px;border-top:.5px solid var(--dsw-alias-border-l2)}
		.dtc-alias input{box-sizing:border-box;flex:1;min-width:0;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:12px}
		.dtc-proof{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;margin:4px 0 0}
		.dtc-rate{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;width:100%}
		.dtc-settings{display:flex;flex-direction:column;gap:10px;padding:14px 0;font-size:var(--dsh-content-font-size,14px);line-height:22px}
		.dtc-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
		.dtc-row strong{flex-basis:100%;font-weight:500}
		.dtc-row label{display:inline-flex;align-items:center;gap:5px;cursor:pointer}
		.dtc-row input[type=number]{width:64px;padding:2px 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:4px;background:transparent;color:inherit;font:inherit}
		.dtc-btn{font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid var(--dsw-alias-label-tertiary);padding:3px 9px;border-radius:6px;cursor:pointer}
		.dtc-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
		.dtc-btn:disabled{opacity:.5;cursor:default}
		.dtc-grid{display:grid;grid-template-columns:minmax(130px,1.6fr) 74px repeat(3,minmax(58px,1fr)) 28px;gap:8px;align-items:center}
		.dtc-grid select option{background:var(--dsw-specific-menu,#1c1c1e);color:var(--dsw-alias-label-primary,#eee)}
		.dtc-fxCode{box-sizing:border-box;width:88px;padding:5px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:12px}
		.dtc-grid select,.dtc-fx input{box-sizing:border-box;width:100%;padding:5px 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-secondary,transparent);color:inherit;font:inherit;font-size:13px;color-scheme:light dark}
		.dtc-fx{display:inline-flex;align-items:center;gap:6px}
		.dtc-fxItem{display:inline-flex;align-items:center;gap:2px}
		.dtc-fxDel{padding:2px 7px}
		.dtc-fx input{width:72px}
		.dtc-grid input{box-sizing:border-box;width:100%;padding:5px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:13px;font-variant-numeric:tabular-nums}
		.dtc-grid--bucket{grid-template-columns:58px repeat(3,minmax(58px,1fr)) 28px;margin:6px 0 0;padding-left:8px}
		.dtc-tiered{padding:8px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
		.dtc-head{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}
		.dtc-rateGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 16px;width:100%}
		@media (max-width:520px){.dtc-rateGrid{grid-template-columns:minmax(0,1fr)}}
		.dtc-btn--primary{border-color:#3fb950;color:#3fb950;background:#3fb9501f}
		.dtc-btn--primary:hover:not(:disabled){background:#3fb95033}
		.dtc-status{font-size:12px}
		.dtc-status[data-kind=error]{color:var(--dsw-alias-label-danger,#d1242f)}
		.dtc-chips{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center}
		.dtc-chip{font:inherit;font-size:12px;padding:2px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:inherit;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
		.dtc-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
		.dtc-chip[data-configured]{opacity:.45;cursor:default;text-decoration:line-through}
		.dtc-chip[data-configured]:hover{background:transparent}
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
		/**
		 * Exchange rates into CNY, seeded from the host and refreshed whenever the
		 * settings panel saves. The plugin never fetches them: they are the user's
		 * numbers.
		 */
		let FX = { USD: 7.2 };
		const CURRENCY_SYMBOLS = { CNY: "¥", USD: "$", EUR: "€", GBP: "£", JPY: "¥", HKD: "HK$", TWD: "NT$" };
		function currencySymbol(code) {
			return CURRENCY_SYMBOLS[code] ?? (code + " ");
		}
		/**
		 * Format a CNY amount in the chosen display currency: amounts stay CNY
		 * internally, only the shown unit changes.
		 */
		function formatCost(cost, code = "CNY") {
			const symbol = currencySymbol(code);
			if (!Number.isFinite(cost) || cost <= 0) return symbol + "0.00";
			const rate = code === "CNY" ? 1 : (typeof FX[code] === "number" && FX[code] > 0 ? FX[code] : 1);
			const value = cost / rate;
			if (value < 0.005) return "<" + symbol + "0.01";
			return symbol + value.toFixed(2);
		}
		/** Token count: 万 unit at 10k and above. */
		function formatTokens(tokens) {
			if (typeof tokens !== "number" || !Number.isFinite(tokens)) return "0";
			if (tokens >= 10000) {
				const wan = tokens / 10000;
				return `${wan >= 100 ? Math.round(wan) : Math.round(wan * 10) / 10}万`;
			}
			return String(Math.round(tokens));
		}
		/**
		 * Cache-hit ratio as a percent string, or null when unknown. A real miss
		 * is never rounded up to a flat `100%`, nor a real hit down to `0%`.
		 */
		function formatCacheHit(rate) {
			if (typeof rate !== "number" || !Number.isFinite(rate)) return null;
			const pct = rate * 100;
			if (pct > 99 && pct < 100) return `${pct.toFixed(1)}%`;
			if (pct > 0 && pct < 1) return "<1%";
			return `${Math.round(pct)}%`;
		}
		/**
		 * Decode throughput formatted exactly like the shipped stats pill:
		 * whole numbers from ten up, one decimal below. Null when the turn
		 * reported no decode span or no output tokens, so the caller omits the
		 * reading instead of inventing one.
		 */
		function formatTokensPerSecond(tokens, ms) {
			if (typeof tokens !== "number" || typeof ms !== "number" || !(ms > 0) || !(tokens > 0)) return null;
			const tps = Math.max(0, tokens / (ms / 1000));
			if (!Number.isFinite(tps)) return null;
			return tps >= 10 ? String(Math.round(tps)) : String(Math.round(tps * 10) / 10);
		}
		/** Sum the four disjoint token buckets. */
		function usageTotal(row) {
			if (row === null || typeof row !== "object") return 0;
			return (Number(row.inputTokens) || 0)
				+ (Number(row.cacheReadTokens) || 0)
				+ (Number(row.cacheWriteTokens) || 0)
				+ (Number(row.outputTokens) || 0);
		}
		/** Cache-hit share of prompt-side input. */
		function cacheRateOf(row) {
			if (row === null || typeof row !== "object") return null;
			const input = Number(row.inputTokens) || 0;
			const read = Number(row.cacheReadTokens) || 0;
			return input + read > 0 ? read / (input + read) : null;
		}
		//#endregion

		//#region lib/client/preferences
		// Only display choices live here. Never persist session or RPC data.
		const PREF_KEY = "dsh-turn-cost.prefs.v1";
		const TURN_FIELDS = ["tokens", "cost", "speed", "cache"];
		const DOCK_FIELDS = ["cost", "tokens", "cache", "models"];
		const DEFAULTS = { turn: [...TURN_FIELDS], dock: [...DOCK_FIELDS], modelChars: 18, aliases: {}, displayCurrency: "CNY" };
		function sanitizePrefs(raw) {
			try {
				const saved = JSON.parse(raw);
				if (saved === null || typeof saved !== "object") return { ...DEFAULTS };
				const turn = Array.isArray(saved.turn) ? saved.turn.filter((name) => TURN_FIELDS.includes(name)) : [...TURN_FIELDS];
				const dock = Array.isArray(saved.dock) ? saved.dock.filter((name) => DOCK_FIELDS.includes(name)) : [...DOCK_FIELDS];
				const modelChars = Number.isInteger(saved.modelChars) && saved.modelChars >= 4 && saved.modelChars <= 80 ? saved.modelChars : DEFAULTS.modelChars;
				// Display aliases: local-only names for long provider model ids.
				const aliases = {};
				if (saved.aliases !== null && typeof saved.aliases === "object") {
					for (const [key, value] of Object.entries(saved.aliases)) {
						if (typeof key === "string" && key.length > 0 && typeof value === "string") aliases[key] = value.slice(0, 120);
					}
				}
				// One unit symbol for every readout; the value is converted from CNY.
				const displayCurrency = typeof saved.displayCurrency === "string" && /^[A-Z0-9]{1,8}$/.test(saved.displayCurrency.trim().toUpperCase())
					? saved.displayCurrency.trim().toUpperCase()
					: DEFAULTS.displayCurrency;
				return { turn: [...new Set(turn)], dock: [...new Set(dock)], modelChars, aliases, displayCurrency };
			} catch {
				return { ...DEFAULTS };
			}
		}
		let prefs = { ...DEFAULTS };
		try { prefs = sanitizePrefs(window.localStorage.getItem(PREF_KEY)); } catch { /* storage disabled */ }
		const prefListeners = new Set();
		function publishPrefs(next) {
			prefs = next;
			for (const notify of prefListeners) notify();
		}
		function savePrefs(next) {
			try { window.localStorage.setItem(PREF_KEY, JSON.stringify(next)); } catch { /* in-memory only */ }
			publishPrefs(next);
		}
		function onStorageEvent(event) {
			if (event.key === PREF_KEY || event.key === null) publishPrefs(sanitizePrefs(event.newValue));
		}
		function subscribePrefs(notify) {
			if (!prefListeners.size) window.addEventListener("storage", onStorageEvent);
			prefListeners.add(notify);
			return () => {
				prefListeners.delete(notify);
				if (!prefListeners.size) window.removeEventListener("storage", onStorageEvent);
			};
		}
		function usePrefs() {
			return react.useSyncExternalStore(subscribePrefs, () => prefs);
		}
		//#endregion

		//#region lib/client/detail panel
		/**
		 * The official stat dialog, reproduced — as a real DOM node appended to
		 * `document.body`, which is what the shipped panel gets from
		 * `createPortal`. `react-dom` is not in the client platform module table,
		 * so a React portal is impossible; building the node by hand gives the
		 * same escape from transformed or clipped ancestors (the composer band is
		 * one) and keeps `position: fixed` anchored to the viewport.
		 *
		 * Placements mirror the shipped `position-try-fallbacks`: above the pill
		 * when it fits, below it otherwise, slid left rather than overflowing the
		 * right edge. The node is re-measured on every scroll and resize, so it
		 * travels with the transcript instead of freezing on screen.
		 *
		 * @param options.anchor - the pill element the panel points at.
		 * @param options.title - panel heading.
		 * @param options.rows - `[label, value]` pairs.
		 * @param options.footnote - optional closing note.
		 * @param options.onClose - called when the panel dismisses itself.
		 * @returns a dispose function that removes the node and its listeners.
		 */
		function openDetailPanel({ anchor, title, rows, footnote, controls, onClose }) {
			if (typeof document === "undefined") return () => {};
			const panel = document.createElement("div");
			panel.className = "dtc-panel";
			panel.setAttribute("role", "dialog");
			panel.setAttribute("aria-label", title);
			const head = document.createElement("div");
			head.className = "dtc-panelTitle";
			const label = document.createElement("span");
			label.textContent = title;
			head.appendChild(label);
			const rule = document.createElement("div");
			rule.className = "dtc-rule";
			const list = document.createElement("dl");
			list.className = "dtc-rows";
			for (const row of rows) {
				const dt = document.createElement("dt");
				dt.textContent = String(row[0]);
				const dd = document.createElement("dd");
				dd.textContent = String(row[1]);
				list.appendChild(dt);
				list.appendChild(dd);
			}
			panel.appendChild(head);
			panel.appendChild(rule);
			panel.appendChild(list);
			if (footnote !== null && footnote !== undefined) {
				const foot = document.createElement("p");
				foot.className = "dtc-foot";
				foot.textContent = String(footnote);
				panel.appendChild(foot);
			}
			if (typeof controls === "function") {
				const extra = controls();
				if (extra !== null && extra !== undefined) panel.appendChild(extra);
			}
			// Hidden until measured so the first paint never flashes at the origin.
			panel.style.visibility = "hidden";
			document.body.appendChild(panel);

			const place = () => {
				const rect = anchor.getBoundingClientRect();
				const viewportWidth = window.innerWidth;
				const viewportHeight = window.innerHeight;
				// The shipped dialog simply hides once its anchor leaves the viewport
				// and comes back with it; pinning it to an edge would keep a panel
				// floating over unrelated content.
				if (rect.bottom < 0 || rect.top > viewportHeight) {
					panel.style.visibility = "hidden";
					return;
				}
				const width = Math.min(440, Math.max(280, viewportWidth - 24));
				const height = panel.offsetHeight;
				let left = rect.left;
				if (left + width > viewportWidth - 12) left = viewportWidth - 12 - width;
				if (left < 12) left = 12;
				let top = rect.top - height - 8;
				if (top < 12) top = rect.bottom + 8;
				if (top + height > viewportHeight - 12) top = Math.max(12, viewportHeight - 12 - height);
				panel.style.left = `${left}px`;
				panel.style.top = `${top}px`;
				panel.style.width = `${width}px`;
				panel.style.visibility = "visible";
			};
			place();

			let disposed = false;
			const dispose = () => {
				if (disposed) return;
				disposed = true;
				window.removeEventListener("scroll", place, true);
				window.removeEventListener("resize", place);
				document.removeEventListener("mousedown", onDown, true);
				document.removeEventListener("keydown", onKey, true);
				panel.remove();
			};
			const onDown = (event) => {
				if (panel.contains(event.target)) return;
				if (anchor.contains(event.target)) return;
				onClose();
			};
			const onKey = (event) => {
				if (event.key === "Escape") onClose();
			};
			window.addEventListener("scroll", place, true);
			window.addEventListener("resize", place);
			document.addEventListener("mousedown", onDown, true);
			document.addEventListener("keydown", onKey, true);
			return dispose;
		}
		//#endregion
		//#endregion

		//#region lib/client/TurnPill
		/** Per-(session, message) RPC promise cache: the pill remounts often. */
		const rpcCache = new Map();

		/** Format the visible fields of one turn into the pill label. */
		function turnLabel(result, fields, t, currency) {
			const parts = [];
			if (fields.includes("tokens")) parts.push(t("turn.tokens", { tokens: formatTokens(usageTotal(result)) }));
			if (fields.includes("cost")) parts.push(t("turn.cost", { cost: formatCost(result.cost, currency) }));
			if (fields.includes("speed")) {
				const tps = formatTokensPerSecond(result.decodeTokens, result.decodeMs);
				if (tps !== null) parts.push(t("turn.speed", { tps }));
			}
			if (fields.includes("cache")) {
				const cache = formatCacheHit(result.cacheHitRate ?? cacheRateOf(result));
				if (cache !== null) parts.push(t("turn.cache", { cache }));
			}
			return parts.join(" · ");
		}

		/**
		 * Per-turn readout under one closing assistant message. The host maps the
		 * message id to its turn, so the browser never re-derives the chat tree.
		 */
		function TurnPill({ messageId, sessionId, t, queryCost }) {
			const settings = usePrefs();
			const [outcome, setOutcome] = react.useState(null);
			// `open` mirrors the panel's existence for aria-expanded; the panel
			// itself lives on document.body (see `openDetailPanel`).
			const [open, setOpen] = react.useState(false);
			const buttonRef = react.useRef(null);
			const disposeRef = react.useRef(null);
			const closePanel = react.useCallback(() => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
				setOpen(false);
			}, []);
			// A pill can be unmounted by virtual scrolling while its panel is open.
			react.useEffect(() => () => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
			}, []);
			react.useEffect(() => {
				if (messageId === undefined || sessionId === undefined) {
					setOutcome(null);
					return;
				}
				const key = `${sessionId}\u0000${messageId}`;
				let pending = rpcCache.get(key);
				if (pending === undefined) {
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
				return () => {
					live = false;
				};
			}, [messageId, sessionId, queryCost]);
			if (outcome === null || outcome.ok !== true || outcome.value === null) return null;
			const result = outcome.value;
			const fields = settings.turn;
			if (fields.length === 0) return null;
			const label = turnLabel(result, fields, t, settings.displayCurrency);
			if (label === "") return null;
			const rows = [];
			if (typeof result.turn === "number") rows.push([t("panel.turnNo"), String(result.turn)]);
			rows.push([t("panel.cost"), formatCost(result.cost, settings.displayCurrency)]);
			rows.push([t("panel.input"), formatTokens(result.inputTokens)]);
			rows.push([t("panel.cacheRead"), formatTokens(result.cacheReadTokens)]);
			if (Number(result.cacheWriteTokens) > 0) rows.push([t("panel.cacheWrite"), formatTokens(result.cacheWriteTokens)]);
			rows.push([t("panel.output"), formatTokens(result.outputTokens)]);
			rows.push([t("panel.total"), formatTokens(usageTotal(result))]);
			const hit = formatCacheHit(result.cacheHitRate ?? cacheRateOf(result));
			if (hit !== null) rows.push([t("panel.hit"), hit]);
			const tps = formatTokensPerSecond(result.decodeTokens, result.decodeMs);
			if (tps !== null) rows.push([t("panel.speed"), t("turn.speed", { tps })]);
			if (typeof result.requests === "number") rows.push([t("panel.requests"), String(result.requests)]);
			const models = Array.isArray(result.models) && result.models.length > 0 ? result.models.join(", ") : null;
			if (models !== null) rows.push([t("panel.models"), models]);
			if (typeof result.provider === "string" && result.provider.length > 0) rows.push([t("panel.provider"), result.provider]);
			if (Number(result.unpriced) > 0) rows.push([t("panel.unpriced", { count: result.unpriced }), ""]);
			return hs("span", {
				className: "dtc-anchor dtc-anchor--action",
				children: [
					h("button", {
						type: "button",
						ref: buttonRef,
						className: "dtc-pill",
						title: t("turn.title"),
						"aria-haspopup": "dialog",
						"aria-expanded": open,
						onClick: () => {
							if (disposeRef.current !== null) {
								closePanel();
								return;
							}
							const anchor = buttonRef.current;
							if (anchor === null) return;
							disposeRef.current = openDetailPanel({
								anchor,
								title: t("panel.turn.title"),
								rows,
								footnote: t("panel.footnote"),
								onClose: closePanel,
							});
							setOpen(true);
						},
						children: h("span", { className: "dtc-label", children: label }),
					}),
				],
			});
		}
		//#endregion

		//#region lib/client/DockPill
		/**
		 * Whole-session readout beside the shipped stats line. Re-fetched when the
		 * live `tokenUsage` projection moves (debounced) and immediately on a
		 * session switch, so a streaming turn cannot starve the first read.
		 */
		function DockPill({ sessionId, useProjection, t, querySessionTotals }) {
			const settings = usePrefs();
			const usage = typeof useProjection === "function" ? useProjection("tokenUsage") : undefined;
			const stamp = usageTotal(usage ?? {});
			const [outcome, setOutcome] = react.useState(null);
			// `open` mirrors the panel's existence for aria-expanded; the panel
			// itself lives on document.body (see `openDetailPanel`).
			const [open, setOpen] = react.useState(false);
			const buttonRef = react.useRef(null);
			const disposeRef = react.useRef(null);
			const closePanel = react.useCallback(() => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
				setOpen(false);
			}, []);
			// A pill can be unmounted by virtual scrolling while its panel is open.
			react.useEffect(() => () => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
			}, []);
			const prevSession = react.useRef(undefined);
			react.useEffect(() => {
				if (sessionId === undefined) return;
				if (prevSession.current !== sessionId) {
					prevSession.current = sessionId;
					lastSessionId = sessionId;
					setOutcome(null);
				}
				let live = true;
				const timer = setTimeout(() => {
					querySessionTotals(sessionId).then((value) => {
						if (live) setOutcome(value);
					});
				}, 1200);
				return () => {
					live = false;
					clearTimeout(timer);
				};
			}, [sessionId, stamp, querySessionTotals]);
			if (sessionId === undefined) return null;
			const totals = outcome !== null && outcome.ok === true ? outcome.value : null;
			const fields = settings.dock;
			if (fields.length === 0) return null;
			// Without a host answer there is no price and no trustworthy total: the
			// pill stays quiet instead of borrowing the shipped token counts.
			if (totals === null) return null;
			const tokens = formatTokens(usageTotal(totals));
			if (tokens === "0") return null;
			const parts = [];
			// The bar shows only the model that served the newest request; the full
			// history of models this session used lives in the detail panel.
			const allModels = Array.isArray(totals.models) ? totals.models : [];
			const lastModel = typeof totals.lastModel === "string" && totals.lastModel.length > 0
				? totals.lastModel
				: (allModels.length > 0 ? allModels[allModels.length - 1] : "?");
			if (fields.includes("cost")) parts.push(t("dock.cost", { cost: formatCost(totals.cost, settings.displayCurrency) }));
			if (fields.includes("tokens")) parts.push(t("dock.tokens", { tokens }));
			if (fields.includes("cache")) {
				const cache = formatCacheHit(totals.cacheHitRate ?? cacheRateOf(totals));
				if (cache !== null) parts.push(t("dock.cache", { cache }));
			}
			const alias = settings.aliases[lastModel];
			const displayModel = typeof alias === "string" && alias.length > 0 ? alias : lastModel;
			const modelText = fields.includes("models") ? displayModel : null;
			if (modelText !== null && modelText.length > 0) parts.push(modelText);
			const label = parts.join(" · ");
			if (label === "") return null;
			const rows = [
				[t("panel.cost"), formatCost(totals.cost, settings.displayCurrency)],
				[t("panel.input"), formatTokens(totals.inputTokens)],
				[t("panel.cacheRead"), formatTokens(totals.cacheReadTokens)],
				[t("panel.cacheWrite"), formatTokens(totals.cacheWriteTokens)],
				[t("panel.output"), formatTokens(totals.outputTokens)],
				[t("panel.total"), tokens],
			];
			const hit = formatCacheHit(totals.cacheHitRate ?? cacheRateOf(totals));
			if (hit !== null) rows.push([t("panel.hit"), hit]);
			if (typeof totals.steps === "number") rows.push([t("panel.steps"), String(totals.steps)]);
			// Split the model line: what is serving the conversation now, and what
			// it used earlier (switching models mid-session is common).
			const historyModels = allModels.filter((name) => name !== lastModel);
			rows.push([t("panel.modelsNow"), displayModel]);
			if (historyModels.length > 0) rows.push([t("panel.modelsHistory"), historyModels.join(", ")]);
			return hs("span", {
				className: "dtc-anchor",
				children: [
					h("button", {
						type: "button",
						ref: buttonRef,
						className: "dtc-pill",
						title: t("dock.title"),
						"aria-haspopup": "dialog",
						"aria-expanded": open,
						onClick: () => {
							if (disposeRef.current !== null) {
								closePanel();
								return;
							}
							const anchor = buttonRef.current;
							if (anchor === null) return;
							disposeRef.current = openDetailPanel({
								anchor,
								title: t("panel.dock.title"),
								rows,
								footnote: t("panel.footnote"),
								controls: () => {
									// Local display alias only: it never reaches the price file.
									const box = document.createElement("div");
									box.className = "dtc-alias";
									const input = document.createElement("input");
									input.type = "text";
									input.maxLength = 120;
									input.placeholder = t("dock.aliasPlaceholder");
									input.value = displayModel;
									input.addEventListener("input", () => {
										const next = { ...prefs, aliases: { ...prefs.aliases } };
										const value = input.value.trim();
										if (value === "") delete next.aliases[lastModel];
										else next.aliases[lastModel] = value;
										savePrefs(next);
									});
									const restore = document.createElement("button");
									restore.type = "button";
									restore.className = "dtc-btn";
									restore.textContent = t("dock.aliasRestore");
									restore.addEventListener("click", () => {
										const next = { ...prefs, aliases: { ...prefs.aliases } };
										delete next.aliases[lastModel];
										savePrefs(next);
										// Restore means "show the default again": the field keeps
										// the real model id so it can be edited from there.
										input.value = lastModel;
									});
									box.appendChild(input);
									box.appendChild(restore);
									return box;
								},
								onClose: closePanel,
							});
							setOpen(true);
						},
						children: h("span", { className: "dtc-label", children: label }),
					}),
				],
			});
		}
		//#endregion

		//#region lib/client/settings
		/** Session the readouts last rendered for; the settings page borrows it. */
		let lastSessionId = null;

		/** Price field as editable text; a missing price stays blank (= 0). */
		function priceText(value) {
			return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
		}
		/** Blank -> undefined; otherwise the number, or NaN when unparsable. */
		function parsePrice(text) {
			const raw = String(text ?? "").trim();
			if (raw === "") return undefined;
			const value = Number(raw);
			return Number.isFinite(value) ? value : Number.NaN;
		}

		/** Display switches for both readouts plus the model-name clip length. */
		function DisplaySettings({ t }) {
			const settings = usePrefs();
			const toggle = (group, name) => {
				const current = settings[group];
				const next = current.includes(name) ? current.filter((key) => key !== name) : [...current, name];
				savePrefs({ ...settings, [group]: next });
			};
			const group = (title, key, names) => hs("div", {
				className: "dtc-row",
				children: [
					h("strong", { children: title }),
					...names.map((name) => h("label", {
						children: [
							h("input", {
								type: "checkbox",
								checked: settings[key].includes(name),
								onChange: () => toggle(key, name),
							}),
							t("settings.field." + name),
						],
					}, `${key}.${name}`)),
				],
			}, key);
			return hs("div", {
				className: "dtc-settings",
				children: [
					h("strong", { children: t("settings.title") }),
					group(t("settings.turn"), "turn", TURN_FIELDS),
					group(t("settings.dock"), "dock", DOCK_FIELDS),
					h("div", {
						className: "dtc-row",
						children: [
							h("span", { children: t("settings.currency") }),
							h("select", {
								value: settings.displayCurrency,
								onChange: (event) => savePrefs({ ...settings, displayCurrency: event.target.value }),
								children: ["CNY", ...Object.keys(FX).filter((code) => code !== "CNY")].map((code) => h("option", { value: code, children: `${currencySymbol(code).trim()} ${code}` }, code)),
							}),
							h("span", { className: "dtc-muted", children: t("settings.currencyHint") }),
						],
					}),
				],
			});
		}

		/**
		 * Render one rate entry as `input/cacheRead/output` (CNY per million
		 * tokens). Built-in entries may be tiered by Beijing-time peak hours,
		 * which is shown as two groups rather than two rows.
		 */
		function describeRate(entry, t) {
			const num = (value) => (typeof value === "number" && Number.isFinite(value) ? String(value) : "0");
			const triple = (bucket) => `${num(bucket?.input)}/${num(bucket?.cacheRead)}/${num(bucket?.output)}`;
			if (entry !== null && typeof entry === "object" && (entry.peak !== undefined || entry.offPeak !== undefined)) {
				return `${t("rates.peak")} ${triple(entry.peak)} · ${t("rates.offPeak")} ${triple(entry.offPeak)}`;
			}
			return triple(entry);
		}

		/** Per-model price editor backed by the host's hot-reloaded overlay file. */
		/**
		 * Per-model price editor backed by the host's hot-reloaded overlay file.
		 *
		 * A row is either flat (`input`/`cacheRead`/`output`) or tiered
		 * (`peak`/`offPeak`). Tiered rows use the engine's built-in DeepSeek
		 * schedule — Beijing time, Monday-Friday 09:00-12:00 and 14:00-18:00,
		 * weekends and statutory holidays off-peak — so a saved tiered model
		 * bills by that clock without any extra configuration here.
		 */
		function RateEditor({ t, readEffective, writeRates, readModels }) {
			const [rows, setRows] = react.useState(null);
			const [builtin, setBuiltin] = react.useState([]);
			const [status, setStatus] = react.useState(null);
			const [busy, setBusy] = react.useState(false);
			// Models the current conversation used, listed after the picker runs.
			const [seen, setSeen] = react.useState(null);
			// Per-currency rate text, prefilled from the file (or the bundled USD rate).
			const [fxText, setFxText] = react.useState({ USD: "7.2" });
			const [newCode, setNewCode] = react.useState("");
			react.useEffect(() => {
				let live = true;
				readEffective({}).then((outcome) => {
					if (!live) return;
					if (outcome.ok !== true) {
						setRows([]);
						setStatus({ kind: "error", text: t("rates.loadFailed", { error: outcome.code ?? "unknown" }) });
						return;
					}
					const value = outcome.value ?? {};
					setBuiltin(Array.isArray(value.builtin) ? value.builtin : []);
					if (value.fx !== null && typeof value.fx === "object") {
						const nextFx = {};
						for (const [code, rate] of Object.entries(value.fx)) nextFx[code] = String(rate);
						setFxText(nextFx);
						FX = { ...FX, ...value.fx };
					}
					const list = (Array.isArray(value.custom) ? value.custom : []).map((item) => {
						const entry = item?.entry ?? {};
						if (entry.peak !== undefined || entry.offPeak !== undefined) {
							return {
								id: String(item?.id ?? ""),
								mode: "tiered",
								input: "",
								cacheRead: "",
								output: "",
								peak: {
									input: priceText(entry.peak?.input),
									cacheRead: priceText(entry.peak?.cacheRead),
									output: priceText(entry.peak?.output),
								},
								offPeak: {
									input: priceText(entry.offPeak?.input),
									cacheRead: priceText(entry.offPeak?.cacheRead),
									output: priceText(entry.offPeak?.output),
								},
							};
						}
						return {
							id: String(item?.id ?? ""),
							mode: "flat",
							input: priceText(entry.input),
							cacheRead: priceText(entry.cacheRead),
							output: priceText(entry.output),
							peak: { input: "", cacheRead: "", output: "" },
							offPeak: { input: "", cacheRead: "", output: "" },
						};
					});
					setRows(list);
					if (list.length > 0) setStatus({ kind: "ok", text: t("rates.loaded", { count: list.length }) });
				});
				return () => {
					live = false;
				};
			}, [readEffective, t]);
			const TIERED_DEFAULTS = {
				peak: { input: "2", cacheRead: "0.04", output: "8" },
				offPeak: { input: "1", cacheRead: "0.02", output: "4" },
			};
			// DeepSeek flash tier defaults: a tiered row starts from the official
			// card, so the common case is one click instead of six numbers.
			const emptyRow = (mode) => ({
				id: "",
				mode,
				input: "",
				cacheRead: "",
				output: "",
				peak: mode === "tiered" ? { ...TIERED_DEFAULTS.peak } : { input: "", cacheRead: "", output: "" },
				offPeak: mode === "tiered" ? { ...TIERED_DEFAULTS.offPeak } : { input: "", cacheRead: "", output: "" },
			});
			const patch = (index, field, value) => {
				setRows((previous) => (previous ?? []).map((row, at) => (at === index ? { ...row, [field]: value } : row)));
			};
			const patchBucket = (index, bucket, field, value) => {
				setRows((previous) => (previous ?? []).map((row, at) => (
					at === index ? { ...row, [bucket]: { ...row[bucket], [field]: value } } : row
				)));
			};
			const addRow = (mode) => {
				setStatus(null);
				setRows((previous) => [...(previous ?? []), emptyRow(mode)]);
			};
			const removeRow = (index) => {
				setStatus(null);
				setRows((previous) => (previous ?? []).filter((_, at) => at !== index));
			};
			const pickModels = () => {
				if (lastSessionId === null) {
					setStatus({ kind: "error", text: t("rates.pickNoSession") });
					return;
				}
				readModels(lastSessionId).then((outcome) => {
					if (outcome.ok !== true) {
						setStatus({ kind: "error", text: t("rates.pickFailed", { code: outcome.code ?? "unknown" }) });
						return;
					}
					const list = Array.isArray(outcome.value?.models) ? outcome.value.models : [];
					if (list.length === 0) {
						setStatus({ kind: "error", text: t("rates.pickEmpty") });
						return;
					}
					const current = rows ?? [];
					const known = new Set(current.map((row) => String(row.id ?? "").trim()));
					const items = list
						.map((item) => ({ id: String(item?.model ?? "").trim(), provider: String(item?.provider ?? ""), count: Number(item?.count) || 0 }))
						.filter((item) => item.id !== "");
					items.sort((a, b) => {
						const knownA = known.has(a.id) ? 1 : 0;
						const knownB = known.has(b.id) ? 1 : 0;
						if (knownA !== knownB) return knownA - knownB;
						return b.count - a.count;
					});
					setSeen(items);
					setStatus(null);
				});
			};
			// Removing a currency also returns rows that used it to CNY, so no row is
			// left pointing at a code that no longer exists.
			const removeCurrency = (code) => {
				const next = { ...fxText };
				delete next[code];
				setFxText(next);
				setRows((previous) => (previous ?? []).map((row) => (row.currency === code ? { ...row, currency: "CNY" } : row)));
			};
			const addSeen = (id) => {
				const current = rows ?? [];
				if (current.some((row) => String(row.id ?? "").trim() === id)) return;
				setRows([...current, { ...emptyRow("flat"), id }]);
				setStatus({ kind: "ok", text: t("rates.picked", { count: 1 }) });
			};
			const save = () => {
				try {
				const models = {};
				for (const row of rows ?? []) {
					const id = String(row.id ?? "").trim();
					if (id === "") {
						if (row.mode === "tiered" && Object.values(row.peak).every((v) => v === "") && Object.values(row.offPeak).every((v) => v === "")) continue;
						setStatus({ kind: "error", text: t("rates.needModel") });
						return;
					}
					if (row.mode === "tiered") {
						const peak = {};
						const offPeak = {};
						for (const field of ["input", "cacheRead", "output"]) {
							const p = parsePrice(row.peak?.[field]);
							const o = parsePrice(row.offPeak?.[field]);
							if (Number.isNaN(p) || Number.isNaN(o)) {
								setStatus({ kind: "error", text: t("rates.badNumber", { model: id }) });
								return;
							}
							if (p !== undefined) peak[field] = p;
							if (o !== undefined) offPeak[field] = o;
						}
						if (Object.keys(peak).length === 0 && Object.keys(offPeak).length === 0) {
							setStatus({ kind: "error", text: t("rates.needPrice", { model: id }) });
							return;
						}
						models[id] = { peak, offPeak };
						continue;
					}
					const input = parsePrice(row.input);
					const cacheRead = parsePrice(row.cacheRead);
					const output = parsePrice(row.output);
					if (Number.isNaN(input) || Number.isNaN(cacheRead) || Number.isNaN(output)) {
						setStatus({ kind: "error", text: t("rates.badNumber", { model: id }) });
						return;
					}
					const entry = {};
					if (input !== undefined) entry.input = input;
					if (cacheRead !== undefined) entry.cacheRead = cacheRead;
					if (output !== undefined) entry.output = output;
					if (Object.keys(entry).length === 0) {
						setStatus({ kind: "error", text: t("rates.needPrice", { model: id }) });
						return;
					}
					models[id] = entry;
				}
				// Exchange rates travel with the table: the host converts every non-CNY
				// price into CNY on load, so the engine stays single-currency.
				const fx = {};
				for (const [code, text] of Object.entries(fxText)) {
					const value = parsePrice(text);
					if (value === undefined) continue;
					if (Number.isNaN(value) || !(value > 0)) {
						setStatus({ kind: "error", text: t("rates.badFx", { code }) });
						return;
					}
					fx[code] = value;
				}
				setBusy(true);
				setStatus(null);
				writeRates({ version: 1, currency: "CNY", models, fx }).then((outcome) => {
					setBusy(false);
					if (outcome.ok !== true) {
						setStatus({ kind: "error", text: t("rates.failed", { error: outcome.code ?? "unknown" }) });
						return;
					}
					const answer = outcome.value;
					if (answer !== null && typeof answer === "object" && answer.ok === false) {
						setStatus({ kind: "error", text: t("rates.failed", { error: String(answer.error ?? "invalid") }) });
						return;
					}
					setStatus({ kind: "ok", text: t("rates.saved", { count: Object.keys(models).length }) });
				});
				} catch (error) {
					setBusy(false);
					setStatus({ kind: "error", text: t("rates.failed", { error: String(error?.message ?? error) }) });
				}
			};
			const headCell = (text, key) => h("span", { className: "dtc-head", children: text }, key);
			const flatGrid = (row, index) => hs("div", {
				className: "dtc-grid",
				children: [
					h("input", { value: row.id, placeholder: "deepseek-v3.2", spellCheck: false, onChange: (event) => patch(index, "id", event.target.value) }),
					h("select", { value: row.currency ?? "CNY", onChange: (event) => patch(index, "currency", event.target.value), children: ["CNY", ...Object.keys(fxText).filter((code) => code !== "CNY"), "USD"].filter((code, at, list) => list.indexOf(code) === at).map((code) => h("option", { value: code, children: code }, code)) }),
					h("input", { value: row.input, placeholder: "0", inputMode: "decimal", onChange: (event) => patch(index, "input", event.target.value) }),
					h("input", { value: row.cacheRead, placeholder: "0", inputMode: "decimal", onChange: (event) => patch(index, "cacheRead", event.target.value) }),
					h("input", { value: row.output, placeholder: "0", inputMode: "decimal", onChange: (event) => patch(index, "output", event.target.value) }),
					h("button", { type: "button", className: "dtc-btn", title: t("rates.remove"), "aria-label": t("rates.remove"), disabled: busy, onClick: () => removeRow(index), children: "×" }),
				],
			}, `flat:${index}:${row.id}`);
			const tieredGrid = (row, index) => hs("div", {
				className: "dtc-tiered",
				children: [
					hs("div", {
						className: "dtc-grid",
						children: [
							h("input", { value: row.id, placeholder: "deepseek-v3.2", spellCheck: false, onChange: (event) => patch(index, "id", event.target.value) }),
							h("select", { value: row.currency ?? "CNY", onChange: (event) => patch(index, "currency", event.target.value), children: ["CNY", ...Object.keys(fxText).filter((code) => code !== "CNY"), "USD"].filter((code, at, list) => list.indexOf(code) === at).map((code) => h("option", { value: code, children: code }, code)) }),
							h("span", { className: "dtc-muted", children: t("rates.tieredHint") }),
							h("span", {}),
							h("span", {}),
							h("button", { type: "button", className: "dtc-btn", title: t("rates.remove"), "aria-label": t("rates.remove"), disabled: busy, onClick: () => removeRow(index), children: "×" }),
						],
					}),
					...["peak", "offPeak"].map((bucket) => hs("div", {
						className: "dtc-grid dtc-grid--bucket",
						children: [
							h("span", { className: "dtc-muted", children: bucket === "peak" ? t("rates.peak") : t("rates.offPeak") }),
							h("input", { value: row[bucket]?.input ?? "", placeholder: "0", inputMode: "decimal", onChange: (event) => patchBucket(index, bucket, "input", event.target.value) }),
							h("input", { value: row[bucket]?.cacheRead ?? "", placeholder: "0", inputMode: "decimal", onChange: (event) => patchBucket(index, bucket, "cacheRead", event.target.value) }),
							h("input", { value: row[bucket]?.output ?? "", placeholder: "0", inputMode: "decimal", onChange: (event) => patchBucket(index, bucket, "output", event.target.value) }),
							h("span", {}),
						],
					}, `${bucket}:${index}`)),
				],
			}, `tiered:${index}:${row.id}`);
			return hs("div", {
				className: "dtc-settings",
				children: [
					h("strong", { children: t("rates.title") }),
					h("div", { className: "dtc-muted", children: t("rates.hint") }),
					builtin.length === 0 ? null : hs("div", {
						className: "dtc-row",
						children: [
							h("strong", { children: t("rates.builtinTitle") }),
							h("div", { className: "dtc-muted", children: t("rates.builtinHint") }),
							h("div", {
								className: "dtc-rateGrid",
								children: builtin.map((item) => h("div", {
									className: "dtc-rate",
									title: t("rates.builtinUnit"),
									children: `${item.id} · ${describeRate(item.entry, t)}`,
								}, item.id)),
							}),
						],
					}),
					rows === null ? null : hs("div", {
						className: "dtc-grid",
						children: [
							headCell(t("rates.colModel"), "m"),
							headCell(t("rates.colCurrency"), "cur"),
							headCell(t("rates.colInput"), "i"),
							headCell(t("rates.colCacheRead"), "c"),
							headCell(t("rates.colOutput"), "o"),
							h("span", {}, "x"),
						],
					}),
					...(rows ?? []).map((row, index) => (row.mode === "tiered" ? tieredGrid(row, index) : flatGrid(row, index))),
					hs("div", {
						className: "dtc-row",
						children: [
							h("button", { type: "button", className: "dtc-btn", disabled: busy, onClick: () => addRow("flat"), children: t("rates.add") }),
							h("button", { type: "button", className: "dtc-btn", disabled: busy, onClick: () => addRow("tiered"), children: t("rates.addTiered") }),
							h("button", { type: "button", className: "dtc-btn", disabled: busy, onClick: pickModels, children: t("rates.pick") }),
							h("button", { type: "button", className: "dtc-btn dtc-btn--primary", disabled: busy || rows === null, onClick: save, children: busy ? t("rates.saving") : t("rates.save") }),
							status === null ? null : h("span", { className: "dtc-status", "data-kind": status.kind, children: status.text }),
						],
					}),
					(() => {
						const codes = [...new Set([
							...Object.keys(fxText),
							...(rows ?? []).map((row) => row.currency).filter((code) => typeof code === "string" && code !== "" && code !== "CNY"),
						])].filter((code) => code !== "CNY");
						if (codes.length === 0) return null;
						return hs("div", {
							className: "dtc-row",
							children: [
								h("span", { className: "dtc-muted", children: t("rates.fxTitle") }),
								...codes.map((code) => hs("span", {
									className: "dtc-fxItem",
									children: [hs("label", {
										className: "dtc-fx",
										children: [
										h("span", { children: `1 ${code} =` }),
										h("input", {
											type: "number",
											step: "0.01",
											min: "0",
											value: fxText[code] ?? "",
											placeholder: "0",
											onChange: (event) => setFxText({ ...fxText, [code]: event.target.value }),
										}),
											h("span", { children: t("rates.fxUnit") }),
										],
									}, code), h("button", {
										type: "button",
										className: "dtc-btn dtc-fxDel",
										title: t("rates.removeCurrency"),
										"aria-label": t("rates.removeCurrency"),
										onClick: () => removeCurrency(code),
										children: "×",
									})]}, code)),
								h("input", {
									className: "dtc-fxCode",
									value: newCode,
									placeholder: t("rates.newCode"),
									maxLength: 8,
									onChange: (event) => setNewCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")),
								}),
								h("button", {
									type: "button",
									className: "dtc-btn",
									disabled: newCode.length === 0,
									onClick: () => {
										if (fxText[newCode] !== undefined) { setNewCode(""); return; }
										setFxText({ ...fxText, [newCode]: "" });
										setNewCode("");
									},
									children: t("rates.addCode"),
								}),
							],
						});
					})(),
					seen === null ? null : hs("div", {
						className: "dtc-row",
						children: [
							h("span", { className: "dtc-muted", children: t("rates.seenTitle") }),
							h("button", {
								type: "button",
								className: "dtc-btn",
								// Collapsing restores the state before the picker ran: the
								// whole list goes away until it is read again.
								onClick: () => setSeen(null),
								children: t("rates.seenCollapse"),
							}),
						],
					}),
					seen === null ? null : hs("div", {
						className: "dtc-chips",
						children: seen.map((item) => {
							const configured = (rows ?? []).some((row) => String(row.id ?? "").trim() === item.id)
								|| builtin.some((row) => row.id === item.id);
							return h("button", {
								type: "button",
								className: "dtc-chip",
								"data-configured": configured ? "" : undefined,
								disabled: configured || busy,
								title: configured ? t("rates.seenConfigured") : t("rates.seenAdd"),
								onClick: () => addSeen(item.id),
								children: item.id,
							}, item.id);
						}),
					}),
					h("div", { className: "dtc-muted", children: t("rates.file") }),
				],
			});
		}

		/** The single General-settings entry: display switches above the price editor. */
		function SettingsBlock(props) {
			return hs("div", {
				className: "dtc-settings",
				children: [
					h(DisplaySettings, props),
					h(RateEditor, props),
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
		 * Client plugin body: dictionaries, styles, one RPC carrier, then the two
		 * readouts and the settings block.
		 * @param ctx - client root context.
		 */
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-turn-cost: dictionaries");
			ctx.effect(() => injectStyles(), "dsh-turn-cost: styles");
			// The gateway's SRC descriptor exposes the single `request` parameter
			// by its wire name; the envelope is `{ args: { request } }` and the
			// response is `{ ok, value | error }`. Every failure is reported
			// instead of swallowed.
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
			const readEffective = (request) => rpc("turnCost/ratesEffective", request ?? {});
			// Seed the display conversion once, before any readout renders.
			readEffective({}).then((outcome) => {
				if (outcome.ok === true && outcome.value !== null && typeof outcome.value.fx === "object") {
					FX = { ...FX, ...outcome.value.fx };
				}
			}).catch(() => { /* keep the bundled rate */ });
			const writeRates = (rates) => rpc("turnCost/ratesWrite", { rates });
			const readModels = (sessionId) => rpc("turnCost/modelsSeen", { sessionId });
			ctx.slots.inject("settings.general.item", () => ctx.slots.register({
				name: "settings.general.item",
				id: "turn-cost",
				order: 50,
				locale: NS,
				inject: () => ({
					readEffective,
					writeRates,
					readModels,
				}),
			}, SettingsBlock));
			ctx.slots.inject("conversation.chat.assistant-actions", () => ctx.slots.register({
				name: "conversation.chat.assistant-actions",
				id: "turn-cost",
				// After the shipped feedback buttons (they register at order 10), so
				// the row reads copy · feedback · this pill · branch · usage · time.
				order: 20,
				locale: NS,
				inject: () => ({
					queryCost,
				}),
			}, TurnPill));
			ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
				name: "conversation.composer.dock",
				id: "turn-cost-dock",
				order: 100,
				locale: NS,
				inject: () => ({
					querySessionTotals,
				}),
			}, DockPill));
		}
		//#endregion

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
