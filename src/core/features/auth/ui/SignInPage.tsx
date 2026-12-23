import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BrandMark } from '../../../app/ui/BrandMark'
import { NoteIllustration } from '../../../app/ui/NoteIllustration'
import { api } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'
import { HydrationUnit } from '../../../../base/hydration/unit'

export type SignInNotice = 'access-removed' | 'step_up_sent' | 'rate_limited' | 'mail_unavailable'
const notes: Record<SignInNotice, string> = {
  'access-removed': 'Your operator access was removed. Use another operator email to sign in.',
  step_up_sent: 'A confirmation link is on its way to your email address. Open it in this browser. It brings you back to where you were.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
  mail_unavailable: 'Email is not available right now, so no link was sent. Check the mail settings of this installation.',
}

export function SignInPage({ config, local, signedIn, emailHint, invalid, notice }: { local?: boolean; signedIn?: boolean; config: Pick<PublicSeedConfig, 'productName'>; emailHint?: string; invalid?: string; notice?: SignInNotice }) {
  const [email, setEmail] = useState(emailHint ?? '')
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => { setHydrated(true) }, [])
  const [status, setStatus] = useState<'form' | 'sending' | 'sent'>('form')
  const [error, setError] = useState(invalid)

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setStatus('sending')
    setError(undefined)
    try {
      await api.requestMagicLink(email, '/setup')
      setStatus('sent')
    } catch (reason) {
      setStatus('form')
      setError(reason instanceof Error ? reason.message : 'The magic link could not be requested.')
    }
  }

  return <main className="pencil-canvas access-shell" data-hydrated={hydrated}>
    <HydrationUnit><section className="panel access-card" aria-labelledby="sign-in-title">
      <BrandMark name={config.productName} />
      <p className="eyebrow">Operator access</p>
      <h1 id="sign-in-title" className="display">{signedIn ? 'Confirm it is you' : 'Sign in'}</h1>
      {notice ? <p className="status-note" role="status">{notes[notice]}</p> : null}
      {signedIn ? <div className="access-actions"><a className="secondary-button focus-ring" href="/agents">Back to Agents</a></div> : status === 'sent' ? <>
        <p className="muted">Check your email. If this address is an operator, a sign-in link is on its way. The link works once and expires in 15 minutes.</p>
        <div className="access-actions">
          <button className="quiet-button focus-ring" onClick={() => setStatus('form')} type="button"><ArrowLeft aria-hidden="true" size={17} /> Use another email</button>
        </div>
      </> : <form onSubmit={submit}>
        <p className="muted">{local ? 'Open the RER_OPEN link that rer prints on this computer.' : 'Enter your operator email to receive a one-time sign-in link.'}</p>
        <label className="inspector-field">Operator email<input disabled={!hydrated || status === 'sending'} autoComplete="email" className="text-input" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} /></label>
        {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
        <button className="primary-button focus-ring" disabled={!hydrated || status === 'sending'} type="submit">{status === 'sending' ? 'Requesting…' : 'Send magic link'} <ArrowRight aria-hidden="true" size={17} /></button>
      </form>}
      {signedIn ? null : <p className="access-docs"><a href="/auth/owner-key/signin">Sign in with your owner key</a></p>}
      <p className="access-docs"><a href="/docs">Read the docs</a></p>
    </section></HydrationUnit>
    <NoteIllustration className="access-art" variant="question" />
  </main>
}
