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
		const { jsx: h, jsxs: hs } = react_jsx_runtime;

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
			"display.missing": "未配置费率，费用不显示",
			"display.unpriced": "未计费",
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
			"dock.costLoading": "计算中…",
			"dock.quota": " · 7 天还剩 {remaining} 次 · 余额 ¥{balance}",
			"dock.quotaNoBooster": " · 7 天还剩 {remaining} 次",
			"dock.quotaTitle": "Kimi 订阅 7 天周额度：剩余次数与加油包余额来自本机 Kimi Code OAuth 服务，不把请求次数伪装成额度消耗",
			"turn.prefix": "本轮 ",
			"turn.tokens": "{tokens} token",
			"turn.cache": "缓存读 {cache}",
			"turn.speed": "{tps} tok/s",
			"turn.title": "本轮预计费用（人民币，本地费率表，不构成账单）；点击查看明细",
			"turn.quotaKimi": "7 天还剩 {remaining} 次",
			"turn.quotaBalance": "余额 ¥{balance}",
			"turn.quotaQwen": "剩余 {remaining}",
			"turn.pending": "本轮 计算中…",
			"turn.pendingTitle": "正在读取这一轮的用量，历史会话第一次打开会慢一些",
			"settings.title": "本轮与底栏显示 · dsh-turn-cost",
			"settings.turn": "本轮显示",
			"settings.dock": "底栏显示",
			"settings.field.tokens": "Token",
			"settings.field.cost": "费用",
			"settings.field.speed": "速度",
			"settings.field.cache": "缓存读",
			"settings.field.models": "模型名",
			"settings.field.quota": "额度",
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
			"panel.provider": "提供方",
			"panel.unpriced": "无费率请求数（{count}）",
			"panel.footnote": "估算值，非账单；单价来自内置或自定义费率表。",
			"dock.aliasPlaceholder": "自定义显示名（留空恢复）",
			"dock.aliasRestore": "恢复默认",
			"rates.title": "模型费率",
			"rates.hint": "模型 id 必须与 provider 上报的写法完全一致（区分大小写）。价格单位：元 / 百万 token，留空按 0 计。保存后立即生效。",
			"rates.colModel": "模型 id",
			"rates.colInput": "输入",
			"rates.colCacheRead": "缓存读",
			"rates.colOutput": "输出",
			"rates.add": "添加模型",
			"rates.addTiered": "添加峰谷模型",
			"rates.tieredHint": "按 DeepSeek 峰谷时段计价",
			"rates.seenCollapse": "收起",
			"rates.pick": "读取当前打开的会话用过的模型",
			"rates.picking": "正在读取模型…",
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
			"rates.needBothTiers": "{model}：峰谷两档都要填写至少一个价格",
			"rates.failed": "保存失败（{error}）",
			"rates.loaded": "现有 {count} 个自定义模型",
			"rates.remove": "删除这一行",
			"rates.file": "存放于 ~/.dsh/turn-cost-rates.json，叠加在内置 DeepSeek 价目之上。",
			"rates.loadFailed": "读取费率失败（{error}）",
			"rates.retry": "重新读取费率",
			"rates.changed": "费率文件已更改。请重新打开设置，核对最新价格后再保存。",
			"rates.duplicate": "模型 id 重复：{model}。不同来源请使用 provider/model。",
			"rates.builtinTitle": "内置 DeepSeek 价目（只读）",
			"rates.builtinHint": "随插件内置、按官方峰谷自动分档；如需改价，编辑插件自己的价目文件或等上游更新，这里不能改。",
			"rates.builtinUnit": "单位：元 / 百万 token，格式为 输入/缓存读/输出",
			"rates.peak": "峰",
			"rates.offPeak": "谷",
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
			"display.missing": "No rate configured; cost not shown",
			"display.unpriced": "Not priced",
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
			"dock.costLoading": "calculating…",
			"dock.quota": " · 7d {remaining} left · ¥{balance} balance",
			"dock.quotaNoBooster": " · 7d {remaining} left",
			"dock.quotaTitle": "Kimi subscription 7-day weekly window: remaining count and booster balance come from the local Kimi Code OAuth service; request counts are not presented as quota consumption",
			"turn.prefix": "Turn ",
			"turn.tokens": "{tokens} tokens",
			"turn.cache": "{cache} cached",
			"turn.speed": "{tps} tok/s",
			"turn.title": "Estimated turn cost (CNY, local rate table - not a bill); click for details",
			"turn.quotaKimi": "7d {remaining} left",
			"turn.quotaBalance": "¥{balance} balance",
			"turn.quotaQwen": "{remaining} left",
			"turn.pending": "Turn: calculating…",
			"turn.pendingTitle": "Reading this turn's usage; the first open of a historical session is slower",
			"settings.title": "Turn & dock display · dsh-turn-cost",
			"settings.turn": "Turn display",
			"settings.dock": "Dock display",
			"settings.field.tokens": "Tokens",
			"settings.field.cost": "Cost",
			"settings.field.speed": "Speed",
			"settings.field.cache": "Cache read",
			"settings.field.models": "Model name",
			"settings.field.quota": "Quota",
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
			"panel.unpriced": "Requests without a rate: {count}",
			"panel.footnote": "Estimate, not a bill; prices from the active rate table.",
			"dock.aliasPlaceholder": "Local display name (clear to restore)",
			"dock.aliasRestore": "Restore default",
			"rates.title": "Model prices",
			"rates.hint": "The model id must match the provider-reported string exactly (case-sensitive). Prices are CNY per million tokens; a blank field prices as 0. Saves apply immediately.",
			"rates.colModel": "Model id",
			"rates.colInput": "Input",
			"rates.colCacheRead": "Cache read",
			"rates.colOutput": "Output",
			"rates.add": "Add model",
			"rates.addTiered": "Add peak/off-peak model",
			"rates.tieredHint": "Billed by the DeepSeek peak schedule",
			"rates.seenCollapse": "Collapse",
			"rates.pick": "Read models used by the open conversation",
			"rates.picking": "Reading models…",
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
			"rates.needBothTiers": "{model}: fill at least one price in both peak and off-peak tiers",
			"rates.failed": "Save failed ({error})",
			"rates.loaded": "{count} custom model(s) configured",
			"rates.remove": "Remove this row",
			"rates.file": "Lives in ~/.dsh/turn-cost-rates.json, layered over the built-in DeepSeek card.",
			"rates.loadFailed": "Could not read prices ({error})",
			"rates.retry": "Reload prices",
			"rates.changed": "The rate file changed. Reopen settings and check the latest prices before saving.",
			"rates.duplicate": "Duplicate model id: {model}. Use provider/model for different providers.",
			"rates.builtinTitle": "Built-in DeepSeek prices (read-only)",
			"rates.builtinHint": "Ships with the plugin and follows the official peak/off-peak schedule; edit the plugin's own rate file or wait for an upstream update — they cannot be changed here.",
			"rates.builtinUnit": "CNY per million tokens, as input/cache-read/output",
			"rates.peak": "peak",
			"rates.offPeak": "off-peak",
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
		.dsh-turn-cost-settings > strong {flex-basis:100%;font-weight:500}
		.dsh-turn-cost-settings-row {display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;flex-basis:100%}
		.dsh-turn-cost-settings-row strong {flex-basis:100%;font-weight:500}
		.dsh-turn-cost-settings-actions {display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;flex-basis:100%}
		.dsh-turn-cost-settings label {display:inline-flex;align-items:center;gap:5px;cursor:pointer}
		.dsh-turn-cost-settings button {font:inherit;color:inherit;background:transparent;border:1px solid var(--dsw-alias-label-tertiary,#8b949e);padding:3px 9px;border-radius:6px;cursor:pointer}
		.dsh-turn-cost-settings button:hover {background:var(--dsw-alias-interactive-bg-hover)}
		.dtc-anchor{min-width:0;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));display:inline-flex}
		.dtc-pill{box-sizing:border-box;border-radius:var(--dsw-radius-sm);max-width:100%;color:var(--dsw-alias-label-tertiary);font:inherit;font-variant-numeric:tabular-nums;line-height:inherit;white-space:nowrap;background:0 0;border:none;align-items:center;gap:6px;padding:1px 8px;display:inline-flex;cursor:pointer}
		.dtc-pill[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
		.dtc-pill--pending{cursor:default;color:var(--dsw-alias-label-tertiary);opacity:.75}
		.dtc-pill--pending:hover{background:0 0;color:var(--dsw-alias-label-tertiary)}
		.dtc-anchor--action .dtc-pill{height:calc(28px + var(--dsh-content-font-delta,0px));padding:6px 8px;line-height:calc(24px + var(--dsh-content-font-delta,0px));gap:4px}
		.dtc-anchor--action .dtc-pill:hover,.dtc-anchor--action .dtc-pill[aria-expanded=true]{color:var(--dsw-alias-label-tertiary)}
		@media (hover:hover){.dtc-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
		.dtc-label{text-overflow:ellipsis;min-width:0;overflow:hidden}
		.dtc-panel{position:fixed;z-index:1100;box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);border:0;color:var(--dsw-alias-label-secondary);padding:16px;font-size:12px;line-height:18px;width:max-content;min-width:min(300px,calc(100vw - 24px));max-width:min(440px,calc(100vw - 24px));max-height:calc(100dvh - 12px - max(12px, var(--dsh-frame-overlay-top, 12px)));overflow:hidden auto;cursor:default}
		.dtc-panelTitle{display:flex;justify-content:space-between;gap:16px;margin-bottom:8px;color:var(--dsw-alias-label-primary);font-weight:500;align-items:center}
		.dtc-rule{border-top:.5px solid var(--dsw-alias-border-l2);margin-bottom:10px}
		.dtc-rows{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 18px;margin:0}
		.dtc-rows dt{color:var(--dsw-alias-label-tertiary);white-space:nowrap}
		.dtc-rows dd{margin:0;max-width:190px;text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
		.dtc-rows-note{grid-column:1/-1;color:var(--dsw-alias-label-tertiary);white-space:normal}
		.dtc-foot{margin:10px 0 0;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
		.dtc-alias{display:flex;gap:8px;align-items:center;margin-top:10px;padding-top:10px;border-top:.5px solid var(--dsw-alias-border-l2)}
		.dtc-alias input{box-sizing:border-box;flex:1;min-width:0;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:12px}
		.dtc-btn{font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid var(--dsw-alias-label-tertiary);padding:3px 9px;border-radius:6px;cursor:pointer}
		.dtc-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
		.dtc-btn:disabled{opacity:.5;cursor:default}
		.dtc-muted{color:var(--dsw-alias-label-tertiary)}
		.dtc-settings{display:flex;flex-direction:column;gap:10px;padding:14px 0;font-size:var(--dsh-content-font-size,14px);line-height:22px}
		.dtc-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
		.dtc-row strong{flex-basis:100%;font-weight:500}
		.dtc-row label{display:inline-flex;align-items:center;gap:5px;cursor:pointer}
		.dtc-grid{display:grid;grid-template-columns:minmax(130px,1.6fr) repeat(3,minmax(58px,1fr)) 28px;gap:8px;align-items:center}
		.dtc-grid input{box-sizing:border-box;width:100%;padding:5px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:13px;font-variant-numeric:tabular-nums}
		.dtc-grid--bucket{grid-template-columns:58px repeat(3,minmax(58px,1fr)) 28px;margin:6px 0 0;padding-left:8px}
		.dtc-tiered{padding:8px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
		.dtc-head{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}
		.dtc-rateGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 16px;width:100%}
		@media (max-width:520px){.dtc-rateGrid{grid-template-columns:minmax(0,1fr)}}
		.dtc-rate{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;width:100%}
		.dtc-btn--primary{border-color:#3fb950;color:#3fb950;background:#3fb9501f}
		.dtc-btn--primary:hover:not(:disabled){background:#3fb95033}
		.dtc-btn--idle{border-color:var(--dsw-alias-label-secondary);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}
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
		/** CNY amount: two decimals, tiny amounts shown as <¥0.01. */
		function formatCost(cost) {
			if (!Number.isFinite(cost) || cost <= 0) return "¥0.00";
			if (cost < 0.005) return "<¥0.01";
			return `¥${cost.toFixed(2)}`;
		}
		// A zero subtotal is reliable only if every step had a rate.
		function hasAmount(row) {
			return row?.cost > 0 || (row?.cost === 0 && row.priced > 0 && row.unpriced === 0);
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

		//#region lib/client/preferences
		// Only display choices live here. Never persist session or RPC data.
		const PREF_KEY = "dsh-turn-cost.prefs.v1";
		const LEGACY_DOCK_KEY = "dsh-turn-cost.dock.v1";
		const TURN_FIELDS = ["tokens", "cost", "speed", "cache", "quota"];
		const DOCK_FIELDS = ["cost", "models", "tokens", "cache", "quota"];
		/** Backoff for a turn the host cannot place yet; bounded, then it hides. */
		const TURN_RETRY_DELAYS = [300, 900, 2000];
		/** Backoff for a transient session-totals failure (e.g. the host reloading the plugin); bounded. */
		const DOCK_RETRY_DELAYS = [1000, 3000, 8000];
		function defaultPrefs() {
			return { turn: [...TURN_FIELDS], dock: [...DOCK_FIELDS], aliases: {} };
		}
		/** Accept only a plain list of known field names; anything else is unset. */
		function pickFields(value, allowed) {
			if (!Array.isArray(value) || !value.every((name) => typeof name === "string" && allowed.includes(name))) return null;
			return [...new Set(value)];
		}
		function parseFieldList(raw, allowed) {
			try { return pickFields(JSON.parse(raw), allowed); } catch { /* Use defaults for malformed preferences. */ }
			return null;
		}
		function sanitizeAliases(raw) {
			const aliases = {};
			if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return aliases;
			for (const [key, value] of Object.entries(raw)) {
				if (typeof key !== "string" || key.length === 0 || typeof value !== "string") continue;
				const name = value.trim().slice(0, 120);
				if (name.length > 0) aliases[key] = name;
			}
			return aliases;
		}
		function sanitizePrefs(raw) {
			let saved;
			try { saved = JSON.parse(raw); } catch { return null; }
			if (saved === null || typeof saved !== "object" || Array.isArray(saved)) return null;
			const base = defaultPrefs();
			return {
				turn: pickFields(saved.turn, TURN_FIELDS) ?? base.turn,
				dock: pickFields(saved.dock, DOCK_FIELDS) ?? base.dock,
				aliases: sanitizeAliases(saved.aliases),
			};
		}
		/**
		 * Load the preference shape. 0.6.3 stored only the dock field list as a
		 * bare array under `dsh-turn-cost.dock.v1`; when no new-format value
		 * exists, migrate that selection (keeping the old key so a downgrade
		 * still sees the user's choice).
		 */
		function loadPrefs() {
			let raw = null;
			let legacy = null;
			try { raw = window.localStorage.getItem(PREF_KEY); } catch { /* storage disabled */ }
			if (raw !== null) return sanitizePrefs(raw) ?? defaultPrefs();
			try { legacy = window.localStorage.getItem(LEGACY_DOCK_KEY); } catch { /* storage disabled */ }
			const next = defaultPrefs();
			const dock = legacy === null ? null : parseFieldList(legacy, DOCK_FIELDS);
			if (dock !== null) {
				next.dock = dock;
				try { window.localStorage.setItem(PREF_KEY, JSON.stringify(next)); } catch { /* storage disabled */ }
			}
			return next;
		}
		let prefs = loadPrefs();
		const prefListeners = new Set();
		function publishPrefs(next) {
			prefs = next;
			for (const notify of prefListeners) notify();
		}
		function savePrefs(next) {
			try { window.localStorage.setItem(PREF_KEY, JSON.stringify(next)); } catch { /* in-memory only */ }
			publishPrefs(next);
		}
		function onStorage(event) {
			if (event.key === PREF_KEY || event.key === LEGACY_DOCK_KEY || event.key === null) publishPrefs(loadPrefs());
		}
		function subscribePrefs(notify) {
			if (!prefListeners.size) window.addEventListener("storage", onStorage);
			prefListeners.add(notify);
			return () => {
				prefListeners.delete(notify);
				if (!prefListeners.size) window.removeEventListener("storage", onStorage);
			};
		}
		function usePrefs() {
			return react.useSyncExternalStore(subscribePrefs, () => prefs);
		}
		//#endregion

		//#region lib/client/detail panel
		/**
		 * The official stat dialog, reproduced as a real DOM node appended to
		 * `document.body`. `react-dom` is not in the client platform module
		 * table, so a React portal is not available; the node mirrors the shipped
		 * placement (above the anchor when it fits, otherwise below, slid left
		 * instead of overflowing) and follows scroll/resize.
		 *
		 * @param options.anchor - the pill element the panel points at.
		 * @param options.title - panel heading.
		 * @param options.rows - `[label, value]` pairs.
		 * @param options.footnote - optional closing note.
		 * @param options.controls - optional extra DOM (the alias editor).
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
				if (row.length === 1) {
					const note = document.createElement("div");
					note.className = "dtc-rows-note";
					note.textContent = String(row[0]);
					list.appendChild(note);
					continue;
				}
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
				if (rect.bottom < 0 || rect.top > viewportHeight) {
					panel.style.visibility = "hidden";
					return;
				}
				const width = panel.offsetWidth;
				const height = panel.offsetHeight;
				let left = rect.left;
				if (left + width > viewportWidth - 12) left = viewportWidth - 12 - width;
				if (left < 12) left = 12;
				let top = rect.top - height - 8;
				if (top < 12) top = rect.bottom + 8;
				if (top + height > viewportHeight - 12) top = Math.max(12, viewportHeight - 12 - height);
				panel.style.left = `${left}px`;
				panel.style.top = `${top}px`;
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

		//#region lib/client/usage helpers
		/** Sum the four disjoint token buckets. */
		function usageTotal(row) {
			if (row === null || typeof row !== "object") return 0;
			return (Number(row.uncachedInputTokens ?? row.inputTokens) || 0)
				+ (Number(row.cacheReadTokens) || 0)
				+ (Number(row.cacheWriteTokens) || 0)
				+ (Number(row.outputTokens) || 0);
		}
		/** Cache-hit share of prompt-side input. */
		function cacheRateOf(row) {
			if (row === null || typeof row !== "object") return null;
			// DSH's `tokenUsage` projection names the uncached bucket
			// `uncachedInputTokens`; our host totals and stored samples use
			// `inputTokens`. Read whichever shape the caller supplied, so the
			// ratio is identical to the host's for the same usage.
			const input = Number(row.uncachedInputTokens ?? row.inputTokens) || 0;
			const read = Number(row.cacheReadTokens) || 0;
			return input + read > 0 ? read / (input + read) : null;
		}
		//#endregion

		//#region lib/client/TurnCostBadge
		/** Per-(session, message) RPC promise cache: the badge remounts often. */
		const rpcCache = new Map();
		/** Bumped after a rate change so mounted readouts re-query instead of showing stale cached prices. */
		let pricingRevision = 0;
		const pricingListeners = new Set();
		function subscribePricing(notify) {
			pricingListeners.add(notify);
			return () => { pricingListeners.delete(notify); };
		}
		function usePricingRevision() {
			return react.useSyncExternalStore(subscribePricing, () => pricingRevision);
		}
		function invalidatePricing() {
			rpcCache.clear();
			pricingRevision += 1;
			for (const notify of pricingListeners) notify();
		}

		function turnQuotaRoute(provider) {
			if (provider === "kimi-coding") return provider;
			if (provider === "qwen-token-plan" || provider === "qwen-token-plan-cn") return "qwen-token-plan-cn";
			return undefined;
		}

		/** Resolve the route from actual usage first. Refresh on new totals. */
		function useQuota(routeId, queryQuota, usage) {
			const [quota, setQuota] = react.useState(null);
			react.useEffect(() => {
				if (!routeId) return;
				let live = true;
				queryQuota(routeId).then((value) => {
					if (live) setQuota(value.ok ? value.value : null);
				});
				return () => { live = false; };
			}, [routeId, queryQuota, usage]);
			return routeId ? quota : null;
		}

		/** Subscription-window reading for one turn, or null when none is available. */
		function turnQuota(routeId, quota, t) {
			if (routeId === "kimi-coding") {
				const route = quota?.routes?.["kimi-coding"];
				if (route?.ok === true) {
					const win7d = (route.windows ?? []).find((w) => w.name === "7d");
					if (win7d !== undefined) {
						const parts = [t("turn.quotaKimi", { remaining: win7d.remaining })];
						const balance = route.booster?.balanceCny;
						if (typeof balance === "number" && Number.isFinite(balance)) {
							parts.push(t("turn.quotaBalance", { balance: formatCny(balance) }));
						}
						return { text: parts.join(" · "), title: t("badge.quotaTitle") };
					}
				}
			}
			if (routeId === "qwen-token-plan-cn") {
				const route = quota?.routes?.["qwen-token-plan-cn"];
				if (route?.ok === true && typeof route.remainingPercent === "number") {
					return { text: t("turn.quotaQwen", { remaining: formatShare(route.remainingPercent) }), title: t("badge.qwenTitle") };
				}
			}
			return null;
		}

		function turnDetailRows(result, t) {
			const rows = [];
			if (typeof result.turn === "number") rows.push([t("panel.turnNo"), String(result.turn)]);
			const unpriced = Number(result.unpriced) > 0;
			rows.push([t("panel.cost"), hasAmount(result) ? formatCost(result.cost) : t("display.missing")]);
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
			if (unpriced) rows.push([t("panel.unpriced", { count: result.unpriced })]);
			return rows;
		}

		/**
		 * Per-turn readout under one closing assistant message. The host maps the
		 * message id to its turn, so the browser never re-derives the chat tree.
		 * Field switches filter the same readings; an unpriced turn keeps its
		 * known token/cache/speed data and never prints ¥0.00 as a price.
		 */
		function TurnCostBadge(props) {
			const fields = usePrefs().turn;
			const { sessionId, messageId } = props;
			if (!fields.length || !sessionId || !messageId) return null;
			// Virtualized rows can be recycled. A new message must start with
			// fresh readout, retry, timer and panel state, even on a slow host.
			const readKey = `${sessionId}\u0000${messageId}`;
			return h(TurnReadout, { ...props, fields, readKey }, readKey);
		}

		function TurnReadout({ messageId, sessionId, t, queryCost, queryQuota, fields, readKey }) {
			const pricing = usePricingRevision();
			const [outcome, setOutcome] = react.useState(null);
			const result = outcome?.ok ? outcome.value : null;
			const routeId = fields.includes("quota") ? turnQuotaRoute(result?.provider) : undefined;
			const quota = useQuota(routeId, queryQuota, result);
			const [open, setOpen] = react.useState(false);
			// The first read of a historical session decompresses its whole log, so
			// a turn can stay pending for a while. Announce that only after a short
			// delay, so a live session does not flash a "calculating" pill.
			const [slowPending, setSlowPending] = react.useState(false);
			// A just-closed turn can be queried before its message reaches the
			// session log, and the host then answers null. Retry a few times
			// instead of staying blank until the panel happens to remount.
			const [attempt, setAttempt] = react.useState(0);
			const buttonRef = react.useRef(null);
			const disposeRef = react.useRef(null);
			const closePanel = () => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
				setOpen(false);
			};
			// A pill can be unmounted by virtual scrolling while its panel is open.
			react.useEffect(() => () => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
			}, []);
			react.useEffect(() => {
				let retryTimer = null;
				let pending = rpcCache.get(readKey);
				if (pending === undefined) {
					// Failure (or a not-yet-ready null) is not cached, so a later
					// remount retries instead of pinning the badge invisible.
					pending = queryCost(sessionId, messageId).then((value) => {
						if ((value.ok !== true || value.value === null) && rpcCache.get(readKey) === pending) rpcCache.delete(readKey);
						return value;
					});
					rpcCache.set(readKey, pending);
					if (rpcCache.size > 200) {
						const oldest = rpcCache.keys().next().value;
						if (oldest !== undefined) rpcCache.delete(oldest);
					}
				}
				let live = true;
				pending.then((value) => {
					if (!live) return;
					setOutcome(value);
					// The host answers null when it cannot place the message yet
					// (the closing event has not reached the log). Retry with a
					// bounded backoff rather than leaving this turn blank for good.
					if ((value.ok !== true || value.value === null) && attempt < TURN_RETRY_DELAYS.length) {
						retryTimer = setTimeout(() => {
							if (live) setAttempt(attempt + 1);
						}, TURN_RETRY_DELAYS[attempt]);
					}
				});
				return () => {
					live = false;
					if (retryTimer !== null) clearTimeout(retryTimer);
				};
			// A saved price clears `rpcCache` and bumps the revision, so this
			// re-runs and re-queries instead of serving a stale amount.
			}, [messageId, sessionId, readKey, queryCost, attempt, pricing]);
			const unsettled = result === null;
			react.useEffect(() => {
				if (!unsettled) {
					setSlowPending(false);
					return undefined;
				}
				const timer = setTimeout(() => setSlowPending(true), 400);
				return () => clearTimeout(timer);
			}, [unsettled]);
			if (unsettled) {
				// While a retry is still scheduled the readout is honestly
				// "calculating"; once every attempt failed it hides instead of
				// claiming progress forever.
				const retrying = outcome === null || attempt < TURN_RETRY_DELAYS.length;
				if (!retrying || !slowPending) return null;
				return hs("span", {
					className: "dtc-anchor dtc-anchor--action",
					children: h("span", {
						className: "dtc-pill dtc-pill--pending",
						title: t("turn.pendingTitle"),
						children: t("turn.pending"),
					}),
				});
			}
			const tokens = formatTokens(usageTotal(result));
			const cache = formatCacheHit(result.cacheHitRate ?? cacheRateOf(result));
			const tps = formatTokensPerSecond(result.decodeTokens, result.decodeMs);
			const parts = [];
			if (fields.includes("tokens")) parts.push(t("turn.tokens", { tokens }));
			if (fields.includes("cost") && (result.cost > 0 || (fields.length === 1 && hasAmount(result)))) parts.push(formatCost(result.cost));
			if (fields.includes("speed") && tps !== null) parts.push(t("turn.speed", { tps }));
			if (fields.includes("cache") && cache !== null) parts.push(t("turn.cache", { cache }));
			let quotaTitle = null;
			if (fields.includes("quota")) {
				const reading = turnQuota(routeId, quota, t);
				if (reading !== null) {
					parts.push(reading.text);
					quotaTitle = reading.title;
				}
			}
			if (parts.length === 0) return null;
			const label = t("turn.prefix") + parts.join(" · ");
			const rows = turnDetailRows(result, t);
			const title = quotaTitle ?? t("turn.title");
			return hs("span", {
				className: "dtc-anchor dtc-anchor--action",
				children: [
					h("button", {
						type: "button",
						ref: buttonRef,
						className: "dtc-pill",
						title,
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

		//#region lib/client/settings
		/** Field switches for both readouts; the 0.6.3 dock presets stay intact. */
		function DisplaySettings({ t, readEffective, writeRates, readModels }) {
			const settings = usePrefs();
			const toggle = (group, name) => {
				const current = settings[group];
				const next = current.includes(name) ? current.filter((key) => key !== name) : [...current, name];
				savePrefs({ ...settings, [group]: next });
			};
			const group = (title, key, names, labelPrefix, extra = []) => hs("div", {
				className: "dsh-turn-cost-settings-row",
				role: "group",
				"aria-label": title,
				children: [
					h("strong", { children: title }),
					...names.map((name) => hs("label", {
						children: [
							h("input", {
								type: "checkbox",
								name,
								checked: settings[key].includes(name),
								onChange: () => toggle(key, name),
							}),
							t(labelPrefix + name),
						],
					}, name)),
					...extra,
				],
			}, key);
			const display = hs("div", {
				className: "dsh-turn-cost-settings", role: "group", "aria-label": t("settings.title"),
				children: [
					h("strong", { children: t("settings.title") }),
					group(t("settings.turn"), "turn", TURN_FIELDS, "settings.field."),
					group(t("settings.dock"), "dock", DOCK_FIELDS, "display.", [
						hs("div", {
							className: "dsh-turn-cost-settings-actions",
							children: [
								h("button", { type: "button", onClick: () => savePrefs({ ...settings, dock: ["cost"] }), children: t("display.only") }),
								h("button", { type: "button", onClick: () => savePrefs({ ...settings, dock: [...DOCK_FIELDS] }), children: t("display.all") }),
							],
						}),
					]),
				],
			});
			return hs("div", {
				className: "dsh-turn-cost-settings-block",
				children: [display, h(RateEditor, { t, readEffective, writeRates, readModels })],
			});
		}
		//#endregion

		//#region lib/client/rate editor
		/** Session the readouts last rendered for; the settings page borrows it. */
		let lastSessionId = null;
		/**
		 * Model names from the latest successful sessionTotals reply for
		 * `lastSessionId`. The picker reuses that list instead of asking the host
		 * to fold the whole log again.
		 */
		let lastSessionModels = null;

		/** Price field as editable text; a missing price stays blank (= 0). */
		function priceText(value) {
			return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
		}
		function priceCells(entry) {
			return {
				input: priceText(entry.input), cacheRead: priceText(entry.cacheRead), output: priceText(entry.output),
				cacheWrite: entry.cacheWrite,
			};
		}
		/** Blank -> undefined; otherwise the number, or NaN when unparsable/negative. */
		function parsePrice(text) {
			const raw = String(text ?? "").trim();
			if (raw === "") return undefined;
			const value = Number(raw);
			return Number.isFinite(value) && value >= 0 ? value : Number.NaN;
		}

		/** Render one rate entry as `input/cacheRead/output` (CNY per million tokens). */
		function describeRate(entry, t) {
			const num = (value) => (typeof value === "number" && Number.isFinite(value) ? String(value) : "0");
			const triple = (bucket) => `${num(bucket?.input)}/${num(bucket?.cacheRead)}/${num(bucket?.output)}`;
			if (entry !== null && typeof entry === "object" && (entry.peak !== undefined || entry.offPeak !== undefined)) {
				return `${t("rates.peak")} ${triple(entry.peak)} · ${t("rates.offPeak")} ${triple(entry.offPeak)}`;
			}
			return triple(entry);
		}

		/**
		 * Per-model CNY price editor backed by the host's hot-reloaded overlay file.
		 * A row is flat (`input`/`cacheRead`/`output`) or tiered
		 * (`peak`/`offPeak`, both required) using the engine's built-in DeepSeek
		 * schedule. Saving asks the host to reload and bumps the client pricing
		 * revision so mounted readouts re-query instead of using cached prices.
		 */
		function RateEditor({ t, readEffective, writeRates, readModels }) {
			const [rows, setRows] = react.useState(null);
			const [builtin, setBuiltin] = react.useState([]);
			const [status, setStatus] = react.useState(null);
			const [busy, setBusy] = react.useState(false);
			const [seen, setSeen] = react.useState(null);
			const [picking, setPicking] = react.useState(false);
			// A bare settings render has no carrier and no seeded state slots;
			// normalise once so the editor still renders its shell.
			const rowList = Array.isArray(rows) ? rows : [];
			const [savedDraft, setSavedDraft] = react.useState(null);
			const [reload, setReload] = react.useState(0);
			const revision = react.useRef(null);
			const nextKey = react.useRef(0);
			const locked = !Array.isArray(rows) || busy || picking;
			// A text snapshot of what the inputs hold, so "edited but not saved yet"
			// can be told apart from "matches what was loaded / last saved".
			const draftOf = (list) => JSON.stringify(list.map((row) => [
				String(row?.mode ?? ""), String(row?.id ?? ""),
				String(row?.input ?? ""), String(row?.cacheRead ?? ""), String(row?.output ?? ""),
				String(row?.peak?.input ?? ""), String(row?.peak?.cacheRead ?? ""), String(row?.peak?.output ?? ""),
				String(row?.offPeak?.input ?? ""), String(row?.offPeak?.cacheRead ?? ""), String(row?.offPeak?.output ?? ""),
			]));
			const dirty = savedDraft !== null && draftOf(rowList) !== savedDraft;
			react.useEffect(() => {
				// A stripped-down assembly (or a bare settings render) has no
				// carrier injected; the editor then shows its static shell.
				if (typeof readEffective !== "function") return undefined;
				let live = true;
				readEffective({}).then((outcome) => {
					if (!live) return;
					const value = outcome?.value;
					if (outcome?.ok !== true || !Array.isArray(value?.custom) || typeof value.revision !== "string") {
						throw new Error(value?.error ?? outcome?.code ?? "invalid response");
					}
					revision.current = value.revision;
					setBuiltin(Array.isArray(value.builtin) ? value.builtin : []);
					const list = value.custom.map(({ id, entry }) => {
						const identity = { id, sourceId: id, key: `saved:${id}` };
						if (entry.peak !== undefined || entry.offPeak !== undefined) {
							return {
								...identity,
								mode: "tiered",
								input: "", cacheRead: "", output: "",
								peak: priceCells(entry.peak),
								offPeak: priceCells(entry.offPeak),
							};
						}
						return {
							...identity,
							mode: "flat",
							...priceCells(entry),
							peak: { input: "", cacheRead: "", output: "" },
							offPeak: { input: "", cacheRead: "", output: "" },
						};
					});
					setRows(list);
					setSavedDraft(draftOf(list));
					setStatus(list.length ? { kind: "ok", text: t("rates.loaded", { count: list.length }) } : null);
				}).catch((error) => {
					if (!live) return;
					setRows(null);
					setSavedDraft(null);
					setStatus({ kind: "error", text: t("rates.loadFailed", { error: String(error?.message ?? error) }) });
				});
				return () => { live = false; };
			}, [readEffective, reload]);
			const TIERED_DEFAULTS = {
				peak: { input: "2", cacheRead: "0.04", output: "8" },
				offPeak: { input: "1", cacheRead: "0.02", output: "4" },
			};
			const emptyRow = (mode) => ({
				id: "", mode, key: `new:${nextKey.current++}`,
				input: "", cacheRead: "", output: "",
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
				if (locked) return;
				const row = emptyRow(mode);
				setStatus(null);
				setRows((previous) => [...previous, row]);
			};
			const removeRow = (index) => {
				setStatus(null);
				setRows((previous) => (previous ?? []).filter((_, at) => at !== index));
			};
			/**
			 * Chips for seen models: either an array of model names (from
			 * sessionTotals) or (provider, model, count) rows (from modelsSeen).
			 * modelsSeen groups by provider; the rate table is keyed by model name
			 * only, so several providers of one name merge into one entry, one key.
			 */
			const seenItemsOf = (list) => {
				const known = new Set(rowList.map((row) => String(row.id ?? "").trim()));
				const byId = new Map();
				for (const raw of list) {
					const id = String(typeof raw === "string" ? raw : raw?.model ?? "").trim();
					if (id === "") continue;
					const provider = typeof raw === "string" ? "" : String(raw?.provider ?? "");
					const count = typeof raw === "string" ? 0 : Number(raw?.count) || 0;
					const previous = byId.get(id);
					if (previous === undefined) {
						byId.set(id, { id, provider, count, providers: provider === "" ? [] : [provider] });
					} else {
						previous.count += count;
						if (provider !== "" && !previous.providers.includes(provider)) previous.providers.push(provider);
					}
				}
				const items = [...byId.values()];
				items.sort((a, b) => {
					const knownA = known.has(a.id) ? 1 : 0;
					const knownB = known.has(b.id) ? 1 : 0;
					if (knownA !== knownB) return knownA - knownB;
					return b.count - a.count;
				});
				return items;
			};
			const pickModels = () => {
				if (locked) return;
				if (lastSessionId === null) {
					setStatus({ kind: "error", text: t("rates.pickNoSession") });
					return;
				}
				// The dock already asked the host for this session's totals; that
				// reply lists every model the session used. Reuse the list — no
				// second read of the log, and nothing to wait for.
				const remembered = lastSessionModels !== null && lastSessionModels.sessionId === lastSessionId
					? lastSessionModels.models : null;
				if (Array.isArray(remembered) && remembered.length > 0) {
					setSeen(seenItemsOf(remembered));
					setStatus(null);
					return;
				}
				// Reading a cold session log takes a while; say so immediately so
				// the click never looks like it did nothing.
				setPicking(true);
				setStatus({ kind: "info", text: t("rates.picking") });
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
					setSeen(seenItemsOf(list));
					setStatus(null);
				}).catch((error) => {
					setStatus({ kind: "error", text: t("rates.pickFailed", { code: String(error?.message ?? error) }) });
				}).finally(() => {
					setPicking(false);
				});
			};
			const addSeen = (id) => {
				if (locked) return;
				const current = rowList;
				if (current.some((row) => String(row.id ?? "").trim() === id)) return;
				setRows([...current, { ...emptyRow("flat"), id }]);
				setStatus({ kind: "ok", text: t("rates.picked", { count: 1 }) });
			};
			const save = () => {
				if (locked) return;
				try {
					const models = Object.create(null);
					const sourceIds = Object.create(null);
					for (const row of rowList) {
						const id = String(row.id ?? "").trim();
						if (Object.hasOwn(models, id)) {
							setStatus({ kind: "error", text: t("rates.duplicate", { model: id }) });
							return;
						}
						sourceIds[id] = row.sourceId ?? null;
						if (id === "") {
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
							if (row.peak.cacheWrite !== undefined) peak.cacheWrite = row.peak.cacheWrite;
							if (row.offPeak.cacheWrite !== undefined) offPeak.cacheWrite = row.offPeak.cacheWrite;
							if (Object.keys(peak).length === 0 || Object.keys(offPeak).length === 0) {
								setStatus({ kind: "error", text: t("rates.needBothTiers", { model: id }) });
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
						if (row.cacheWrite !== undefined) entry.cacheWrite = row.cacheWrite;
						if (output !== undefined) entry.output = output;
						if (Object.keys(entry).length === 0) {
							setStatus({ kind: "error", text: t("rates.needPrice", { model: id }) });
							return;
						}
						models[id] = entry;
					}
					setBusy(true);
					setStatus(null);
					const draftAtSave = draftOf(rowList);
					writeRates({ version: 1, currency: "CNY", models }, revision.current, sourceIds).then((outcome) => {
						setBusy(false);
						if (outcome.ok !== true) {
							setStatus({ kind: "error", text: t("rates.failed", { error: outcome.code ?? "unknown" }) });
							return;
						}
						const answer = outcome.value;
						if (answer?.ok !== true) {
							setStatus({ kind: "error", text: answer?.error === "rates-changed" ? t("rates.changed") : t("rates.failed", { error: String(answer?.error ?? "invalid") }) });
							return;
						}
						revision.current = answer.revision;
						setRows((current) => current.map((row, i) => ({ ...row, sourceId: rowList[i].id.trim() })));
						setSavedDraft(draftAtSave);
						invalidatePricing();
						setStatus({ kind: "ok", text: t("rates.saved", { count: Object.keys(models).length }) });
					}).catch((error) => {
						setBusy(false);
						setStatus({ kind: "error", text: t("rates.failed", { error: String(error?.message ?? error) }) });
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
					h("input", { value: row.input, placeholder: "0", inputMode: "decimal", onChange: (event) => patch(index, "input", event.target.value) }),
					h("input", { value: row.cacheRead, placeholder: "0", inputMode: "decimal", onChange: (event) => patch(index, "cacheRead", event.target.value) }),
					h("input", { value: row.output, placeholder: "0", inputMode: "decimal", onChange: (event) => patch(index, "output", event.target.value) }),
					h("button", { type: "button", className: "dtc-btn", title: t("rates.remove"), "aria-label": t("rates.remove"), disabled: busy, onClick: () => removeRow(index), children: "×" }),
				],
			}, row.key);
			const tieredGrid = (row, index) => hs("div", {
				className: "dtc-tiered",
				children: [
					hs("div", {
						className: "dtc-grid",
						children: [
							h("input", { value: row.id, placeholder: "deepseek-v3.2", spellCheck: false, onChange: (event) => patch(index, "id", event.target.value) }),
							h("span", { className: "dtc-muted", style: { gridColumn: "2 / span 3" }, children: t("rates.tieredHint") }),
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
			}, row.key);
			const builtinList = Array.isArray(builtin) ? builtin : [];
			return hs("div", {
				className: "dtc-settings",
				children: [
					h("strong", { children: t("rates.title") }, "title"),
					h("div", { className: "dtc-muted", children: t("rates.hint") }, "hint"),
					builtinList.length === 0 ? null : hs("div", {
						className: "dtc-row",
						children: [
							h("strong", { children: t("rates.builtinTitle") }),
							h("div", { className: "dtc-muted", children: t("rates.builtinHint") }),
							h("div", {
								className: "dtc-rateGrid",
								children: builtinList.map((item) => h("div", {
									className: "dtc-rate",
									title: t("rates.builtinUnit"),
									children: `${item.id} · ${describeRate(item.entry, t)}`,
								}, item.id)),
							}),
						],
					}, "builtin"),
					Array.isArray(rows) ? hs("div", {
						className: "dtc-grid",
						children: [
							headCell(t("rates.colModel"), "m"),
							headCell(t("rates.colInput"), "i"),
							headCell(t("rates.colCacheRead"), "c"),
							headCell(t("rates.colOutput"), "o"),
							h("span", {}, "x"),
						],
					}, "head") : null,
					...(rowList).map((row, index) => (row.mode === "tiered" ? tieredGrid(row, index) : flatGrid(row, index))),
					hs("div", {
						className: "dtc-row",
						children: [
							h("button", { type: "button", className: "dtc-btn", disabled: locked, onClick: () => addRow("flat"), children: t("rates.add") }),
							h("button", { type: "button", className: "dtc-btn", disabled: locked, onClick: () => addRow("tiered"), children: t("rates.addTiered") }),
							h("button", { type: "button", className: "dtc-btn", disabled: locked, onClick: pickModels, children: t("rates.pick") }),
							h("button", { type: "button", className: `dtc-btn ${dirty ? "dtc-btn--primary" : "dtc-btn--idle"}`, disabled: locked, onClick: save, children: busy ? t("rates.saving") : t("rates.save") }),
							rows === null && status?.kind === "error" ? h("button", {
								type: "button", className: "dtc-btn", onClick: () => { setStatus(null); setReload(reload + 1); }, children: t("rates.retry"),
							}) : null,
							status == null ? null : h("span", { className: "dtc-status", "data-kind": status.kind, children: status.text }),
						],
					}, "buttons"),
					seen == null ? null : hs("div", {
						className: "dtc-row",
						children: [
							h("span", { className: "dtc-muted", children: t("rates.seenTitle") }),
							h("button", { type: "button", className: "dtc-btn", onClick: () => setSeen(null), children: t("rates.seenCollapse") }),
						],
					}, "seen-head"),
					seen == null ? null : hs("div", {
						className: "dtc-chips",
						children: seen.map((item) => {
							const configured = (rowList).some((row) => String(row.id ?? "").trim() === item.id)
							|| builtinList.some((row) => row.id === item.id);
							return h("button", {
								type: "button",
								className: "dtc-chip",
								"data-configured": configured ? "" : undefined,
								disabled: configured || locked,
								title: configured ? t("rates.seenConfigured") : t("rates.seenAdd"),
								onClick: () => addSeen(item.id),
								children: item.id,
							}, item.id);
						}),
					}, "seen-chips"),
					h("div", { className: "dtc-muted", children: t("rates.file") }, "file"),
				],
			});
		}
		//#endregion

		//#region lib/client/SessionDockLine
		/**
		 * Whole-session readout beside the shipped stats line. Re-fetched when the
		 * live `tokenUsage` projection moves (debounced) and immediately on a
		 * session switch. The 0.6.3 pending / failed / unpriced states and the
		 * quota window stay part of the same line; field switches filter what is
		 * shown without changing where a value came from.
		 */
		function SessionDockLine(props) {
			const settings = usePrefs();
			// The price editor's "read models" button borrows the session the
			// readouts last showed, even when every dock field is switched off
			// (the readout below declines to mount in that case).
			if (typeof props.sessionId === "string") lastSessionId = props.sessionId;
			if (!settings.dock.length || !props.sessionId) return null;
			return h(SessionReadout, { ...props, settings }, props.sessionId);
		}

		function SessionReadout({ sessionId, useProjection, t, querySessionTotals, queryQuota, settings }) {
			const pricing = usePricingRevision();
			const selected = settings.dock;
			// useProjection is framework-provided for session-scope slots; the
			// guard only matters in a stripped-down assembly.
			const usage = typeof useProjection === "function" ? useProjection("tokenUsage") : undefined;
			// The session's selected model is a client-side projection, so the
			// name is available on the first frame instead of waiting for the
			// host's whole-log fold.
			const modelSelection = typeof useProjection === "function" ? useProjection("modelSelection") : undefined;
			const showQuota = selected.includes("quota");
			const stamp = usageTotal(usage);
			const [outcome, setOutcome] = react.useState(null);
			const totals = outcome?.ok ? outcome.value : null;
			const quota = useQuota(showQuota ? totals?.kimiRoute : undefined, queryQuota, totals);
			const [open, setOpen] = react.useState(false);
			const [retryTick, setRetryTick] = react.useState(0);
			const buttonRef = react.useRef(null);
			const disposeRef = react.useRef(null);
			const closePanel = () => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
				setOpen(false);
			};
			react.useEffect(() => () => {
				if (disposeRef.current !== null) {
					disposeRef.current();
					disposeRef.current = null;
				}
			}, []);
			const firstRead = react.useRef(true);
			react.useEffect(() => {
				// A session switch remounts this readout. Only debounce updates
				// after its first request has actually started.
				let live = true;
				let timer = null;
				let tries = 0;
				// A transient failure (the host reloading the plugin mid-switch,
				// a carrier hiccup) used to leave the dock stuck on "failed"
				// until the next usage change. Ask again a few times instead.
				const scheduleRetry = () => {
					if (tries >= DOCK_RETRY_DELAYS.length) return;
					const delay = DOCK_RETRY_DELAYS[tries];
					tries += 1;
					timer = setTimeout(ask, delay);
				};
				const ask = () => {
					querySessionTotals(sessionId).then((value) => {
						if (!live) return;
						setOutcome(value);
						// Remember the model names the host already sent with the totals
						// so the price editor's picker does not fold the log a second time.
						if (value != null && value.ok === true && value.value != null && Array.isArray(value.value.models)) {
							lastSessionModels = { sessionId, models: value.value.models };
						}
						if (value == null || value.ok !== true) scheduleRetry();
					}, (error) => {
						if (!live) return;
						setOutcome({ ok: false, code: "client/query-failed", message: String(error?.message ?? error) });
						scheduleRetry();
					});
				};
				timer = setTimeout(() => {
					firstRead.current = false;
					ask();
				}, firstRead.current ? 0 : 1200);
				return () => {
					live = false;
					clearTimeout(timer);
				};
			// A saved price bumps the revision so the dock re-reads its figure.
			}, [sessionId, stamp, querySessionTotals, pricing, retryTick]);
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
			const hit = formatCacheHit(source.cacheHitRate ?? cacheRateOf(source));
			const cache = hit ?? "--";
			// The line always keeps the same field order — model, session cost,
			// tokens, cache read — in every state. Only the cost slot changes.
			// The model comes from DSH's selection projection first, so it is on
			// screen on the first frame; the host's lastModel is the fallback.
			const allModels = Array.isArray(totals?.models) ? totals.models : [];
			const selection = modelSelection?.next ?? modelSelection;
			const selectedModel = typeof selection?.model === "string" && selection.model.length > 0
				? selection.model
				: undefined;
			const hostModel = typeof totals?.lastModel === "string" && totals.lastModel.length > 0
				? totals.lastModel
				: (allModels.length > 0 ? allModels[allModels.length - 1] : undefined);
			const baseModel = selectedModel ?? hostModel ?? "…";
			const provider = selectedModel === undefined ? totals?.lastProvider : selection.provider;
			const alias = settings.aliases[baseModel];
			const displayModel = typeof alias === "string" && alias.length > 0 ? alias : baseModel;
			const full = selected.length === DOCK_FIELDS.length;
			let lineTitle;
			if (totals !== null) {
				lineTitle = t("dock.title");
			} else if (outcome !== null && outcome.ok !== true) {
				// The host refused or the carrier failed: say so, and name the
				// failure so it can be reported without opening the console.
				lineTitle = t("dock.failedTitle", { code: outcome.code });
			} else if (outcome !== null) {
				// The host answered: this session has no priceable usage.
				lineTitle = t("dock.unpricedTitle");
			} else {
				// Still in flight (the projection moved and restarted the read).
				lineTitle = t("dock.pendingTitle");
			}
			// Kimi-route sessions get the live 7d window + booster balance
			// appended (0.6.3 behaviour); the dock quota switch stays honoured.
			let quotaText = null;
			let quotaTitle = null;
			const route = quota?.routes?.[totals?.kimiRoute];
			const window7d = route?.kind === "kimi-usages" && route.ok
				? (route.windows ?? []).find((w) => w.name === "7d") : undefined;
			if (window7d !== undefined) {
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
			}
			// One ordered builder for full and partial selections alike; the
			// cost slot never jumps to the end while the host is still reading.
			const parts = [];
			if (selected.includes("models")) parts.push(displayModel);
			if (selected.includes("cost")) {
				if (full) {
					if (totals !== null && hasAmount(totals)) {
						parts.push(t("display.amount", { cost: formatCost(totals.cost) }));
					} else if (totals === null) {
						parts.push(t("display.amount", {
							cost: outcome === null
								? t("dock.costLoading")
								: outcome.ok === true ? t("display.unpriced") : t("display.error"),
						}));
					}
				} else if (hasAmount(totals)) {
					parts.push(t("display.amount", { cost: formatCost(totals.cost) }));
				} else if (totals !== null) {
					parts.push(t("display.missing"));
				} else {
					parts.push(t(outcome === null ? "display.loading" : outcome.ok ? "display.unpriced" : "display.error"));
				}
			}
			if (selected.includes("tokens")) parts.push(t("display.usage", { tokens }));
			if (selected.includes("cache")) parts.push(t("display.hit", { cache }));
			const line = parts.join(" · ");
			if (!line && !quotaText) return null;
			const content = [
				h("span", { title: lineTitle, children: line }),
				quotaText !== null
					? h("span", { title: quotaTitle, children: line ? quotaText : quotaText.replace(/^ · /, "") })
					: null,
			];
			if (totals === null) {
				if (outcome !== null && outcome.ok !== true) {
					// A failed read still renders as a real pill: it highlights on
					// hover and a click asks the host again (no panel to show yet).
					return hs("span", {
						className: "dsh-turn-cost-dock dtc-anchor",
						children: [
							h("button", {
								type: "button",
								className: "dtc-pill",
								title: lineTitle,
								onClick: () => {
									// A click should ask at once, not wait out the 1.2s debounce.
									firstRead.current = true;
									setRetryTick(retryTick + 1);
								},
								children: content,
							}),
						],
					});
				}
				return hs("span", { className: "dsh-turn-cost-dock", children: content });
			}
			const rows = [
				[t("panel.cost"), hasAmount(totals) ? formatCost(totals.cost) : t("display.missing")],
				[t("panel.input"), formatTokens(totals.inputTokens)],
				[t("panel.cacheRead"), formatTokens(totals.cacheReadTokens)],
				[t("panel.cacheWrite"), formatTokens(totals.cacheWriteTokens)],
				[t("panel.output"), formatTokens(totals.outputTokens)],
				[t("panel.total"), tokens],
			];
			if (hit !== null) rows.push([t("panel.hit"), hit]);
			if (typeof totals.steps === "number") rows.push([t("panel.steps"), String(totals.steps)]);
			const historyModels = allModels.filter((name) => name !== baseModel);
			if (typeof provider === "string" && provider.length > 0) rows.push([t("panel.provider"), provider]);
			rows.push([t("panel.modelsNow"), displayModel]);
			if (historyModels.length > 0) rows.push([t("panel.modelsHistory"), historyModels.join(", ")]);
			if (Number(totals.unpriced) > 0) rows.push([t("panel.unpriced", { count: totals.unpriced })]);
			const openPanel = () => {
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
							if (value === "") delete next.aliases[baseModel];
							else next.aliases[baseModel] = value;
							savePrefs(next);
						});
						const restore = document.createElement("button");
						restore.type = "button";
						restore.className = "dtc-btn";
						restore.textContent = t("dock.aliasRestore");
						restore.addEventListener("click", () => {
							const next = { ...prefs, aliases: { ...prefs.aliases } };
							delete next.aliases[baseModel];
							savePrefs(next);
							input.value = baseModel;
						});
						box.appendChild(input);
						box.appendChild(restore);
						return box;
					},
					onClose: closePanel,
				});
				setOpen(true);
			};
			return hs("span", {
				className: "dsh-turn-cost-dock dtc-anchor",
				children: [
					h("button", {
						type: "button",
						ref: buttonRef,
						className: "dtc-pill",
						title: lineTitle,
						"aria-haspopup": "dialog",
						"aria-expanded": open,
						onClick: openPanel,
						children: content,
					}),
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
			// One RPC per active route across badges and dock. The host owns TTLs.
			const pendingQuota = new Map();
			const queryQuota = (routeId) => {
				if (!pendingQuota.has(routeId)) {
					const read = rpc("turnCost/quota", { routeId }).finally(() => pendingQuota.delete(routeId));
					pendingQuota.set(routeId, read);
				}
				return pendingQuota.get(routeId);
			};
			const readEffective = (request) => rpc("turnCost/ratesEffective", request ?? {});
			const writeRates = (rates, revision, sourceIds) => rpc("turnCost/ratesWrite", { rates, revision, sourceIds });
			const readModels = (sessionId) => rpc("turnCost/modelsSeen", { sessionId });
			ctx.slots.inject("settings.general.item", () => ctx.slots.register({
				name: "settings.general.item", id: "turn-cost-display", order: 50, locale: NS,
				inject: () => ({ readEffective, writeRates, readModels }),
			}, DisplaySettings));
			ctx.slots.inject("conversation.chat.assistant-actions", () => ctx.slots.register({
				name: "conversation.chat.assistant-actions",
				id: "turn-cost",
				order: 20,
				locale: NS,
				inject: () => ({
					queryCost,
					queryQuota,
				}),
			}, TurnCostBadge));
			ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
				name: "conversation.composer.dock",
				id: "turn-cost-dock",
				order: 100,
				locale: NS,
				inject: () => ({
					querySessionTotals,
					queryQuota,
				}),
			}, SessionDockLine));
		}
		//#endregion

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
