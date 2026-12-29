import type { QuestionReport } from '../../../app/api'
import { sharedWording } from '../../../shared/sharedWording'

/** Keep published templates intact in the API. Only shared Results labels change. */
export function questionHeadings(questions: QuestionReport[]) {
  const headings = new Map<string | undefined, ReturnType<typeof sharedWording>>()
  return <T extends QuestionReport>(question: T): T => {
    const { revisionId } = question
    const wording = headings.get(revisionId) ?? sharedWording(questions.filter(step => step.revisionId === revisionId))
    headings.set(revisionId, wording)
    const label = <T extends { label: string }>(item: T) => ({ ...item, label: wording(item.label) })
    const { summary } = question
    return {
      ...question, prompt: wording(question.prompt),
      helperText: question.helperText ? wording(question.helperText) : question.helperText,
      choices: question.choices.map(label), distribution: question.distribution.map(label),
      summary: {
        ...summary,
        positions: summary.positions?.map(label),
        matrixRows: summary.matrixRows?.map(row => ({ ...row, distribution: row.distribution.map(label) })),
      },
    }
  }
}
