import { interpolateAnswerRecall, type FlowGraph } from '../../shared/answerRecall'
import { answerIssue } from '../../shared/answers'
import { calculationInputs } from '../../shared/calculationInputs'
import { visiblePath } from '../../shared/flowPath'
import { formSettings, type ResponseContext } from '../../shared/hiddenFields'
import { responseEmailMailbox, type ResponseEmailRule } from '../../shared/responseEmails'
import { revisionBranchSelection } from '../../shared/flowPolicies'
import { readResponseEmailAnswers, readResponseEmailGraph, responseEmailValues } from './response-email-data'

type ResponseDetails = { responseId: string; revisionId: string; settingsJson: string; contextJson: string; policyJson: string | null }

export async function renderResponseEmail(db: D1Database, row: ResponseDetails, rule: ResponseEmailRule) {
  const [{ graph, ...publicGraph }, answers] = await Promise.all([
    readResponseEmailGraph(db, row.revisionId), readResponseEmailAnswers(db, row.responseId),
  ])
  const settings = formSettings(row.settingsJson)
  const context = JSON.parse(row.contextJson) as ResponseContext
  const flow: FlowGraph = { ...publicGraph, formSettings: settings, hiddenContext: context, branchSelection: revisionBranchSelection(row.policyJson) }
  const values = responseEmailValues(answers, graph)
  const path = visiblePath(flow, values)
  const completion = path.at(-1)
  if (completion?.kind !== 'completion') throw new Error('Response email requires a completed path.')

  const withheld = new Set(rule.withheldStepIds)
  const hiddenAllowed = (id: string) => settings.hiddenFields.some(field => field.id === id && ['plain', 'campaign'].includes(field.category) && field.type !== 'email')
  const questionAllowed = (id: string) => !withheld.has(id) && !['locked', 'unchanged'].includes(context.prefill?.[id] ?? '')
  const filter = (text: string) => text.replace(/\{\{([^{}]*)\}\}/g, (token, reference: string) => {
    const id = reference.trim()
    if (id.startsWith('hidden:')) return hiddenAllowed(id.slice(7)) ? token : ''
    if (id.startsWith('variable:')) {
      const inputs = calculationInputs(settings.calculations ?? [], id.slice(9))
      return [...inputs.answers].every(questionAllowed) && [...inputs.hidden].every(hiddenAllowed) ? token : ''
    }
    if (questionAllowed(id)) return token
    return withheld.has(id) && Object.hasOwn(values, id) ? 'withheld, sign in to view' : ''
  })
  const safeFlow = { ...flow, choices: flow.choices.map(choice => ({ ...choice, label: filter(choice.label) })) }
  const recall = (text: string) => interpolateAnswerRecall(filter(text), safeFlow, values, completion.id)
  const replyStep = path.find(step => step.id === rule.replyToStepId && step.questionType === 'email' && questionAllowed(step.id))
  const mailbox = replyStep && !answerIssue(replyStep, [], values[replyStep.id]) ? responseEmailMailbox.safeParse(values[replyStep.id]) : undefined
  return {
    subject: recall(rule.subject).replace(/[\p{Cc}\u2028\u2029]/gu, ' ').trim().slice(0, 200) || 'New form response',
    body: recall(rule.body).slice(0, 8_000),
    replyTo: mailbox?.success ? mailbox.data : undefined,
  }
}
