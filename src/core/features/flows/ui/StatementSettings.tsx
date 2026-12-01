import { respondentTextLimits } from '../../../shared/respondentText'
import type { FlowStep } from '../../../app/api'

export function StatementSettings({ step, inScreen, disabled, onChange }: { step: FlowStep; inScreen: boolean; disabled: boolean; onChange: (settings: Record<string, unknown>) => void }) {
  const settings = step.questionSettings ?? {}
  const image = settings.statementImage as { url: string; alt: string } | undefined
  return <>
    {inScreen ? <p className="muted">This statement uses its page or group’s navigation.</p> : <label className="inspector-field">Continue label
      <input className="text-input" disabled={disabled} maxLength={respondentTextLimits.labelCharacters} placeholder="Continue" value={(settings.continueLabel as string | undefined) ?? ''} onChange={event => {
        const next = { ...settings }
        if (event.target.value.trim()) next.continueLabel = event.target.value
        else delete next.continueLabel
        onChange(next)
      }} />
    </label>}
    <details>
      <summary className="focus-ring">Statement image</summary>
      <label className="inspector-field">Image URL
        <input className="text-input" disabled={disabled} maxLength={2048} type="url" value={image?.url ?? ''} onChange={event => {
          const next = { ...settings }
          if (event.target.value.trim()) next.statementImage = { url: event.target.value, alt: image?.alt ?? '' }
          else delete next.statementImage
          onChange(next)
        }} />
      </label>
      <label className="inspector-field">Image alt text
        <input className="text-input" disabled={disabled || !image} maxLength={300} value={image?.alt ?? ''} onChange={event => onChange({ ...settings, statementImage: { ...image, alt: event.target.value } })} />
      </label>
    </details>
  </>
}
