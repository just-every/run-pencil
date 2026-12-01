import { z } from 'zod'
import manifest from '../../../seed.json' with { type: 'json' }
import { remapAnswerRecall, type FlowGraph } from './answerRecall'
import { paymentStateOperand } from './answerAlerts'
import { calculationOperands } from './calculationInputs'
import { conditionShape, conditionValueValid } from './conditionValidation'
import { conditionTests, remapCondition, type Condition } from './conditions'
import { hiddenOperands } from './hiddenFields'

export const responseEmailLimits = manifest.limits.responseEmails
export const responseEmailMailbox = z.string().max(200).regex(/^[^\s\p{Cc}]+$/u).pipe(z.email()).refine(address => {
  const [local, domain] = address.split('@')
  // Keep the accepted mailbox within the mail sender's local-part and DNS limits.
  return local.length <= 64 && domain.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
})

export type ResponseEmailRule = {
  id: string
  name: string
  recipients: string[]
  subject: string
  body: string
  condition?: Condition
  replyToStepId?: string
  withheldStepIds?: string[]
}

export function responseEmailRulesIssue(value: unknown): string | undefined {
  if (value === undefined) return
  if (!Array.isArray(value) || value.length > responseEmailLimits.rulesPerForm) return `Choose at most ${responseEmailLimits.rulesPerForm} response email rules.`
  const ids = new Set<string>()
  for (const rule of value) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule) || Object.keys(rule).some(key => !['id', 'name', 'recipients', 'subject', 'body', 'condition', 'replyToStepId', 'withheldStepIds'].includes(key))
      || typeof rule.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(rule.id) || ids.has(rule.id)
      || typeof rule.name !== 'string' || !rule.name.trim() || rule.name.length > 100) return 'Give each response email rule a distinct ID and a name.'
    ids.add(rule.id)
    if (!Array.isArray(rule.recipients) || !rule.recipients.length || rule.recipients.length > responseEmailLimits.recipientsPerRule
      || rule.recipients.some((email: unknown) => !responseEmailMailbox.safeParse(email).success)
      || new Set(rule.recipients.map((email: string) => email.toLowerCase())).size !== rule.recipients.length) return `${rule.name}: enter 1 to ${responseEmailLimits.recipientsPerRule} distinct email addresses.`
    if (typeof rule.subject !== 'string' || !rule.subject.trim() || rule.subject.length > 200 || /[\p{Cc}\u2028\u2029]/u.test(rule.subject)) return `${rule.name}: enter a single-line subject of at most 200 characters.`
    if (typeof rule.body !== 'string' || !rule.body.trim() || rule.body.length > 4000) return `${rule.name}: enter a message of at most 4000 characters.`
    if (rule.condition !== undefined && !conditionShape(rule.condition)) return `${rule.name}: complete the condition.`
    const questionId = (id: unknown) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(id)
    if (rule.replyToStepId !== undefined && !questionId(rule.replyToStepId)) return `${rule.name}: choose an email question for Reply-To.`
    if (rule.withheldStepIds !== undefined && (!Array.isArray(rule.withheldStepIds) || rule.withheldStepIds.length > manifest.limits.questions.perRevision
      || !rule.withheldStepIds.every(questionId) || new Set(rule.withheldStepIds).size !== rule.withheldStepIds.length)) return `${rule.name}: choose distinct questions to withhold.`
  }
}

export function responseEmailOperands(flow: Pick<FlowGraph, 'steps' | 'formSettings'>) {
  return [...flow.steps.filter(step => step.kind === 'question'), ...hiddenOperands(flow.formSettings?.hiddenFields ?? []),
    ...calculationOperands(flow.formSettings?.calculations ?? []), ...(flow.steps.some(step => step.kind === 'payment') ? [paymentStateOperand] : [])]
}

export function responseEmailPublicationIssues(rules: ResponseEmailRule[] | undefined, flow: FlowGraph) {
  const operands = responseEmailOperands(flow)
  return (rules ?? []).flatMap(rule => {
    const issues = []
    const issue = (reason: string) => ({ stepId: `response-email:${rule.id}`, reason: `${rule.name}: ${reason}` })
    for (const test of rule.condition ? conditionTests(rule.condition) : []) {
      const step = operands.find(step => step.id === test.stepId)
      if (!step || !conditionValueValid(test, step, flow.choices)) issues.push(issue('Choose an existing condition operand and a compatible comparison.'))
    }
    if (rule.replyToStepId && (!flow.steps.some(step => step.id === rule.replyToStepId && step.kind === 'question' && step.questionType === 'email')
      || rule.withheldStepIds?.includes(rule.replyToStepId))) issues.push(issue('Reply-To must use an existing email question that is not withheld.'))
    if (rule.withheldStepIds?.some(id => !flow.steps.some(step => step.id === id && step.kind === 'question'))) issues.push(issue('A withheld question no longer exists.'))
    for (const match of (rule.subject + '\n' + rule.body).matchAll(/\{\{([^{}]*)\}\}/g)) {
      const id = match[1].trim()
      if (id === paymentStateOperand.id || !operands.some(step => step.id === id)) issues.push(issue(`Recall reference “${id}” does not name a question, hidden field or calculation.`))
    }
    return issues
  })
}

export function remapResponseEmails(rules: ResponseEmailRule[] | undefined, steps: ReadonlyMap<string, string>, choices: ReadonlyMap<string, string>) {
  return rules?.map(rule => ({ ...rule, id: crypto.randomUUID(),
    condition: rule.condition && remapCondition(rule.condition, steps, choices),
    subject: remapAnswerRecall(rule.subject, steps), body: remapAnswerRecall(rule.body, steps),
    replyToStepId: rule.replyToStepId && (steps.get(rule.replyToStepId) ?? rule.replyToStepId),
    withheldStepIds: rule.withheldStepIds?.map(id => steps.get(id) ?? id),
  }))
}
