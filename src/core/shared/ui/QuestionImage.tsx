import { useEffect, useState } from 'react'
import { questionImage } from '../stepAccessibility'
import './question-image.css'

type ImageCredentials = {
  accessToken?: string
  editToken?: string
  invitationToken?: string
  session?: { sessionId: string; sessionToken: string }
}
export type QuestionImageSource = { flowId: string } | ({ slug: string; revisionId: string } & ImageCredentials)

export function QuestionImage({ value, source, stepId }: { value: unknown; source: QuestionImageSource; stepId: string }) {
  const image = questionImage(value)
  if (!image) return null
  const alt = image.alt.trim()
  if ('flowId' in source) {
    const query = new URLSearchParams({ key: image.key, mime: image.mime })
    return <img className="question-image" src={`/api/app/flows/${encodeURIComponent(source.flowId)}/question-image?${query}`} alt={alt} />
  }
  const url = `/api/public/flows/${encodeURIComponent(source.slug)}/question-image/${encodeURIComponent(source.revisionId)}/${encodeURIComponent(stepId)}`
  if (source.accessToken || source.session || source.editToken || source.invitationToken) {
    return <AuthorizedImage key={url} url={url} alt={alt} accessToken={source.accessToken} editToken={source.editToken} invitationToken={source.invitationToken} session={source.session} />
  }
  return <img className="question-image" src={url} alt={alt} />
}

function AuthorizedImage({ url, alt, accessToken, editToken, invitationToken, session }: { url: string; alt: string } & ImageCredentials) {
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
    if (editToken) headers.set('x-pencil-response-edit', editToken)
    if (invitationToken) headers.set('x-pencil-invitation', invitationToken)
    if (sessionId && sessionToken) {
      headers.set('x-pencil-response-session', sessionId)
      headers.set('x-pencil-response-proof', sessionToken)
    }
    void fetch(url, { credentials: 'omit', headers, signal: abort.signal }).then(response => {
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
  }, [url, accessToken, editToken, invitationToken, sessionId, sessionToken])
  if (failed) return <p className="respondent-helper">Question image unavailable. {alt}</p>
  return src ? <img className="question-image" src={src} alt={alt} /> : null
}
