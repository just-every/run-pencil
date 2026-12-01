import { useState } from 'react'
import type { SubmissionAttachment } from '../model'

const transcriptionMessage = {
  off: '',
  queued: 'Waiting for transcription or an AI connection.',
  complete: '',
  empty: 'No speech was found in this recording.',
  failed: 'The provider could not transcribe this recording.',
}

export function AttachmentAnswer({ file, flowId, responseId }: { file: SubmissionAttachment; flowId: string; responseId: string }) {
  const path = `/api/app/flows/${encodeURIComponent(flowId)}/submissions/${encodeURIComponent(responseId)}/attachments/${file.id}/link`
  const [open, setOpen] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const video = file.mime === 'video/webm'
  if (!video && file.mime !== 'audio/webm') {
    return <p style={{ overflowWrap: 'anywhere' }}><a className="focus-ring" href={path}>Download {file.name}</a></p>
  }
  function onError() {
    setOpen(false)
    setUnavailable(true)
  }
  return <>
    {open ? video
      ? <video controls playsInline preload="metadata" aria-label="Play submitted video" src={path} onError={onError} style={{ maxWidth: '100%' }} />
      : <audio controls preload="metadata" aria-label="Play submitted audio" src={path} onError={onError} style={{ maxWidth: '100%' }} />
      : <button type="button" className="secondary-button focus-ring" onClick={() => { setUnavailable(false); setOpen(true) }}>
        {unavailable ? 'Reload recording' : 'Open recording player'}
      </button>}
    {unavailable ? <p role="status">The recording could not load. Try opening a fresh playback link.</p> : null}
    {transcriptionMessage[file.transcription] ? <p className="muted">{transcriptionMessage[file.transcription]}</p> : null}
  </>
}
