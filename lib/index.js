import os from "node:os";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { zstdDecompressSync } from "node:zlib";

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

//#endregion
//#region src/activity.ts
/**
* Activity collection for Deep Analytics, shared by both data sources:
*
* - `sessionQuery` (the harness's session-log API) when the profile provides
*   it, and
* - the on-disk session store (`~/.dsh/sessions`) as a fallback, so the
*   heatmap still reflects real work on profiles without that service.
*
* Both paths use the same definition: one `turn/start` record counts as a
* turn on its local calendar day, token usage from `assistant/message`
* records is summed on the same day, and events that predate the session's
* own creation (fork-inherited history copied into seeded sessions) are
* skipped so a fork cannot double-count its parent's turns.
*
* The store format is versioned and private to the harness (`v3`/`v4` JSONL
* records, one zstd frame per append), so the reader here is deliberately
* defensive: unknown record shapes are ignored, a torn or corrupt frame is
* skipped without losing the rest of the file, and unreadable files are
* counted rather than blanking the whole map.
*/
/** Default location of the harness session store. */
function sessionStoreRoot() {
	return join(os.homedir(), ".dsh", "sessions");
}
/** Default cache file for incremental store scans. */
function activityCacheFile() {
	return join(os.homedir(), ".dsh", "deep-analytics", "activity-cache.json");
}
const ZSTD_MAGIC = Buffer.from([
	40,
	181,
	47,
	253
]);
/** Byte offsets where zstd frames start in a concatenated session log. */
function zstdFrameStarts(buffer) {
	const starts = [];
	let index = buffer.indexOf(ZSTD_MAGIC);
	while (index !== -1) {
		starts.push(index);
		index = buffer.indexOf(ZSTD_MAGIC, index + ZSTD_MAGIC.length);
	}
	return starts;
}
/**
* Decompress every frame of a session log, best effort. A frame that fails
* (a torn append at the file's end, or corruption) is skipped on its own;
* later frames still contribute.
*/
function decompressSessionLog(buffer, decompress = zstdDecompressSync) {
	const starts = zstdFrameStarts(buffer);
	const texts = [];
	for (let index = 0; index < starts.length; index++) {
		const end = index + 1 < starts.length ? starts[index + 1] : buffer.length;
		try {
			texts.push(decompress(buffer.subarray(starts[index], end)).toString("utf8"));
		} catch {}
	}
	return texts;
}
/** Parse JSONL record text, ignoring unparsable lines. */
function recordsOfSessionLog(texts) {
	const records = [];
	for (const text of texts) for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			const record = JSON.parse(line);
			if (record && typeof record === "object") records.push(record);
		} catch {}
	}
	return records;
}
/**
* Billed tokens of one record's usage envelope. `totalTokens` already
* includes cached reads when the host reports it, so it is preferred over
* summing the parts; unknown or malformed usage contributes nothing.
*/
function usageTokens(record) {
	const usage = record.data?.usage;
	if (!usage || typeof usage !== "object") return 0;
	const total = Number(usage.totalTokens);
	if (Number.isFinite(total) && total > 0) return total;
	let sum = 0;
	for (const key of [
		"inputTokens",
		"outputTokens",
		"cacheReadTokens",
		"cacheWriteTokens"
	]) {
		const value = Number(usage[key]);
		if (Number.isFinite(value) && value > 0) sum += value;
	}
	return sum;
}
/**
* Per-day turns and tokens of one session's records.
*
* Records earlier than the session's own `createdAt` are inherited history
* from a seeded/forked parent (their original timestamps are preserved), so
* they are skipped exactly like `inheritedEventCount` does for the query
* path. When `inheritedEventCount` is provided (query path), records with a
* smaller `seq` are skipped as well.
*/
function activityOfRecords(records, inheritedEventCount = 0) {
	const inherited = Number.isFinite(inheritedEventCount) ? Math.max(0, Math.floor(inheritedEventCount)) : 0;
	const header = records.find((record) => record.type === "session");
	const createdAt = typeof header?.createdAt === "number" && Number.isFinite(header.createdAt) ? header.createdAt : 0;
	const days = /* @__PURE__ */ new Map();
	for (const record of records) {
		if (inherited > 0 && typeof record.seq === "number" && record.seq < inherited) continue;
		const time = record.time;
		if (typeof time !== "number" || !Number.isFinite(time) || time <= 0) continue;
		if (createdAt > 0 && time < createdAt) continue;
		let index;
		if (record.type === "turn/start") {
			const key = dayKey(time);
			index = days.get(key) ?? {
				turns: 0,
				tokens: 0
			};
			index.turns += 1;
			days.set(key, index);
		} else if (record.type === "assistant/message") {
			const tokens = usageTokens(record);
			if (tokens <= 0) continue;
			const key = dayKey(time);
			index = days.get(key) ?? {
				turns: 0,
				tokens: 0
			};
			index.tokens += tokens;
			days.set(key, index);
		}
	}
	return days;
}
function mergeDay(days, date, work) {
	if (work.turns <= 0 && work.tokens <= 0) return;
	const day = days.get(date) ?? {
		turns: 0,
		sessions: 0,
		tokens: 0
	};
	day.turns += work.turns;
	day.tokens += work.tokens;
	day.sessions += 1;
	days.set(date, day);
}
/** Collect activity through the harness session-log API. */
async function collectFromQuery(query, signal) {
	const records = await query.listSessions(signal);
	const days = /* @__PURE__ */ new Map();
	let failedSessions = 0;
	let cursor = 0;
	const worker = async () => {
		for (;;) {
			const record = records[cursor];
			cursor += 1;
			if (record === void 0) return;
			try {
				const observation = await query.observeSession(record.header.id, {
					signal,
					projectionMode: "none"
				});
				try {
					const events = Array.isArray(observation?.events) ? observation.events : [];
					const inherited = Number(observation?.inheritedEventCount) || 0;
					for (const [date, work] of activityOfRecords(events, inherited)) mergeDay(days, date, work);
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
	return {
		days,
		failedSessions
	};
}
const SESSION_FILE = /^session\.v\d+\.jsonl\.zstd$/;
async function sessionFiles(root) {
	const files = [];
	const walk = async (directory) => {
		let entries;
		try {
			entries = await readdir(directory, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = join(directory, entry.name);
			if (entry.isDirectory()) await walk(full);
			else if (entry.isFile() && SESSION_FILE.test(entry.name)) files.push(full);
		}
	};
	await walk(root);
	return files.sort();
}
async function readCache(cacheFile) {
	try {
		const parsed = JSON.parse(await readFile(cacheFile, "utf8"));
		if (parsed?.version === 1 && parsed.files && typeof parsed.files === "object") return parsed;
	} catch {}
	return {
		version: 1,
		files: {}
	};
}
async function writeCache(cacheFile, cache) {
	try {
		await mkdir(dirname(cacheFile), { recursive: true });
		await writeFile(cacheFile, JSON.stringify(cache));
	} catch {}
}
/**
* Collect activity by scanning the session store directly.
*
* Each file's per-day totals are cached by modification time and size, so a
* rescan after a restart only re-reads files that changed.
*/
async function collectFromStore(options = {}) {
	const root = options.storeRoot ?? sessionStoreRoot();
	const cacheFile = options.cacheFile ?? activityCacheFile();
	const files = await sessionFiles(root);
	const previous = (await readCache(cacheFile)).files;
	const next = {};
	const days = /* @__PURE__ */ new Map();
	let failedSessions = 0;
	const queue = [...files];
	const worker = async () => {
		for (;;) {
			const file = queue.shift();
			if (file === void 0) return;
			try {
				const info = await stat(file);
				const cached = previous[file];
				let entry;
				if (cached !== void 0 && Math.round(cached.mtimeMs) === Math.round(info.mtimeMs) && cached.size === info.size) entry = cached;
				else {
					const parsed = activityOfRecords(recordsOfSessionLog(decompressSessionLog(await readFile(file))));
					entry = {
						mtimeMs: info.mtimeMs,
						size: info.size,
						days: Object.fromEntries([...parsed.entries()].map(([date, work]) => [date, work]))
					};
				}
				next[file] = entry;
				for (const [date, work] of Object.entries(entry.days)) mergeDay(days, date, work);
			} catch {
				failedSessions += 1;
			}
		}
	};
	const concurrency = Math.max(1, Math.min(options.concurrency ?? 8, queue.length || 1));
	await Promise.all(Array.from({ length: concurrency }, () => worker()));
	await writeCache(cacheFile, {
		version: 1,
		files: next
	});
	return {
		days,
		failedSessions
	};
}
/**
* Collect activity from the best available source: the session-log API when
* the profile provides it, otherwise the on-disk store. A failing API is
* treated as unavailable and falls back to the store instead of blanking
* the heatmap.
*/
async function collectActivity(options = {}) {
	if (options.query !== void 0) try {
		return {
			...await collectFromQuery(options.query, options.signal),
			source: "session-query"
		};
	} catch {}
	return {
		...await collectFromStore(options),
		source: "session-store"
	};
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
*   the heatmap and streaks reflect the days work actually happened. The
*   session-log API is preferred; the on-disk session store is scanned when
*   the profile does not provide it (see activity.ts).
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
		const collect = async () => {
			const collected = await collectActivity({ query: typeof scope.get === "function" ? scope.get("sessionQuery") : scope.sessionQuery });
			const dayMap = {};
			for (const [date, day] of [...collected.days.entries()].sort(([a], [b]) => a.localeCompare(b))) dayMap[date] = day;
			return {
				days: dayMap,
				firstYear: ACTIVITY_FIRST_YEAR,
				generatedAt: Date.now(),
				failedSessions: collected.failedSessions,
				source: collected.source
			};
		};
		const loadActivity = async () => {
			if (activityCache !== void 0 && Date.now() - activityCache.at < ACTIVITY_TTL_MS) return activityCache.value;
			if (activityInFlight === void 0) activityInFlight = collect().then((value) => {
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