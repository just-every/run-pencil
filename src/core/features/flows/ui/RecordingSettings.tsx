import { defaultRecordingSettings, maximumRecordingSeconds, recordingSettingsSchema } from '../../../shared/recordings'

export function RecordingSettings({ value, disabled, onChange }: { value: unknown; disabled: boolean; onChange: (value: unknown) => void }) {
  const parsed = recordingSettingsSchema.safeParse(value)
  const settings = parsed.success ? parsed.data : { ...defaultRecordingSettings, ...(value ?? {}) as Partial<typeof defaultRecordingSettings> }
  return <>
    <label className="inspector-field">Recording type
      <select className="text-input" disabled={disabled} value={settings.mode} onChange={event => onChange({ ...settings, mode: event.target.value })}>
        <option value="audio">Audio</option>
        <option value="video">Video with sound</option>
      </select>
    </label>
    <label className="inspector-field">Maximum recording length (seconds)
      <input className="text-input" type="number" min={1} max={maximumRecordingSeconds} step={1} disabled={disabled}
        value={Number.isFinite(settings.maxSeconds) ? settings.maxSeconds : ''} onChange={event => onChange({ ...settings, maxSeconds: event.target.valueAsNumber })} />
    </label>
    <label><input type="checkbox" disabled={disabled} checked={settings.transcribe}
      onChange={event => onChange({ ...settings, transcribe: event.target.checked })} /> Transcribe using the connected AI provider</label>
  </>
}
