import { StudioPanel, studioApi } from '../../studio/ui'
import { TeamTemplatePicker } from './TeamTemplatePicker'
import { flowTemplates, starterTemplateIds, templatePreview, type FlowTemplateId } from '../../flows'
import { Plus } from 'lucide-react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type DashboardFlow, type WorkspaceSettings } from '../../../app/api'
import { useProtectUnsavedChanges, useUnsavedChanges } from '../../../shared/ui/UnsavedChanges'
import { keepIfSame, useQuietRefresh } from '../../../shared/ui/useQuietRefresh'
import { AppNote } from '../../../app/ui/AppNote'
import { NoteIllustration } from '../../../app/ui/NoteIllustration'
import { FlowCard } from './FlowCard'
import { ReviewDueNotice } from './ReviewDueNotice'
import { TemplatePreview, TemplatePreviewDialog } from './TemplatePreview'

const gallery = flowTemplates.map(item => ({ ...item, branching: templatePreview(item.id).branching }))

function suggestedSlug(title: string) {
  return title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120).replace(/-+$/g, '')
}

export function DashboardPage({ initialData }: { initialData: { flows: DashboardFlow[]; workspace: WorkspaceSettings; hasFlows: boolean } }) {
  const navigate = useNavigate()
  const router = useRouter()
  const [flows, setFlows] = useState(initialData.flows)
  const [workspace, setWorkspace] = useState(initialData.workspace)
  const [hasFlows, setHasFlows] = useState(initialData.hasFlows)
  const [error, setError] = useState<string>()
  const [status, setStatus] = useState<DashboardFlow['status'] | 'active'>('active')
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [slugEdited, setSlugEdited] = useState(false)
  const [showStudio,setShowStudio]=useState(false)
  // Generate with AI is offered only where this installation's AI provider can generate (it is off when no provider is set up).
  const [aiGeneration,setAiGeneration]=useState(false)
  const [showCreate, setShowCreate] = useState(!initialData.hasFlows)
  const createRequested = useRef(false)
  const [teamTemplate,setTeamTemplate]=useState<string>()
  const [template, setTemplate] = useState<FlowTemplateId>()
  const [preview, setPreview] = useState<(typeof gallery)[number]>()
  const [templateSearch, setTemplateSearch] = useState('')
  const [templateCategory, setTemplateCategory] = useState('All categories')
  const [creating, setCreating] = useState(false)
  const [loading, setLoading] = useState(false)
  const [copySaves, setCopySaves] = useState(new Set<string>())
  const onCopySaving = useCallback((id: string, busy: boolean) => {
    setCopySaves((previous) => {
      if (previous.has(id) === busy) return previous
      const next = new Set(previous)
      if (busy) next.add(id); else next.delete(id)
      return next
    })
  }, [])
  const saving = creating || copySaves.size > 0
  const requestVersion = useRef(0)
  const mounted = useRef(true)
  const markSaved = useProtectUnsavedChanges(!!title || !!slug)
  const { dirty } = useUnsavedChanges()

  const load = (requestedStatus = status) => {
    const version = ++requestVersion.current
    setError(undefined); setLoading(true)
    Promise.all([api.dashboard(requestedStatus === 'active' ? undefined : requestedStatus), api.workspace()]).then(([nextFlows, nextWorkspace]) => {
      if (requestVersion.current !== version) return
      setFlows(nextFlows); setWorkspace(nextWorkspace)
      if (nextFlows.length) setHasFlows(true)
    }).catch((reason: unknown) => {
      if (requestVersion.current === version) setError(reason instanceof Error ? reason.message : 'The dashboard could not load.')
    }).finally(() => { if (requestVersion.current === version) setLoading(false) })
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; requestVersion.current++ } }, [])
  useEffect(() => {
    if (!showCreate) return
    let active = true
    void studioApi.options().then(options => { if (active) setAiGeneration(options.provider.state !== 'off') }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'AI generation could not be checked.') })
    return () => { active = false }
  }, [showCreate])
  useEffect(() => {
    setFlows(initialData.flows); setWorkspace(initialData.workspace); setHasFlows(initialData.hasFlows)
    // Loader reconciliation must not undo a New flow click made while it was pending.
    if (initialData.hasFlows && !createRequested.current && !title && !slug) setShowCreate(false)
  }, [initialData])
  useQuietRefresh(() => {
    if (loading || saving) return
    const version = requestVersion.current
    return Promise.all([api.dashboard(status === 'active' ? undefined : status), api.workspace()]).then(([nextFlows, nextWorkspace]) => {
      if (requestVersion.current !== version) return
      setFlows(current => keepIfSame(current, nextFlows)); setWorkspace(current => keepIfSame(current, nextWorkspace))
    })
  })
  const updateList = (nextStatus = status) => {
    if (loading || saving) return
    if (!showCreate && dirty && !window.confirm('Discard unfinished copies and update this list?')) return
    setStatus(nextStatus)
    load(nextStatus)
  }

  const createFlow = async () => {
    setError(undefined); setCreating(true)
    try {
      const input = { title, slug, ...(template ? { template } : {}) }
      const flow = teamTemplate ? await api.createFromTeamTemplate(teamTemplate,{title,slug}) : await api.createFlow(input)
      if (!mounted.current) return
      createRequested.current = false
      setTitle(''); setSlug(''); setSlugEdited(false); setTemplate(undefined); setTeamTemplate(undefined); setShowCreate(false); markSaved()
      await router.invalidate({ filter: match => match.routeId === '/app/' })
      if (!mounted.current) return
      await navigate({ to: '/app/flows/$flowId/builder', params: { flowId: flow.id } })
    } catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'The draft flow could not be created.') }
    finally { if (mounted.current) setCreating(false) }
  }
  const cancel = () => { createRequested.current = false; setShowCreate(false); setTitle(''); setSlug(''); setSlugEdited(false); setTemplate(undefined); setTeamTemplate(undefined); setError(undefined) }

  const openCreate = () => { if (dirty && !window.confirm('Discard the unfinished copy and create a new flow?')) return; createRequested.current = true; setError(undefined); setShowCreate(true) }
  const firstFlow = !hasFlows && status === 'active'
  const selectedTemplate = gallery.find(item => item.id === template)
  const search = templateSearch.trim().toLowerCase()
  const browsing = search !== '' || templateCategory !== 'All categories'
  const shownTemplates = gallery.filter(item => browsing ? (templateCategory === 'All categories' || item.category === templateCategory) && `${item.title} ${item.category}`.toLowerCase().includes(search) : starterTemplateIds.has(item.id) || item.id === template)
  const galleryHint = !browsing ? `Search or choose a category to explore all ${gallery.length} templates.`
    : !shownTemplates.length ? 'No templates match. Try another search or category.'
    : shownTemplates.some(item => item.branching) ? 'Use Preview to try a path without changing your selection.'
    : 'These templates ask everyone the same questions.'

  return <section className="dashboard" aria-labelledby="dashboard-title">
    <header className="dashboard-heading">
      <div><p className="eyebrow">{workspace.name}</p><h1 id="dashboard-title" className="display">Your flows</h1></div>
      <div className="builder-actions dashboard-actions">
        <Link className="secondary-button focus-ring" to="/app/import">Import a form</Link>
        {!showCreate ? <button className="primary-button focus-ring" disabled={loading || saving} type="button" onClick={openCreate}><Plus size={16} aria-hidden="true" /> New flow</button> : null}
      </div>
    </header>
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
    <ReviewDueNotice />
    <nav className="filter-row" aria-label="Filter flows">
      {(['active', 'draft', 'open', 'closed', 'archived'] as const).map((item) => <button aria-pressed={status === item} className="quiet-button focus-ring" data-selected={status === item} key={item} disabled={loading || saving} onClick={() => { if (status !== item) updateList(item) }} type="button">{item === 'active' ? 'All flows' : item[0].toUpperCase() + item.slice(1)}</button>)}
    </nav>
    {flows.length && !showCreate ? <p className="muted dashboard-zone">Times in {workspace.timeZone}</p> : null}
    {showCreate && !showStudio ? <form className="panel dashboard-create-panel" onSubmit={(event) => { event.preventDefault(); void createFlow() }}>
      <div className="dashboard-create">
        {!hasFlows ? <><p className="eyebrow">Ask → Signal → Act</p><h2 className="display">Create your first flow</h2><p className="muted">Ask a clear question, use the answers to make a decision, then act.</p></> : <h2 className="display">New flow</h2>}
        <label className="inspector-field">Flow name<input autoFocus disabled={creating} required className="text-input" onChange={(event) => { const name = event.target.value; setTitle(name); if (!slugEdited) setSlug(suggestedSlug(name)) }} placeholder="Post-visit feedback" value={title} /></label>
        <label className="inspector-field">Public link<input disabled={creating} required maxLength={120} className="text-input" onChange={(event) => { setSlugEdited(true); setSlug(event.target.value) }} placeholder="post-visit-feedback" value={slug} /></label>
        <div className="template-find">
          <label className="inspector-field">Search templates<input className="text-input" type="search" value={templateSearch} onChange={event => setTemplateSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} /></label>
          <label className="inspector-field">Template category<select aria-label="Template category" className="text-input" value={templateCategory} onChange={event => setTemplateCategory(event.target.value)}><option>All categories</option>{[...new Set(flowTemplates.map(item => item.category))].map(category => <option key={category}>{category}</option>)}</select></label>
        </div>
        <p className="muted" role="status">{galleryHint}</p>
        <div role="group" aria-label="Flow templates" className="template-gallery">
          {shownTemplates.map(item => <div className="template-option" key={item.id}>
            <button className="secondary-button focus-ring" aria-pressed={template === item.id} disabled={creating} type="button" onClick={() => { setTeamTemplate(undefined); setTemplate(item.id); setTitle(item.title); setSlug(`${suggestedSlug(item.title)}-${crypto.randomUUID().slice(0, 8)}`); setSlugEdited(false) }}>{item.title}</button>
            {item.branching ? <button className="quiet-button focus-ring" aria-label={`Preview ${item.title}`} aria-haspopup="dialog" disabled={creating} type="button" onClick={() => setPreview(item)}>Preview</button> : null}
          </div>)}
          <button className="secondary-button focus-ring" aria-pressed={!template && !teamTemplate} disabled={creating} type="button" onClick={() => { if (template || teamTemplate) { setTitle(''); setSlug(''); setSlugEdited(false) } setTemplate(undefined); setTeamTemplate(undefined) }}>Blank flow</button>
        </div>
        <TeamTemplatePicker selected={teamTemplate} disabled={creating} onSelect={item=>{setTeamTemplate(item?.id);setTemplate(undefined);if(item){setTitle(item.name);setSlug(`${suggestedSlug(item.name)}-${crypto.randomUUID().slice(0,8)}`);setSlugEdited(false)}}} />
        {selectedTemplate ? <p className="muted">{selectedTemplate.description} You can edit every question before publishing.</p> : null}
        <div className="builder-actions dashboard-create-actions"><button className="primary-button focus-ring" disabled={creating || !title.trim() || !slug.trim()} type="submit"><Plus aria-hidden="true" size={16} /> {creating ? 'Creating…' : 'Create draft flow'}</button>{aiGeneration ? <button className="secondary-button focus-ring" type="button" disabled={creating} onClick={()=>setShowStudio(true)}>Generate with AI</button> : null}<button className="quiet-button focus-ring" disabled={creating} onClick={cancel} type="button">Cancel</button></div>
      </div>
      {selectedTemplate ? <div className="dashboard-create-preview"><TemplatePreview template={selectedTemplate.id} onPreview={() => setPreview(selectedTemplate)} disabled={creating} /><AppNote className="create-note" wideOnly>you can edit every question</AppNote></div> : null}
    </form> : null}
    {preview ? <TemplatePreviewDialog key={preview.id} template={preview} onClose={() => setPreview(undefined)} /> : null}
    {showStudio ? <StudioPanel onClose={()=>{setShowStudio(false);void router.invalidate({filter:match=>match.routeId==='/app/'})}} /> : null}
    {loading ? <p className="status-note" role="status">Updating flows…</p> : null}
    {!loading && !error && !flows.length && !showCreate ? firstFlow
      ? <section className="panel dashboard-empty" aria-labelledby="empty-title"><div className="dashboard-empty__copy"><h2 id="empty-title" className="display">No flows yet</h2><p className="muted">Ask → Signal → Act. Create a flow to ask, make a decision, then act.</p><button className="primary-button focus-ring" disabled={saving} type="button" onClick={openCreate}><Plus size={16} aria-hidden="true" /> New flow</button></div><div className="dashboard-empty__art"><NoteIllustration variant="blank" /><AppNote className="empty-note">ask your first question</AppNote></div></section>
      : <section className="quiet-panel dashboard-filter-empty" aria-labelledby="empty-title"><h2 id="empty-title" className="display">{`No ${status} flows`}</h2><p className="muted">Choose another filter or create a new flow.</p></section> : null}
    {!showCreate && !showStudio ? <div className="flow-grid" aria-busy={loading}>{flows.map((flow) => <FlowCard flow={flow} key={flow.id} refreshing={loading || saving} onSavingChange={onCopySaving} timeZone={workspace.timeZone} />)}</div> : null}
  </section>
}
