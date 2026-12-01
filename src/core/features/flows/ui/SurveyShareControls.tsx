import { useState, type FormEvent } from 'react'
import { api } from '../../../app/api'
import { surveySettings, surveyWorkspaceSettings, type SurveySettings, type SurveyWorkspaceSettings } from '../../embedding/survey-model'
import { CopyField } from './CopyField'

type Workspace = SurveyWorkspaceSettings & { workspaceId: string }
type Notice = { text: string; failed?: boolean }

export function SurveyShareControls({ flowId, origin, disabled }: { flowId: string; origin: string; disabled: boolean }) {
  const [survey, setSurvey] = useState<SurveySettings>()
  const [workspace, setWorkspace] = useState<Workspace>()
  const [attributes, setAttributes] = useState('{}')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>()

  async function load() {
    if (busy) return
    setBusy(true)
    setNotice(undefined)
    try {
      const [survey, workspace] = await Promise.all([api.targetedSurvey(flowId), api.surveyWorkspaceSettings()])
      setSurvey(survey)
      setAttributes(JSON.stringify(survey.attributes, null, 2))
      setWorkspace(workspace)
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Survey settings could not be loaded.', failed: true })
    } finally { setBusy(false) }
  }

  async function saveSurvey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    let parsed: unknown
    try { parsed = JSON.parse(attributes) } catch {
      setNotice({ text: 'Use a JSON object for matching attributes, such as {"plan":"pro"}.', failed: true })
      return
    }
    const input = surveySettings.safeParse({ ...survey, attributes: parsed })
    if (!input.success) {
      setNotice({ text: 'Check the page path, event name, attribute values and cooldown.', failed: true })
      return
    }
    setBusy(true)
    setNotice(undefined)
    try {
      setSurvey(await api.saveTargetedSurvey(flowId, input.data))
      setNotice({ text: 'Survey targeting saved for the published flow.' })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Survey targeting could not be saved.', failed: true })
    } finally { setBusy(false) }
  }

  async function saveWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = surveyWorkspaceSettings.safeParse({
      cooldownDays: workspace?.cooldownDays, publicKey: workspace?.publicKey?.trim() || null, version: workspace?.version,
    })
    if (!input.success) {
      setNotice({ text: 'Enter a cooldown from 0 to 365 days and, if signing identities, a 43-character Ed25519 public key.', failed: true })
      return
    }
    setBusy(true)
    setNotice(undefined)
    try {
      setWorkspace(await api.saveSurveyWorkspaceSettings(input.data))
      setNotice({ text: 'Workspace survey settings saved.' })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Workspace survey settings could not be saved.', failed: true })
    } finally { setBusy(false) }
  }

  const unavailable = disabled || busy
  return <details onToggle={event => { if (event.currentTarget.open && !survey) void load() }}>
    <summary className="focus-ring">Targeted in-product surveys</summary>
    {survey && workspace ? <>
      <form onSubmit={saveSurvey}>
        <fieldset disabled={unavailable} className="plain-fieldset">
          <legend>This survey</legend>
          <p className="muted">Surveys use the current open published form and require an allowed embed host.</p>
          <label><input type="checkbox" checked={survey.enabled} onChange={e => setSurvey({ ...survey, enabled: e.target.checked })} /> Enable targeted survey</label>
          <label className="inspector-field">Page path<input className="text-input" maxLength={1500} placeholder="/account" value={survey.path} onChange={e => setSurvey({ ...survey, path: e.target.value })} /></label>
          <p className="muted">Leave the path blank to match any page.</p>
          <label className="inspector-field">Trigger event<input className="text-input" maxLength={120} placeholder="checkout.completed" value={survey.event} onChange={e => setSurvey({ ...survey, event: e.target.value })} /></label>
          <p className="muted">Leave the event blank to use the SDK’s page trigger.</p>
          <label className="inspector-field">Matching attributes (JSON)<textarea className="text-area" rows={3} value={attributes} onChange={e => setAttributes(e.target.value)} spellCheck={false} /></label>
          <label className="inspector-field">Sample percentage<input className="text-input" type="number" required min={0} max={100} value={Number.isNaN(survey.samplePercent) ? '' : survey.samplePercent} onChange={e => setSurvey({ ...survey, samplePercent: e.target.valueAsNumber })} /></label>
          <label className="inspector-field">Days between displays of this survey<input className="text-input" type="number" required min={0} max={365} value={Number.isNaN(survey.cooldownDays) ? '' : survey.cooldownDays} onChange={e => setSurvey({ ...survey, cooldownDays: e.target.valueAsNumber })} /></label>
          <button className="secondary-button focus-ring" type="submit">Save survey targeting</button>
        </fieldset>
      </form>
      <form onSubmit={saveWorkspace}>
        <fieldset disabled={unavailable} className="plain-fieldset">
          <legend>All surveys in this workspace</legend>
          <p className="muted">A cooldown of 0 turns off that limit. Anonymous visitors are counted per browser and host. Signed visitors are also counted across devices.</p>
          <label className="inspector-field">Days between any two surveys<input className="text-input" type="number" required min={0} max={365} value={Number.isNaN(workspace.cooldownDays) ? '' : workspace.cooldownDays} onChange={e => setWorkspace({ ...workspace, cooldownDays: e.target.valueAsNumber })} /></label>
          <label className="inspector-field">Host signing public key (optional)<input className="text-input" value={workspace.publicKey ?? ''} onChange={e => setWorkspace({ ...workspace, publicKey: e.target.value })} autoComplete="off" spellCheck={false} /></label>
          <button className="secondary-button focus-ring" type="submit">Save workspace survey settings</button>
        </fieldset>
      </form>
      <CopyField label="Survey SDK" value={`<script src="${new URL('/survey.js?workspace=' + encodeURIComponent(workspace.workspaceId), origin).href}" defer referrerpolicy="origin"></script>`} multiline />
      <p><a className="focus-ring" href="/docs/publish-and-share#targeted-in-product-surveys">Install the survey SDK and sign host identities</a></p>
    </> : busy ? <p className="muted" role="status">Loading survey settings…</p>
      : <button className="quiet-button focus-ring" type="button" onClick={() => void load()}>Load survey settings</button>}
    {notice ? <p className="status-note" data-tone={notice.failed ? 'error' : 'success'} role={notice.failed ? 'alert' : 'status'}>{notice.text}</p> : null}
  </details>
}
