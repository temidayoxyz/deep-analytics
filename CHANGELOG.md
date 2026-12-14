# Changelog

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
