// Builds the printable HTML report. Pure string work with no ArcGIS Maps SDK imports, so it can be unit tested.
import { DEFAULT_REPORT_CARD_COLUMNS, REPORT_CARD_COLUMNS, REPORT_VIEWS, type ReportView } from '../config'
import { type FeatureAttribute, type FeatureResult, type LayerResult, countTotal, escapeHtml, layerCountText, layerRows } from './utils'

/** Tables with more fields than this get a wide sheet, printed landscape. */
const WIDE_FIELDS = 7
/** Layers with more fields than this start as cards when the view is automatic. */
const MAX_TABLE_FIELDS = 14

export interface ReportStrings {
  /** Browser tab title and the small heading above the main title. */
  reportTitle: string
  print: string
  mapAlt: string
  featuresFound: string
  layersWithResults: string
  layersSearched: string
  layersWithErrors: string
  noFeaturesIn: string
  errorsIn: string
  limitNote: (shown: number, total: string) => string
  view: string
  viewAuto: string
  viewTable: string
  viewCards: string
  cardColumns: string
  viewFor: (layer: string) => string
  tooWide: (count: number) => string
}

export interface ReportArea {
  name: string
  attributes: FeatureAttribute[]
}

export interface ReportData {
  /** Main title: the area name, or the coordinates of a point search. */
  title: string
  subtitle: string
  /** Lines at the top right, e.g. profile, date and user. */
  meta: string[]
  /** PNG data URL of the map, if a screenshot could be taken. */
  mapImage?: string
  mapCaption?: string
  /** The area polygon(s), shown as heading: value pairs in two columns. */
  areas: ReportArea[]
  layers: LayerResult[]
  /** Accent colour from the app theme. */
  accent: string
  footer: string
  /** The view and card columns the report starts with, until the reader picks their own. */
  view?: ReportView
  cardColumns?: number
  /** Local storage key that remembers the reader's view and card columns. */
  storageKey?: string
  /** Page language, e.g. "en". */
  lang?: string
  strings: ReportStrings
}


// Only hex, rgb() and hsl() colours reach the page's CSS.
const safeColor = (color: string) => /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%]+\))$/i.test(color?.trim() ?? '') ? color.trim() : '#5b129f'

const renderArea = (area: ReportArea, showName: boolean) => `
  <section class="area">
    ${showName ? `<h3>${escapeHtml(area.name)}</h3>` : ''}
    <dl class="pairs">
      ${area.attributes.map(attr => `<div class="pair"><dt>${escapeHtml(attr.label)}:</dt><dd>${escapeHtml(attr.value)}</dd></div>`).join('')}
    </dl>
  </section>`

/** Field names like POPULATION_2020 may wrap after their underscores. */
const breakable = (label: string) => escapeHtml(label).replace(/_+/g, '$&<wbr>')

/** Numbers, dates and codes stay on one line; long unbroken text (e.g. a link) may break anywhere. */
const cellClass = (value: string) => {
  if (value.length <= 24 && /\d/.test(value) && /^[-+$€£(]*[\d.,:/%)-]+$/.test(value)) return ' class="num"'
  return /\S{25}/.test(value) ? ' class="long"' : ''
}

const renderTable = (header: string[], rows: string[][]) => `
    <div class="table">
      <table><thead><tr>${header.map(label => `<th>${breakable(label)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(row => `<tr>${row.map(value => `<td${cellClass(value)}>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>
    </div>`

/** One feature as a block of heading: value pairs. The attribute that repeats the block's title is left out. */
const renderCard = (feature: FeatureResult) => {
  const titleIndex = feature.attributes.findIndex(attr => attr.value === feature.description)
  const pairs = feature.attributes.filter((_, index) => index !== titleIndex)
  return `
      <article class="card">
        <h3>${escapeHtml(feature.description)}</h3>
        ${pairs.length ? `<dl>${pairs.map(attr => `<div><dt>${breakable(attr.label)}:</dt> <dd>${escapeHtml(attr.value)}</dd></div>`).join('')}</dl>` : ''}
      </article>`
}

const button = (data: string, value: string | number, label: string | number, pressed: boolean) =>
  `<button type="button" data-${data}="${value}" aria-pressed="${pressed}">${escapeHtml(label)}</button>`

const renderLayer = (layer: LayerResult, strings: ReportStrings, view: ReportView) => {
  const { header, rows, hasAttributes } = layerRows(layer)
  const auto = header.length > MAX_TABLE_FIELDS ? 'cards' : 'table'
  // With no attributes there is only a name per feature, so cards have nothing to add.
  const shown = !hasAttributes ? 'table' : view === 'auto' ? auto : view
  const note = layer.exceeded
    ? `<p class="note">${escapeHtml(strings.limitNote(layer.features.length, layer.total > layer.features.length ? layer.total.toLocaleString() : `${layer.features.length}+`))}</p>`
    : ''
  return `
  <section class="layer${header.length > WIDE_FIELDS ? ' is-wide' : ''}" data-shown="${shown}"${hasAttributes ? ` data-auto="${auto}"` : ''}>
    <div class="layer-head">
      <h2>${escapeHtml(layer.title)} <span class="count">· ${escapeHtml(layerCountText(layer))}</span></h2>
      ${hasAttributes
        ? `<div class="seg" role="group" aria-label="${escapeHtml(strings.viewFor(layer.title))}">${
          button('layer-view', 'table', strings.viewTable, shown === 'table')}${button('layer-view', 'cards', strings.viewCards, shown === 'cards')}</div>`
        : ''}
    </div>
    ${layer.parentTitle ? `<p class="parent">${escapeHtml(layer.parentTitle)}</p>` : ''}
    ${renderTable(header, rows)}
    ${header.length > MAX_TABLE_FIELDS ? `<p class="too-wide">${escapeHtml(strings.tooWide(header.length))}</p>` : ''}
    ${hasAttributes ? `<div class="cards">${layer.features.map(renderCard).join('')}</div>` : ''}
    ${note}
  </section>`
}

/**
 * Runs in the report page. The report's view applies to every layer; a layer's own switch then changes just that
 * layer. Layers start in the right view without it, so it only handles the switches and the remembered choice.
 */
const REPORT_SCRIPT = `
(function () {
  var page = document.querySelector('.page');
  var key = document.body.getAttribute('data-key');
  var all = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };
  var press = function (name, value, root) {
    all('button[data-' + name + ']', root).forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-' + name) === value));
    });
  };
  var show = function (layer, view) {
    layer.setAttribute('data-shown', view);
    press('layer-view', view, layer);
  };
  var setView = function (view) {
    page.setAttribute('data-view', view);
    press('view', view);
    all('.layer[data-auto]').forEach(function (layer) { show(layer, view === 'auto' ? layer.getAttribute('data-auto') : view); });
  };
  var setColumns = function (columns) {
    page.setAttribute('data-columns', columns);
    press('columns', columns);
  };
  var save = function () {
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify({ view: page.getAttribute('data-view'), columns: page.getAttribute('data-columns') }));
    } catch (e) { /* Not remembered. */ }
  };
  try {
    var saved = (key && JSON.parse(localStorage.getItem(key))) || {};
    if (document.querySelector('button[data-view="' + saved.view + '"]')) setView(saved.view);
    if (document.querySelector('button[data-columns="' + saved.columns + '"]')) setColumns(saved.columns);
  } catch (e) { /* Keep the app's defaults. */ }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-view')) { setView(b.getAttribute('data-view')); save(); }
    else if (b.hasAttribute('data-columns')) { setColumns(b.getAttribute('data-columns')); save(); }
    else if (b.hasAttribute('data-layer-view')) show(b.closest('.layer'), b.getAttribute('data-layer-view'));
    else if (b.hasAttribute('data-print')) window.print();
  });
})();`

export const buildReportHtml = (data: ReportData): string => {
  const { strings } = data
  const accent = safeColor(data.accent)
  const view = REPORT_VIEWS.includes(data.view) ? data.view : 'auto'
  const columns = REPORT_CARD_COLUMNS.includes(data.cardColumns) ? data.cardColumns : DEFAULT_REPORT_CARD_COLUMNS
  const viewLabels = { auto: strings.viewAuto, table: strings.viewTable, cards: strings.viewCards }
  const withFeatures = data.layers.filter(layer => layer.features.length > 0)
  const hasSwitches = withFeatures.some(layer => layer.features.some(feature => feature.attributes.length > 0))
  const empty = data.layers.filter(layer => !layer.features.length && !layer.error)
  const failed = data.layers.filter(layer => layer.error)
  const featureTotal = countTotal(data.layers)

  const stats = [
    [featureTotal.toLocaleString(), strings.featuresFound],
    [String(withFeatures.length), strings.layersWithResults],
    [String(data.layers.length), strings.layersSearched],
    ...(failed.length ? [[String(failed.length), strings.layersWithErrors]] : [])
  ]

  return `<!doctype html>
<html lang="${escapeHtml(data.lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`${strings.reportTitle} – ${data.title}`)}</title>
<style>
  :root { --accent: ${accent}; --ink: #1d1d1f; --muted: #5f5869; --line: #e3dfe8; --tint: color-mix(in srgb, var(--accent) 9%, #fff); }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f2f5; color: var(--ink); font: 13px/1.45 'Avenir Next', 'Segoe UI', system-ui, -apple-system, sans-serif; }
  .page { max-width: 860px; margin: 24px auto; padding: 40px 48px; background: #fff; box-shadow: 0 2px 16px rgba(0,0,0,.08); }
  .page:has(.is-wide[data-shown="table"]) { max-width: 1180px; }
  .toolbar { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 24px; padding: 8px 16px; background: #fff; border-bottom: 1px solid var(--line); }
  .control { display: flex; align-items: center; gap: 8px; }
  .toolbar:not(:has(~ .page [data-shown="cards"])) .columns { visibility: hidden; }
  .seg { display: inline-flex; border: 1px solid var(--line); border-radius: 3px; overflow: hidden; }
  .seg button { font: inherit; min-height: 32px; min-width: 36px; padding: 0 12px; border: 0; background: #fff; color: var(--muted); cursor: pointer; }
  .seg button + button { border-left: 1px solid var(--line); }
  .seg button[aria-pressed="true"] { background: var(--tint); color: var(--accent); font-weight: 600; }
  .seg button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .toolbar .print { font: inherit; font-weight: 600; padding: 8px 18px; border: 0; border-radius: 3px; background: var(--accent); color: #fff; cursor: pointer; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; padding-bottom: 14px; border-bottom: 2px solid var(--accent); }
  .eyebrow { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); }
  h1 { margin: 4px 0; font-size: 26px; line-height: 1.2; }
  .subtitle { margin: 0; color: var(--muted); }
  .meta { margin: 0; text-align: right; color: var(--muted); white-space: nowrap; }
  figure { margin: 20px 0 0; }
  figure img { display: block; width: 100%; height: auto; border: 1px solid var(--line); }
  figcaption { margin-top: 6px; font-size: 11px; color: var(--muted); }
  .area { margin-top: 20px; padding: 14px 18px; background: var(--tint); border-radius: 4px; break-inside: avoid; }
  .area h3 { margin: 0 0 8px; font-size: 14px; }
  .pairs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 28px; margin: 0; }
  .pair { display: flex; gap: 6px; min-width: 0; }
  .pair dt { flex: 0 0 auto; font-weight: 600; }
  .pair dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .stats { display: grid; grid-template-columns: repeat(${stats.length}, minmax(0, 1fr)); gap: 12px; margin-top: 20px; }
  .stat { padding: 10px 14px; border: 1px solid var(--line); border-radius: 4px; }
  .stat b { display: block; font-size: 20px; }
  .stat span { color: var(--muted); }
  .layer { margin-top: 24px; }
  .layer-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 16px; break-after: avoid; }
  .layer[data-shown="table"] .cards, .layer[data-shown="cards"] .table, .layer[data-shown="cards"] .too-wide { display: none; }
  .table { overflow-x: auto; }
  .is-wide table { font-size: 12px; }
  .too-wide { margin: 6px 0 0; font-size: 12px; color: #9b2c1c; }
  .cards { display: grid; gap: 10px; margin-top: 8px; }
  .card { border: 1px solid var(--line); border-radius: 4px; overflow: hidden; break-inside: avoid; }
  .card h3 { margin: 0; padding: 6px 12px; font-size: 13px; background: var(--tint); overflow-wrap: anywhere; }
  .card dl { display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); gap: 4px 20px; margin: 0; padding: 8px 12px; }
  .card dl > div { min-width: 0; overflow-wrap: anywhere; }
  .card dt, .card dd { display: inline; margin: 0; }
  .card dt { font-weight: 600; }
  .page { --columns: 3; }
  .page[data-columns="2"] { --columns: 2; }
  .page[data-columns="4"] { --columns: 4; }
  .layer h2 { margin: 0; font-size: 15px; }
  .layer .count { font-weight: 400; color: var(--muted); }
  .parent { margin: 0; font-size: 11px; color: var(--muted); }
  table { width: 100%; margin-top: 8px; border-collapse: collapse; }
  thead { display: table-header-group; }
  th { text-align: left; vertical-align: bottom; line-height: 1.25; padding: 6px 10px; background: var(--tint); font-weight: 600; }
  td { padding: 6px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  td.num { white-space: nowrap; }
  td.long { min-width: 12em; overflow-wrap: anywhere; }
  tr { break-inside: avoid; }
  .note { margin: 6px 0 0; font-size: 11px; color: var(--muted); }
  .others { margin-top: 20px; color: var(--muted); }
  .others p { margin: 4px 0 0; }
  footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid var(--line); font-size: 11px; color: var(--muted); }
  @page { margin: 14mm; }
  @page wide { size: landscape; margin: 14mm; }
  @media print {
    body { background: #fff; }
    .toolbar, .seg, .too-wide { display: none; }
    .page, .page:has(.is-wide[data-shown="table"]) { margin: 0; padding: 0; max-width: none; box-shadow: none; }
    .is-wide[data-shown="table"] { page: wide; }
    .is-wide table { font-size: 10px; }
    .is-wide th, .is-wide td { padding: 4px 6px; }
    .table { overflow: visible; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
  @media (max-width: 640px) {
    .page { margin: 0; padding: 20px 16px; }
    header { flex-direction: column; align-items: flex-start; }
    .meta { text-align: left; }
    .pairs, .stats { grid-template-columns: minmax(0, 1fr); }
    .page[data-columns] { --columns: 2; }
  }
  @media (max-width: 440px) {
    .page[data-columns] { --columns: 1; }
  }
</style>
</head>
<body data-key="${escapeHtml(data.storageKey ?? '')}">
<div class="toolbar">
  ${hasSwitches
    ? `<div class="control"><span id="view-label">${escapeHtml(strings.view)}</span><div class="seg" role="group" aria-labelledby="view-label">${
      REPORT_VIEWS.map(value => button('view', value, viewLabels[value], value === view)).join('')}</div></div>
  <div class="control columns"><span id="columns-label">${escapeHtml(strings.cardColumns)}</span><div class="seg" role="group" aria-labelledby="columns-label">${
      REPORT_CARD_COLUMNS.map(value => button('columns', value, value, value === columns)).join('')}</div></div>`
    : ''}
  <button type="button" class="print" data-print>${escapeHtml(strings.print)}</button>
</div>
<main class="page" data-view="${view}" data-columns="${columns}">
  <header>
    <div>
      <p class="eyebrow">${escapeHtml(strings.reportTitle)}</p>
      <h1>${escapeHtml(data.title)}</h1>
      ${data.subtitle ? `<p class="subtitle">${escapeHtml(data.subtitle)}</p>` : ''}
    </div>
    <p class="meta">${data.meta.filter(Boolean).map(escapeHtml).join('<br>')}</p>
  </header>
  ${data.mapImage?.startsWith('data:image/') ? `
  <figure>
    <img src="${escapeHtml(data.mapImage)}" alt="${escapeHtml(strings.mapAlt)}">
    ${data.mapCaption ? `<figcaption>${escapeHtml(data.mapCaption)}</figcaption>` : ''}
  </figure>` : ''}
  ${data.areas.map(area => renderArea(area, data.areas.length > 1)).join('')}
  <div class="stats">${stats.map(([value, label]) => `<div class="stat"><b>${escapeHtml(value)}</b><span>${escapeHtml(label)}</span></div>`).join('')}</div>
  ${withFeatures.map(layer => renderLayer(layer, strings, view)).join('')}
  ${empty.length || failed.length ? `
  <div class="others">
    ${empty.length ? `<p>${escapeHtml(strings.noFeaturesIn)} ${escapeHtml(empty.map(l => l.title).join(', '))}</p>` : ''}
    ${failed.length ? `<p>${escapeHtml(strings.errorsIn)} ${escapeHtml(failed.map(l => l.title).join(', '))}</p>` : ''}
  </div>` : ''}
  <footer>${escapeHtml(data.footer)}</footer>
</main>
<script>${REPORT_SCRIPT}</script>
</body>
</html>`
}
