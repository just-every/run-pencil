import { useState } from 'react'
import type { FlowStep } from '../../app/api'
import { defaultUploadSettings, selectedFiles, uploadMimeLabels, uploadSettingsSchema } from '../fileUploads'
import { useAnswerAccessibility } from './AnswerFieldset'

export function FileUploadInput({ step, value, onChange }: { step: FlowStep; value: unknown; onChange: (value: File[]) => void }) {
  const [error, setError] = useState<string>()
  const accessibility = useAnswerAccessibility()
  const parsed = uploadSettingsSchema.safeParse(step.questionSettings?.upload)
  const limits = parsed.success ? parsed.data : defaultUploadSettings
  const files = selectedFiles(value)
  const helpId = `files-help-${step.id}`
  return <div className="answer-stack">
    <p id={helpId}>Up to {limits.maxFiles} {limits.maxFiles === 1 ? 'file' : 'files'}, {limits.maxBytes / 1024} KiB each. {limits.mimeTypes.map(type => uploadMimeLabels[type]).join(', ')}.</p>
    <input {...accessibility(helpId, !!error)} type="file" className="text-input" aria-label={step.prompt} aria-required={step.required}
      accept={limits.mimeTypes.join(',')} multiple={limits.maxFiles > 1} onChange={event => {
        const picked = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (!picked.length) return
        const next = limits.maxFiles === 1 ? picked : [...files, ...picked]
        if (next.length > limits.maxFiles) return setError(`Select up to ${limits.maxFiles} files.`)
        if (picked.some(file => !file.size || file.size > limits.maxBytes)) return setError('A file is empty or exceeds the maximum size.')
        if (picked.some(file => !limits.mimeTypes.includes(file.type))) return setError('A file type is not allowed for this question.')
        setError(undefined)
        onChange(next)
      }} />
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
    {files.length ? <ul>{files.map((file, index) => <li key={index} style={{ overflowWrap: 'anywhere' }}>{file.name}{' '}
      <button type="button" className="quiet-button focus-ring" aria-label={`Remove ${file.name}`} onClick={() => {
        setError(undefined)
        onChange(files.filter((_, position) => position !== index))
      }}>Remove</button>
    </li>)}</ul> : null}
  </div>
}
