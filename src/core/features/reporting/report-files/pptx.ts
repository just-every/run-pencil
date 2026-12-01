import PptxGenJS from 'pptxgenjs'
import type { SharedReport } from '../savedModel'
import { reportPages } from './pages'

const pageSize = { width: 960, height: 540, margin: 40, text: 15 }
const inches = (points: number) => points / 72
const ink = '192B26'
const green = '267054'
const track = 'E3EBE3'
// Allow one em for full-width glyphs and extra space for wide Latin letters.
const measure = (text: string, size: number) =>
  [...text].reduce((sum, char) => sum + (/\p{Mark}/u.test(char) ? 0 : /[^\u0000-\u024f]/u.test(char) ? 1.1 : /[WMwm@%]/.test(char) ? 0.96 : 0.68), 0) * size

export async function reportPptx(report: SharedReport) {
  const deck = new PptxGenJS()
  deck.layout = 'LAYOUT_WIDE'
  deck.title = report.name
  const { margin, width } = pageSize
  const innerWidth = width - 2 * margin
  let pageNumber = 0
  for (const lines of reportPages(report, pageSize, measure)) {
    const slide = deck.addSlide()
    slide.background = { color: 'FFFFFF' }
    for (const { text, top, size, emphasis, bar } of lines) {
      slide.addText(text.replace(/[\p{Cc}\p{Cs}]/gu, ' '), {
        x: inches(margin), y: inches(top), w: inches(innerWidth), h: inches(size * 1.25),
        fontFace: 'Arial', fontSize: size, bold: emphasis, color: ink, margin: 0, valign: 'middle', wrap: false,
      })
      if (bar !== undefined) {
        const options = { x: inches(margin), y: inches(top + size * 1.33), h: inches(5), line: { transparency: 100 } }
        const barWidth = inches(innerWidth * 0.65)
        slide.addShape(deck.ShapeType.rect, { ...options, w: barWidth, fill: { color: track } })
        if (bar > 0) slide.addShape(deck.ShapeType.rect, { ...options, w: barWidth * bar, fill: { color: green } })
      }
    }
    slide.addText(String(++pageNumber), { x: inches(width - margin - 20), y: 7.03, w: 0.28, h: 0.2, fontSize: 10, color: green, margin: 0, align: 'right' })
  }
  return new Uint8Array(await deck.write({ outputType: 'arraybuffer', compression: true }) as ArrayBuffer)
}
