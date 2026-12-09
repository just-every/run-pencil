import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { Buffer } from 'node:buffer'
import { ValidationError } from '../../shared/errors'
import { exportInventory } from './exportInventory'
import type { LedgerFilter, LedgerResponse } from './repository'
import type { ResponseSelection } from './scope'

/**
 * Readable answer columns for CSV and XLSX (LEDG-004): one per question, headed by its prompt and holding the answer
 * as Results and the inbox show it, after the lossless columns. Questions keep their stable step ID and type, so two
 * questions with the same prompt stay two columns. Matrix rows already have their own columns.
 */
export type AnswerColumn = [stepId: string, questionType: string, header: string]

export async function answerColumnInventory(db: D1Database, workspaceId: string, flowId: string, filter: LedgerFilter, cutoff: string, state: ResponseSelection) {
  const { questions } = await exportInventory(db, workspaceId, flowId, filter, cutoff, state)
  const seen = new Map<string, number>()
  const columns: AnswerColumn[] = questions.filter(question => question.type !== 'matrix').map(question => {
    const prompt = question.prompt.replace(/\s+/g, ' ').trim() || question.name
    const count = (seen.get(prompt) ?? 0) + 1
    seen.set(prompt, count)
    return [question.id, question.type, count > 1 ? `${prompt} (${count})` : prompt]
  })
  if (!columns.length) return undefined
  const inventory = Buffer.from(deflateRawSync(Buffer.from(JSON.stringify(columns)))).toString('base64')
  if (inventory.length > 40000) throw new ValidationError('This export has too many questions for one file. Select fewer published revisions and export again.')
  return inventory
}

export function answerColumns(inventory?: string): AnswerColumn[] {
  return inventory ? JSON.parse(Buffer.from(inflateRawSync(Buffer.from(inventory, 'base64'), { maxOutputLength: 4 * 1024 * 1024 })).toString('utf8')) : []
}

export function answerRecord(row: LedgerResponse, columns: AnswerColumn[]): string[] {
  const shown = new Map(row.answers.map(answer => [`${answer.stepId}\0${answer.questionType}`, answer.displayValue]))
  return columns.map(([stepId, questionType]) => shown.get(`${stepId}\0${questionType}`) ?? '')
}
