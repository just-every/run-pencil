import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../app/api'
import type { DraftMention } from './draft-mentions'

export function DraftMentionInbox() {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<DraftMention[]>()
  const [error, setError] = useState<string>()
  const [reading, setReading] = useState<string>()
  const requestVersion = useRef(0)
  const refresh = useCallback(async () => {
    const version = ++requestVersion.current
    try {
      const mentions = await api.draftMentions()
      if (version !== requestVersion.current) return
      setItems(mentions)
      setError(undefined)
    } catch (reason) {
      if (version === requestVersion.current) setError(reason instanceof Error ? reason.message : 'Could not load mentions.')
    }
  }, [])

  useEffect(() => {
    void refresh()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const timer = window.setInterval(onVisible, 15000)
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      ++requestVersion.current
      window.clearInterval(timer)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  const acknowledge = async (id: string) => {
    setReading(id)
    setError(undefined)
    try {
      await api.acknowledgeDraftMention(id)
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not mark the mention as read.')
    } finally {
      setReading(undefined)
    }
  }

  const unread = items?.some(item => !item.readAt) ?? false
  return <>
    <button className="secondary-button focus-ring" type="button" aria-expanded={open} aria-controls="draft-mention-inbox"
      onClick={() => { if (!open) void refresh(); setOpen(!open) }}>
      {unread ? 'Mentions (unread)' : 'Mentions'}
    </button>
    <span className="sr-only" aria-live="polite">{unread ? 'You have unread draft mentions.' : ''}</span>
    <section id="draft-mention-inbox" className="quiet-panel draft-mention-inbox" aria-label="Draft mentions" hidden={!open}>
      {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
      {items?.length ? <ul className="draft-mention-list">
        {items.map(item => <li key={item.id}>
          <p><strong>{item.author ?? 'A former operator'}</strong> mentioned you in <Link className="focus-ring" to="/app/flows/$flowId/builder" params={{ flowId: item.flowId }} search={{ step: item.stepId }} onClick={() => setOpen(false)}>{item.flowTitle}</Link>.</p>
          {item.readAt ? <span className="muted">Read</span> : <button className="quiet-button focus-ring" disabled={Boolean(reading)} type="button" onClick={() => void acknowledge(item.id)}>Mark as read</button>}
        </li>)}
      </ul> : items ? <p className="muted">No draft mentions yet.</p> : !error ? <p className="muted">Loading mentions…</p> : null}
    </section>
  </>
}
