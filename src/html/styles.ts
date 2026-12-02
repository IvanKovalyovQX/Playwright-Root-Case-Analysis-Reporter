/**
 * Report styles. `css()` is the shared base (theme variables, cards, chips, badges): the multi-run site page
 * and Playwright Studio build on it, so keep its class names stable. `dashboardCss()` is the report's own
 * master-detail layout and is only used by the report page.
 */

export function css(): string {
  return `
:root {
  color-scheme: dark;
  --bg: #0b0f14;
  --bg-accent: radial-gradient(1200px 500px at 10% -10%, #1b2a4a 0%, transparent 55%),
    radial-gradient(900px 400px at 100% 0%, #3a1d2c 0%, transparent 50%);
  --surface: #121821;
  --surface-2: #18202b;
  --line: #2a3545;
  --text: #ecf1f8;
  --muted: #9aa8bb;
  --pass: #3ecf8e;
  --fail: #ff6f7d;
  --warn: #f0b429;
  --info: #7aa2ff;
  --accent: #9b8cff;
  --shadow: 0 16px 40px rgba(0,0,0,.28);
  --radius: 18px;
  --font: "Segoe UI", "Helvetica Neue", system-ui, sans-serif;
  --mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
}
[data-theme="light"] {
  color-scheme: light;
  --bg: #f4f6fb;
  --bg-accent: radial-gradient(1000px 420px at 0% 0%, #dbe7ff 0%, transparent 50%),
    radial-gradient(800px 360px at 100% 0%, #ffd9e0 0%, transparent 46%);
  --surface: #ffffff;
  --surface-2: #f7f9fd;
  --line: #d7deea;
  --text: #152033;
  --muted: #5b6b80;
  --shadow: 0 12px 30px rgba(21,32,51,.08);
}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body {
  font-family: var(--font);
  background: var(--bg-accent), var(--bg);
  color: var(--text);
  line-height: 1.45;
}
.skip-link {
  position: absolute; left: -999px; top: 8px;
}
.skip-link:focus { left: 12px; background: var(--surface); padding: 8px 12px; z-index: 8; }
.topbar, main { width: min(1180px, calc(100% - 32px)); margin: 0 auto; }
.topbar {
  display: flex; justify-content: space-between; gap: 16px; align-items: center;
  padding: 28px 0 12px;
}
.brand { display: flex; gap: 14px; align-items: center; }
.mark {
  width: 42px; height: 42px; border-radius: 14px;
  background: conic-gradient(from 210deg, var(--fail), var(--accent), var(--info), var(--fail));
  box-shadow: var(--shadow);
}
.eyebrow { margin: 0; color: var(--muted); font-size: 12px; letter-spacing: .08em; text-transform: uppercase; }
h1, h2, h3, p { margin: 0; }
h1 { font-size: 28px; letter-spacing: -.03em; }
h2 { font-size: 18px; }
.top-actions { display: flex; gap: 12px; align-items: center; }
.meta { color: var(--muted); font-size: 13px; text-align: right; }
.ghost, .chip, button.copy {
  border: 1px solid var(--line); background: var(--surface); color: var(--text);
  border-radius: 999px; padding: 8px 12px; cursor: pointer; font: inherit;
}
.ghost:hover, .chip:hover, .card:hover { border-color: var(--accent); }
.kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; margin: 22px 0; }
.kpi {
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius);
  padding: 16px; min-height: 92px;
}
.kpi span { display: block; color: var(--muted); font-size: 12px; }
.kpi strong { font-size: 28px; letter-spacing: -.04em; }
.kpi.fail strong { color: var(--fail); }
.kpi.pass strong { color: var(--pass); }
.kpi.warn strong { color: var(--warn); }
.toolbar { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
.search { flex: 1; min-width: 220px; }
.search input {
  width: 100%; border-radius: 14px; border: 1px solid var(--line); background: var(--surface);
  color: var(--text); padding: 12px 14px; font: inherit;
}
.search input:focus, .ghost:focus-visible, .chip:focus-visible, .card:focus-visible, button.copy:focus-visible {
  outline: 2px solid var(--info); outline-offset: 2px;
}
.chips { display: flex; gap: 8px; flex-wrap: wrap; }
.chip[aria-pressed="true"] { background: var(--accent); color: #140f24; border-color: transparent; }
.layout { display: grid; grid-template-columns: 1.4fr .9fr; gap: 18px; padding-bottom: 64px; }
.section-head { margin-bottom: 12px; }
.section-head p, #test-count { color: var(--muted); font-size: 13px; margin-top: 4px; }
.stack { display: grid; gap: 10px; }
.card {
  display: block; width: 100%; text-align: left; background: var(--surface);
  border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 16px 14px;
  color: inherit; box-shadow: none; cursor: pointer; font: inherit;
}
.card h3 { font-size: 16px; margin-bottom: 6px; }
.muted { color: var(--muted); font-size: 13px; }
.row { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.badges { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
.badge {
  font-size: 11px; letter-spacing: .04em; text-transform: uppercase;
  padding: 3px 8px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--line);
}
.badge.fail { color: var(--fail); }
.badge.pass { color: var(--pass); }
.badge.warn { color: var(--warn); }
.badge.info { color: var(--info); }
.meter { height: 6px; background: var(--surface-2); border-radius: 99px; overflow: hidden; margin-top: 10px; }
.meter > span { display: block; height: 100%; background: var(--fail); }
.thumb, .shots img {
  width: 100%; max-height: 280px; object-fit: cover; object-position: top;
  border-radius: 12px; border: 1px solid var(--line); margin-top: 10px;
}
.shots { display: grid; gap: 10px; margin: 12px 0; }
.shots a { display: block; }
.artifacts video { width: 100%; border-radius: 12px; margin: 8px 0; border: 1px solid var(--line); }
.artifacts code { font-size: 12px; word-break: break-all; }
.steps { margin: 8px 0 0; padding-left: 18px; color: var(--muted); font-size: 13px; }
.avoid { margin: 8px 0 0; padding-left: 18px; color: var(--fail); font-size: 13px; }
.callout {
  margin: 10px 0; padding: 10px 12px; border-radius: 12px; background: var(--surface-2);
  border: 1px solid var(--line); font-size: 13px;
}
.callout strong { display: block; margin-bottom: 4px; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.empty {
  border: 1px dashed var(--line); border-radius: var(--radius); padding: 28px; color: var(--muted);
  background: color-mix(in srgb, var(--surface) 80%, transparent);
}
dialog {
  width: min(760px, calc(100% - 24px)); border: 1px solid var(--line); border-radius: 24px;
  background: var(--surface); color: var(--text); padding: 0;
  box-shadow: var(--shadow);
}
dialog::backdrop { background: rgba(6, 8, 12, .55); }
.drawer-head { display: flex; justify-content: space-between; gap: 12px; padding: 18px 18px 8px; }
#drawer-body { padding: 0 18px 20px; }
.evidence { display: grid; gap: 8px; margin: 12px 0; }
.evidence div {
  display: grid; grid-template-columns: 110px 1fr; gap: 8px; background: var(--surface-2);
  border-radius: 12px; padding: 10px 12px; font-size: 13px;
}
.evidence dt { color: var(--muted); }
pre, code { font-family: var(--mono); }
pre {
  overflow: auto; background: #0a0e14; color: #d7e3f4; border-radius: 14px; padding: 12px;
  font-size: 12px; line-height: 1.5;
}
[data-theme="light"] pre { background: #111827; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0,0,0,0); border: 0;
}
@media (max-width: 900px) {
  .kpis { grid-template-columns: repeat(2, 1fr); }
  .layout { grid-template-columns: 1fr; }
  .topbar { flex-direction: column; align-items: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
`;
}

/** Playwright Studio look (dark default, light variant), scoped to the report page via `body.rca`. */
export function dashboardCss(): string {
  return `
[hidden] { display: none !important; }
body.rca {
  --bg: #0b0e14; --bg-accent: none; --surface: #131720; --surface-2: #181e29; --surface-3: #0b0e14;
  --line: #1f2633; --line-2: #242c3d; --line-hover: #2e384d;
  --text: #e6edf3; --text-2: #cbd5e1; --muted: #8b949e; --dim: #6e7681;
  --accent: #a78bfa; --accent-strong: #8b5cf6;
  --pass: #34d399; --fail: #f87171; --warn: #fbbf24; --info: #7dd3fc; --indigo: #a5b4fc; --rose: #fda4af;
  --radius: 16px;
  --font: Inter, system-ui, -apple-system, "Segoe UI", sans-serif;
  --mono: "JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  --shadow: none;
  -webkit-font-smoothing: antialiased;
  background: var(--bg);
}
[data-theme="light"] body.rca {
  --bg: #f8fafc; --surface: #ffffff; --surface-2: #f8fafc; --surface-3: #f1f5f9;
  --line: #e2e8f0; --line-2: #e2e8f0; --line-hover: #cbd5e1;
  --text: #0f172a; --text-2: #334155; --muted: #64748b; --dim: #94a3b8;
  --accent: #7c3aed; --accent-strong: #7c3aed;
  --pass: #059669; --fail: #dc2626; --warn: #b45309; --info: #0284c7; --indigo: #4f46e5; --rose: #e11d48;
}
body.rca ::selection { background: rgba(139, 92, 246, .3); }
body.rca .topbar, body.rca main { width: min(1440px, calc(100% - 32px)); }
body.rca h1 { font-size: 18px; letter-spacing: -.01em; }
body.rca .mark { width: 36px; height: 36px; border-radius: 10px; background: linear-gradient(135deg, #a78bfa, #7c3aed); box-shadow: none; }
body.rca .eyebrow { font-size: 10px; letter-spacing: .14em; font-weight: 600; }
.mono, .loc, .hash, .pill, .tag { font-family: var(--mono); }
.topbar.brandbar { padding: 16px 0 0; }
.btn {
  display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 13px; font-weight: 500;
  border: 1px solid var(--line-2); background: var(--surface); color: var(--text); border-radius: 10px; padding: 7px 12px; cursor: pointer;
}
.btn:hover { border-color: var(--line-hover); }
.btn:focus-visible, .linkish:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.btn.primary { background: var(--accent-strong); border-color: transparent; color: #fff; }
.btn[data-done]::after { content: "✓"; color: var(--pass); }
.btn.primary[data-done]::after { color: #fff; }
.linkish { font: inherit; font-family: var(--mono); font-size: 11px; color: var(--accent); background: none; border: 0; padding: 0; cursor: pointer; }
.linkish[data-done]::after { content: " ✓"; }

.panel, .kpi-card, .runcard {
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); min-width: 0;
}
.runcard { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; padding: 16px 18px; margin: 16px 0 14px; }
.runcard .lines { display: grid; gap: 8px; font-size: 13px; color: var(--muted); }
.runcard .line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.runcard b { color: var(--text); font-family: var(--mono); font-weight: 500; font-size: 12px; }
.runcard .sep { color: var(--dim); }
.runcard .actions { display: flex; gap: 8px; flex-wrap: wrap; }

.pill { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--line-2); background: var(--surface-2); color: var(--muted); white-space: nowrap; }
.pill.lg { font-size: 12px; padding: 3px 9px; text-transform: none; letter-spacing: 0; }
.c-red { color: var(--fail); background: rgba(239, 68, 68, .12); border-color: rgba(239, 68, 68, .3); }
.c-green { color: var(--pass); background: rgba(16, 185, 129, .12); border-color: rgba(16, 185, 129, .3); }
.c-amber { color: var(--warn); background: rgba(245, 158, 11, .12); border-color: rgba(245, 158, 11, .3); }
.c-sky { color: var(--info); background: rgba(14, 165, 233, .12); border-color: rgba(14, 165, 233, .28); }
.c-indigo { color: var(--indigo); background: rgba(99, 102, 241, .14); border-color: rgba(99, 102, 241, .3); }
.c-purple { color: var(--accent); background: rgba(168, 85, 247, .13); border-color: rgba(168, 85, 247, .32); }
.c-rose { color: var(--rose); background: rgba(244, 63, 94, .12); border-color: rgba(244, 63, 94, .3); }
.c-slate { color: var(--muted); }

.kpi-row { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.kpi-card { padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; }
.kpi-card .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.kpi-card h2 { font-size: 13px; font-weight: 500; color: var(--muted); line-height: 1.3; }
.kpi-card .corner { font-family: var(--mono); font-size: 11px; color: var(--dim); text-align: right; }
.kpi-card .big { font-family: var(--mono); font-size: 28px; font-weight: 600; letter-spacing: -.03em; line-height: 1.15; }
.kpi-card .big small { font-size: 12px; font-weight: 400; color: var(--muted); letter-spacing: 0; margin-left: 6px; }
.kpi-card .big.red { color: var(--fail); }
.kpi-card p { color: var(--muted); font-size: 12px; }
.kpi-card .inner { border: 1px solid var(--line-2); background: var(--surface-2); border-radius: 10px; padding: 8px 10px; font-size: 12px; color: var(--muted); }
.kpi-card .hint { font-size: 11px; color: var(--dim); margin-top: auto; }
.kpi-card .foot { margin-top: auto; display: flex; justify-content: space-between; border: 1px solid var(--line-2); background: var(--surface-2); border-radius: 8px; padding: 6px 10px; font-family: var(--mono); font-size: 11px; color: var(--muted); }
.kpi-card .foot b { color: var(--text); font-weight: 500; }
.dot-live { width: 7px; height: 7px; border-radius: 50%; background: var(--fail); margin-top: 4px; flex-shrink: 0; }
.segbar { display: flex; gap: 2px; height: 6px; border-radius: 99px; overflow: hidden; background: var(--surface-2); margin-top: auto; }
.segbar span { display: block; height: 100%; min-width: 3px; }
.seg-passed { background: var(--pass); } .seg-healed { background: var(--accent); } .seg-failed { background: var(--fail); }
.seg-flaky { background: var(--warn); } .seg-skipped { background: var(--dim); }
.legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 0; padding: 0; list-style: none; font-family: var(--mono); font-size: 11px; }
.legend li { display: grid; line-height: 1.3; }
.legend .passed { color: var(--pass); } .legend .healed { color: var(--accent); } .legend .failed { color: var(--fail); }
.legend .flaky { color: var(--warn); } .legend .skipped { color: var(--muted); }
.tag-counts { display: flex; flex-wrap: wrap; gap: 6px; }
.tag-btn { font: inherit; cursor: pointer; padding: 0; border: 0; background: none; border-radius: 6px; }
.tag-btn .pill { font-size: 11px; padding: 3px 8px; gap: 10px; }
.tag-btn[aria-pressed="true"] .pill { box-shadow: 0 0 0 1px currentColor; }
.tag-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.healer-rows { display: grid; gap: 8px; font-size: 12px; }
.healer-rows div { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
.healer-rows strong { font-family: var(--mono); font-weight: 600; flex-shrink: 0; white-space: nowrap; }
.healer-rows span:last-child { min-width: 0; }
.healer-rows span:last-child { font-family: var(--mono); font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.analytics { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; margin-bottom: 14px; }
.panel { padding: 16px 18px; }
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 12px; }
.panel-head h2 { font-size: 14px; font-weight: 600; }
.panel-head p { font-size: 12px; color: var(--muted); margin-top: 2px; }
.readout { display: inline-flex; gap: 4px; margin-bottom: 10px; font-family: var(--mono); font-size: 12px; border: 1px solid var(--line-2); border-radius: 8px; padding: 4px 10px; color: var(--muted); }
.readout b { color: var(--text); font-weight: 500; }
.readout .rate { font-weight: 600; }
.trend svg { width: 100%; height: auto; display: block; overflow: visible; }
.trend .grid-line { stroke: var(--line); stroke-width: 1; stroke-dasharray: 3 3; }
.trend .axis { fill: var(--dim); font-family: var(--mono); font-size: 8px; }
.trend .bar-good { fill: #10b981; } .trend .bar-mid { fill: #eab308; } .trend .bar-bad { fill: #ef4444; }
.trend .run-bar { cursor: pointer; }
.trend .run-bar:hover rect.v, .trend .run-bar:focus rect.v { opacity: .8; }
.trend .run-bar:focus { outline: none; }
.trend .run-bar:focus rect.hit { stroke: var(--accent); stroke-width: 1; }
.trend .hit { fill: transparent; }
.trend .dur { fill: var(--accent); opacity: .75; }
.trend .now text { fill: var(--fail); font-weight: 700; }
.trend .caption { fill: var(--muted); font-size: 8px; font-family: var(--mono); }
.hot-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.hot-card { border: 1px solid var(--line-2); background: var(--surface-2); border-radius: 12px; padding: 12px 14px; display: grid; gap: 8px; }
.hot-card .row { justify-content: flex-start; gap: 8px; flex-wrap: wrap; }
.hot-card .file { font-family: var(--mono); font-size: 12px; overflow-wrap: anywhere; }
.hot-card .count { font-family: var(--mono); font-size: 12px; }
.hot-card .bar { height: 6px; border-radius: 99px; background: var(--line-2); overflow: hidden; }
.hot-card .bar span { display: block; height: 100%; border-radius: 99px; }
.hot-card .includes { font-size: 12px; color: var(--muted); display: flex; justify-content: space-between; gap: 10px; align-items: flex-end; }
.hot-card .includes span.mono { font-size: 11px; }
.hot-card .linkish { font-family: var(--font); font-size: 12px; white-space: nowrap; }
.sev-text-CRITICAL { color: var(--fail); } .sev-text-HIGH { color: #fb923c; } .sev-text-MEDIUM { color: var(--warn); } .sev-text-LOW { color: var(--info); }
.sev-bar-CRITICAL { background: #ef4444; } .sev-bar-HIGH { background: #f97316; } .sev-bar-MEDIUM { background: #eab308; } .sev-bar-LOW { background: #0ea5e9; }

.toolbar.rca-toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; margin: 0 0 14px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 14px;
}
.rca-toolbar .group { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.rca-toolbar .divider { width: 1px; align-self: stretch; background: var(--line-2); }
.fpill {
  font: inherit; font-size: 12px; cursor: pointer; display: inline-flex; gap: 4px; align-items: center;
  border: 1px solid var(--line-2); background: transparent; color: var(--muted); border-radius: 99px; padding: 5px 11px;
}
.fpill span { font-family: var(--mono); font-size: 11px; color: var(--dim); }
.fpill[aria-pressed="true"] { background: var(--accent-strong); border-color: transparent; color: #fff; }
.fpill[aria-pressed="true"] span { color: rgba(255,255,255,.8); }
.fpill:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.tpill { font: inherit; cursor: pointer; padding: 0; border: 0; background: none; border-radius: 6px; }
.tpill .pill { font-size: 11px; padding: 4px 8px; opacity: .65; }
.tpill[aria-pressed="true"] .pill { opacity: 1; box-shadow: 0 0 0 1px currentColor; }
.tpill:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.switch { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); cursor: pointer; user-select: none; }
.switch input { appearance: none; width: 32px; height: 18px; border-radius: 99px; background: var(--line-hover); position: relative; cursor: pointer; margin: 0; transition: background .15s; }
.switch input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 12px; height: 12px; border-radius: 50%; background: #fff; transition: transform .15s; }
.switch input:checked { background: var(--accent-strong); }
.switch input:checked::after { transform: translateX(14px); }
.switch input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.switch b { font-family: var(--mono); font-size: 11px; font-weight: 500; color: var(--text); }
.searchbox { flex: 1; min-width: 220px; display: flex; align-items: center; gap: 8px; border: 1px solid var(--line-2); background: var(--surface-2); border-radius: 10px; padding: 0 10px; }
.searchbox:focus-within { border-color: var(--accent); }
.searchbox input { flex: 1; border: 0; background: none; color: var(--text); font: inherit; font-size: 13px; padding: 8px 0; outline: none; min-width: 0; }
.searchbox svg { color: var(--dim); flex-shrink: 0; }
.searchbox button { border: 0; background: none; color: var(--dim); cursor: pointer; font: inherit; padding: 2px 4px; }

.split { display: grid; grid-template-columns: minmax(340px, 420px) minmax(0, 1fr); gap: 16px; padding-bottom: 64px; align-items: start; }
.master { display: grid; gap: 10px; min-width: 0; }
.master-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; color: var(--muted); }
.master-head .mono { font-size: 11px; color: var(--dim); }
.item-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.item-list > li, .item > * { min-width: 0; }
.chips > * { max-width: 100%; }
.item {
  width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer;
  background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px; display: grid; gap: 8px;
  transition: border-color .15s ease, background-color .15s ease;
}
.item:hover { border-color: var(--line-hover); }
.item:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.item[aria-current="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); background: color-mix(in srgb, var(--accent-strong) 5%, var(--surface)); }
.item .row { align-items: flex-start; }
.item .title { font-weight: 600; font-size: 14px; line-height: 1.35; overflow-wrap: anywhere; }
.item .pills { display: flex; gap: 6px; flex-shrink: 0; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.loc, .hashchip { font-size: 10px; text-transform: uppercase; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--line-2); color: var(--muted); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); }
.item .summary { font-size: 13px; color: var(--text-2); }
.item .codeline { font-family: var(--mono); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.codeline.bad { color: var(--fail); } .codeline.good { color: var(--pass); }
.item .foot { display: flex; justify-content: space-between; gap: 10px; border-top: 1px solid var(--line); padding-top: 8px; font-size: 12px; color: var(--dim); }
.item .foot span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .foot .mono { font-size: 11px; flex-shrink: 0; }

.inspector { position: sticky; top: 16px; min-width: 0; }
.inspect { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); max-height: calc(100vh - 32px); overflow: auto; }
.inspect-head { padding: 18px 20px 0; display: grid; gap: 10px; }
.inspect-head h2 { font-size: 18px; font-weight: 600; letter-spacing: -.01em; overflow-wrap: anywhere; }
.inspect-head .meta { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; font-size: 12px; color: var(--muted); text-align: left; }
.inspect-head .meta b { font-family: var(--mono); color: var(--text); font-weight: 500; }
.runs7 { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line-2); border-radius: 8px; padding: 4px 10px; font-family: var(--mono); font-size: 11px; color: var(--dim); }
.runs7 i { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
.runs7 i.passed { background: #10b981; } .runs7 i.failed { background: #ef4444; } .runs7 i.flaky { background: #f59e0b; } .runs7 i.skipped { background: var(--dim); }
.pathbox { border: 1px solid var(--line-2); background: var(--surface-3); border-radius: 12px; padding: 10px 14px; display: grid; gap: 6px; font-family: var(--mono); font-size: 12px; overflow-wrap: anywhere; }
.pathbox .hashes { font-size: 11px; color: var(--dim); overflow-wrap: anywhere; }
.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--line); padding: 0 20px; margin-top: 14px; position: sticky; top: 0; background: var(--surface); z-index: 1; }
.tab { font: inherit; font-size: 13px; font-weight: 500; color: var(--muted); background: none; border: 0; border-bottom: 2px solid transparent; padding: 10px 14px; cursor: pointer; }
.tab[aria-selected="true"] { color: var(--text); font-weight: 600; border-bottom-color: var(--accent-strong); }
.tab:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: 6px; }
.tabpanel { padding: 16px 20px 22px; display: grid; gap: 16px; }
.tabpanel h3 { font-size: 13px; font-weight: 600; color: var(--text); margin-bottom: 8px; display: flex; justify-content: space-between; gap: 10px; }
.tabpanel h3 .mono { font-size: 11px; font-weight: 400; color: var(--dim); overflow-wrap: anywhere; text-align: right; min-width: 0; }
.triage { border-radius: 12px; padding: 14px 16px; border: 1px solid var(--line-2); background: var(--surface-2); display: grid; gap: 10px; }
.triage .kicker { font-size: 13px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.triage p { font-size: 13px; line-height: 1.55; color: var(--text-2); }
.triage .guardline { font-family: var(--mono); font-size: 11px; color: var(--muted); line-height: 1.55; }
.triage.CRITICAL { border-color: rgba(239, 68, 68, .35); background: rgba(239, 68, 68, .07); } .triage.CRITICAL .kicker { color: var(--fail); }
.triage.HIGH { border-color: rgba(249, 115, 22, .35); background: rgba(249, 115, 22, .06); } .triage.HIGH .kicker { color: #fb923c; }
.triage.MEDIUM { border-color: rgba(234, 179, 8, .3); background: rgba(234, 179, 8, .05); } .triage.MEDIUM .kicker { color: var(--warn); }
.triage.LOW { border-color: rgba(14, 165, 233, .3); background: rgba(14, 165, 233, .05); } .triage.LOW .kicker { color: var(--info); }
.triage.OK .kicker { color: var(--pass); }
.triage .btn { justify-self: start; font-size: 12px; padding: 5px 10px; }
.diff { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.diff > div { min-width: 0; border-radius: 12px; overflow: hidden; border: 1px solid; }
.diff .exp { border-color: rgba(16, 185, 129, .3); background: rgba(16, 185, 129, .05); }
.diff .act { border-color: rgba(239, 68, 68, .3); background: rgba(239, 68, 68, .05); }
.diff h4 { margin: 0; padding: 8px 12px; font-family: var(--mono); font-size: 11px; font-weight: 500; border-bottom: 1px solid; }
.diff .exp h4 { color: var(--pass); border-color: rgba(16, 185, 129, .25); }
.diff .act h4 { color: var(--fail); border-color: rgba(239, 68, 68, .25); }
.diff pre { margin: 0; background: none; color: var(--text-2); border-radius: 0; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 280px; padding: 12px; }
body.rca pre { background: var(--surface-3); color: var(--text-2); border: 1px solid var(--line-2); border-radius: 12px; }
.code { margin: 0; padding: 8px 0 !important; }
.code span { display: block; padding: 2px 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
.code span i { display: inline-block; width: 4ch; margin-right: 14px; color: var(--dim); font-style: normal; text-align: right; user-select: none; }
.code span.fail { background: rgba(239, 68, 68, .12); box-shadow: inset 3px 0 0 #ef4444; color: var(--fail); font-weight: 600; }
.diag-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.diag-list li { display: grid; grid-template-columns: auto auto 1fr; gap: 10px; align-items: baseline; font-size: 12px; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); border: 1px solid var(--line-2); }
.diag-list li.hl { border-color: var(--accent); }
.diag-list code { font-family: var(--mono); font-size: 11px; color: var(--muted); }
.callbar { border: 1px solid var(--line-2); background: var(--surface-2); border-radius: 12px; padding: 12px 14px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: center; font-family: var(--mono); font-size: 12px; }
.callbar .endpoint { display: flex; gap: 8px; align-items: center; font-weight: 600; overflow-wrap: anywhere; }
.payload .row { margin-bottom: 6px; }
.payload h3 { margin: 0; }
.payload pre { max-height: 320px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
.waterfall { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.waterfall li { display: grid; grid-template-columns: 20px minmax(0, 1fr) minmax(60px, 140px) 64px; gap: 10px; align-items: center; padding: 8px 10px; border: 1px solid var(--line-2); background: var(--surface-2); border-radius: 10px; font-family: var(--mono); font-size: 12px; }
.waterfall .ic { width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; font-size: 10px; font-weight: 700; color: var(--pass); background: rgba(16, 185, 129, .15); border: 1px solid rgba(16, 185, 129, .3); }
.waterfall li.err .ic { color: var(--fail); background: rgba(239, 68, 68, .15); border-color: rgba(239, 68, 68, .3); }
.waterfall li.err { border-color: rgba(239, 68, 68, .3); }
.waterfall .st { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
.waterfall .track { position: relative; height: 6px; background: var(--line); border-radius: 4px; }
.waterfall .track span { position: absolute; top: 0; bottom: 0; min-width: 2px; border-radius: 4px; background: var(--accent); }
.waterfall li.err .track span { background: #ef4444; }
.waterfall .d { text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
.stability-box { border: 1px solid var(--line-2); background: var(--surface-2); border-radius: 12px; padding: 12px 14px; }
.stability { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; }
.stability li { border: 1px solid; border-radius: 8px; padding: 8px 4px; text-align: center; font-family: var(--mono); font-size: 11px; display: grid; gap: 2px; }
.stability li.passed { color: var(--pass); background: rgba(16, 185, 129, .08); border-color: rgba(16, 185, 129, .25); }
.stability li.failed { color: var(--fail); background: rgba(239, 68, 68, .08); border-color: rgba(239, 68, 68, .25); }
.stability li.flaky { color: var(--warn); background: rgba(245, 158, 11, .08); border-color: rgba(245, 158, 11, .25); }
.stability li.skipped { color: var(--muted); border-color: var(--line-2); }
.stability li b { font-weight: 600; text-transform: uppercase; font-size: 10px; }
.note { font-size: 12px; color: var(--muted); }
.note.warn { color: var(--warn); }
.attempts { display: flex; flex-wrap: wrap; gap: 6px; }
details.raw summary { cursor: pointer; font-size: 13px; color: var(--muted); }
details.raw pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 360px; margin-top: 8px; }
body.rca .steps { color: var(--text-2); }
body.rca .avoid { color: var(--fail); }
body.rca .evidence div { background: var(--surface-2); border: 1px solid var(--line-2); }
body.rca .empty { border-color: var(--line-2); }
.empty-pane { padding: 28px; color: var(--muted); }
.sr-table { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); }

@media (max-width: 1180px) {
  .kpi-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 900px) {
  .kpi-row, .analytics, .split { grid-template-columns: 1fr; }
  .inspector { position: static; }
  .inspect { max-height: none; }
  .diff { grid-template-columns: 1fr; }

  .stability { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
`;
}
