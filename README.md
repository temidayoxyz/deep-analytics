# Deep Analytics

Deep Analytics is a DeepSeek Harness plugin that adds a usage and activity
dashboard to the sidebar (just below **Plugins**). It aggregates your actual
conversation data — turns, steps, tokens, cache behavior, decode speed,
task durations, day streaks, and model usage — into one page, with a
GitHub-style activity heatmap over the last year.

## What it shows

- **Cards:** total turns, total steps, average decode tok/s, lifetime
  tokens, average cache-hit rate, largest conversation, longest task time,
  longest and current day streaks, and configured skills.
- **Task activity heatmap** (last 52 weeks) with Daily / Weekly / Monthly /
  Cumulative views over the same daily grid.
- **Models used** — token share by model, from each session's recorded
  model selection.
- **Skills configured** — the skill names visible to your sessions.
- **Token timeline** — tokens per conversation over time.
- **Insights** — the headline numbers in sentences.

## Install

In the Harness web UI, open **Plugins → Add plugin** and install this
repository (or a local clone of it), then (re)start the web UI and open
**Analytics** in the sidebar.

## How the numbers are derived

Everything is computed locally from the Harness session projections — turns,
steps, decode tokens/time, and durations come from each session's recorded
`sessionStats`; token buckets come from the `tokenUsage` projection. There
are no external calls and no telemetry: the panel makes exactly one
same-origin request (to its own authenticated host route) for your name,
the default model, and the configured skill names.

Definitions worth knowing:

- **Activity day** — a session counts on its last-updated day when it
  recorded at least one turn or billed token. Background and subagent
  sessions are real sessions and count the same way; streaks, months, and
  the heatmap all use this one definition.
- **Average tok/s** — total decode tokens over total decode milliseconds
  across all sessions (not an average of per-session speeds).
- **Largest conversation** — the biggest single-session token total. The
  projections expose no per-turn peak, so no per-turn figure is claimed.
- **Longest task** — the largest recorded `llmMs + toolMs` per session;
  sessions without recorded durations contribute nothing rather than a
  wall-clock span.

## Configuration

None. The panel has no settings; the greeting name, default model, and
skill list come from the host's own registries.

## Privacy

All data stays on your machine: projections are read through the standard
client sessions service, and the one host route is behind the same
authentication as the rest of the UI. The plugin makes no network requests
of its own (icons are inline SVG; there are no CDN dependencies).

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
  index.ts                 host half: authenticated /dsh-deep-analytics/info route
  client/
    index.ts               registrations: sidebar panel, main slot, dictionaries
    AnalyticsSection.tsx   dashboard UI + projection mapping
    stats.ts               pure day/streak/formatting helpers (tested)
    locales.ts             en/zh copy
    styles.ts              panel stylesheet (theme-token driven)
```

## Limitations

- Activity is attributed to a session's last-updated day, so a long-running
  session colors only the day it last changed — the heatmap is a record of
  session activity, not a per-turn journal.
- Model attribution follows each session's recorded selection; sessions
  without one group under the default model.
- Skill names are the configured catalog for a live session (falling back
  to the global registry), not a per-session usage ranking.

## License

MIT
