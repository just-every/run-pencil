import { useState } from 'react'
import { responseQualityChecks, type ResponseQualitySettings } from '../../../shared/responseQuality'

type Check = keyof ResponseQualitySettings
const checks = Object.keys(responseQualityChecks) as Check[]

export function ResponseQualityPanel({ value, disabled, onSave }: {
  value?: ResponseQualitySettings
  disabled: boolean
  onSave: (settings: ResponseQualitySettings) => Promise<void>
}) {
  const [settings, setSettings] = useState<ResponseQualitySettings>(value ?? {})
  const [error, setError] = useState<string>()
  const changed = checks.some(check => !!settings[check] !== !!value?.[check])

  const save = async () => {
    setError(undefined)
    try { await onSave(settings) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Response quality settings could not be saved.') }
  }

  return <fieldset className="plain-fieldset" disabled={disabled}>
    <legend>Response quality checks</legend>
    <p className="muted">Flagged responses go to Quarantined responses in Results for human review. Publish to apply these settings.</p>
    {checks.map(check => <label className="toggle-row" key={check}>
      <input type="checkbox" checked={settings[check] ?? false} onChange={event => setSettings({ ...settings, [check]: event.target.checked })} />
      <span>{responseQualityChecks[check].label}</span>
    </label>)}
    <button type="button" className="secondary-button focus-ring" disabled={!changed} onClick={save}>Save response quality checks</button>
    {error ? <p role="alert">{error}</p> : null}
  </fieldset>
}
