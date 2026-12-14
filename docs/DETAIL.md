# Deep Analytics

A usage and activity dashboard for DeepSeek Harness, in the sidebar just
below **Plugins**: total turns and steps, lifetime tokens, average decode
speed, cache-hit rate, longest task, day streaks, and configured skills —
all derived from your actual session projections, computed locally.

- **Task activity heatmap** — the last 52 weeks in Daily, Weekly, Monthly,
  and Cumulative views. A day counts when a session recorded turns or
  tokens and was last updated that day; streaks use the same definition.
- **Models used** — token share by each session's recorded model selection.
- **Token timeline and insights** — per-conversation token history and the
  headline numbers in sentences.

No telemetry and no external requests: the panel reads the standard client
sessions projections and one authenticated same-origin host route for your
name, default model, and configured skills. Copy ships in English and
Chinese.

Open **Analytics** in the sidebar to view it.
