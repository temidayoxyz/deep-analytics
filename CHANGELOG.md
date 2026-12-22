# Changelog

## 0.4.0 — 2026-12-22

### Added

- **Activity fallback without `sessionQuery`.** The activity route used to
  fail (503) on profiles without the harness session-log service, silently
  leaving the heatmap on the coarse session-summary fallback. The host now
  scans the on-disk session store (`~/.dsh/sessions`) directly: it reads the
  append-only zstd JSONL logs (v3 and v4), skips torn or corrupt frames
  without losing the rest of a file, and excludes fork-inherited history
  (records older than the session's own creation time) so seeded sessions
  cannot double-count their parent's turns.
- Per-file scan results are cached by modification time and size in
  `~/.dsh/deep-analytics/activity-cache.json`, so only changed logs are
  re-read after the first scan (measured: 3.8 s cold scan of 57 session
  files, 26 ms cached rescan).
- Activity days now also carry token totals summed from
  `assistant/message` usage records, shown in the heatmap tooltip and used
  as the intensity fallback when a day has no turns.
- New `src/activity.ts` module (frame reader, record parser, day bucketing,
  store scan, query collection) with its own test suite: 54 tests total.

### Changed

- The `/dsh-deep-analytics/activity` response includes a `source` field
  (`session-query` or `session-store`) for diagnostics, and a failing query
  service now falls back to the store instead of returning 503.

## 0.3.2 — 2026-12-22

### Fixed

- **The heatmap now reflects real DeepSeek Harness activity.** It used to
  color each session's last-updated day, which lit days with no work and
  missed days inside multi-day sessions. A new authenticated host route,
  `/dsh-deep-analytics/activity`, reads local session logs through
  `sessionQuery`, counts `turn/start` events per local calendar day
  (including subagent sessions), skips fork-inherited prefixes so seeded
  sessions cannot double-count the parent's history, and reports distinct
  sessions per day. Days with only settings or non-turn events stay empty.
  Streaks and the heatmap share this data; if the route is unavailable the
  panel falls back to the session-summary definition.
- **Heatmap no longer overflows the dashboard.** The 52-week grid now uses
  fixed-size cells with an aligned month header, weekday rows (Mon/Wed/Fri),
  and a dedicated horizontal scroll frame, so narrow panels scroll inside the
  card instead of pushing content past the page edges.
- **Cumulative view is now yearly.** Instead of a running total over the last
  52 weeks, Cumulative lists contribution totals per year starting from 2026
  (ascending), with active-day counts and “(so far)” on the current year.

### Added

- GitHub-style week-column/day-row calendar layout with month spans that stay
  within the grid.
- Tests for per-day turn extraction, fork-prefix exclusion, yearly totals,
  month spans, and the activity host route (43 tests total).

## 0.2.0 — 2026-12-15

Ecosystem quality overhaul (branch `ecosystem-overhaul`).

### Fixed

- **One activity definition everywhere.** Streaks, monthly counts, and the
  heatmap previously counted every session summary (including empty/system
  sessions); they now share the tested definition from `stats.ts`: recorded
  turns or tokens at a known time, attributed to the last-updated day.
- Sessions with unreported timestamps no longer fall back to "today" —
  unknown times stay unknown instead of manufacturing activity.
- The info route is registered with `auth: 'required'`.
- The host skill lookup had never worked as written (`sessions` was not
  injected, so session-scoped catalog requests were malformed). It now
  uses the verified contracts — `sessions.list()` +
  `sessionSkillCatalog.list({ sessionId })`, falling back to
  `skills.list({})` — and the speculative preset/config probing (and the
  misleading config-row plugin count) is gone.
- Removed the runtime CDN dependency (Bootstrap Icons from jsDelivr,
  loaded twice with no integrity check); card glyphs are inline SVG.
- Model breakdown no longer counts providers as models or zero-token
  sessions as an "Unknown" slice.
- "Peak tokens in a turn" relabeled honestly to *Largest conversation*
  (projections expose no per-turn peak), the longest-task card no longer
  falls back to the first→last-activity span, and the skills panel no
  longer fabricates descending bar widths for a configured-skills list.
- Dead cost-rate constants and unused computations removed; heatmap level
  maximum computed once per render instead of per cell; missing session
  projections are requested once (single-flight) instead of on every
  snapshot change.

### Added

- Full Chinese localization alongside English (previously every string,
  including insights and card sublabels, was hard-coded English), with a
  key-parity test.
- Pure `stats.ts` module (day bucketing, streaks, formatting, activity
  definition) with unit tests; `engines.dsh` declared; Plugins-page detail
  document; README rewritten with data definitions and limitations.

### Tests

- 13 tests pass (stats helpers, activity definition gating, locale
  parity). Typecheck and build pass; `lib/` refreshed.
