import type { ImportStep } from './model'

type OtherAnswer = { choiceIds: string[]; otherText: string }
export function otherChoiceId(step: ImportStep): string | undefined {
  return typeof step.settings.otherChoiceId === 'string' ? step.settings.otherChoiceId : undefined
}
export function importedChoiceIds(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value as string[]
  return (value as OtherAnswer | undefined)?.choiceIds ?? []
}
export function importedOtherText(value: unknown): string | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as OtherAnswer).otherText : undefined
}
export function choiceValue(step: ImportStep, ids: string[], otherText?: string): unknown {
  const other = otherChoiceId(step)
  if (other && ids.includes(other)) return { choiceIds: ids, otherText: otherText ?? '' }
  return step.questionType === 'multiple_choice' || step.questionType === 'priority' ? ids : ids[0]
}

/** The ways whole option labels fill a cell. Two are enough to know that it is ambiguous. */
function wholeLabels(value: string, step: ImportStep, separator: string): string[][] {
  const known = new Map<number, string[][]>()
  const from = (at: number): string[][] => {
    let found = known.get(at)
    if (!found) {
      found = step.choices.flatMap(({ id, label }) => {
        const end = at + label.length
        if (!value.startsWith(label, at)) return []
        return end === value.length ? [[id]] : value.startsWith(separator, end) ? from(end + separator.length).map(rest => [id, ...rest]) : []
      }).slice(0, 2)
      known.set(at, found)
    }
    return found
  }
  return from(0)
}
export function choiceResponse(value: string, step: ImportStep, google: boolean): unknown {
  const other = otherChoiceId(step)
  const matches = (label: string) => step.choices.filter(c => c.label === label || (!google && c.sourceId === label))
  const find = (label: string) => {
    const found = matches(label)
    if (found.length !== 1) throw new Error('Choice must match exactly one label or reference.')
    return found[0].id
  }
  if (['single_choice', 'dropdown'].includes(step.questionType!)) {
    const found = matches(value)
    if (!found.length && other) return choiceValue(step, [other], value)
    return choiceValue(step, [find(value)])
  }
  if (google && step.questionType === 'multiple_choice') {
    // CSV-only reconstruction establishes whole-cell options, never checkbox tokens.
    if (step.sourceType !== 'choiceQuestion') return [find(value)]
    // The CSV downloaded from Forms itself joins selections with a semicolon, the Sheet with a comma and space.
    // A label may hold either, so a cell counts as read only when whole labels fill it in exactly one way.
    const readings = [...new Map([';', ', '].flatMap(separator => wholeLabels(value, step, separator)).map(ids => [ids.join(), ids])).values()]
    if (readings.length > 1) throw new Error('Checkbox cell can be read as different selections, because one option’s label holds the separator between options. Give that option a label without it, in the definition and in these rows.')
    if (readings.length) {
      if (new Set(readings[0]).size !== readings[0].length) throw new Error('Checkbox cell repeats an option.')
      return choiceValue(step, readings[0])
    }
    if (!other) throw new Error('Checkbox cell must match whole known option labels separated by comma-space or a semicolon. If an option was renamed, write the definition’s label in these rows.')
    // Forms writes the write-in last, after a semicolon without a space, which people do not type inside a text.
    const parts = value.split(/;(?! )/), text = parts.pop()!, fixed = wholeLabels(parts.join(';'), step, ';')
    if (text && fixed.length === 1 && new Set(fixed[0]).size === fixed[0].length) return choiceValue(step, [...fixed[0], other], text)
    // A comma-space can belong to the write-in itself. Inferring its boundaries
    // would silently alter either the selected IDs or the respondent's text.
    if ((parts.length || value.includes(', ')) && step.choices.some(choice => choice.id !== other && value.includes(choice.label))) throw new Error('This cell joins Other text with other selections and does not show where the text begins. In this row, put a semicolon without a space between the selections and before the text: First choice;Second choice;their own words. After a semicolon inside the text, leave a space.')
    return choiceValue(step, [other], value)
  }
  if (step.questionType === 'priority' || step.questionType === 'multiple_choice') {
    let values: unknown
    try { values = JSON.parse(value) } catch { throw new Error('Use a JSON array of exact choice labels/references, or map separate choice columns. Commas are not separators.') }
    if (!Array.isArray(values) || values.some(v => typeof v !== 'string')) throw new Error('Use a JSON array of choice labels/references.')
    const unknown = values.filter(label => matches(label).length === 0)
    if (unknown.length && other) {
      if (unknown.length !== 1) throw new Error('Only one Other write-in can accompany the fixed selections.')
      return choiceValue(step, values.map(label => matches(label).length ? find(label) : other), unknown[0])
    }
    return choiceValue(step, values.map(find))
  }
  throw new Error('Unsupported answer type.')
}
