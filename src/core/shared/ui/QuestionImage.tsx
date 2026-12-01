import { useEffect, useState } from 'react'
import { questionImage } from '../stepAccessibility'
import './question-image.css'

export type QuestionImageSource =
  | { flowId: string }
  | { slug: string; revisionId: string; accessToken?: string; session?: { sessionId: string; sessionToken: string } }

export function QuestionImage({ value, source, stepId }: { value: unknown; source: QuestionImageSource; stepId: string }) {
  const image = questionImage(value)
  if (!image) return null
  const alt = image.alt.trim()
  if ('flowId' in source) {
    const query = new URLSearchParams({ key: image.key, mime: image.mime })
    return <img className="question-image" src={`/api/app/flows/${encodeURIComponent(source.flowId)}/question-image?${query}`} alt={alt} />
  }
  const url = `/api/public/flows/${encodeURIComponent(source.slug)}/question-image/${encodeURIComponent(source.revisionId)}/${encodeURIComponent(stepId)}`
  if (source.accessToken || source.session) return <AuthorizedImage key={url} url={url} alt={alt} accessToken={source.accessToken} session={source.session} />
  return <img className="question-image" src={url} alt={alt} />
}

function AuthorizedImage({ url, alt, accessToken, session }: { url: string; alt: string; accessToken?: string; session?: { sessionId: string; sessionToken: string } }) {
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)
  const { sessionId, sessionToken } = session ?? {}
  useEffect(() => {
    const abort = new AbortController()
    let objectUrl: string | undefined
    setSrc(undefined)
    setFailed(false)
    const headers = new Headers()
    if (accessToken) headers.set('x-pencil-access', accessToken)
    if (sessionId && sessionToken) {
      headers.set('x-pencil-response-session', sessionId)
      headers.set('x-pencil-response-proof', sessionToken)
    }
    void fetch(url, { headers, signal: abort.signal }).then(response => {
      if (!response.ok) throw new Error('Question image unavailable.')
      return response.blob()
    }).then(blob => {
      if (abort.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setSrc(objectUrl)
    }).catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => {
      abort.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [url, accessToken, sessionId, sessionToken])
  if (failed) return <p className="respondent-helper">{alt}</p>
  return src ? <img className="question-image" src={src} alt={alt} /> : null
}
