import { buildReportHtml, type ReportData } from '../src/runtime/report'

const strings: ReportData['strings'] = {
  reportTitle: "What's Here report",
  print: 'Print or save as PDF',
  mapAlt: 'Map',
  featuresFound: 'features found',
  layersWithResults: 'layers with results',
  layersSearched: 'layers searched',
  layersWithErrors: 'layers with errors',
  noFeaturesIn: 'No features in:',
  errorsIn: 'Could not search:',
  limitNote: (shown, total) => `Showing ${shown} of ${total}.`,
  view: 'View',
  viewAuto: 'Automatic',
  viewTable: 'Table',
  viewCards: 'Cards',
  cardColumns: 'Card columns',
  viewFor: layer => `View for ${layer}`,
  tooWide: count => `${count} fields may not fit.`
}

const base = (patch: Partial<ReportData> = {}): ReportData => ({
  title: 'Pennington County, SD',
  subtitle: 'Area from USA Census Counties',
  meta: ['Profile: County Profile', ''],
  areas: [{ name: 'Pennington County', attributes: [{ label: 'County Name', value: 'Pennington' }, { label: 'State', value: 'South Dakota' }] }],
  layers: [
    { key: 'c', title: 'USA Major Cities', features: [{ id: '1', description: 'Rapid City', attributes: [{ label: 'Name', value: 'Rapid City' }], graphic: null }] },
    { key: 'w', title: 'Wildfires', features: [] },
    { key: 'e', title: 'Broken', features: [], error: true }
  ],
  accent: '#5b129f',
  footer: 'Layers searched: USA Major Cities, Wildfires, Broken',
  strings,
  ...patch
})

describe('whats-here report', () => {
  it('shows the area as heading: value pairs, without a name heading for a single area', () => {
    const html = buildReportHtml(base())
    expect(html).toContain('<div class="pair"><dt>County Name:</dt><dd>Pennington</dd></div>')
    expect(html).toContain('<dt>State:</dt><dd>South Dakota</dd>')
    expect(html).not.toContain('<h3>Pennington County</h3>')
  })

  it('names each area when several were merged', () => {
    const html = buildReportHtml(base({ areas: [{ name: 'A', attributes: [] }, { name: 'B', attributes: [] }] }))
    expect(html).toContain('<h3>A</h3>')
    expect(html).toContain('<h3>B</h3>')
  })

  it('tables layers with features and lists empty and failed layers', () => {
    const html = buildReportHtml(base())
    expect(html).toContain('<h2>USA Major Cities <span class="count">· 1</span></h2>')
    expect(html).toContain('<td>Rapid City</td>')
    expect(html).toContain('No features in: Wildfires')
    expect(html).toContain('Could not search: Broken')
    expect(html).toContain('<b>1</b><span>layers with errors</span>')
  })

  it('escapes text and only accepts a real colour as the accent', () => {
    const html = buildReportHtml(base({ title: '<script>x</script>', accent: 'red;}</style><script>' }))
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;')
    expect(html).not.toContain('<script>x')
    expect(html).toContain('--accent: #5b129f;')
  })

  describe('table and card views', () => {
    const layer = (count: number) => ({
      key: 'l',
      title: 'Layer',
      features: [{ id: '1', description: 'First', attributes: Array.from({ length: count }, (_, i) => ({ label: `FIELD_${i}`, value: i === 0 ? 'First' : `${i},000.5` })), graphic: null as any }]
    })
    const open = (patch: Partial<ReportData>) => {
      document.documentElement.innerHTML = ''
      const doc = new DOMParser().parseFromString(buildReportHtml(base(patch)), 'text/html')
      document.body.innerHTML = doc.body.innerHTML
      Array.from(doc.body.attributes).forEach(attr => { document.body.setAttribute(attr.name, attr.value) })
      // Run the page's own script, as the browser would.
      // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
      new Function(doc.querySelector('script').textContent)()
    }
    const shown = () => Array.from(document.querySelectorAll('.layer')).map(el => el.getAttribute('data-shown'))
    const click = (selector: string) => { document.querySelector<HTMLElement>(selector).click() }
    beforeEach(() => { window.localStorage.clear() })

    it('starts as tables, with cards for layers with too many fields', () => {
      open({ layers: [layer(5), layer(14), layer(15)] })
      expect(shown()).toEqual(['table', 'table', 'cards'])
      expect(Array.from(document.querySelectorAll('.layer')).map(el => el.classList.contains('is-wide'))).toEqual([false, true, true])
    })

    it('switches one layer, or all of them', () => {
      open({ layers: [layer(5), layer(5)] })
      click('[data-layer-view="cards"]')
      expect(shown()).toEqual(['cards', 'table'])
      click('button[data-view="cards"]')
      expect(shown()).toEqual(['cards', 'cards'])
      click('button[data-view="auto"]')
      expect(shown()).toEqual(['table', 'table'])
    })

    it("uses the app's defaults, then the reader's remembered choice", () => {
      const patch: Partial<ReportData> = { layers: [layer(5)], view: 'cards', cardColumns: 2, storageKey: 'k' }
      open(patch)
      expect(shown()).toEqual(['cards'])
      expect(document.querySelector('.page').getAttribute('data-columns')).toBe('2')
      click('button[data-view="table"]')
      click('button[data-columns="4"]')
      open(patch)
      expect(shown()).toEqual(['table'])
      expect(document.querySelector('.page').getAttribute('data-columns')).toBe('4')
    })

    it('wraps headings at underscores, keeps numbers whole and does not repeat a card title', () => {
      const html = buildReportHtml(base({ layers: [layer(3)] }))
      expect(html).toContain('<th>FIELD_<wbr>1</th>')
      expect(html).toContain('<td class="num">1,000.5</td>')
      expect(html).toContain('<h3>First</h3>')
      expect(html).not.toContain('<dt>FIELD_<wbr>0:</dt>')
    })
  })

  it('includes the map only as an image data URL', () => {
    expect(buildReportHtml(base({ mapImage: 'data:image/png;base64,AAA' }))).toContain('<img src="data:image/png;base64,AAA"')
    expect(buildReportHtml(base({ mapImage: 'javascript:alert(1)' }))).not.toContain('<img')
  })
})
