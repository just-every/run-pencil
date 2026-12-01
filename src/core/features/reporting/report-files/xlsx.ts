import type { SharedCohort, SharedReport } from '../savedModel'
import { xlsxRow } from '../xlsxExport'
import { centralDirectory, fixedEntry, type ZipEntry } from '../zip'
import { figures } from './figures'

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const related = (content: string) => `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${content}</Relationships>`
const rel = (id: number, type: string, target: string) => `<Relationship Id="rId${id}" Type="${relationships}/${type}" Target="${target}"/>`
const styles = `${declaration}<styleSheet xmlns="${main}">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1"/></xf>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

type Cell = string | number | undefined
function rowHeight(text: string, width: number) {
  const lines = text.split(/\r\n?|\n/).reduce((total, line) => {
    const units = [...line].reduce((length, character) => length + (/[^\u0000-\u024f]/u.test(character) ? 2 : 1), 0)
    return total + Math.max(1, Math.ceil(units / width))
  }, 0)
  return Math.min(409, Math.max(16, 15 * lines))
}

function sheet(report: SharedReport, cohort: SharedCohort) {
  let row = 0
  const rows: string[] = [], bars: string[] = [], merged: string[] = []
  const add = (values: Cell[], emphasis = false) => {
    const wide = values.length === 1
    rows.push(xlsxRow(values, ++row, [emphasis ? 2 : 1, 0, 0, 0, 3], rowHeight(String(values[0] ?? ''), wide ? 124 : 66)))
    if (wide) merged.push(`A${row}:E${row}`)
  }
  add([report.name], true)
  add([cohort.name], true)
  add(['Responses', cohort.responseCount])
  add([`Evidence cutoff · ${report.cutoff}`])
  add(['Disclosure threshold', report.threshold])
  for (const [index, filter] of cohort.filters.entries()) add([index ? filter : `Filters · ${filter}`])
  add(['Figure', 'Count', 'Denominator / row', 'Column denominator', 'Share of answers'], true)
  const headerRows = row
  for (const figure of figures(report, cohort)) {
    const [count, denominator, columnDenominator] = figure.values ?? []
    add(figure.values ? [figure.label, count, denominator, columnDenominator, figure.bar] : [figure.label], figure.heading)
    if (figure.bar !== undefined) bars.push(`E${row}`)
  }
  add([report.protectionNotice])
  const dataBars = bars.length ? `<conditionalFormatting sqref="${bars.join(' ')}"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FF267054"/></dataBar></cfRule></conditionalFormatting>` : ''
  const mergeCells = `<mergeCells count="${merged.length}">${merged.map(reference => `<mergeCell ref="${reference}"/>`).join('')}</mergeCells>`
  return {
    headerRows,
    xml: `${declaration}<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="84" customWidth="1"/><col min="2" max="2" width="12" customWidth="1"/><col min="3" max="4" width="22" customWidth="1"/><col min="5" max="5" width="27" customWidth="1"/></cols><sheetData>${rows.join('')}</sheetData>${mergeCells}${dataBars}<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`,
  }
}

export function reportXlsx(report: SharedReport) {
  const worksheets = report.cohorts.map((cohort, index) => ({ ...sheet(report, cohort), id: index + 1, name: `Cohort ${index + 1}`, path: `worksheets/sheet${index + 1}.xml` }))
  const contentType = (path: string, type: string) => `<Override PartName="/xl/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`
  const parts: Array<[string, string]> = [
    ['[Content_Types].xml', `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${contentType('workbook.xml', 'sheet.main')}${contentType('styles.xml', 'styles')}${worksheets.map(item => contentType(item.path, 'worksheet')).join('')}</Types>`],
    ['_rels/.rels', related(rel(1, 'officeDocument', 'xl/workbook.xml'))],
    ['xl/workbook.xml', `${declaration}<workbook xmlns="${main}" xmlns:r="${relationships}"><bookViews><workbookView/></bookViews><sheets>${worksheets.map(item => `<sheet name="${item.name}" sheetId="${item.id}" r:id="rId${item.id}"/>`).join('')}</sheets><definedNames>${worksheets.map(item => `<definedName name="_xlnm.Print_Titles" localSheetId="${item.id - 1}">'${item.name}'!$1:$${item.headerRows}</definedName>`).join('')}</definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels', related(worksheets.map(item => rel(item.id, 'worksheet', item.path)).join('') + rel(worksheets.length + 1, 'styles', 'styles.xml'))],
    ['xl/styles.xml', styles],
    ...worksheets.map((item): [string, string] => [`xl/${item.path}`, item.xml]),
  ]
  const entries: ZipEntry[] = []
  const bytes: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  for (const [path, xml] of parts) {
    const part = fixedEntry(path, xml, offset)
    entries.push(part.entry)
    for (const chunk of part.bytes) {
      bytes.push(chunk)
      offset += chunk.byteLength
    }
  }
  return new Blob([...bytes, ...centralDirectory(entries, offset)])
}
