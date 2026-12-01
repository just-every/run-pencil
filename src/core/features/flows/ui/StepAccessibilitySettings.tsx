import { useState } from 'react'
import { api } from '../../../app/api'
import { logoByteLimit } from '../../brand/logo'
import { hexColor, questionImage, questionImageAltLimit } from '../../../shared/stepAccessibility'

type Props = {
  flowId: string
  settings: Record<string, unknown>
  disabled: boolean
  onChange: (key: string, value: unknown) => void
  onBusy: (busy: boolean) => void
}

export function StepAccessibilitySettings({ flowId, settings, disabled, onChange, onBusy }: Props) {
  const [error, setError] = useState<string>()
  const image = questionImage(settings.image)
  const accent = typeof settings.promptAccent === 'string' ? settings.promptAccent : ''
  async function upload(file: File) {
    setError(undefined)
    if (file.size > logoByteLimit) {
      setError('Choose an image no larger than 256 KB.')
      return
    }
    onBusy(true)
    try {
      const reference = await api.uploadQuestionImage(flowId, file)
      onChange('image', { ...reference, alt: '' })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to upload the question image.')
    } finally {
      onBusy(false)
    }
  }

  return <details>
    <summary className="focus-ring">Question image and accent</summary>
    <label className="inspector-field">Question image<input className="text-input" type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled} onChange={event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) void upload(file)
    }} /><span className="muted">PNG, JPEG or WebP, up to 256 KB.</span></label>
    {error ? <p role="alert" className="status-note" data-tone="error">{error}</p> : null}
    {image ? <>
      <label className="inspector-field">Question image alt text<input id="accessibility-image-alt" className="text-input" disabled={disabled} maxLength={questionImageAltLimit} value={image.alt} onChange={event => onChange('image', { ...image, alt: event.target.value })} /></label>
      <button className="quiet-button focus-ring" disabled={disabled} type="button" onClick={() => onChange('image', undefined)}>Remove question image</button>
    </> : null}
    <label className="inspector-field">Question accent<input id="accessibility-accent" className="text-input" disabled={disabled} maxLength={7} placeholder="#1e2124" aria-invalid={!!accent && !hexColor(accent)} value={accent} onChange={event => onChange('promptAccent', event.target.value.trim() || undefined)} /><span className="muted">Optional question text color in #rrggbb format. It needs at least 4.5:1 contrast against white.</span></label>
  </details>
}
