import { useMemo, useState } from 'react'
import type { BuilderDraft } from '../../../app/api'
import type { SpanishTranslations } from '../../../shared/formLanguage'
import { translationFields } from '../translations'

export function TranslationSettings({ draft, disabled, onDirtyChange, onSave }: {
  draft: BuilderDraft
  disabled: boolean
  onDirtyChange: (dirty: boolean) => void
  onSave: (value: SpanishTranslations | undefined) => void
}) {
  const initial = draft.formSettings?.spanish
  const [enabled, setEnabled] = useState(initial !== undefined)
  const [strings, setStrings] = useState<SpanishTranslations>(initial ?? {})
  const [open, setOpen] = useState(false)
  const fields = useMemo(() => open && enabled ? translationFields(draft) : [], [draft, enabled, open])
  const update = (nextEnabled: boolean, nextStrings: SpanishTranslations) => {
    setEnabled(nextEnabled)
    setStrings(nextStrings)
    onDirtyChange(nextEnabled !== (initial !== undefined) || (nextEnabled && JSON.stringify(nextStrings) !== JSON.stringify(initial ?? {})))
  }
  return <details className="quiet-panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="focus-ring">Languages</summary>
    <p className="muted">Write the form in English, then add Spanish text here. Publish to make both languages available on the same link.</p>
    <label className="toggle-row">
      <input type="checkbox" checked={enabled} disabled={disabled} onChange={event => update(event.target.checked, strings)} />
      Add Spanish (United States)
    </label>
    {fields.map(field => <label className="inspector-field" key={field.key}>
      Spanish · {field.label}
      <span className="muted" lang="en-US">{field.source}</span>
      <textarea aria-label={`Spanish ${field.label}`} className="textarea-input" disabled={disabled} maxLength={field.max}
        value={strings[field.key] ?? ''} onChange={event => update(true, { ...strings, [field.key]: event.target.value })} />
    </label>)}
    <button className="secondary-button focus-ring" disabled={disabled} type="button" onClick={() => onSave(enabled
      ? Object.fromEntries(fields.flatMap(field => strings[field.key]?.trim() ? [[field.key, strings[field.key].trim()]] : []))
      : undefined)}>Save languages</button>
  </details>
}
