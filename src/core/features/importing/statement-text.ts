import type { ImportForm, ImportStep } from './model'

/** Imported descriptions are source text. Keep punctuation and links literal until an operator edits the draft. */
export function importedStatementText(text: string) {
  return text.replace(/[!"#$%&'()*+,./:;<=>?@[\]\\^`_{|}~\-]/g, '\\$&')
}

export function addWelcomeForLeadingStatement(form: Pick<ImportForm, 'steps' | 'report'>, id: string) {
  const statement = form.steps[0]
  if (statement?.kind !== 'statement') return
  const welcome: ImportStep = {
    id, sourceId: id, sourceType: 'generated', kind: 'welcome', questionType: null,
    prompt: 'Welcome', helperText: null, required: false, settings: {}, choices: [], next: statement.id,
  }
  form.steps.unshift(welcome)
  form.report.unshift({ location: '/welcome', label: welcome.prompt, sourceType: 'generated', state: 'changed', change: 'Native welcome added', reason: 'The welcome screen keeps the leading instructions in order as standalone statements.' })
}
