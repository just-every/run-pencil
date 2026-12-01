import { useState } from 'react'
import { responseQualityChecks, type ResponseQualitySettings } from '../../../shared/responseQuality'

type Check = keyof ResponseQualitySettings
const checks = Object.keys(responseQualityChecks) as Check[]

const hasChanges = (settings: ResponseQualitySettings, value?: ResponseQualitySettings) =>
  checks.some(check => !!settings[check] !== !!value?.[check])

export function ResponseQualityPanel({ value, disabled, onDirtyChange, onSave }: {
  value?: ResponseQualitySettings
  disabled: boolean
  onDirtyChange: (dirty: boolean) => void
  onSave: (settings: ResponseQualitySettings) => Promise<void>
}) {
  const [settings, setSettings] = useState<ResponseQualitySettings>(value ?? {})
  const [error, setError] = useState<string>()

  const save = async () => {
    setError(undefined)
    try { await onSave(settings) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Response quality settings could not be saved.') }
  }

  return <fieldset className="plain-fieldset" disabled={disabled}>
    <legend>Response quality checks</legend>
    <p className="muted">Flagged responses go to Quarantined responses in Results for human review. Publish to apply these settings.</p>
    {checks.map(check => <label className="toggle-row" key={check}>
      <input type="checkbox" checked={settings[check] ?? false} onChange={event => {
        const next = { ...settings, [check]: event.target.checked }
        setSettings(next)
        onDirtyChange(hasChanges(next, value))
      }} />
      <span>{responseQualityChecks[check].label}</span>
    </label>)}
    <button type="button" className="secondary-button focus-ring" disabled={!hasChanges(settings, value)} onClick={save}>Save response quality checks</button>
    {error ? <p role="alert">{error}</p> : null}
  </fieldset>
}
