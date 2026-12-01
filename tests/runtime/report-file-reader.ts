import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import { JSDOM } from 'jsdom'
import readXlsxFile from 'read-excel-file/node'

const require = createRequire(import.meta.url)
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const xml = (bytes: Uint8Array) => new JSDOM(strFromU8(bytes), { contentType: 'text/xml' }).window.document

export async function readReportPdf(bytes: Buffer) {
  const { getDocument, GlobalWorkerOptions, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href
  const standardFontDataUrl = join(dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts/')
  const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl, useSystemFonts: false })
  try {
    const document = await task.promise
    const pages = []
    let titleRendered = false
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index)
      const content = await page.getTextContent()
      const operators = await page.getOperatorList()
      if (index === 1) {
        const title = content.items.find(item => 'str' in item && item.str.trim())
        if (title && 'str' in title) {
          const viewport = page.getViewport({ scale: 1 })
          const surface = document.canvasFactory.create(viewport.width, viewport.height)
          try {
            await page.render({ canvas: surface.canvas, canvasContext: surface.context, viewport }).promise
            const [left, baseline] = viewport.convertToViewportPoint(title.transform[4], title.transform[5])
            const right = left + title.width
            const width = Math.ceil(title.height * 3)
            const pixels = surface.context.getImageData(Math.floor(right - width), Math.floor(baseline - title.height), width, Math.ceil(title.height))
            titleRendered = pixels.data.some((value: number, index: number) => index % 4 < 3 && value < 180)
          } finally {
            document.canvasFactory.destroy(surface)
          }
        }
      }
      pages.push({
        text: content.items.map(item => 'str' in item ? item.str : '').join(' '),
        shapes: operators.fnArray.filter(code => code === OPS.constructPath).length,
      })
    }
    return { pages, titleRendered }
  } finally {
    await task.destroy()
  }
}

export function readReportPptx(bytes: Buffer) {
  const archive = unzipSync(bytes)
  const slides = Object.keys(archive).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
  const presentation = xml(archive['ppt/presentation.xml'])
  const slideCount = presentation.getElementsByTagNameNS('http://schemas.openxmlformats.org/presentationml/2006/main', 'sldId').length
  if (!slideCount || slideCount !== slides.length) throw new Error('Slide index does not match the deck.')
  return {
    pages: slides.map(path => {
      const document = xml(archive[path])
      return {
        text: Array.from(document.getElementsByTagNameNS(drawing, 't'), item => item.textContent).join(' '),
        shapes: Array.from(document.getElementsByTagNameNS(drawing, 'prstGeom')).filter(item => item.getAttribute('prst') === 'rect' && !item.parentElement?.parentElement?.getElementsByTagNameNS(drawing, 't').length).length,
      }
    }),
  }
}

export async function readReportXlsx(bytes: Buffer) {
  const archive = unzipSync(bytes)
  return {
    sheets: (await readXlsxFile(bytes)).map((sheet, index) => {
      const document = xml(archive[`xl/worksheets/sheet${index + 1}.xml`])
      return { rows: sheet.data, charts: document.getElementsByTagNameNS(spreadsheet, 'dataBar').length }
    }),
    printTitles: Array.from(xml(archive['xl/workbook.xml']).getElementsByTagNameNS(spreadsheet, 'definedName'))
      .filter(node => node.getAttribute('name') === '_xlnm.Print_Titles').map(node => node.textContent),
  }
}
