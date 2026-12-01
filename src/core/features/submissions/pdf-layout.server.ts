import { PDFDocument, rgb } from 'pdf-lib'
import type { LedgerResponse } from '../reporting'
import { ValidationError } from '../../shared/errors'
import { embedPdfFont, pdfText, wrapPdfText } from './pdf-text.server'
import { pdfLimits } from './pdf-input'

const answerToken = /\{\{([^{}]*)\}\}/g
const layoutTooLong = () => new ValidationError('The custom PDF is too long. Shorten the layout or remove repeated answers.')

function recall(text: string, answers: Map<string, string>, layout = false): string {
  const literal = layout ? text.replace(answerToken, '') : ''
  if (/\{\{|\}\}/.test(literal)) {
    throw new ValidationError('Close each answer placeholder in the PDF layout.')
  }
  let expandedLength = literal.length
  // A single pass keeps any placeholder typed into an answer as literal text.
  return text.replace(answerToken, (token, id: string) => {
    const answer = answers.get(id.trim())
    if (layout && answer === undefined) throw new ValidationError('The PDF layout references a question outside this submission’s revision.')
    if (answer === undefined) return token
    expandedLength += answer.length
    if (layout && expandedLength > pdfLimits.expandedLayout) throw layoutTooLong()
    return answer
  })
}

export async function renderSubmissionPdf(title: string, row: LedgerResponse, layout?: string) {
  const answers = new Map<string, string>(row.omittedQuestions.map(question => [question.stepId, '']))
  for (const answer of row.answers) answers.set(answer.stepId, answer.displayValue)
  const customText = layout === undefined ? undefined : recall(layout, answers, true)
  const pdf = await PDFDocument.create()
  pdf.setTitle(layout === undefined ? title : 'Submission')
  const font = await embedPdfFont(pdf)
  const margin = 48, width = 595.28, height = 841.89
  let page = pdf.addPage([width, height])
  let pageCount = 1
  let y = height - margin

  function lineBlock(text: string, size: number, gap: number, muted = false) {
    const leading = size * 1.45
    for (const line of wrapPdfText(pdfText(text, font), font, size, width - margin * 2)) {
      if (y - leading < margin) {
        if (customText !== undefined && pageCount >= pdfLimits.layoutPages) throw layoutTooLong()
        page = pdf.addPage([width, height])
        pageCount++
        y = height - margin
      }
      y -= leading
      if (line) page.drawText(line, { x: margin, y, font, size, color: muted ? rgb(0.3, 0.35, 0.4) : rgb(0.1, 0.12, 0.15) })
    }
    y -= gap
  }

  if (customText !== undefined) {
    lineBlock(customText, 11, 0)
  } else {
    lineBlock(title, 19, 6)
    lineBlock(`Submission · Revision ${row.revisionNumber} · ${row.completedAt.slice(0, 10)} UTC`, 10, 16, true)
    const questions = [
      ...row.answers.map(answer => ({ ...answer, text: answer.displayValue || 'Empty answer' })),
      ...row.omittedQuestions.map(question => ({ ...question, text: 'Not answered' })),
    ].sort((a, b) => a.position - b.position)
    for (const question of questions) {
      if (y < margin + 46) {
        page = pdf.addPage([width, height])
        y = height - margin
      }
      lineBlock(recall(question.label, answers), 10, 1, true)
      lineBlock(question.text, 11, 10)
    }
  }
  return pdf.save()
}
