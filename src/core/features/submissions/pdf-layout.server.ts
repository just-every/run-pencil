import { PDFDocument, rgb } from 'pdf-lib'
import type { LedgerResponse } from '../reporting'
import { ValidationError } from '../../shared/errors'
import { embedPdfFont, pdfText, wrapPdfText } from './pdf-text.server'

const answerToken = /\{\{([^{}]*)\}\}/g

function recall(text: string, row: LedgerResponse, layout = false): string {
  const values = new Map(row.answers.map(answer => [answer.stepId, answer.displayValue]))
  const questions = new Set([...values.keys(), ...row.omittedQuestions.map(question => question.stepId)])
  if (layout && text.replace(answerToken, '').match(/\{\{|\}\}/)) {
    throw new ValidationError('Close each answer placeholder in the PDF layout.')
  }
  // A single pass keeps any placeholder typed into an answer as literal text.
  return text.replace(answerToken, (token, id: string) => {
    const key = id.trim()
    if (layout && !questions.has(key)) throw new ValidationError('The PDF layout references a question outside this submission’s revision.')
    return questions.has(key) ? values.get(key) ?? '' : token
  })
}

export async function renderSubmissionPdf(title: string, row: LedgerResponse, layout?: string) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(layout === undefined ? title : 'Submission')
  const font = await embedPdfFont(pdf)
  const margin = 48, width = 595.28, height = 841.89
  let page = pdf.addPage([width, height])
  let y = height - margin

  function lineBlock(text: string, size: number, gap: number, muted = false) {
    const leading = size * 1.45
    for (const line of wrapPdfText(pdfText(text, font), font, size, width - margin * 2)) {
      if (y - leading < margin) {
        page = pdf.addPage([width, height])
        y = height - margin
      }
      y -= leading
      if (line) page.drawText(line, { x: margin, y, font, size, color: muted ? rgb(0.3, 0.35, 0.4) : rgb(0.1, 0.12, 0.15) })
    }
    y -= gap
  }

  if (layout !== undefined) {
    lineBlock(recall(layout, row, true), 11, 0)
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
      lineBlock(recall(question.label, row), 10, 1, true)
      lineBlock(question.text, 11, 10)
    }
  }
  return pdf.save()
}
