import fromMarkdown from 'mdast-util-from-markdown'
import type { FlowStep } from '../app/api'
import { respondentTextIssue } from './respondentText'

type StatementImage = { url: string; alt: string }

export function statementUrl(value: string, origins: readonly string[]) {
  if (value.length > 2048 || /[{}]/.test(value)) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && origins.includes(url.origin)) return url.href
  } catch { /* An invalid URL has no approved destination. */ }
}

export function statementSettingsIssue(kind: FlowStep['kind'], settings?: Record<string, unknown> | null) {
  const { continueLabel, statementImage } = settings ?? {}
  if (kind !== 'statement') return continueLabel !== undefined || statementImage !== undefined ? 'Statement settings require a statement step.' : undefined
  if (Object.keys(settings ?? {}).some(key => key !== 'continueLabel' && key !== 'statementImage')) return 'Only a Continue label and image can be configured on a statement.'
  if (continueLabel !== undefined && (typeof continueLabel !== 'string' || !continueLabel.trim())) return 'Enter a Continue label or use the default.'
  const labelIssue = continueLabel === undefined ? undefined : respondentTextIssue({ nextLabel: continueLabel })
  if (labelIssue) return labelIssue.replace('nextLabel', 'Continue label')
  if (statementImage !== undefined) {
    if (!statementImage || typeof statementImage !== 'object' || Array.isArray(statementImage)) return 'Choose a statement image with a URL and alt text.'
    const image = statementImage as StatementImage
    if (Object.keys(image).length !== 2 || typeof image.url !== 'string' || !image.url.trim() || image.url.length > 2048 || typeof image.alt !== 'string' || image.alt.length > 300) return 'Choose a statement image with a URL and up to 300 characters of alt text.'
  }
}

export function statementImage(step: FlowStep, origins: readonly string[]) {
  const image = step.questionSettings?.statementImage as StatementImage | undefined
  if (!image?.alt?.trim()) return undefined
  const src = statementUrl(image.url, origins)
  return src ? { src, alt: image.alt.trim() } : undefined
}

export function statementLabel(step: FlowStep) {
  const value = step.questionSettings?.continueLabel
  return typeof value === 'string' ? value.trim() : ''
}

export function statementPublicationIssues(steps: FlowStep[], origins: readonly string[]) {
  return steps.flatMap(step => {
    const issues: Array<{ stepId: string; reason: string }> = []
    const add = (reason: string) => issues.push({ stepId: step.id, reason })
    const settingsIssue = statementSettingsIssue(step.kind, step.questionSettings)
    if (settingsIssue) add(settingsIssue)
    if (step.kind !== 'statement' || settingsIssue) return issues
    if (!step.prompt.trim()) add('Every statement needs a heading.')
    if (step.required) add('A statement cannot require an answer.')
    const image = step.questionSettings?.statementImage as StatementImage | undefined
    if (image && !image.alt.trim()) add('A statement image needs alt text.')
    if (image && !statementUrl(image.url, origins)) add('A statement image must use an approved HTTPS origin.')

    let invalidLink = false, inlineImage = false
    const inspect = (node: { type: string; url?: string; children?: readonly unknown[] }) => {
      if ((node.type === 'link' || node.type === 'definition') && !statementUrl(node.url ?? '', origins)) invalidLink = true
      if (node.type === 'image' || node.type === 'imageReference') inlineImage = true
      for (const child of node.children ?? []) inspect(child as Parameters<typeof inspect>[0])
    }
    if (step.helperText) inspect(fromMarkdown(step.helperText))
    if (invalidLink) add('Statement links must use approved HTTPS origins.')
    if (inlineImage) add('Use the statement image field to add an image with alt text.')
    return issues
  })
}
