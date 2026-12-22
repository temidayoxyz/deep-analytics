# Deep Analytics

Deep Analytics is a DeepSeek Harness plugin that adds a usage and activity
dashboard to the sidebar (just below **Plugins**). It aggregates your actual
conversation data — turns, steps, tokens, cache behavior, decode speed,
task durations, day streaks, model usage, estimated costs, budgets, and CPU
activity — into one page, with a GitHub-style activity heatmap over the
last year.

> **Merge note (2026-12-22):** this plugin now includes the former
> **Deep Statistics** plugin (`dsh-deep-stats`), which was merged here and
> archived. Its cost estimates, monthly budget card, per-conversation cost
> table, and CPU activity panel live inside this dashboard; the old
> Settings → Deep Statistics page no longer exists.

## What it shows

- **Cards:** total turns, total steps, average decode tok/s, lifetime
  tokens, average cache-hit rate, largest conversation, longest task time,
  longest and current day streaks, estimated lifetime cost, and monthly
  budget used, plus configured skills.
- **Task activity heatmap** — GitHub-style calendar of the last 52 weeks
  (Daily / Weekly / Monthly), plus a Cumulative view that lists yearly
  contribution totals starting from 2026.
- **Models used** — token share by model, from each session's recorded
  model selection.
- **Skills configured** — the skill names visible to your sessions.
- **Token timeline** — tokens per conversation over time.
- **Conversations table** — the 25 largest conversations by tokens with
  per-conversation estimated cost.
- **CPU activity** — host process CPU utilization (percent of one core) and
  one-minute load average, sampled every second on the host and refreshed
  in the page every five seconds.
- **Insights** — the headline numbers in sentences.

## Install

In the Harness web UI, open **Plugins → Add plugin** and install this
repository (or a local clone of it), then (re)start the web UI and open
**Analytics** in the sidebar.

## How the numbers are derived

Everything is computed locally from the Harness session projections — turns,
steps, decode tokens/time, and durations come from each session's recorded
`sessionStats`; token buckets come from the `tokenUsage` projection. Daily
activity comes from the host's `/dsh-deep-analytics/activity` route, which
reads the local session logs and counts `turn/start` records per local
calendar day (summing `assistant/message` token usage on the same day),
excluding fork-inherited history. It uses the harness `sessionQuery` service
when the profile provides it and otherwise scans the on-disk session store
directly, so the heatmap reflects real work either way. Costs are
estimates at DeepSeek's standard per-1M-token rates ($0.14 input / $0.014
cache read / $0.14 cache write / $0.28 output) and should be confirmed
against your account billing. There are no external calls and no telemetry:
the panel only talks to its own authenticated host routes (greeting/skills
info, activity aggregation, and CPU samples).

Definitions worth knowing:

- **Activity day** — a local calendar day with at least one recorded
  `turn/start` event, including subagent sessions. Days that only contain
  settings or other non-turn events stay empty. Fork-inherited history is
  skipped so seeded/forked sessions do not double-count the parent's turns:
  the query path excludes the reported inherited prefix, and the store path
  excludes records older than the session's own creation time. Streaks, the
  heatmap, and yearly totals all use this one definition;
  if the activity route is unavailable the panel falls back to the
  session-summary definition (last-updated day with turns or tokens).
- **Average tok/s** — total decode tokens over total decode milliseconds
  across all sessions (not an average of per-session speeds).
- **Largest conversation** — the biggest single-session token total. The
  projections expose no per-turn peak, so no per-turn figure is claimed.
- **Longest task** — the largest recorded `llmMs + toolMs` per session;
  sessions without recorded durations contribute nothing rather than a
  wall-clock span.
- **Budget used** is current-month estimated cost over the $10 reference
  target — never lifetime cost, which would pin the bar at 100% forever
  after the first month.
- **Heatmap intensity** — a day's level (0–4) comes from its turn count on
  fixed thresholds (1–2, 3–5, 6–12, 13+), so a cell means the same thing in
  any month instead of being normalized against the busiest day. Weekly and
  monthly views sum that same daily work by calendar week/month within the
  window; cells are stepped by calendar days, so DST cannot skip or repeat a
  date. The Cumulative view lists yearly totals starting at 2026, with the
  current year marked “(so far)”.

## Configuration

None. The panel has no settings; the greeting name, default model, and
skill list come from the host's own registries.

## Privacy

All data stays on your machine: projections are read through the standard
client sessions service, session logs are scanned on the host for activity
aggregation, and the host routes (`/dsh-deep-analytics/info`,
`/dsh-deep-analytics/activity`, and `/dsh-deep-analytics/cpu`) are behind the
same authentication as the rest of the UI. The plugin makes no network
requests of its own (icons are inline SVG; there are no CDN dependencies).

## Development

```sh
pnpm install
pnpm test         # node:test over the pure stats helpers + locale parity
pnpm run typecheck
pnpm run build    # build lib/ (host entry + browser client bundle)
```

Layout:

```
src/
  index.ts                 host half: authenticated /dsh-deep-analytics routes (info, activity, cpu)
  activity.ts              session-log activity collection (query API or on-disk store)
  client/
    index.ts               registrations: sidebar panel, main slot, dictionaries
    AnalyticsSection.tsx   dashboard UI + projection mapping
    stats.ts               pure day/streak/cost/budget/formatting helpers (tested)
    locales.ts             en/zh copy
    styles.ts              panel stylesheet (theme-token driven)
```

## Limitations

- Daily activity counts `turn/start` events by the host's local calendar day,
  so a turn that starts before midnight and runs past it counts on its start
  day. The activity route rescans session logs behind a 30-second cache, so
  a just-finished turn can take a moment to appear. When the session store is
  scanned directly, per-file results are cached by modification time and size
  (`~/.dsh/deep-analytics/activity-cache.json`); the first scan reads every
  log once (a few seconds for a typical store), later scans only changed
  files.
- Model attribution follows each session's recorded selection; sessions
  without one group under the default model.
- Skill names are the configured catalog for a live session (falling back
  to the global registry), not a per-session usage ranking.
- Costs are estimates from provider-reported tokens × published rates, not
  invoice data.
- Monthly attribution uses each session's last-activity time, so a session
  spanning a month boundary attributes its whole recorded cost to the
  month it last changed.
- CPU percent is clamped to 100 (one core); multi-threaded bursts read as
  saturated rather than showing >100%.

## License

MIT
