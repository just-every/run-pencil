import { useState } from 'react'
import { questionImageLimits, questionImageTypes, type QuestionImageAsset, type QuestionImageReference } from '../../../shared/questionImages'
import { QuestionImage } from '../../../shared/ui/QuestionImage'

export type UploadQuestionImage = (file: File) => Promise<QuestionImageAsset>

export function QuestionImageSettings({ label, value, disabled, upload, onChange }: {
  label: string
  value?: QuestionImageReference | null
  disabled: boolean
  upload: UploadQuestionImage
  onChange: (image: QuestionImageReference | null) => void
}) {
  const [error, setError] = useState('')
  const chooseFile = async (file: File) => {
    setError('')
    try {
      const asset = await upload(file)
      onChange({ ...asset, alt: value?.alt ?? '' })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The image could not be uploaded.')
    }
  }

  return <div className="question-image-settings answer-stack">
    <label className="inspector-field">{label} file
      <input type="file" accept={questionImageTypes.join(',')} disabled={disabled} onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void chooseFile(file)
      }} />
    </label>
    <p className="muted">PNG, JPEG or WebP, up to {questionImageLimits.bytes / 1024} KiB.</p>
    {error ? <p role="alert" className="status-note" data-tone="error">{error}</p> : null}
    {value ? <>
      <QuestionImage value={value} />
      <label className="inspector-field">{label} alt text
        <input className="text-input" value={value.alt} disabled={disabled} maxLength={questionImageLimits.altCharacters}
          aria-required="true" onChange={event => onChange({ ...value, alt: event.target.value })} />
      </label>
      <p className="muted">Alt text is required to publish.</p>
      <button type="button" className="quiet-button focus-ring" disabled={disabled} onClick={() => { setError(''); onChange(null) }}>
        Remove {label.toLowerCase()}
      </button>
    </> : null}
  </div>
}
