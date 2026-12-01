import { useState } from 'react'
import { handoffSearchParam } from '../../../shared/formHandoff'

export function HandoffLink({ slug, token }: { slug: string; token: string }) {
  const [status, setStatus] = useState('')
  const link = new URL(`/f/${encodeURIComponent(slug)}?${handoffSearchParam}=1#${token}`, window.location.origin).href
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setStatus('Link copied.')
    } catch {
      setStatus('Select the private link and copy it.')
    }
  }
  return <>
    <p className="respondent-helper">Send this private link to the person who should fill in the second section. The response is complete after they submit.</p>
    <label className="inspector-field">Private continuation link
      <input className="text-input" value={link} onFocus={event => event.target.select()} readOnly />
    </label>
    <button className="primary-button focus-ring" onClick={() => void copy()} type="button">Copy link</button>
    {status ? <p role="status">{status}</p> : null}
  </>
}
