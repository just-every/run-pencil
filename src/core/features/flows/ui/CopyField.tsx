import { Copy } from 'lucide-react'
import { useId, useRef, useState, type FocusEvent } from 'react'

export function CopyField({ label, value, multiline = false }: { label: string; value: string; multiline?: boolean }) {
  const id = useId()
  const field = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const [copying, setCopying] = useState(false)
  const [message, setMessage] = useState<string>()
  const [failed, setFailed] = useState(false)
  const copy = async () => {
    if (copying) return
    setCopying(true); setMessage(undefined)
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(value)
      setFailed(false); setMessage(`${label} copied.`)
    } catch {
      field.current?.focus(); field.current?.select()
      setFailed(true); setMessage(`Could not copy automatically. Select and copy the ${label.toLowerCase()} manually.`)
    } finally { setCopying(false) }
  }
  const props = { value, readOnly: true, onFocus: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => event.currentTarget.select() }
  return <div className="flow-share-field">
    <div className="inspector-field"><label htmlFor={id}>{label}</label>{multiline
      ? <textarea {...props} id={id} ref={element => { field.current = element }} className="text-area" rows={4} spellCheck={false} />
      : <input {...props} id={id} ref={element => { field.current = element }} className="text-input" type="url" />}</div>
    <button className="quiet-button focus-ring" disabled={copying} onClick={() => void copy()} type="button"><Copy aria-hidden="true" size={16} />{copying ? 'Copying…' : `Copy ${label.toLowerCase()}`}</button>
    {message ? <p className="status-note" data-tone={failed ? 'error' : 'success'} role={failed ? 'alert' : 'status'}>{message}</p> : null}
  </div>
}
