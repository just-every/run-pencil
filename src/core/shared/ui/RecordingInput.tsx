import { useEffect, useRef, useState } from 'react'
import type { FlowStep } from '../../app/api'
import { selectedFiles, uploadLimits } from '../fileUploads'
import { defaultRecordingSettings, recordingSettingsSchema } from '../recordings'
import { useAnswerAccessibility } from './AnswerFieldset'

type Capture = {
  stream?: MediaStream
  recorder?: MediaRecorder
  timeout?: ReturnType<typeof setTimeout>
}

function release(capture: Capture) {
  clearTimeout(capture.timeout)
  capture.stream?.getTracks().forEach(track => track.stop())
}

function ClipPreview({ file, video }: { file: File; video: boolean }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return video
    ? <video aria-label="Review your video" controls playsInline src={url} style={{ maxWidth: '100%' }} />
    : <audio aria-label="Review your audio" controls src={url} style={{ maxWidth: '100%' }} />
}

export function RecordingInput({ step, value, onChange }: { step: FlowStep; value: unknown; onChange: (value: unknown) => void }) {
  const accessibility = useAnswerAccessibility()
  const parsed = recordingSettingsSchema.safeParse(step.questionSettings?.recording)
  const settings = parsed.success ? parsed.data : defaultRecordingSettings
  const video = settings.mode === 'video'
  const device = video ? 'camera and microphone' : 'microphone'
  const clip = selectedFiles(value)[0]
  const capture = useRef<Capture | null>(null)
  const [phase, setPhase] = useState<'idle' | 'requesting' | 'ready' | 'recording' | 'saving'>('idle')
  const [error, setError] = useState<string>()

  useEffect(() => () => {
    if (capture.current) release(capture.current)
    capture.current = null
  }, [])

  async function enable() {
    setError(undefined)
    const formats = video ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
      : ['audio/webm;codecs=opus', 'audio/webm']
    const mimeType = typeof MediaRecorder !== 'undefined' && formats.find(type => MediaRecorder.isTypeSupported(type))
    if (!navigator.mediaDevices?.getUserMedia || !mimeType) {
      setError('Recording needs a browser that supports WebM recording on this form’s secure link.')
      return
    }
    const current: Capture = {}
    capture.current = current
    setPhase('requesting')
    try {
      current.stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: video && { width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } },
      })
      if (capture.current !== current) {
        release(current)
        return
      }
      current.recorder = new MediaRecorder(current.stream, { mimeType, audioBitsPerSecond: 48_000, ...(video ? { videoBitsPerSecond: 600_000 } : {}) })
      setPhase('ready')
    } catch {
      if (capture.current !== current) return
      release(current)
      capture.current = null
      setPhase('idle')
      setError(`Could not enable your ${device}. Check your browser permissions and try again.`)
    }
  }

  function stop() {
    const current = capture.current
    if (!current || current.recorder?.state !== 'recording') return
    setPhase('saving')
    current.recorder.stop()
    release(current)
  }

  function start() {
    const current = capture.current
    const recorder = current?.recorder
    if (!current || !recorder) return
    const chunks: Blob[] = []
    let size = 0
    function finish() {
      release(current!)
      if (capture.current !== current) return false
      capture.current = null
      setPhase('idle')
      return true
    }
    recorder.ondataavailable = ({ data }) => {
      size += data.size
      if (size > uploadLimits.bytesPerFile) {
        stop()
      } else if (data.size) chunks.push(data)
    }
    recorder.onstop = () => {
      if (!finish()) return
      if (size === 0 || size > uploadLimits.bytesPerFile) {
        setError('The clip is empty or too large. Try a shorter recording.')
        return
      }
      onChange([new File(chunks, `${video ? 'Video' : 'Audio'} recording.webm`, { type: video ? 'video/webm' : 'audio/webm' })])
    }
    recorder.onerror = () => { if (finish()) setError('The recording stopped unexpectedly. Enable your device to try again.') }
    try {
      recorder.start(250)
      setPhase('recording')
      current.timeout = setTimeout(stop, settings.maxSeconds * 1000)
    } catch {
      if (finish()) setError('The recording could not start. Enable your device to try again.')
    }
  }

  function cancel() {
    const current = capture.current
    capture.current = null
    if (current) release(current)
    setPhase('idle')
  }

  return <div {...accessibility()} className="answer-stack" role="group" aria-label={step.prompt}>
    <p className="muted">Record up to {settings.maxSeconds} seconds. You can review your clip before sending it.</p>
    {settings.transcribe ? <p className="muted">If this form’s AI provider is connected, it will receive your recording to transcribe the spoken answer.</p> : null}
    {clip ? <>
      <ClipPreview file={clip} video={video} />
      <button className="secondary-button focus-ring" type="button" onClick={() => onChange(undefined)}>Remove recording</button>
    </> : <>
      {phase === 'idle' ? <button className="secondary-button focus-ring" type="button" onClick={() => void enable()}>Enable {device}</button> : null}
      {phase === 'ready' ? <button className="secondary-button focus-ring" type="button" onClick={start}>Start recording</button> : null}
      {phase === 'recording' ? <button className="secondary-button focus-ring" type="button" onClick={stop}>Stop recording</button> : null}
      {phase === 'requesting' || phase === 'ready' || phase === 'recording' ? <button className="secondary-button focus-ring" type="button" onClick={cancel}>Cancel recording</button> : null}
      <div role="status">{phase === 'requesting' ? 'Waiting for permission…' : phase === 'recording' ? 'Recording…' : phase === 'saving' ? 'Preparing your clip…' : null}</div>
    </>}
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
  </div>
}
