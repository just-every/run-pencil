import { sharedWording } from '../../shared/sharedWording'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { Buffer } from 'node:buffer'
import { ValidationError } from '../../shared/errors'
import { exportInventory, type InventoryQuestion } from './exportInventory'
import type { LedgerFilter, LedgerResponse } from './repository'
import type { ResponseSelection } from './scope'

/** Keep different published prompts in separate columns. An answer to an earlier
 * question must never appear under a heading the respondent did not see. */
export type AnswerColumn = [stepId: string, questionType: string, header: string, revisions?: number[]]

const maxColumnBytes = 4 * 1024 * 1024
const tooManyColumns = () => new ValidationError('This export has too many questions for one file. Select fewer published revisions and export again.')

export async function answerColumnInventory(db: D1Database, workspaceId: string, flowId: string, filter: LedgerFilter, cutoff: string, state: ResponseSelection, reserved: string[]) {
  const { steps } = await exportInventory(db, workspaceId, flowId, filter, cutoff, state)
  const versions = new Map<InventoryQuestion, Map<string, number[]>>()
  for (const step of steps) {
    if (step.type === 'matrix') continue // Matrix rows already have columns.
    const prompts = versions.get(step.question) ?? new Map<string, number[]>()
    const prompt = step.prompt.replace(/\s+/g, ' ').trim() || step.question.name
    const numbers = prompts.get(prompt) ?? []
    numbers.push(step.revisionNumber)
    prompts.set(prompt, numbers)
    versions.set(step.question, prompts)
  }
  // Group by published template before formatting. Two templates can read alike.
  const wording = sharedWording(steps)
  const headers = new Set(reserved)
  const columns: AnswerColumn[] = []
  for (const [question, prompts] of versions) {
    for (const [template, numbers] of prompts) {
      const prompt = wording(template)
      let header = prompt
      for (let suffix = 2; headers.has(header); suffix++) header = `${prompt} (${suffix})`
      headers.add(header)
      // Only renamed questions need a revision list. Older inventories have three fields.
      const column: AnswerColumn = [question.id, question.type, header]
      if (prompts.size > 1) column[3] = numbers
      columns.push(column)
    }
  }
  if (!columns.length) return undefined
  const bytes = Buffer.from(JSON.stringify(columns))
  if (bytes.length > maxColumnBytes) throw tooManyColumns()
  const inventory = Buffer.from(deflateRawSync(bytes)).toString('base64')
  if (inventory.length > 40000) throw tooManyColumns()
  return inventory
}

export function answerColumns(inventory?: string): AnswerColumn[] {
  return inventory ? JSON.parse(Buffer.from(inflateRawSync(Buffer.from(inventory, 'base64'), { maxOutputLength: maxColumnBytes })).toString('utf8')) : []
}

export function answerRecord(row: LedgerResponse, columns: AnswerColumn[]): string[] {
  const shown = new Map(row.answers.map(answer => [`${answer.stepId}\0${answer.questionType}`, answer.displayValue]))
  return columns.map(([stepId, type, , revisions]) => {
    if (revisions && !revisions.includes(row.revisionNumber)) return ''
    return shown.get(`${stepId}\0${type}`) ?? ''
  })
}
