window.__ModuleLoader__.load({ id: "dsh-deep-analytics", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
let react = require("react");
let react_jsx_runtime = require("react/jsx-runtime");

//#region src/client/stats.ts
/**
* Pure aggregation helpers for the Analytics panel: day bucketing, streaks,
* and display formatting. Kept free of React and host types so the math can
* be tested directly — the component only maps session projections into
* plain conversation records and renders what these helpers compute.
*/
/** First year shown in the yearly (cumulative) activity list. */
const ACTIVITY_FIRST_YEAR = 2026;
/** Local-calendar day key (`YYYY-MM-DD`) for an instant. */
function dayKey(ts) {
	const d = new Date(ts);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** Compact token counts: 950, 12.4K, 3.20M. */
function formatTokens(value) {
	if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
	if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
	return String(Math.round(value));
}
/** Human durations: 12ms, 3.4s, 2.5m, 1.2h. */
function formatMs(value) {
	if (value >= 36e5) return `${(value / 36e5).toFixed(1)}h`;
	if (value >= 6e4) return `${(value / 6e4).toFixed(1)}m`;
	if (value >= 1e3) return `${(value / 1e3).toFixed(1)}s`;
	return `${Math.round(value)}ms`;
}
/**
* The one activity definition every view shares (heatmap, streaks, months):
* a session counts on its last-updated day when it recorded at least one
* turn or billed token, at a known time. Empty/system sessions and
* unknown-time sessions never manufacture activity.
*/
function isActiveConversation(conversation) {
	return conversation.time > 0 && (conversation.turns > 0 || conversation.tokens > 0);
}
/** The active subset of a conversation list, in input order. */
function activeConversations(list) {
	return list.filter(isActiveConversation);
}
function startOfDay(ts) {
	const d = new Date(ts);
	d.setHours(0, 0, 0, 0);
	return d;
}
/** Longest run of consecutive days in the set, duplicates ignored. */
function longestStreak(days) {
	if (days.length === 0) return 0;
	const sorted = [...new Set(days)].sort();
	let best = 1;
	let cur = 1;
	for (let i = 1; i < sorted.length; i++) {
		const prev = startOfDay((/* @__PURE__ */ new Date(`${sorted[i - 1]}T12:00:00`)).getTime());
		const next = startOfDay((/* @__PURE__ */ new Date(`${sorted[i]}T12:00:00`)).getTime());
		const expected = new Date(prev);
		expected.setDate(expected.getDate() + 1);
		if (next.getTime() === expected.getTime()) {
			cur += 1;
			best = Math.max(best, cur);
		} else if (next.getTime() > expected.getTime()) cur = 1;
	}
	return best;
}
/**
* Length of the streak ending today (or yesterday, so a streak survives
* until the end of the current day). Calendar arithmetic via `setDate`
* keeps DST transitions correct, unlike fixed 24h subtraction.
*/
function currentStreak(days, nowMs = Date.now()) {
	const set = new Set(days);
	const cursor = startOfDay(nowMs);
	if (!set.has(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1);
	let streak = 0;
	while (set.has(dayKey(cursor.getTime()))) {
		streak += 1;
		cursor.setDate(cursor.getDate() - 1);
	}
	return streak;
}
/** DeepSeek standard token rates per 1M tokens (estimate). */
const TOKEN_RATES = {
	input: .14,
	cacheRead: .014,
	cacheWrite: .14,
	output: .28
};
/** Reference monthly budget the budget card measures against, in USD. */
const MONTHLY_BUDGET_USD = 10;
function emptyBuckets() {
	return {
		uncachedInputTokens: 0,
		outputTokens: 0,
		cacheReadTokens: 0,
		cacheWriteTokens: 0
	};
}
function nonNegative(value) {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
/** Read sanitized buckets from a session projection (any shape tolerated). */
function bucketsOf(projection) {
	const value = projection?.values?.tokenUsage;
	if (!value) return emptyBuckets();
	return {
		uncachedInputTokens: nonNegative(value.uncachedInputTokens),
		outputTokens: nonNegative(value.outputTokens),
		cacheReadTokens: nonNegative(value.cacheReadTokens),
		cacheWriteTokens: nonNegative(value.cacheWriteTokens)
	};
}
function totalTokens(b) {
	return b.uncachedInputTokens + b.outputTokens + b.cacheReadTokens + b.cacheWriteTokens;
}
/** Estimated USD cost of one bucket set at the standard rates. */
function costOf(b) {
	return b.uncachedInputTokens / 1e6 * TOKEN_RATES.input + b.cacheReadTokens / 1e6 * TOKEN_RATES.cacheRead + b.cacheWriteTokens / 1e6 * TOKEN_RATES.cacheWrite + b.outputTokens / 1e6 * TOKEN_RATES.output;
}
/**
* Last-activity instant of a session summary, in epoch milliseconds.
* The host reports numeric millisecond timestamps; those pass through
* untouched. Unknown times return 0 so callers can exclude them instead
* of silently dating the session "now".
*/
function sessionTimeOf(summary) {
	const raw = summary?.updatedAt ?? summary?.createdAt ?? summary?.lastUpdatedAt ?? summary?.time;
	if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : 0;
	const parsed = raw ? Date.parse(raw) : NaN;
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
/** Local midnight at the start of the month containing `nowMs`. */
function monthStartMs(nowMs) {
	const d = new Date(nowMs);
	d.setDate(1);
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}
/**
* Estimated cost incurred in the current local month. The budget card is a
* monthly budget, so lifetime cost must never be divided by it — sessions
* are attributed by their last-activity time falling in the current month.
*/
function monthlyCost(conversations, nowMs = Date.now()) {
	const start = monthStartMs(nowMs);
	return conversations.reduce((sum, conversation) => sum + (conversation.time >= start ? conversation.cost : 0), 0);
}
/** `$0.0123`-style money formatting for estimates. */
function money(value) {
	return `$${value.toFixed(4)}`;
}
/** Work units a day contributes: recorded turns, or tokens when no turns. */
function workOf(day) {
	return day.turns > 0 ? day.turns : day.tokens;
}
/** Fixed ladder thresholds on work units: 1-2, 3-5, 6-12, 13+. */
const ACTIVITY_THRESHOLDS = [
	1,
	3,
	6,
	13
];
/**
* Fixed intensity level (0-4) for a day's work. Fixed thresholds keep a cell
* meaning the same thing over time; normalizing to the busiest day would dim
* everything else permanently and make cells incomparable between months.
*/
function activityLevel(work) {
	if (!Number.isFinite(work) || work <= 0) return 0;
	let level = 0;
	for (const threshold of ACTIVITY_THRESHOLDS) if (work >= threshold) level += 1;
	return Math.min(4, level);
}
/** Aggregate activity-gated conversations into per-day work. */
function dayActivity(list) {
	const byDay = /* @__PURE__ */ new Map();
	for (const conversation of activeConversations(list)) {
		const key = dayKey(conversation.time);
		const day = byDay.get(key) ?? {
			sessions: 0,
			turns: 0,
			tokens: 0
		};
		day.sessions += 1;
		day.turns += conversation.turns;
		day.tokens += conversation.tokens;
		byDay.set(key, day);
	}
	return byDay;
}
/**
* Yearly activity totals starting at `firstYear` (2026) and running through
* the current year (plus any later year present in the data), ascending.
* Years without activity are still listed so the progression is continuous.
*/
function yearlyActivity(byDay, nowMs = Date.now(), firstYear = ACTIVITY_FIRST_YEAR) {
	const totals = /* @__PURE__ */ new Map();
	for (const [date, day] of byDay) {
		const year = Number(date.slice(0, 4));
		if (!Number.isInteger(year) || year < firstYear) continue;
		const work = workOf(day);
		if (work <= 0) continue;
		const entry = totals.get(year) ?? {
			total: 0,
			activeDays: 0
		};
		entry.total += work;
		entry.activeDays += 1;
		totals.set(year, entry);
	}
	const currentYear = new Date(nowMs).getFullYear();
	const lastYear = Math.max(firstYear, currentYear, ...totals.keys());
	const years = [];
	for (let year = firstYear; year <= lastYear; year++) {
		const entry = totals.get(year);
		years.push({
			year,
			total: entry?.total ?? 0,
			activeDays: entry?.activeDays ?? 0,
			current: year === currentYear
		});
	}
	return years;
}
/**
* The instant `days` before `nowMs`, stepped in whole calendar days at local
* noon. Fixed 24h subtraction can skip or repeat a local date across a DST
* transition; calendar arithmetic cannot.
*/
function daysBefore(nowMs, days) {
	const d = new Date(nowMs);
	d.setHours(12, 0, 0, 0);
	d.setDate(d.getDate() - days);
	return d.getTime();
}
/** The last `days` local dates ending at `nowMs`, oldest first, unique. */
function dayWindow(nowMs, days) {
	const keys = [];
	for (let i = days - 1; i >= 0; i--) keys.push(dayKey(daysBefore(nowMs, i)));
	return keys;
}
/** Weekday row (0-6) of a local date, counted from the week's first day. */
function weekdayIndex(date, weekStartsOn = 1) {
	return ((/* @__PURE__ */ new Date(`${date}T12:00:00`)).getDay() - weekStartsOn + 7) % 7;
}
/**
* GitHub-style contribution columns: one column per calendar week, seven
* rows per column aligned to weekdays. The first column is padded up to the
* first day's weekday and the last is padded to seven, so every column is one
* week and a row always means the same weekday.
*/
function weekColumns(days, weekStartsOn = 1) {
	if (days.length === 0) return [];
	const flat = Array(weekdayIndex(days[0].date, weekStartsOn)).fill(void 0);
	for (const day of days) flat.push(day);
	while (flat.length % 7 !== 0) flat.push(void 0);
	const columns = [];
	for (let i = 0; i < flat.length; i += 7) columns.push(flat.slice(i, i + 7));
	return columns;
}
/**
* Month labels placed over their first week column, each spanning through the
* column before the next month starts (or through the grid's end), so labels
* can never overlap or spill outside the heatmap frame.
*/
function weekMonthSpans(columns, locale) {
	const starts = [];
	let previous = "";
	columns.forEach((column, index) => {
		const day = column.find((entry) => entry !== void 0);
		if (day === void 0) return;
		const month = (/* @__PURE__ */ new Date(`${day.date}T12:00:00`)).toLocaleString(locale, { month: "short" });
		if (month === previous) return;
		starts.push({
			label: month,
			start: index
		});
		previous = month;
	});
	return starts.map((entry, index) => {
		const next = starts[index + 1];
		return {
			...entry,
			span: (next?.start ?? columns.length) - entry.start
		};
	});
}
/** Local-calendar week key: the `YYYY-MM-DD` of the week's start day. */
function weekKey(ts, weekStartsOn = 1) {
	const d = startOfDay(ts);
	const diff = (d.getDay() - weekStartsOn + 7) % 7;
	d.setDate(d.getDate() - diff);
	return dayKey(d.getTime());
}
/** Local-calendar month key (`YYYY-MM`). */
function monthKey(ts) {
	const d = new Date(ts);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

//#endregion
//#region src/client/AnalyticsSection.tsx
function AnalyticsIcon(props = {}) {
	const size = props.size ?? 18;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
		width: size,
		height: size,
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.8",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M3 3v18h18" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M7 15l4-4 3 3 5-6" })]
	});
}
/** Inline card glyph (replaces the former CDN icon font dependency). */
function CardGlyph({ d }) {
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
		width: "14",
		height: "14",
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.8",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		style: {
			verticalAlign: "-2px",
			marginRight: 4
		},
		children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d })
	});
}
const GLYPHS = {
	chat: "M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z",
	star: "M12 2l2.4 7.2H22l-6 4.8 2.3 7-6.3-4.5-6.3 4.5L8 14 2 9.2h7.6z",
	zap: "M13 2 3 14h7l-1 8 10-12h-7l1-8z",
	listCheck: "M3 6l2 2 4-4M8 6h13M3 13l2 2 4-4M8 13h13M8 20h13",
	infinity: "M12 12c-2-2.5-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.5 6-4zm0 0c2 2.5 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.5-6 4z",
	database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
	graph: "M3 3v18h18M7 15l4-4 3 3 5-6",
	clock: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3",
	calendar: "M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M9 16l2 2 4-4",
	fire: "M12 22c4 0 7-2.7 7-6.5 0-2.5-1.5-4.5-3-6-.3 1.2-1 2-2 2.5C13.6 8 13 4.5 10 2c.3 3-1 4.8-2.5 6.5C6.4 9.8 5 11.8 5 15.5 5 19.3 8 22 12 22z",
	dollar: "M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
	gauge: "M12 14l4-4M20.5 17a9 9 0 1 0-17 0"
};
function sessionCreated(summary) {
	const raw = summary?.createdAt ?? summary?.created ?? summary?.updatedAt ?? summary?.time;
	const parsed = typeof raw === "number" ? raw : raw ? Date.parse(raw) : NaN;
	return Number.isFinite(parsed) ? parsed : sessionTimeOf(summary);
}
function sessionTitle(summary, id) {
	return String(summary?.title ?? summary?.name ?? id.slice(0, 8));
}
function extractModelName(value) {
	if (!value) return "";
	if (typeof value === "string") return value;
	if (typeof value === "object") return String(value.model ?? value.name ?? value.id ?? value.modelId ?? value.defaultModel ?? "");
	return String(value);
}
function sessionModel(summary, projection, fallback) {
	const lastUsed = projection?.values?.modelSelection?.lastUsed ?? summary?.projectionValues?.modelSelection?.lastUsed ?? summary?.modelSelection?.lastUsed;
	const value = extractModelName(projection?.values?.model) || extractModelName(projection?.values?.defaultModel) || extractModelName(lastUsed) || extractModelName(summary?.model) || extractModelName(summary?.defaultModel) || "";
	return value ? String(value) : fallback;
}
function AnalyticsSection({ t, sessions }) {
	const [listState, setListState] = (0, react.useState)(() => sessions.list.getSnapshot());
	const [info, setInfo] = (0, react.useState)(null);
	const [activity, setActivity] = (0, react.useState)(null);
	const [activityFilter, setActivityFilter] = (0, react.useState)("daily");
	const [cpu, setCpu] = (0, react.useState)(null);
	(0, react.useEffect)(() => {
		const refresh = () => setListState(sessions.list.getSnapshot());
		refresh();
		const unsubscribe = sessions.list.subscribe(refresh);
		sessions.refresh().catch(() => void 0);
		return unsubscribe;
	}, [sessions]);
	const attemptedProjections = (0, react.useRef)(/* @__PURE__ */ new Set());
	(0, react.useEffect)(() => {
		listState.ids.forEach((id) => {
			const snapshot = listState.projectionsBySession?.[id];
			if ((!snapshot || snapshot.state !== "ready") && !attemptedProjections.current.has(id)) {
				attemptedProjections.current.add(id);
				sessions.refreshProjections(id).catch(() => {
					attemptedProjections.current.delete(id);
				});
			}
		});
	}, [listState.ids, sessions]);
	(0, react.useEffect)(() => {
		let active$1 = true;
		fetch("/dsh-deep-analytics/info", { credentials: "same-origin" }).then((response) => response.json()).then((data) => {
			if (active$1) setInfo(data);
		}).catch(() => void 0);
		return () => {
			active$1 = false;
		};
	}, []);
	(0, react.useEffect)(() => {
		let active$1 = true;
		fetch("/dsh-deep-analytics/activity", { credentials: "same-origin" }).then((response) => {
			if (!response.ok) throw new Error(`activity route returned ${response.status}`);
			return response.json();
		}).then((data) => {
			if (active$1 && data && typeof data.days === "object" && data.days !== null) setActivity(data);
		}).catch(() => void 0);
		return () => {
			active$1 = false;
		};
	}, []);
	(0, react.useEffect)(() => {
		let active$1 = true;
		const load = () => {
			fetch("/dsh-deep-analytics/cpu", { credentials: "same-origin" }).then((response) => response.json()).then((data) => {
				if (active$1) setCpu(data);
			}).catch(() => void 0);
		};
		load();
		const timer = setInterval(load, 5e3);
		return () => {
			active$1 = false;
			clearInterval(timer);
		};
	}, []);
	const conversations = (0, react.useMemo)(() => listState.ids.map((id) => {
		const summary = listState.byId?.[id];
		const projection = listState.projectionsBySession?.[id];
		const buckets = bucketsOf(projection);
		const tokens = totalTokens(buckets);
		const created = sessionCreated(summary);
		const time = sessionTimeOf(summary);
		const sessionStats = projection?.values?.sessionStats ?? summary?.projectionValues?.sessionStats ?? summary?.sessionStats ?? {};
		const duration = Number(sessionStats?.llmMs ?? 0) + Number(sessionStats?.toolMs ?? 0) || (created > 0 ? Math.max(0, time - created) : 0);
		const turnsRaw = sessionStats?.turns ?? 0;
		const stepsRaw = sessionStats?.steps ?? 0;
		return {
			id,
			title: sessionTitle(summary, id),
			time,
			created,
			buckets,
			tokens,
			cost: costOf(buckets),
			turns: Number(turnsRaw) || 0,
			steps: Number(stepsRaw) || 0,
			model: sessionModel(summary, projection, info?.model ?? t("models.unknown")),
			durationMs: duration
		};
	}), [listState, info?.model]);
	const totalTurns = conversations.reduce((sum, c) => sum + c.turns, 0);
	const totalSteps = conversations.reduce((sum, c) => sum + c.steps, 0);
	const totalTokens$1 = conversations.reduce((sum, c) => sum + c.tokens, 0);
	const totalCost = conversations.reduce((sum, c) => sum + c.cost, 0);
	const monthlyTotalCost = monthlyCost(conversations);
	const budgetPercent = Math.min(100, monthlyTotalCost / MONTHLY_BUDGET_USD * 100);
	const peakTokens = conversations.reduce((max, c) => Math.max(max, c.tokens), 0);
	const longestTask = conversations.reduce((max, c) => Math.max(max, c.durationMs), 0);
	const totalDecodeTokens = conversations.reduce((sum, c) => sum + Number((listState.byId?.[c.id]?.projectionValues ?? listState.projectionsBySession?.[c.id]?.values)?.sessionStats?.decodeTokens ?? 0), 0);
	const totalDecodeMs = conversations.reduce((sum, c) => sum + Number((listState.byId?.[c.id]?.projectionValues ?? listState.projectionsBySession?.[c.id]?.values)?.sessionStats?.decodeMs ?? 0), 0);
	const avgTokPerSec = totalDecodeMs > 0 ? totalDecodeTokens / (totalDecodeMs / 1e3) : 0;
	const totalCacheRead = conversations.reduce((s, c) => s + c.buckets.cacheReadTokens, 0);
	const totalUncached = conversations.reduce((s, c) => s + c.buckets.uncachedInputTokens, 0);
	const cacheHit = totalCacheRead + totalUncached > 0 ? totalCacheRead / (totalCacheRead + totalUncached) * 100 : 0;
	const active = activeConversations(conversations);
	const byDay = (() => {
		if (activity !== null) {
			const map = /* @__PURE__ */ new Map();
			for (const [date, raw] of Object.entries(activity.days ?? {})) {
				const turns = Number(raw?.turns) || 0;
				const sessions$1 = Number(raw?.sessions) || 0;
				const tokens = Number(raw?.tokens) || 0;
				if (turns > 0 || tokens > 0) map.set(date, {
					sessions: sessions$1,
					turns,
					tokens
				});
			}
			return map;
		}
		return dayActivity(conversations);
	})();
	const activityDays = activity !== null ? Object.keys(activity.days ?? {}).filter((date) => {
		const day = activity.days?.[date];
		return (Number(day?.turns) || 0) > 0 || (Number(day?.tokens) || 0) > 0;
	}) : active.map((c) => dayKey(c.time));
	const ls = longestStreak(activityDays);
	const cs = currentStreak(activityDays);
	const modelCounts = {};
	conversations.forEach((c) => {
		if (c.tokens <= 0) return;
		const key = c.model || (info?.model ?? t("models.unknown"));
		modelCounts[key] = (modelCounts[key] ?? 0) + c.tokens;
	});
	const models = Object.entries(modelCounts).sort((a, b) => b[1] - a[1]);
	const totalModelTokens = models.reduce((s, m) => s + m[1], 0) || 1;
	const timeline = [...conversations].sort((a, b) => a.time - b.time).slice(-40);
	const maxTimeline = Math.max(1, ...timeline.map((c) => c.tokens));
	const topConversations = [...conversations].sort((a, b) => b.tokens - a.tokens).slice(0, 25);
	const latestCpu = cpu?.samples?.length ? cpu.samples[cpu.samples.length - 1] : null;
	const recentCpu = (cpu?.samples ?? []).slice(-60);
	const now = Date.now();
	const cells = dayWindow(now, 364).map((date) => {
		const day = byDay.get(date) ?? {
			sessions: 0,
			turns: 0,
			tokens: 0
		};
		const work = workOf(day);
		return {
			date,
			sessions: day.sessions,
			turns: day.turns,
			tokens: day.tokens,
			work
		};
	});
	const cellTime = (cell) => (/* @__PURE__ */ new Date(`${cell.date}T12:00:00`)).getTime();
	const weekTotals = {};
	const monthTotals = {};
	for (const cell of cells) {
		const ts = cellTime(cell);
		weekTotals[weekKey(ts)] = (weekTotals[weekKey(ts)] ?? 0) + cell.work;
		monthTotals[monthKey(ts)] = (monthTotals[monthKey(ts)] ?? 0) + cell.work;
	}
	const readingOf = (cell) => {
		const ts = cellTime(cell);
		if (activityFilter === "weekly") return weekTotals[weekKey(ts)] ?? 0;
		if (activityFilter === "monthly") return monthTotals[monthKey(ts)] ?? 0;
		return cell.work;
	};
	const columns = weekColumns(cells, 1).map((column) => column.map((cell) => {
		if (cell === void 0) return void 0;
		const count = readingOf(cell);
		return {
			...cell,
			count,
			level: activityLevel(count)
		};
	}));
	const monthSpans = weekMonthSpans(columns);
	const weekdayLabels = [
		0,
		1,
		2,
		3,
		4,
		5,
		6
	].map((row) => row % 2 === 0 && row < 6 ? new Date(2024, 0, 1 + row).toLocaleDateString(void 0, { weekday: "short" }) : "");
	const windowTotal = cells.reduce((sum, cell) => sum + cell.work, 0);
	const years = yearlyActivity(byDay, now, activity?.firstYear ?? ACTIVITY_FIRST_YEAR);
	const hasAnyActivity = byDay.size > 0 || conversations.length > 0;
	const cellTooltip = (cell) => {
		const parts = [cell.date, t("heatmap.tip.turns", { count: cell.turns })];
		if (cell.sessions > 0) parts.push(t("heatmap.tip.sessions", { count: cell.sessions }));
		if (cell.tokens > 0) parts.push(t("heatmap.tip.tokens", { count: formatTokens(cell.tokens) }));
		if (activityFilter !== "daily") parts.push(t("heatmap.tip.reading", {
			label: t(`filter.${activityFilter}`),
			count: cell.count
		}));
		return parts.join(" · ");
	};
	const skills = info?.skills ?? [];
	const name = info?.name ? info.name : t("user.fallback");
	const insights = [];
	if (conversations.length > 0) {
		insights.push(t("insight.conversations", {
			count: conversations.length,
			word: t(conversations.length === 1 ? "word.conversation" : "word.conversations"),
			tokens: formatTokens(totalTokens$1)
		}));
		insights.push(t("insight.cache", {
			pct: cacheHit.toFixed(1),
			quality: t(cacheHit > 50 ? "insight.quality.strong" : "insight.quality.moderate")
		}));
		insights.push(t("insight.streaks", {
			longest: ls,
			longestWord: t(ls === 1 ? "word.day" : "word.days"),
			current: cs,
			currentWord: t(cs === 1 ? "word.day" : "word.days")
		}));
		if (models.length > 0) insights.push(t("insight.model", {
			model: models[0][0],
			tokens: formatTokens(models[0][1])
		}));
		if (totalTurns > 0) insights.push(t("insight.perTurn", { avg: (totalTokens$1 / Math.max(1, totalTurns)).toFixed(0) }));
		if (longestTask > 0) insights.push(t("insight.longest", { time: formatMs(longestTask) }));
	} else insights.push(t("insight.empty"));
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
		className: "da-section",
		style: {
			width: "100%",
			maxHeight: "100vh",
			overflowY: "auto",
			overflowX: "hidden",
			paddingBottom: 48
		},
		children: [
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-header",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-greeting",
						children: t("greeting", { name })
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h1", { children: t("title") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: t("intro") })
				]
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-grid",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.chat }),
									" ",
									t("card.turns")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: totalTurns.toLocaleString()
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.turns.sub", {
									count: conversations.length,
									word: t(conversations.length === 1 ? "word.conversation" : "word.conversations")
								})
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.star }),
									" ",
									t("card.skills")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: info?.skillCount ?? 0
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.skills.sub")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.zap }),
									" ",
									t("card.toks")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: avgTokPerSec.toFixed(1)
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.toks.sub")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.listCheck }),
									" ",
									t("card.steps")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: totalSteps.toLocaleString()
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.steps.sub")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.infinity }),
									" ",
									t("card.tokens")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: formatTokens(totalTokens$1)
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.tokens.sub", { count: totalTokens$1.toLocaleString() })
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.database }),
									" ",
									t("card.cache")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "value",
								children: [cacheHit.toFixed(1), "%"]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.cache.sub")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.graph }),
									" ",
									t("card.peak")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: formatTokens(peakTokens)
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.peak.sub", { count: peakTokens.toLocaleString() })
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.clock }),
									" ",
									t("card.longestTask")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: formatMs(longestTask)
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.longestTask.sub")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.calendar }),
									" ",
									t("card.longestStreak")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: ls
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.days")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.fire }),
									" ",
									t("card.currentStreak")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: cs
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.days")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.dollar }),
									" ",
									t("card.cost")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "value",
								children: money(totalCost)
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.cost.sub")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "label",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardGlyph, { d: GLYPHS.gauge }),
									" ",
									t("card.budget")
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "value",
								children: [budgetPercent.toFixed(1), "%"]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "sub",
								children: t("card.budget.sub", {
									spent: money(monthlyTotalCost),
									target: money(MONTHLY_BUDGET_USD)
								})
							})
						]
					})
				]
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-panel",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("heatmap.title") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "sub",
						children: activityFilter === "cumulative" ? t("heatmap.sub.years") : t("heatmap.sub")
					}),
					!hasAnyActivity ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-empty",
						children: t("activity.empty")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-filters",
						children: [
							"daily",
							"weekly",
							"monthly",
							"cumulative"
						].map((filter) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "da-filter",
							"aria-pressed": activityFilter === filter,
							onClick: () => setActivityFilter(filter),
							children: t(`filter.${filter}`)
						}, filter))
					}), activityFilter === "cumulative" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-heatmap-years",
						children: years.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "da-heatmap-year",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "da-heatmap-year-label",
									children: entry.year
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "da-heatmap-year-value",
									children: [t("heatmap.contributions", {
										count: entry.total.toLocaleString(),
										word: t(entry.total === 1 ? "word.contribution" : "word.contributions")
									}), entry.current ? ` (${t("heatmap.soFar")})` : ""]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "da-heatmap-year-days",
									children: t("heatmap.activeDays", {
										count: entry.activeDays.toLocaleString(),
										word: t(entry.activeDays === 1 ? "word.day" : "word.days")
									})
								})
							]
						}, entry.year))
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-heatmap-summary",
						children: t("heatmap.summary", {
							count: windowTotal.toLocaleString(),
							word: t(windowTotal === 1 ? "word.contribution" : "word.contributions")
						})
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-heatmap-frame",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "da-heatmap-scroll",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "da-heatmap-inner",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "da-heatmap-months",
									style: { gridTemplateColumns: `repeat(${columns.length}, var(--da-cell))` },
									children: monthSpans.map((span) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "da-heatmap-month",
										style: {
											gridColumn: `${span.start + 1} / span ${span.span}`,
											justifySelf: span.span === 1 || span.span <= 2 && span.start + span.span === columns.length ? "end" : "start"
										},
										children: span.label
									}, `${span.start}-${span.label}`))
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "da-heatmap-body",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "da-heatmap-weekdays",
										"aria-hidden": "true",
										children: weekdayLabels.map((label, idx) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: label }, idx))
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "da-heatmap",
										role: "img",
										"aria-label": t("heatmap.title"),
										style: { gridTemplateColumns: `repeat(${columns.length}, var(--da-cell))` },
										children: columns.map((column, columnIndex) => column.map((cell, rowIndex) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: `da-heatmap-cell ${cell === void 0 ? "empty" : cell.level > 0 ? `l${cell.level}` : ""}`,
											title: cell === void 0 ? void 0 : cellTooltip(cell)
										}, `${columnIndex}-${rowIndex}`)))
									})]
								})]
							})
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "da-heatmap-legend",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("heatmap.less") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: "da-heatmap-cell" }),
								[
									1,
									2,
									3,
									4
								].map((level) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: `da-heatmap-cell l${level}` }, level)),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("heatmap.more") })
							]
						})]
					})] })] })
				]
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-two",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "da-panel",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("models.title") }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "sub",
							children: t("models.sub")
						}),
						models.length === 0 || totalModelTokens <= 1 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "da-empty",
							children: t("models.empty")
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "da-pie-wrap",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "da-pie",
								style: { background: `conic-gradient(${models.map((m, i) => {
									const colors = [
										"#6ea8fe",
										"#247bbf",
										"#52c41a",
										"#faad14",
										"#ff4d4f",
										"#722ed1",
										"#13c2c2",
										"#eb2f96"
									];
									const start = models.slice(0, i).reduce((s, x) => s + x[1], 0) / totalModelTokens * 360;
									const end = start + m[1] / totalModelTokens * 360;
									return `${colors[i % colors.length]} ${start}deg ${end}deg`;
								}).join(", ")})` }
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "da-legend",
								children: models.map((m, i) => {
									const colors = [
										"#6ea8fe",
										"#247bbf",
										"#52c41a",
										"#faad14",
										"#ff4d4f",
										"#722ed1",
										"#13c2c2",
										"#eb2f96"
									];
									return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "da-dot",
											style: { background: colors[i % colors.length] }
										}),
										m[0],
										" - ",
										(m[1] / totalModelTokens * 100).toFixed(1),
										"% (",
										formatTokens(m[1]),
										")"
									] }, m[0]);
								})
							})]
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "da-panel",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("skills.title") }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "sub",
							children: skills.length > 0 ? t("skills.sub.configured") : t("skills.sub.discovered")
						}),
						skills.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "da-empty",
							children: t("skills.empty")
						}) : skills.map((skill, idx) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "da-bar-row",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "da-bar-label",
								children: skill
							})
						}, `${skill}-${idx}`))
					]
				})]
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-panel",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("timeline.title") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "sub",
						children: t("timeline.sub")
					}),
					timeline.length === 0 || totalTokens$1 === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-empty",
						children: t("timeline.empty")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-timeline",
						children: timeline.map((item) => {
							const height = Math.max(4, item.tokens / maxTimeline * 120);
							const date = new Date(item.time);
							const label = `${date.getMonth() + 1}/${date.getDate()}`;
							return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "da-bar-wrap",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "da-bar",
									style: { height: `${height}px` },
									title: `${item.title}: ${item.tokens} tokens`
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "da-bar-label",
									children: label
								})]
							}, item.id);
						})
					})
				]
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-panel",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("conversations.title") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "sub",
						children: t("conversations.sub")
					}),
					topConversations.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-empty",
						children: t("conversations.empty")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-table-wrap",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("table", {
							className: "da-table",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", { children: t("col.title") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", { children: t("col.tokens") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", { children: t("col.cost") })
							] }) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tbody", { children: topConversations.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: item.title }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: item.tokens.toLocaleString() }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: money(item.cost) })
							] }, item.id)) })]
						})
					})
				]
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-panel",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("cpu.title") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "sub",
						children: t("cpu.sub")
					}),
					recentCpu.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-empty",
						children: t("cpu.unavailable")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-cpu-bars",
						children: recentCpu.map((sample) => {
							return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "da-cpu-bar",
								style: {
									height: `${Math.max(2, sample.percent * .8)}px`,
									background: sample.percent > 80 ? "var(--dsw-alias-state-error-primary)" : "var(--dsw-alias-state-success-primary)"
								},
								title: `${sample.percent}%`
							}, sample.time);
						})
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "da-cpu-meta",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
								t("cpu.latest"),
								": ",
								latestCpu?.percent ?? 0,
								"%"
							] }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
								t("cpu.cores"),
								": ",
								cpu?.cores ?? (typeof navigator !== "undefined" ? navigator.hardwareConcurrency : "?")
							] }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
								t("cpu.load"),
								": ",
								latestCpu?.load ?? 0
							] })
						]
					})] })
				]
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
				className: "da-note",
				children: t("note.rates")
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
				className: "da-note",
				children: t("note.budget", { amount: money(MONTHLY_BUDGET_USD) })
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "da-panel",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("insights.title") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "da-insights",
					children: insights.map((line, idx) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "da-insight",
						children: line
					}, idx))
				})]
			})
		]
	});
}

//#endregion
//#region src/client/locales.ts
const NS = "deepAnalytics";
const en = {
	nav: "Analytics",
	title: "Deep Analytics",
	intro: "A full-fledged view of your work in DeepSeek Harness: turns, tokens, activity, models, and insights.",
	greeting: "Hello, {name}",
	"user.fallback": "User",
	"card.turns": "Total turns",
	"card.turns.sub": "{count} {word}",
	"card.steps": "Total steps",
	"card.steps.sub": "across all turns",
	"card.toks": "Average tok/s",
	"card.toks.sub": "decode tokens per second",
	"card.tokens": "Lifetime tokens",
	"card.tokens.sub": "{count} tokens",
	"card.cache": "Average cache hit",
	"card.cache.sub": "cache read / input",
	"card.peak": "Largest conversation",
	"card.peak.sub": "{count} tokens",
	"card.longestTask": "Longest task time",
	"card.longestTask.sub": "single task",
	"card.longestStreak": "Longest streak days",
	"card.currentStreak": "Current streak days",
	"card.days": "days",
	"card.plugins": "Plugins installed",
	"card.skills": "Skills configured",
	"card.skills.sub": "configured skills",
	"word.conversation": "conversation",
	"word.conversations": "conversations",
	"word.day": "day",
	"word.days": "days",
	"heatmap.title": "Task activity",
	"heatmap.sub": "Contributions over the last year",
	"heatmap.sub.years": "Yearly contributions",
	"heatmap.summary": "{count} {word} in the last year",
	"heatmap.contributions": "{count} {word}",
	"heatmap.soFar": "so far",
	"heatmap.activeDays": "{count} active {word}",
	"word.contribution": "contribution",
	"word.contributions": "contributions",
	"filter.daily": "Daily",
	"filter.weekly": "Weekly",
	"filter.monthly": "Monthly",
	"filter.cumulative": "Cumulative",
	"models.title": "Models used",
	"models.sub": "Token usage by model",
	"models.unknown": "Unknown",
	"skills.title": "Skills configured",
	"skills.sub.configured": "Configured skills",
	"skills.sub.discovered": "Skills discovered from your environment",
	"insights.title": "Insights",
	"insight.conversations": "You have {count} {word} with {tokens} total tokens.",
	"insight.cache": "Average cache hit is {pct}%, indicating {quality} reuse of cached tokens.",
	"insight.quality.strong": "strong",
	"insight.quality.moderate": "moderate",
	"insight.streaks": "Your longest streak is {longest} {longestWord}; current streak is {current} {currentWord}.",
	"insight.model": "Most-used model is {model} with {tokens} tokens.",
	"insight.perTurn": "Average {avg} tokens per turn.",
	"insight.longest": "Longest task took {time}.",
	"insight.empty": "No activity yet. Start a conversation to see analytics.",
	"timeline.title": "Token usage over time",
	"timeline.sub": "Tokens per conversation over time",
	"models.empty": "No model data yet.",
	"skills.empty": "No skill data yet.",
	"timeline.empty": "No token usage data yet.",
	"activity.empty": "No activity yet.",
	"heatmap.tip.sessions": "{count} sessions",
	"heatmap.tip.turns": "{count} turns",
	"heatmap.tip.tokens": "{count} tokens",
	"heatmap.tip.reading": "{label}: {count}",
	"heatmap.less": "Less",
	"heatmap.more": "More",
	"card.cost": "Estimated cost",
	"card.cost.sub": "at standard DeepSeek rates",
	"card.budget": "Budget used",
	"card.budget.sub": "{spent} / {target} this month",
	"conversations.title": "Conversations",
	"conversations.sub": "Largest conversations by tokens with estimated cost",
	"conversations.empty": "No conversations yet.",
	"col.title": "Conversation",
	"col.tokens": "Tokens",
	"col.cost": "Cost",
	"cpu.title": "CPU activity",
	"cpu.sub": "Host process utilization, sampled every second",
	"cpu.latest": "Latest utilization",
	"cpu.cores": "Cores",
	"cpu.load": "Load average",
	"cpu.unavailable": "CPU samples are not available yet.",
	"note.rates": "Costs are estimated with standard DeepSeek token rates and should be confirmed against your account billing.",
	"note.budget": "Monthly budget target: {amount}."
};
const zh = {
	nav: "分析",
	title: "深度分析",
	intro: "全面了解你的 DeepSeek Harness 工作：轮次、Token、活跃度、模型与洞察。",
	greeting: "你好，{name}",
	"user.fallback": "用户",
	"card.turns": "总轮次",
	"card.turns.sub": "{count} {word}",
	"card.steps": "总步数",
	"card.steps.sub": "跨所有轮次",
	"card.toks": "平均 tok/s",
	"card.toks.sub": "每秒解码 Token",
	"card.tokens": "总 Token 数",
	"card.tokens.sub": "{count} Token",
	"card.cache": "平均缓存命中",
	"card.cache.sub": "缓存读取 / 输入",
	"card.peak": "最大的会话",
	"card.peak.sub": "{count} Token",
	"card.longestTask": "最长任务耗时",
	"card.longestTask.sub": "单个任务",
	"card.longestStreak": "最长连续天数",
	"card.currentStreak": "当前连续天数",
	"card.days": "天",
	"card.plugins": "已安装插件",
	"card.skills": "已配置技能",
	"card.skills.sub": "已配置技能",
	"word.conversation": "个会话",
	"word.conversations": "个会话",
	"word.day": "天",
	"word.days": "天",
	"heatmap.title": "任务活跃度",
	"heatmap.sub": "过去一年的贡献",
	"heatmap.sub.years": "年度贡献",
	"heatmap.summary": "过去一年共 {count} {word}",
	"heatmap.contributions": "{count} {word}",
	"heatmap.soFar": "至今",
	"heatmap.activeDays": "{count} 个活跃日",
	"word.contribution": "次贡献",
	"word.contributions": "次贡献",
	"filter.daily": "每日",
	"filter.weekly": "每周",
	"filter.monthly": "每月",
	"filter.cumulative": "累计",
	"models.title": "使用的模型",
	"models.sub": "按模型统计的 Token 用量",
	"models.unknown": "未知",
	"skills.title": "已配置技能",
	"skills.sub.configured": "已配置技能",
	"skills.sub.discovered": "从环境中发现的技能",
	"insights.title": "洞察",
	"insight.conversations": "你有 {count} {word}，共 {tokens} Token。",
	"insight.cache": "平均缓存命中率为 {pct}%，表明缓存 Token 的复用情况{quality}。",
	"insight.quality.strong": "良好",
	"insight.quality.moderate": "一般",
	"insight.streaks": "最长连续天数为 {longest} {longestWord}；当前连续天数为 {current} {currentWord}。",
	"insight.model": "最常用的模型是 {model}，共 {tokens} Token。",
	"insight.perTurn": "平均每轮 {avg} Token。",
	"insight.longest": "最长任务耗时 {time}。",
	"insight.empty": "暂无活跃。开始一段会话即可看到分析。",
	"timeline.title": "Token 用量趋势",
	"timeline.sub": "每段会话的 Token 数",
	"models.empty": "暂无模型数据。",
	"skills.empty": "暂无技能数据。",
	"timeline.empty": "暂无 Token 用量数据。",
	"activity.empty": "暂无活跃。",
	"heatmap.tip.sessions": "{count} 个会话",
	"heatmap.tip.turns": "{count} 轮",
	"heatmap.tip.tokens": "{count} Token",
	"heatmap.tip.reading": "{label}：{count}",
	"heatmap.less": "较少",
	"heatmap.more": "较多",
	"card.cost": "预估成本",
	"card.cost.sub": "按 DeepSeek 标准价格",
	"card.budget": "预算使用",
	"card.budget.sub": "{spent} / {target}（本月）",
	"conversations.title": "会话",
	"conversations.sub": "按 Token 排序的最大会话及预估成本",
	"conversations.empty": "暂无会话。",
	"col.title": "会话",
	"col.tokens": "Token",
	"col.cost": "成本",
	"cpu.title": "CPU 活动",
	"cpu.sub": "宿主进程利用率，每秒采样",
	"cpu.latest": "最新利用率",
	"cpu.cores": "核心数",
	"cpu.load": "负载均值",
	"cpu.unavailable": "CPU 采样暂不可用。",
	"note.rates": "成本按 DeepSeek 标准 Token 价格预估，请以账户账单为准核对。",
	"note.budget": "月度预算目标：{amount}。"
};

//#endregion
//#region src/client/styles.ts
const SECTION_STYLES = `
.da-section { box-sizing: border-box; min-width: 0; padding: 28px 32px; max-width: 1380px; margin: 0 auto; color: var(--dsw-alias-label-primary, #e6e6e6); min-height: 100%; }
.da-header { margin-bottom: 24px; }
.da-header h1 { margin: 0 0 6px; font-size: 30px; letter-spacing: -0.02em; }
.da-header p { margin: 0; opacity: .72; font-size: 14px; }
.da-greeting { font-size: 13px; text-transform: uppercase; letter-spacing: .08em; opacity: .6; margin-bottom: 4px; }
.da-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-bottom: 24px; }
.da-card { padding: 16px 18px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12)); border-radius: 12px; background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.04)); transition: transform .15s ease, box-shadow .15s ease; overflow: hidden; min-height: 96px; }
.da-card:hover { transform: translateY(-1px); box-shadow: 0 8px 24px rgba(0,0,0,.18); }
.da-card .label { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; opacity: .65; display:flex; align-items:center; gap:6px; }
.da-card .value { font-size: 22px; font-weight: 700; margin-top: 10px; letter-spacing: -0.02em; line-height: 1.1; overflow-wrap: anywhere; word-break: break-word; }
.da-card .sub { margin-top: 6px; font-size: 12px; opacity: .65; }
.da-panel { box-sizing: border-box; min-width: 0; margin-bottom: 24px; padding: 20px; border: 1px solid var(--border, rgba(255,255,255,.1)); border-radius: 14px; background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.03)); }
.da-panel h3 { margin: 0 0 4px; font-size: 16px; }
.da-panel .sub { font-size: 12px; opacity: .6; margin-bottom: 14px; }
.da-two { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 24px; }
@media (max-width: 900px){ .da-two { grid-template-columns: 1fr; } }
.da-filters { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.da-filter { padding: 4px 10px; font-size: 12px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.15)); background: transparent; color: inherit; cursor: pointer; }
.da-filter:hover { background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.06)); }
.da-filter[aria-pressed="true"] { background: rgba(110,168,254,.25); border-color: rgba(110,168,254,.55); }
.da-heatmap-summary { font-size: 12px; opacity: .7; margin-bottom: 8px; }
.da-heatmap-frame { --da-cell: 11px; --da-gap: 3px; display: flex; flex-direction: column; gap: 6px; max-width: 100%; min-width: 0; }
.da-heatmap-scroll { max-width: 100%; overflow-x: auto; overflow-y: hidden; padding-bottom: 2px; scrollbar-width: thin; }
.da-heatmap-inner { display: flex; flex-direction: column; gap: 4px; width: max-content; }
.da-heatmap-months { display: grid; gap: var(--da-gap); height: 12px; font-size: 10px; line-height: 12px; opacity: .65; margin-left: 30px; }
.da-heatmap-month { white-space: nowrap; min-width: 0; }
.da-heatmap-body { display: flex; gap: 6px; align-items: flex-start; }
.da-heatmap-weekdays { display: grid; grid-template-rows: repeat(7, var(--da-cell)); gap: var(--da-gap); width: 24px; flex: 0 0 24px; font-size: 10px; line-height: var(--da-cell); opacity: .65; }
.da-heatmap-weekdays div { display: flex; align-items: center; justify-content: flex-end; height: var(--da-cell); }
.da-heatmap { display: grid; grid-template-rows: repeat(7, var(--da-cell)); gap: var(--da-gap); flex: 0 0 auto; }
.da-heatmap-cell { width: var(--da-cell); height: var(--da-cell); border-radius: 2px; background: var(--dsw-alias-bg-layer-3, rgba(255,255,255,.06)); }
.da-heatmap-cell.empty { background: transparent; }
.da-heatmap-cell.l1 { background: rgba(34,197,94,.25); }
.da-heatmap-cell.l2 { background: rgba(34,197,94,.45); }
.da-heatmap-cell.l3 { background: rgba(34,197,94,.65); }
.da-heatmap-cell.l4 { background: rgba(34,197,94,.85); }
.da-heatmap-legend { display: flex; align-items: center; gap: 4px; font-size: 10px; opacity: .65; margin-left: 30px; }
.da-heatmap-legend .da-heatmap-cell { width: 10px; height: 10px; flex: 0 0 10px; display: inline-block; }
.da-heatmap-years { display: flex; flex-direction: column; gap: 8px; }
.da-heatmap-year { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.1)); border-radius: 10px; background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.03)); }
.da-heatmap-year-label { font-size: 15px; font-weight: 700; min-width: 44px; font-variant-numeric: tabular-nums; }
.da-heatmap-year-value { font-size: 13px; }
.da-heatmap-year-days { font-size: 12px; opacity: .6; margin-left: auto; }
.da-bar-row { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.da-bar-label { width: 120px; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.da-bar-track { flex: 1; height: 10px; border-radius: 5px; background: var(--dsw-alias-bg-layer-3, rgba(255,255,255,.08)); overflow: hidden; }
.da-bar-fill { height: 100%; border-radius: 5px; background: linear-gradient(90deg, #6ea8fe, #247bbf); }
.da-pie-wrap { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }
.da-pie { width: 160px; height: 160px; border-radius: 50%; position: relative; }
.da-legend { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.da-legend span { display: flex; align-items: center; gap: 8px; }
.da-dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
.da-timeline { display: flex; align-items: end; gap: 4px; min-height: 140px; overflow-x: auto; padding: 6px 0; }
.da-bar-wrap { display: flex; flex-direction: column; align-items: center; min-width: 20px; }
.da-bar { width: 14px; border-radius: 3px 3px 0 0; background: linear-gradient(180deg, #6ea8fe, #247bbf); }
.da-bar-label { font-size: 9px; margin-top: 4px; }
.da-empty { opacity: .65; padding: 12px 0; }
.da-insights { display: flex; flex-direction: column; gap: 8px; }
.da-insight { padding: 10px 12px; border-left: 3px solid #6ea8fe; background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.03)); border-radius: 6px; font-size: 13px; }
.da-monospace { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
/* Merged from Deep Statistics. */
.da-table-wrap { overflow-x: auto; }
.da-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.da-table th, .da-table td { padding: 8px 6px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.1)); text-align: left; }
.da-table th { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .65; }
.da-table td:nth-child(2), .da-table td:nth-child(3) { white-space: nowrap; font-variant-numeric: tabular-nums; }
.da-cpu-bars { display: flex; align-items: end; gap: 3px; height: 80px; overflow-x: auto; padding: 4px 0; }
.da-cpu-bar { width: 6px; border-radius: 3px 3px 0 0; background: var(--dsw-alias-state-success-primary); }
.da-cpu-meta { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 10px; font-size: 13px; opacity: .75; }
.da-note { margin-top: 8px; font-size: 12px; opacity: .6; }
`;

//#endregion
//#region src/client/index.ts
const PANEL_ID = "deep-analytics";
const inject = [
	"sessions",
	"slots",
	"locale"
];
function apply(ctx) {
	ctx.effect(() => ctx.locale.register(NS, {
		en,
		zh
	}), "analytics: dictionaries");
	ctx.effect(() => {
		const tag = document.createElement("style");
		tag.dataset.plugin = "dsh-deep-analytics";
		tag.dataset.pluginCss = "dsh-deep-analytics/section.css";
		tag.textContent = SECTION_STYLES;
		document.head.appendChild(tag);
		return () => {
			tag.remove();
		};
	}, "analytics: stylesheet");
	ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
		name: "sidebar.panellist",
		id: PANEL_ID,
		order: 5,
		label: () => ctx.locale.bind(NS)("nav")
	}, AnalyticsIcon));
	ctx.slots.inject("main", () => ctx.slots.register({
		name: "main",
		key: PANEL_ID,
		locale: NS,
		inject: () => ({ sessions: ctx.sessions })
	}, AnalyticsSection));
}

//#endregion
exports.PANEL_ID = PANEL_ID;
exports.apply = apply;
exports.inject = inject;
return module.exports; } });
//# sourceMappingURL=index.js.map