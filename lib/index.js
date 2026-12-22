import os from "node:os";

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
/**
* Turns recorded by one session log on each local calendar day.
*
* Only `turn/start` events count: they mark real agent work (including
* subagent turns) at the instant it happened. Events in a fork-inherited
* prefix (`seq < inheritedEventCount`) belong to the parent session and are
* skipped so forked sessions cannot double-count history.
*/
function turnDaysOfLog(events, inheritedEventCount = 0) {
	const inherited = Number.isFinite(inheritedEventCount) ? Math.max(0, Math.floor(inheritedEventCount)) : 0;
	const days = /* @__PURE__ */ new Map();
	for (const event of events) {
		if (event?.type !== "turn/start") continue;
		if (inherited > 0 && typeof event.seq === "number" && event.seq < inherited) continue;
		if (typeof event.time !== "number" || !Number.isFinite(event.time) || event.time <= 0) continue;
		const key = dayKey(event.time);
		days.set(key, (days.get(key) ?? 0) + 1);
	}
	return days;
}

//#endregion
//#region src/index.ts
/**
* Deep Analytics host half: authenticated JSON routes for the dashboard.
*
* - `GET /dsh-deep-analytics/info` reports the signed-in user's name, the
*   default model selection, and the configured skill names for the greeting
*   header and Skills card.
* - `GET /dsh-deep-analytics/cpu` returns the process CPU ring buffer.
* - `GET /dsh-deep-analytics/activity` aggregates real per-day activity from
*   session logs (`turn/start` events, excluding fork-inherited prefixes) so
*   the heatmap and streaks reflect the days work actually happened.
*
* Skill names come from the verified catalog contracts: prefer the
* session-scoped catalog (`sessionSkillCatalog.list({ sessionId })`) for a
* live session, and fall back to the layered skills registry
* (`skills.list({})`) when no session is live or the catalog cannot answer.
* Every failure degrades to an empty list — the panel renders from session
* projections regardless.
*/
const inject = [
	"webServer",
	"sessions",
	"sessionSkillCatalog",
	"skills",
	"agentDefaultModel"
];
function apply(ctx) {
	ctx.inject([
		"webServer",
		"sessions",
		"sessionSkillCatalog",
		"skills",
		"agentDefaultModel"
	], (scope) => {
		const sendJson = (res, status, value) => {
			const body = JSON.stringify(value);
			res.writeHead(status, {
				"content-type": "application/json; charset=utf-8",
				"cache-control": "no-store"
			});
			res.end(body);
		};
		const samples = [];
		const ACTIVITY_TTL_MS = 3e4;
		let activityCache;
		let activityInFlight;
		const collectActivity = async () => {
			const query = typeof scope.get === "function" ? scope.get("sessionQuery") : scope.sessionQuery;
			if (query === void 0) throw new Error("sessionQuery service is unavailable");
			const records = await query.listSessions();
			const days = /* @__PURE__ */ new Map();
			let failedSessions = 0;
			let cursor = 0;
			const worker = async () => {
				for (;;) {
					const record = records[cursor];
					cursor += 1;
					if (record === void 0) return;
					try {
						const observation = await query.observeSession(record.header.id, { projectionMode: "none" });
						try {
							const events = Array.isArray(observation?.events) ? observation.events : [];
							const inherited = Number(observation?.inheritedEventCount) || 0;
							for (const [date, turns] of turnDaysOfLog(events, inherited)) {
								const day = days.get(date) ?? {
									turns: 0,
									sessions: 0
								};
								day.turns += turns;
								day.sessions += 1;
								days.set(date, day);
							}
						} finally {
							const disposeSymbol = Symbol.dispose;
							const dispose = disposeSymbol === void 0 ? void 0 : observation?.[disposeSymbol];
							if (typeof dispose === "function") dispose.call(observation);
						}
					} catch {
						failedSessions += 1;
					}
				}
			};
			const workerCount = Math.min(4, records.length);
			await Promise.all(Array.from({ length: workerCount }, () => worker()));
			const dayMap = {};
			for (const [date, day] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) dayMap[date] = day;
			return {
				days: dayMap,
				firstYear: ACTIVITY_FIRST_YEAR,
				generatedAt: Date.now(),
				failedSessions
			};
		};
		const loadActivity = async () => {
			if (activityCache !== void 0 && Date.now() - activityCache.at < ACTIVITY_TTL_MS) return activityCache.value;
			if (activityInFlight === void 0) activityInFlight = collectActivity().then((value) => {
				activityCache = {
					at: Date.now(),
					value
				};
				return value;
			}).finally(() => {
				activityInFlight = void 0;
			});
			return activityInFlight;
		};
		const skillNames = async () => {
			try {
				const firstSession = scope.sessions?.list?.()[0];
				if (firstSession !== void 0 && scope.sessionSkillCatalog !== void 0) {
					const names = ((await scope.sessionSkillCatalog.list({ sessionId: String(firstSession.id) }, new AbortController().signal)).skills ?? []).map((entry) => entry.name).filter(Boolean);
					if (names.length > 0) return [...new Set(names)];
				}
			} catch {}
			try {
				const summaries = await scope.skills?.list({});
				return [...new Set((summaries ?? []).map((entry) => entry.name).filter(Boolean))];
			} catch {
				return [];
			}
		};
		const handler = async (req, res) => {
			const path = String(req.url ?? "").split("?")[0] ?? "";
			if (path === "/dsh-deep-analytics/cpu" && String(req.method ?? "GET") === "GET") {
				sendJson(res, 200, {
					samples,
					cores: os.cpus().length
				});
				return;
			}
			if (path === "/dsh-deep-analytics/activity" && String(req.method ?? "GET") === "GET") {
				try {
					sendJson(res, 200, await loadActivity());
				} catch (error) {
					sendJson(res, 503, { error: {
						kind: "unavailable",
						message: error instanceof Error ? error.message : String(error)
					} });
				}
				return;
			}
			if (path === "/dsh-deep-analytics/info" && String(req.method ?? "GET") === "GET") {
				let model = "Default model";
				try {
					const selection = scope.agentDefaultModel?.currentSelection();
					if (selection?.model) model = String(selection.model);
				} catch {}
				const skills = await skillNames();
				sendJson(res, 200, {
					name: os.userInfo().username || "",
					model,
					skills,
					skillCount: skills.length
				});
				return;
			}
			sendJson(res, 404, { error: {
				kind: "not-found",
				message: `No analytics route for ${req.method ?? "GET"} ${path}.`
			} });
		};
		scope.effect(() => {
			let previousCpu = process.cpuUsage();
			let previousTime = Date.now();
			const timer = setInterval(() => {
				const now = Date.now();
				const usage = process.cpuUsage(previousCpu);
				const elapsedMs = now - previousTime;
				const percent = elapsedMs > 0 ? (usage.user + usage.system) / 1e3 / elapsedMs * 100 : 0;
				previousCpu = process.cpuUsage();
				previousTime = now;
				samples.push({
					time: now,
					percent: Math.min(100, Math.max(0, Number(percent.toFixed(1)))),
					load: Number(os.loadavg()[0].toFixed(2))
				});
				if (samples.length > 240) samples.splice(0, samples.length - 240);
			}, 1e3);
			timer.unref?.();
			const disposer = scope.webServer.register({
				kind: "prefix",
				path: "/dsh-deep-analytics",
				auth: "required",
				handler: (req, res) => {
					handler(req, res);
				}
			});
			return () => {
				clearInterval(timer);
				disposer();
			};
		}, "analytics: routes and CPU sampling");
	});
}

//#endregion
export { apply, inject };