import { CopyField } from './CopyField'
import { SurveyShareControls } from './SurveyShareControls'
import { IdentityLinkFields } from './IdentityLinkFields'
import { QrKioskControls } from '../../collectors'
import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { BuilderDraft } from '../../../app/api'
import type { FormSettings } from '../../../shared/hiddenFields'
import { FlowLinkPreview } from './FlowLinkPreview'

export function flowShareLinks(origin: string, slug: string) {
  return {
    scriptCode: `<script async src="${new URL(`/embed.js?flow=${encodeURIComponent(slug)}`, origin).href}" referrerpolicy="origin"></script>`,
    publicUrl: new URL(`/f/${encodeURIComponent(slug)}`, origin).href,
    embedCode: `<iframe src="${new URL(`/embed/${encodeURIComponent(slug)}`, origin).href}" title="Feedback form" width="100%" height="700" sandbox="allow-scripts allow-forms" referrerpolicy="origin" style="border:0"></iframe>`,
  }
}

export function FlowSharePanel({ draft, disabled, onDirtyChange, onSave }: { draft: BuilderDraft; disabled: boolean; onDirtyChange: (dirty: boolean) => void; onSave: (settings: FormSettings) => Promise<void> }) {
  const { flow } = draft
  const [identifyingPath,setIdentifyingPath]=useState<string>()
  const [origin, setOrigin] = useState<string>()
  useEffect(() => { setOrigin(window.location.origin) }, [])
  const available = flow.status === 'open' || flow.status === 'closed'
  const links = available && origin ? flowShareLinks(origin, flow.slug) : undefined
  return <section id="flow-share-panel" className="panel flow-share-panel" aria-labelledby="flow-share-title">
    <h2 id="flow-share-title">Share this flow</h2>
    {!available ? <p className="muted">{flow.status === 'archived' ? 'This flow is archived. Its public link is unavailable.' : 'Publish this flow before sharing it. An unpublished flow has no public form.'}</p> : <>
      <p className="muted">{flow.status === 'closed' ? 'This flow is closed. Visitors will see the closed page until the flow accepts responses again.' : 'These links open the current published form. Unpublished draft changes are not included.'}</p>
      {links ? <><CopyField key={links.publicUrl} label="Public link" value={links.publicUrl} /><IdentityLinkFields key={flow.draftVersion} flowId={flow.id} slug={flow.slug} onIssued={setIdentifyingPath}/>{identifyingPath ? <CopyField label="Identifying link" value={new URL(identifyingPath,origin).href}/> : null}<QrKioskControls flowId={flow.id} publicPath={new URL(links.publicUrl).pathname} label="Public link" /><CopyField key={links.scriptCode} label="Script embed" value={links.scriptCode} multiline /><CopyField key={links.embedCode} label="Embed code" value={links.embedCode} multiline /></> : <p className="muted" aria-busy="true">Loading sharing links…</p>}
      <p className="muted">Embedding works only on hosts allowed in <Link className="focus-ring" to="/app/settings">Settings</Link>. An empty host list blocks embedding.</p>
      {origin ? <SurveyShareControls key={flow.id} flowId={flow.id} origin={origin} disabled={disabled} /> : null}
    </>}
    <FlowLinkPreview key={flow.draftVersion} draft={draft} publicUrl={origin ? flowShareLinks(origin, flow.slug).publicUrl : undefined} disabled={disabled} onDirtyChange={onDirtyChange} onSave={onSave} />
  </section>
}
