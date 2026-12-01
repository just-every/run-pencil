import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import type { SharedReport } from '../savedModel'
import { reportPages } from './pages'

const pageSize = { width: 612, height: 792, margin: 44, text: 11 }
const ink = rgb(0.10, 0.17, 0.15)
const green = rgb(0.15, 0.44, 0.33)
const track = rgb(0.89, 0.92, 0.89)

export async function reportPdf(report: SharedReport, readUnicodeFont: () => Promise<ArrayBuffer>) {
  const document = await PDFDocument.create()
  document.setTitle(report.name)
  const regular = await document.embedFont(StandardFonts.Helvetica)
  const bold = await document.embedFont(StandardFonts.HelveticaBold)
  const standard = new Set(regular.getCharacterSet())
  const clean = (value: string) => value.replace(/[\p{Cc}\p{Cs}]/gu, ' ')
  const source = JSON.stringify(report)
  let unicode: typeof regular | undefined
  let supported: Set<number> | undefined
  let protectionNotice = report.protectionNotice
  if ([...clean(source)].some(char => !standard.has(char.codePointAt(0)!))) {
    const [{ default: fontkit }, font] = await Promise.all([import('@pdf-lib/fontkit'), readUnicodeFont()])
    document.registerFontkit(fontkit)
    unicode = await document.embedFont(font, { subset: true })
    supported = new Set(unicode.getCharacterSet())
    if ([...clean(source)].some(char => !supported!.has(char.codePointAt(0)!) && !standard.has(char.codePointAt(0)!))) {
      protectionNotice += ' This PDF shows characters outside its embedded font as Unicode code points in brackets.'
    }
  }
  const styled = (value: string, emphasis: boolean) => {
    const text = clean(value)
    if (!unicode || [...text].every(char => standard.has(char.codePointAt(0)!))) return { text, font: emphasis ? bold : regular }
    return {
      text: [...text].map(char => supported!.has(char.codePointAt(0)!) ? char : `[U+${char.codePointAt(0)!.toString(16).toUpperCase()}]`).join(''),
      font: unicode,
    }
  }
  const measure = (value: string, size: number, emphasis: boolean) => {
    const { text, font } = styled(value, emphasis)
    return font.widthOfTextAtSize(text, size)
  }
  const { width, height, margin } = pageSize
  for (const lines of reportPages({ ...report, protectionNotice }, pageSize, measure)) {
    const page = document.addPage([width, height])
    for (const { text: value, top, size, emphasis, bar } of lines) {
      const { text, font } = styled(value, emphasis)
      page.drawText(text, { x: margin, y: height - top - size, size, font, color: ink })
      if (bar !== undefined) {
        const y = height - top - size * 1.64
        const barWidth = (width - 2 * margin) * 0.65
        page.drawRectangle({ x: margin, y, width: barWidth, height: 4, color: track })
        if (bar > 0) page.drawRectangle({ x: margin, y, width: barWidth * bar, height: 4, color: green })
      }
    }
    page.drawText(String(document.getPageCount()), { x: width - margin - 16, y: margin / 2, size: 9, font: regular, color: green })
  }
  return new Uint8Array(await document.save())
}
