export const SECTION_STYLES = `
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
`