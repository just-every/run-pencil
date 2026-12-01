import { useState } from 'react'

export function PartialResponseSettings({ enabled, disabled, onSave }: {
  enabled: boolean
  disabled: boolean
  onSave: (enabled: boolean) => Promise<void>
}) {
  const [checked, setChecked] = useState(enabled)
  const [error, setError] = useState<string>()

  return <details className="panel">
    <summary className="focus-ring">Partial responses</summary>
    <p className="muted">Tell respondents before they begin that answers from each finished step will be saved. View these answers in Results under Partial. Publish to apply.</p>
    <label className="toggle-row">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={event => setChecked(event.target.checked)} />
      <span>Keep partial responses</span>
    </label>
    <button type="button" className="secondary-button focus-ring" disabled={disabled || checked === enabled} onClick={async () => {
      setError(undefined)
      try { await onSave(checked) }
      catch (reason) { setError((reason as Error).message) }
    }}>Save partial response settings</button>
    {error ? <p role="alert" className="status-note" data-tone="error">{error}</p> : null}
  </details>
}
