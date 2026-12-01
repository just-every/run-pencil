import { PDFDocument, PDFHexString, PDFName, PDFOperator, PDFOperatorNames, StandardFonts, endMarkedContent, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { signatureHeight, signatureWidth } from '../../shared/signatures'
import type { SignatureEvidence } from '../responses/server'

type SignedSubmission = {
  title: string
  responseId: string
  revisionId: string
  revisionNumber: number
  version: number
  answers: { label: string; display: string }[]
  signatures: { label: string; evidence: SignatureEvidence }[]
}

const margin = 52
const width = 612 - 2 * margin
const ink = rgb(0.1, 0.15, 0.22)
const soft = rgb(0.84, 0.86, 0.9)

function fontText(font: PDFFont) {
  const supported = new Set(font.getCharacterSet())
  return (value: string) => [...value].map(char => {
    const code = char.codePointAt(0)!
    return supported.has(code) ? char : char === '\t' ? '    ' : `[U+${code.toString(16).toUpperCase()}]`
  }).join('')
}

export async function renderSignedSubmission(input: SignedSubmission) {
  const pdf = await PDFDocument.create()
  pdf.setTitle('Pencil signed submission')
  pdf.setCreator('Pencil')
  const body = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const typed = await pdf.embedFont(StandardFonts.HelveticaOblique)
  const visual = new Map([body, bold, typed].map(font => [font, fontText(font)]))
  let page: PDFPage, y = 701, runningTitle = ''
  function newPage(title: string) {
    runningTitle = title
    page = pdf.addPage([612, 792])
    page.drawText(title, { x: margin, y: 742, font: bold, size: 18, color: ink })
    page.drawText(`Pencil   |   ${pdf.getPageCount()}`, { x: margin, y: 28, font: body, size: 9, color: ink })
    y = 701
  }
  function room(height: number) {
    if (y - height < margin) newPage(runningTitle)
  }
  function text(value: string, font = body, size = 11) {
    const display = visual.get(font)!
    const lineHeight = size + 6
    function draw(raw: string) {
      room(lineHeight)
      const printable = display(raw)
      // Preserve the original text for PDF readers even when the standard font
      // needs code-point notation to display an unsupported character.
      if (printable !== raw) page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of('Span'), pdf.context.obj({ ActualText: PDFHexString.fromText(raw) }).toString(),
      ]))
      if (printable) page.drawText(printable, { x: margin, y, font, size, color: ink })
      if (printable !== raw) page.pushOperators(endMarkedContent())
      y -= lineHeight
    }
    for (const paragraph of value.replace(/\r\n?/g, '\n').split('\n')) {
      let line = '', lineWidth = 0
      for (const char of paragraph) {
        const addition = font.widthOfTextAtSize(display(char), size)
        if (lineWidth + addition > width) {
          // Break on the last word boundary when possible.
          const split = line.lastIndexOf(' ')
          draw(split > 0 ? line.slice(0, split) : line)
          line = split > 0 ? line.slice(split + 1) : ''
          lineWidth = font.widthOfTextAtSize(display(line), size)
        }
        line += char
        lineWidth += addition
      }
      draw(line)
    }
  }
  function metadata() {
    text(`Submission ${input.responseId}`)
    text(`Published revision ${input.revisionNumber} (${input.revisionId})`)
    text(`Answer version ${input.version}`)
    y -= 12
  }

  newPage('Signed submission')
  text(input.title, bold, 15)
  metadata()
  for (const answer of input.answers) {
    room(45)
    text(answer.label, bold)
    text(answer.display)
    y -= 10
  }
  for (const { label, evidence } of input.signatures) {
    newPage('Signature audit')
    metadata()
    text(label, bold)
    text(`Signer name: ${evidence.name}`)
    text(`Signer email: ${evidence.email}`)
    text(`Signed at (UTC): ${evidence.signedAt}`)
    text(`Signature method: ${evidence.method === 'drawn' ? 'Drawn' : 'Typed'}`)
    text('SHA-256 of signed answers:', bold)
    text(evidence.answersHash)
    y -= 10
    text('Electronic signature consent accepted', bold)
    text(evidence.statement)
    y -= 12
    if (evidence.method === 'typed') {
      text(evidence.name, typed, 23)
    } else {
      const scale = Math.min(width / signatureWidth, 0.65)
      const height = signatureHeight * scale
      room(height + 12)
      page!.drawRectangle({ x: margin, y: y - height, width: signatureWidth * scale, height, borderWidth: 1, borderColor: soft })
      const path = evidence.strokes.map(stroke => stroke.map(([x, y], index) => `${index ? 'L' : 'M'} ${x} ${y}`).join(' ')).join(' ')
      page!.drawSvgPath(path, { x: margin, y, scale, borderColor: ink, borderWidth: 3 })
      y -= height
    }
  }
  return pdf.save()
}
