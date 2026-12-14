import os from "node:os";

//#region src/index.ts
/**
* Deep Analytics host half: one authenticated JSON route,
* `GET /dsh-deep-analytics/info`, reporting the signed-in user's name, the
* default model selection, and the configured skill names for the greeting
* header and Skills card.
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
			const disposer = scope.webServer.register({
				kind: "prefix",
				path: "/dsh-deep-analytics",
				auth: "required",
				handler: (req, res) => {
					handler(req, res);
				}
			});
			return () => disposer();
		}, "analytics: routes");
	});
}

//#endregion
export { apply, inject };