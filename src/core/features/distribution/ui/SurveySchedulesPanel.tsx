import { useEffect, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import type { SurveyScheduleInput } from '../recurrence'
import type { SurveySchedules } from '../surveySchedules'
import { QrKioskControls } from '../../collectors'
import { shortDateTime } from '../../../shared/ui/shortDate'
import { audienceRequest, segmentsPath, type Segment } from './audienceApi'

type SurveyList = Awaited<ReturnType<SurveySchedules['list']>>
const noticeLabels: Record<string, string> = {
  pending: 'Notice pending', sending: 'Sending notice', sent: 'Notice sent',
  failed: 'Notice failed', unknown: 'Notice outcome unknown', cancelled: 'Notice cancelled',
}
const runLabels = { scheduled:'Upcoming', launching:'Launching', launched:'Launched', skipped:'Skipped', failed:'Failed' }

export function SurveySchedulesPanel({ flowId }: { flowId: string }) {
  const root = `/api/app/flows/${encodeURIComponent(flowId)}/surveys`
  const [data,setData] = useState<SurveyList>(), [segments,setSegments] = useState<Segment[]>([])
  const [name,setName] = useState(''), [firstLocal,setFirstLocal] = useState(''), [cron,setCron] = useState('')
  const [channel,setChannel] = useState<SurveyScheduleInput['channel']>('public'), [segmentId,setSegmentId] = useState('')
  const [cadence,setCadence] = useState<SurveyScheduleInput['cadence']>('monthly')
  const [error,setError] = useState(''), [status,setStatus] = useState(''), [busy,setBusy] = useState(false)
  useEffect(() => {
    let active = true
    void Promise.all([audienceRequest<SurveyList>(root), audienceRequest<Segment[]>(segmentsPath)]).then(([schedules,audience]) => {
      if (active) { setData(schedules); setSegments(audience) }
    }).catch((reason: Error) => { if (active) setError(reason.message) })
    return () => { active = false }
  },[root])

  async function mutate(path: string, body: unknown, success: string) {
    setBusy(true); setError(''); setStatus('')
    try {
      await audienceRequest(path, body)
      setData(await audienceRequest<SurveyList>(root))
      setStatus(success)
      return true
    } catch (reason) { setError((reason as Error).message); return false }
    finally { setBusy(false) }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const saved = await mutate(root, {
      name, firstLocal, cadence, channel, ...(cadence === 'cron' ? {cron} : {}), ...(channel === 'email' ? {segmentId} : {}),
    }, 'Survey scheduled.')
    if (saved) setName('')
  }

  return <section className="panel flow-share-panel" aria-labelledby="survey-schedule-title">
    <h2 id="survey-schedule-title">Recurring surveys</h2>
    <p>Use the workspace time zone to repeat this survey. Pencil emails you before each run so you can skip it.</p>
    {error && <p role="alert" className="status-note" data-tone="error">{error}</p>}
    {status && <p role="status" className="status-note">{status}</p>}
    {data && <form onSubmit={event => void submit(event)}>
      <div className="ledger-filters survey-schedule-fields">
        <label className="inspector-field">Schedule name<input className="text-input" required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
        <label className="inspector-field">Repeat<select className="text-input" value={cadence} onChange={event => setCadence(event.target.value as SurveyScheduleInput['cadence'])}>
          <option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="cron">Custom cron</option>
        </select></label>
        <label className="inspector-field">{cadence === 'cron' ? 'Start looking for matches' : 'First run'} ({data.zone})
          <input className="text-input" type="datetime-local" required value={firstLocal} onChange={event => setFirstLocal(event.target.value)} />
        </label>
        {cadence === 'cron' && <label className="inspector-field">Cron expression<input className="text-input" required maxLength={120} placeholder="0 9 1 * *" value={cron} onChange={event => setCron(event.target.value)} />
          <span>Five numeric fields: minute, hour, day of month, month, day of week.</span>
        </label>}
        <label className="inspector-field">Delivery<select className="text-input" value={channel} onChange={event => setChannel(event.target.value as SurveyScheduleInput['channel'])}>
          <option value="public">Fresh public link for each run</option><option value="email">Email a saved segment</option>
        </select></label>
        {channel === 'email' && <label className="inspector-field">Survey segment<select className="text-input" required value={segmentId} onChange={event => setSegmentId(event.target.value)}>
          <option value="">Choose a segment</option>{segments.map(segment => <option key={segment.id} value={segment.id}>{segment.name}</option>)}
        </select></label>}
      </div>
      {channel === 'email' && !segments.length && <p><Link to="/app/audience">Create a segment in Audience</Link></p>}
      <button className="secondary-button focus-ring" disabled={busy} type="submit">Schedule survey</button>
    </form>}
    {data?.schedules.map(schedule => <section key={schedule.id} aria-label={schedule.name}>
      <h3>{schedule.name}</h3>
      <p>{schedule.cadence === 'cron' ? schedule.cron : schedule.cadence} · {schedule.zone} · {schedule.channel === 'email' ? 'Segment email' : 'Public link'}</p>
      {schedule.stoppedAt ? <p>Stopped</p> : !schedule.armed ? <p>Inactive after restoration. Create a new schedule to resume.</p> :
        <button className="quiet-button focus-ring" type="button" disabled={busy}
          onClick={() => void mutate(`${root}/${schedule.id}/stop`,{},'Survey schedule stopped.')}>Stop schedule</button>}
      <ul>{data.occurrences.filter(run => run.scheduleId === schedule.id).map(run => <li key={run.occurrenceId}>
        <strong>{runLabels[run.state]}</strong> · {shortDateTime(run.dueAt,schedule.zone)} · {noticeLabels[run.noticeState]}
        {run.revisionNumber !== null && <> · Revision {run.revisionNumber}</>}
        {run.reason && <p>{run.reason}</p>}
        {run.noticeReason && <p>{run.noticeReason}</p>}
        {run.publicPath && run.collectorId && <><p><a className="quiet-button focus-ring" href={run.publicPath}>Open run link</a>{' '}
          <button className="quiet-button focus-ring" type="button" onClick={() => {
            void navigator.clipboard.writeText(new URL(run.publicPath!,location.origin).href)
              .then(() => setStatus('Survey link copied.')).catch(() => setError('Copy failed. Open the run link to copy its address.'))
          }}>Copy run link</button></p>
          <QrKioskControls flowId={flowId} collectorId={run.collectorId} publicPath={run.publicPath} label={`${schedule.name} · ${shortDateTime(run.dueAt,schedule.zone)}`} />
        </>}
        {run.state === 'scheduled' && !schedule.stoppedAt && !!schedule.armed && <button className="quiet-button focus-ring"
          type="button" disabled={busy} onClick={() => void mutate(`${root}/occurrences/${run.occurrenceId}/skip`,{},'Occurrence skipped.')}>Skip occurrence</button>}
      </li>)}</ul>
    </section>)}
  </section>
}
