import { useRef, useState, type FormEvent } from 'react'
import type { LedgerResponse } from '../../../app/api'
import { pdfLimits, type PdfMapping } from '../pdf-input'
import { submissionPdfUrl } from './client'

async function requestPdf(path: string, options?: RequestInit) {
  const response = await fetch(path, { credentials: 'same-origin', ...options })
  if (response.ok) return response
  const error = await response.json().catch(() => ({})) as { message?: string }
  throw new Error(error.message ?? (response.status === 401 ? 'Sign in again to download this submission.' : 'The PDF could not be prepared.'))
}

function savePdf(blob: Blob, response: Response) {
  const url = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = url
  link.download = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'pencil-submission.pdf'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function SubmissionPdf({ flowId, row }: { flowId: string; row: LedgerResponse }) {
  const [layout, setLayout] = useState('')
  const [question, setQuestion] = useState('')
  const [file, setFile] = useState<File>()
  const [fields, setFields] = useState<string[]>([])
  const [mapping, setMapping] = useState<PdfMapping>([])
  const [busy, setBusy] = useState<'download' | 'fields'>()
  const [error, setError] = useState<string>()
  const editor = useRef<HTMLTextAreaElement>(null)
  const path = submissionPdfUrl(flowId, row.id)
  const questions = [...row.answers, ...row.omittedQuestions].sort((a, b) => a.position - b.position)
  const questionOptions = questions.map(item => <option key={item.stepId} value={item.stepId}>{item.position + 1}. {item.label}</option>)

  function insertAnswer() {
    const input = editor.current
    if (!input || !question) return
    const token = `{{${question}}}`
    const next = layout.slice(0, input.selectionStart) + token + layout.slice(input.selectionEnd)
    if (next.length > pdfLimits.layout) {
      setError('Shorten the layout before inserting another answer.')
      return
    }
    setError(undefined)
    const end = input.selectionStart + token.length
    setLayout(next)
    input.focus()
    requestAnimationFrame(() => input.setSelectionRange(end, end))
  }

  function templateBody() {
    const body = new FormData()
    if (file) body.set('template', file)
    return body
  }

  async function inspect(event: FormEvent) {
    event.preventDefault()
    if (!file || busy) return
    setError(undefined)
    setFields([])
    setMapping([])
    if (file.size > pdfLimits.templateBytes) { setError('Choose a fillable PDF up to 2 MiB.'); return }
    setBusy('fields')
    try {
      const response = await requestPdf(path + '/fields', { method: 'POST', body: templateBody() })
      setFields((await response.json() as { fields: string[] }).fields)
    } catch (problem) {
      setError((problem as Error).message)
    } finally {
      setBusy(undefined)
    }
  }

  async function download(kind: 'default' | 'layout' | 'template') {
    if (busy) return
    setError(undefined)
    setBusy('download')
    try {
      let response: Response
      if (kind === 'layout') {
        response = await requestPdf(path + '/layout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ layout }) })
      } else if (kind === 'template') {
        const body = templateBody()
        body.set('mapping', JSON.stringify(mapping))
        response = await requestPdf(path + '/template', { method: 'POST', body })
      } else {
        response = await requestPdf(path)
      }
      savePdf(await response.blob(), response)
    } catch (problem) {
      setError((problem as Error).message)
    } finally {
      setBusy(undefined)
    }
  }

  return <section className="submission-pdf" aria-label="Submission PDF">
    <button className="secondary-button focus-ring" type="button" disabled={!!busy} onClick={() => void download('default')}>Download PDF</button>
    <details>
      <summary className="focus-ring">Custom PDF layout</summary>
      <form onSubmit={event => { event.preventDefault(); void download('layout') }}>
        <label className="inspector-field">Layout text
          <textarea className="text-area" ref={editor} value={layout} maxLength={pdfLimits.layout} required onChange={event => setLayout(event.target.value)} />
        </label>
        <label className="inspector-field">Question to insert
          <select className="text-input" value={question} onChange={event => setQuestion(event.target.value)}>
            <option value="">Choose a question</option>{questionOptions}
          </select>
        </label>
        <div className="builder-actions">
          <button className="quiet-button focus-ring" type="button" disabled={!question || !!busy} onClick={insertAnswer}>Insert answer</button>
          <button className="secondary-button focus-ring" type="submit" disabled={!layout.trim() || !!busy}>Download custom PDF</button>
        </div>
      </form>
    </details>
    <details>
      <summary className="focus-ring">Fill a PDF template</summary>
      <form onSubmit={event => void inspect(event)}>
        <label className="inspector-field">Fillable PDF with editable text fields (up to 2 MiB)
          <input type="file" accept="application/pdf,.pdf" disabled={!!busy} onChange={event => {
            setFile(event.target.files?.[0]); setFields([]); setMapping([]); setError(undefined)
          }} />
        </label>
        <button className="quiet-button focus-ring" type="submit" disabled={!file || !!busy}>Read PDF fields</button>
      </form>
      {fields.length ? <form onSubmit={event => { event.preventDefault(); void download('template') }}>
        {fields.map(field => <label key={field} className="inspector-field">
          {field}
          <select className="text-input" disabled={!!busy} value={mapping.find(entry => entry.field === field)?.stepId ?? ''} onChange={event => {
            const stepId = event.target.value
            setMapping(previous => [...previous.filter(entry => entry.field !== field), ...(stepId ? [{ field, stepId }] : [])])
          }}>
            <option value="">Keep template value</option>{questionOptions}
          </select>
        </label>)}
        <button className="secondary-button focus-ring" type="submit" disabled={!mapping.length || !!busy}>Download filled PDF</button>
      </form> : null}
    </details>
    {busy ? <p role="status">{busy === 'fields' ? 'Reading PDF fields…' : 'Preparing PDF…'}</p> : null}
    {error ? <p role="alert" className="status-note" data-tone="error">{error}</p> : null}
  </section>
}
