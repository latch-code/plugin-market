export const styles = `
.context-insights {
  display: grid;
  align-content: start;
  gap: var(--sp-20);
  padding: var(--sp-16);
  font-variant-numeric: tabular-nums;
  color: var(--ink);

  > section { min-width: 0; }
  > section + section { padding-top: var(--sp-16); border-top: 1px solid var(--line); }
  h3 { margin: 0 0 var(--sp-8); font-size: var(--fs-heading); font-weight: 600; line-height: var(--lh-heading); }
  :where(p) { margin: 0; color: var(--muted); font-size: var(--fs-caption); line-height: var(--lh-caption); }
  :where(dl, dd) { margin: 0; }
  details { margin-top: var(--sp-8); }
  summary {
    width: fit-content;
    padding-block: var(--sp-6);
    color: var(--ink-2);
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
    cursor: pointer;
  }
  summary:hover { color: var(--ink); }
  summary:focus-visible { outline: 1px solid var(--ink); outline-offset: 2px; }
  .context-heading, .context-section-heading, .context-step-nav {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--sp-4) var(--sp-12);
    color: var(--muted);
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
  }
  :is(.context-heading, .context-section-heading) { margin-bottom: var(--sp-12); }
  :is(.context-heading, .context-section-heading) h3 { margin: 0; color: var(--ink); }
  .context-history-figure, .context-legacy-request-figure {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--sp-8);
    color: var(--muted);
    font-size: var(--fs-caption);
  }
  .context-history-figure strong, .context-legacy-request-figure strong { color: var(--ink); font-weight: 600; }
  .context-history-figure strong { font-size: var(--fs-hero); line-height: var(--lh-hero); }
  .context-legacy-request-figure strong { font-size: var(--fs-title); }
  .context-step-nav { margin-top: var(--sp-6); }
  .context-step-selector { display: inline-flex; align-items: center; gap: var(--sp-4); color: var(--ink-2); }
  .context-step-selector button > span { font-size: var(--fs-title); }
  .context-counts > div {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-12);
    padding-block: var(--sp-6);
    border-bottom: 1px solid var(--line);
    font-size: var(--fs-ui);
    line-height: var(--lh-ui);
  }
  .context-counts dt { color: var(--ink-2); }
  .context-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-8); margin-top: var(--sp-16); }
  .context-metrics dt { color: var(--muted); font-size: var(--fs-caption); line-height: var(--lh-caption); }
  .context-metrics dd { margin-top: var(--sp-4); font-size: var(--fs-ui); line-height: var(--lh-ui); font-weight: 500; overflow-wrap: anywhere; }
  .context-composition .ui-share-parts { gap: var(--sp-6); }
  .context-composition .ui-share-percent { color: var(--ink-2); }
  .context-report-time, .context-request-note { margin-top: var(--sp-8); }
  .context-request-actions { display: flex; justify-content: space-between; align-items: baseline; gap: var(--sp-4) var(--sp-12); flex-wrap: wrap; }
  .context-request-actions > details[open] { flex-basis: 100%; }
  table { width: 100%; border-collapse: collapse; margin: var(--sp-4) 0 var(--sp-8); font-size: var(--fs-caption); }
  :is(td, th) { padding: var(--sp-4) var(--sp-6); text-align: end; font-weight: 400; border-bottom: 1px solid var(--line); }
  :is(td, th):first-child { padding-inline-start: 0; text-align: start; }
  :is(td, th):last-child { padding-inline-end: 0; }
  thead { color: var(--muted); }
  .context-tool-composition {
    display: flex;
    height: var(--sp-12);
    margin-block: var(--sp-8);
    overflow: hidden;
    border-radius: var(--r-full);
  }
  .context-tool-composition > span + span { box-shadow: inset 1px 0 var(--canvas); }
  .context-tool-rows { margin: 0; padding: 0; list-style: none; }
  .context-tool-rows li {
    display: grid;
    grid-template-columns: var(--sp-8) minmax(0, 1fr) auto minmax(6ch, auto);
    align-items: center;
    gap: var(--sp-2) var(--sp-8);
    padding-block: var(--sp-8);
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
  }
  .context-tool-rows li + li { border-top: 1px solid var(--line); }
  .context-tool-rows bdi { overflow-wrap: anywhere; }
  .context-tool-rows strong { font-weight: 600; }
  .context-tool-share { color: var(--muted); text-align: end; }
  .context-tool-rows small { grid-column: 2 / -1; color: var(--muted); font-size: inherit; }
  .context-tool-failed-count { color: var(--red); }
  .context-window-figure {
    display: grid;
    gap: var(--sp-8);
  }
  .context-window-figures {
    display: flex;
    justify-content: flex-start;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sp-4) var(--sp-8);
    color: var(--muted);
    font-size: var(--fs-caption);
  }
  .context-window-figures strong {
    color: var(--ink);
    font-size: var(--fs-hero);
    line-height: var(--lh-hero);
    font-weight: 600;
  }
  .context-window-amounts {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--sp-8) var(--sp-12);
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
    overflow-wrap: anywhere;
  }
  .context-window-amounts dt, .context-window-amounts small {
    color: var(--muted);
    font-size: inherit;
  }
  .context-window-amounts dd {
    margin-top: var(--sp-2);
    color: var(--ink);
    font-weight: 500;
  }
  .context-window-amounts small { display: block; font-weight: 400; }
  .context-window-meter {
    display: block;
    height: var(--sp-12);
    overflow: hidden;
    border-radius: var(--r-full);
    background: var(--track);
  }
  .context-window-meter > span, .context-window-choice-meter > span {
    display: block;
    height: 100%;
    background: var(--chart-1);
  }
  .context-window-choice-meter {
    grid-column: 1 / -1;
    height: var(--sp-4);
    margin-block: var(--sp-2);
    border-radius: var(--r-full);
    overflow: hidden;
    background: var(--track);
  }
  .context-window-growth {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sp-4) var(--sp-8);
    margin-block: var(--sp-8);
    color: var(--muted);
    font-size: var(--fs-caption);
  }
  .context-window-growth .ui-button {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .window-plot-unit {
    padding-bottom: var(--sp-4);
  }
  .context-window-choices,
  .context-compactions ul,
  .context-tool-result-rows {
    display: grid;
    gap: var(--sp-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .context-window-choices {
    margin-top: var(--sp-8);
  }
  .context-window-choice,
  .context-window-missing,
  .context-tool-result,
  .context-tool-result-link {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: var(--sp-2) var(--sp-8);
    width: 100%;
    padding: var(--sp-8);
    border: 1px solid transparent;
    border-radius: var(--r-8);
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
    text-align: start;
  }
  .context-window-choice,
  .context-tool-result-link {
    cursor: pointer;
  }
  .context-window-choice:hover,
  .context-tool-result-link:hover {
    background: var(--hover);
  }
  .context-window-choice:focus-visible,
  .context-tool-result-link:focus-visible {
    outline: 1px solid var(--ink);
    outline-offset: 2px;
  }
  .context-window-choice[aria-pressed='true'] {
    border-color: var(--line);
    background: var(--hover);
    font-weight: 600;
  }
  .context-window-turn {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sp-2) var(--sp-6);
  }
  .window-compaction-badge {
    padding-inline: var(--sp-6);
    border-radius: var(--r-6);
    background: var(--sunken);
    color: var(--ink-2);
    font-weight: 500;
    white-space: nowrap;
  }
  .context-window-choice small {
    grid-column: 1 / -1;
    color: var(--muted);
    font-size: inherit;
    font-weight: 400;
  }
  .context-window-missing {
    color: var(--muted);
  }
  .context-window-reset {
    margin-block: var(--sp-8) var(--sp-4);
    border-top: 1px dashed var(--line);
    padding-top: var(--sp-4);
    color: var(--muted);
    font-size: var(--fs-caption);
  }
  .context-window-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4);
    margin-top: var(--sp-8);
  }
  .context-window-breakdown,
  .context-request-tools {
    display: grid;
    gap: var(--sp-12);
  }
  .context-window-breakdown h3,
  .context-request-tools h3 {
    margin-bottom: 0;
  }
  .context-window-breakdown h4,
  .context-request-tools h4 {
    margin: 0 0 var(--sp-4);
    color: var(--muted);
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
    font-weight: 500;
  }
  .context-window-breakdown .context-window-messages {
    margin-top: 0;
    padding-inline-start: var(--sp-12);
    border-inline-start: 1px solid var(--line);
  }
  .context-window-parts {
    margin-top: var(--sp-6);
  }
  .context-window-parts-bar {
    display: flex;
    height: var(--sp-8);
    overflow: hidden;
    border-radius: var(--r-full);
    background: var(--track);
  }
  .context-window-parts-bar > span {
    flex: none;
  }
  .context-window-parts-bar > span + span {
    box-shadow: inset 1px 0 var(--canvas);
  }
  .context-window-parts .ui-share-parts > li {
    grid-template-columns: var(--sp-8) minmax(0, 1fr) auto minmax(6ch, auto);
  }
  .context-window-parts .ui-share-name {
    display: block;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .context-window-provider-counts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-12);
    padding-top: var(--sp-6);
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
    color: var(--muted);
  }
  .context-window-provider-counts dd {
    color: var(--ink);
    font-size: var(--fs-ui);
    line-height: var(--lh-ui);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .context-compactions li + li {
    border-top: 1px solid var(--line);
    margin-top: var(--sp-8);
    padding-top: var(--sp-8);
  }
  .context-compactions li .context-section-heading {
    margin-bottom: var(--sp-4);
  }
  .context-compactions li strong {
    color: var(--ink);
  }
  .context-compactions li .ui-button {
    margin-top: var(--sp-4);
  }
  .context-history .context-history-marker {
    margin-block: var(--sp-4) var(--sp-8);
  }
  .context-request-summary {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 135px), 1fr));
    gap: var(--sp-8);
    margin-bottom: var(--sp-12);
  }
  .context-request-summary > div {
    padding: var(--sp-8);
    border: 1px solid var(--line);
    border-radius: var(--r-8);
    font-size: var(--fs-caption);
    line-height: var(--lh-caption);
  }
  .context-request-summary dt,
  .context-request-summary .context-net-change {
    color: var(--muted);
    font-weight: 400;
  }
  .context-request-summary dd {
    color: var(--ink);
    font-weight: 600;
  }
  .context-tool-result,
  .context-tool-result-link {
    border-color: var(--line);
    grid-template-columns: minmax(0, 1fr);
    overflow-wrap: anywhere;
  }
  .context-tool-result-link bdi {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .context-tool-result span,
  .context-tool-result-link span {
    color: var(--muted);
  }
}
@media (hover: none) {
  .context-insights .context-history .ui-chart-tip { display: none; }
}
`
