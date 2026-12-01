import { useState } from 'react'
import { useSpanish } from '../../../shared/ui/RespondentLanguage'

export function SaveResponse({ disabled, onSave }: { disabled: boolean; onSave: (email: string) => Promise<{ expiresAt: string }> }) {
  const spanish = useSpanish()
  const label = spanish ? 'Guardar y terminar más tarde' : 'Save and finish later'
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [expires, setExpires] = useState<string>()
  if (!open) return <button className="quiet-button focus-ring respondent-save" disabled={disabled} type="button" onClick={() => setOpen(true)}>{label}</button>
  const expiry = expires && new Intl.DateTimeFormat(spanish ? 'es-US' : undefined, { dateStyle: 'medium' }).format(new Date(expires))
  return <section className="privacy-card respondent-save-panel" aria-label={label}>
    <div>
      <h2>{spanish ? 'Termina cuando estés listo' : 'Finish when you’re ready'}</h2>
      {expires ? <><p role="status">{spanish ? `Tus respuestas están guardadas. Revisa tu correo para encontrar el enlace privado. Puedes usarlo en otro dispositivo hasta el ${expiry} o hasta que se cierre el formulario.` : `Your answers are saved. Check your email for a private link that works on another device until ${expiry}, or until this form closes.`}</p><button className="secondary-button focus-ring" type="button" onClick={() => { setOpen(false); setExpires(undefined) }}>{spanish ? 'Continuar ahora' : 'Continue now'}</button></> :
        <form onSubmit={async event => {
          event.preventDefault(); setBusy(true); setError(undefined)
          try { const saved = await onSave(email); setExpires(saved.expiresAt); setEmail('') }
          catch (reason) { setError(reason instanceof Error ? reason.message : spanish ? 'No se pudieron guardar tus respuestas. Inténtalo de nuevo.' : 'Your answers could not be saved. Try again.') }
          finally { setBusy(false) }
        }}>
          <p>{spanish ? 'Guarda tus respuestas y recibe por correo un enlace privado para continuar. Esta dirección solo se usa para enviar ese enlace y es independiente del correo que escribas como respuesta al formulario.' : 'Save the answers you have entered and email yourself a private resume link. This address is used only for that link and is separate from any email answer in this form.'}</p>
          <label className="inspector-field">{spanish ? 'Correo para recibir el enlace' : 'Email for your resume link'}<input className="text-input" type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} /></label>
          {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
          <div className="builder-actions"><button className="primary-button focus-ring" disabled={disabled || busy} type="submit">{busy ? (spanish ? 'Guardando…' : 'Saving…') : (spanish ? 'Enviar enlace por correo' : 'Email resume link')}</button><button className="quiet-button focus-ring" disabled={busy} type="button" onClick={() => setOpen(false)}>{spanish ? 'Seguir respondiendo' : 'Keep answering'}</button></div>
        </form>}
    </div>
  </section>
}
