import { defaultUploadSettings, uploadLimits, uploadMimeLabels } from '../../../shared/fileUploads'

export function FileUploadSettings({ value, onChange, disabled }: { value: unknown; onChange: (value: unknown) => void; disabled: boolean }) {
  const settings = value as typeof defaultUploadSettings | undefined ?? defaultUploadSettings
  return <fieldset className="plain-fieldset" disabled={disabled}>
    <legend>Attachment limits</legend>
    <label className="inspector-field">Maximum files<input className="text-input" type="number" min={1} max={uploadLimits.filesPerQuestion}
      value={settings.maxFiles ?? ''} onChange={event => onChange({ ...settings, maxFiles: event.target.valueAsNumber || null })} /></label>
    <label className="inspector-field">Maximum size per file (KiB)<input className="text-input" type="number" min={1} max={uploadLimits.bytesPerFile / 1024}
      value={settings.maxBytes ? settings.maxBytes / 1024 : ''} onChange={event => onChange({ ...settings, maxBytes: event.target.valueAsNumber * 1024 || null })} /></label>
    <fieldset className="plain-fieldset">
      <legend>Allowed file types</legend>
      {uploadLimits.mimeTypes.map(type => <label key={type} className="toggle-row"><input type="checkbox"
        checked={settings.mimeTypes.includes(type)} onChange={event => onChange({ ...settings, mimeTypes: event.target.checked ? [...settings.mimeTypes, type] : settings.mimeTypes.filter(value => value !== type) })} /><span>{uploadMimeLabels[type]}</span></label>)}
    </fieldset>
    <p className="muted">Files are checked for type and size. Malware scanning is unavailable.</p>
  </fieldset>
}
