import { editorLeaf } from '../editor/leaf'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
export const Route = createFileRoute('/optout/$token')({ component: editorLeaf(Page) })
function Page() {
  const { token } = Route.useParams()
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [error, setError] = useState<string>()
  const stop = async () => {
    setState('busy'); setError(undefined)
    try {
      const response = await fetch('/api/public/optout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
      if (!response.ok) throw new Error('This opt-out could not be saved. Retry or contact the business.')
      setState('done')
    } catch (e) { setError((e as Error).message); setState('idle') }
  }
  return <main className="pencil-canvas respondent-shell"><article className="respondent-card respondent-note-sheet"><h1>Stop feedback invitations</h1>{state === 'done' ? <p role="status">Your opt-out is saved. You will get no more invitations, reminders or confirmations here. Feedback you already sent is kept.</p> : <><p>Stop invitations, reminders and confirmations from this business’s forms, by email and text message. You still get what you ask for yourself on a form, such as a link to your saved answers or an access code. This does not delete feedback you already sent.</p><button className="primary-button focus-ring" disabled={state === 'busy'} onClick={() => void stop()} type="button">{state === 'busy' ? 'Saving…' : 'Stop future flow mail'}</button></>}{error ? <p role="alert">{error}</p> : null}</article></main>
}
