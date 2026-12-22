# Deep Analytics

A usage and activity dashboard for DeepSeek Harness, in the sidebar just
below **Plugins**: total turns and steps, lifetime tokens, average decode
speed, cache-hit rate, longest task, day streaks, estimated costs, monthly
budget, and CPU activity — all derived from your actual session
projections, computed locally.

- **Task activity heatmap** — GitHub-style calendar of the last 52 weeks in
  Daily, Weekly, and Monthly views, plus a Cumulative view that lists yearly
  contribution totals starting from 2026. A day counts when at least one
  `turn/start` event was recorded on that local calendar day (excluding
  fork-inherited history); streaks use the same definition. Logs are read
  through `sessionQuery` when available, or scanned directly from the
  on-disk session store otherwise (incrementally cached).
- **Models used** — token share by each session's recorded model selection.
- **Token timeline and insights** — per-conversation token history and the
  headline numbers in sentences.
- **Costs, budget, and CPU** (merged from the former Deep Statistics
  plugin): estimated lifetime cost, current-month budget against the $10
  reference target, the 25 largest conversations with per-conversation
  cost, and host CPU utilization sampled every second.

No telemetry and no external requests: the panel reads the standard client
sessions projections and three authenticated same-origin host routes for
your name/skills info, per-day activity from local session logs, and CPU
samples. Copy ships in English and Chinese.

Open **Analytics** in the sidebar to view it.
