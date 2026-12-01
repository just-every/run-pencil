import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../../../app/api'
import type { DraftDiscussionView } from '../draft-discussion'

export function DraftDiscussionPanel({ flowId, stepId, initiallyOpen, lastSavedBy }: { flowId: string; stepId: string; initiallyOpen: boolean; lastSavedBy: string | null }) {
  const [open, setOpen] = useState(initiallyOpen)
  useEffect(() => {
    if (initiallyOpen) setOpen(true)
  }, [initiallyOpen])

  return <details className="draft-discussion" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="focus-ring">
      <span className="draft-discussion-heading">
        <span>Draft comments</span>
        <span className="muted builder-saved-by">{lastSavedBy ? `Last saved by ${lastSavedBy}` : 'No editor recorded for this step.'}</span>
      </span>
    </summary>
    {open ? <Discussion flowId={flowId} stepId={stepId} /> : null}
  </details>
}

function Discussion({ flowId, stepId }: { flowId: string; stepId: string }) {
  const [view, setView] = useState<DraftDiscussionView>()
  const [body, setBody] = useState('')
  const [mention, setMention] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string>()
  const load = async (signal?: AbortSignal) => {
    setError(undefined)
    setBusy(true)
    try {
      setView(await api.draftDiscussion(flowId, stepId, signal))
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : 'Could not load draft comments.')
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [flowId, stepId])

  const change = async (work: () => Promise<unknown>) => {
    setError(undefined)
    setBusy(true)
    try {
      await work()
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update the discussion.')
      setBusy(false)
    }
  }

  const post = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !body.trim()) return
    void change(async () => {
      await api.postDraftComment(flowId, stepId, { body, mentionedOperatorId: mention || null })
      setBody('')
      setMention('')
    })
  }

  return <section aria-label="Draft comments" className="draft-discussion-content" aria-busy={busy}>
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
    {!view && busy ? <p className="muted">Loading comments…</p> : null}
    {view?.comments.length ? <ol className="draft-comment-list">
      {view.comments.map(comment => <li key={comment.id}>
        <p><strong>{comment.author ?? 'Removed operator'}</strong>{comment.mentionedOperator ? <> mentioned <strong>@{comment.mentionedOperator}</strong></> : null}</p>
        <p className="draft-comment-body">{comment.body}</p>
      </li>)}
    </ol> : view ? <p className="muted">No comments yet.</p> : null}
    {view?.thread?.resolvedAt ? <p className="status-note" role="status">{view.thread.resolvedBy ? `Resolved by ${view.thread.resolvedBy}` : 'Resolved'}</p> : null}
    {view?.editable ? <form className="draft-comment-form" onSubmit={post}>
      <label className="inspector-field">Comment<textarea className="text-area" rows={3} maxLength={2000} value={body} onChange={event => setBody(event.target.value)} /></label>
      {view.operators.length ? <label className="inspector-field">Mention an operator<select className="text-input" value={mention} onChange={event => setMention(event.target.value)}>
        <option value="">No mention</option>
        {view.operators.map(operator => <option key={operator.id} value={operator.id}>{operator.name} ({operator.email})</option>)}
      </select></label> : null}
      <button className="secondary-button focus-ring" disabled={busy || !body.trim()} type="submit">Post comment</button>
    </form> : null}
    <div className="builder-actions">
      {view?.editable && view.thread ? <button className="quiet-button focus-ring" disabled={busy} type="button" onClick={() => void change(() => api.resolveDraftDiscussion(flowId, stepId))}>Resolve thread</button> : null}
      {view || error ? <button className="quiet-button focus-ring" disabled={busy} type="button" onClick={() => void load()}>Refresh comments</button> : null}
    </div>
  </section>
}
