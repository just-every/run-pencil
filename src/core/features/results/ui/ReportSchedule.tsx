import { useEffect, useState, type FormEvent } from 'react'
import type { ReportCadence, ReportDeliveryStatus, ReportScheduleSettings } from '../../reporting'
import { savedReportApi } from './savedReportApi'

const deliveryLabel: Record<ReportDeliveryStatus, string> = {
  sending: 'Sending', sent: 'Sent', failed: 'Failed', unknown: 'Delivery unconfirmed', cancelled: 'Cancelled',
}

export function ReportSchedule({ viewId }: { viewId: string }) {
  const [settings, setSettings] = useState<ReportScheduleSettings>()
  const [cadence, setCadence] = useState<ReportCadence>('weekly')
  const [operatorIds, setOperatorIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    void savedReportApi.schedule(viewId).then(value => {
      if (!current) return
      setSettings(value)
      const saved = value.schedule
      if (saved) {
        setCadence(saved.cadence)
        setOperatorIds(value.operators.filter(operator => saved.recipients.some(recipient => recipient.operatorId === operator.id)).map(operator => operator.id))
      }
    }).catch(reason => { if (current) setError((reason as Error).message) })
    return () => { current = false }
  }, [viewId])

  const update = async (event?: FormEvent) => {
    event?.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (event) setSettings(await savedReportApi.saveSchedule(viewId, { cadence, operatorIds }))
      else {
        await savedReportApi.pauseSchedule(viewId)
        setSettings(await savedReportApi.schedule(viewId))
      }
    } catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }

  const schedule = settings?.schedule
  const editingDisabled = busy || Boolean(settings?.unavailableReason)
  return <details className="report-schedule">
    <summary>Schedule report email</summary>
    <p>Pencil emails protected figures from this saved cutoff during workspace sending hours. Operators sign in to open the full saved view.</p>
    {error ? <p role="alert">{error}</p> : null}
    {settings ? <>
      <p role="status">{schedule?.enabled ? `Next due ${schedule.nextDueDate} (${schedule.timeZone})` : schedule ? 'Schedule paused' : 'No email scheduled'}</p>
      {settings.unavailableReason ? <p>{settings.unavailableReason}</p> : settings.ownerOnly ? <p>This installation’s mail relay delivers only to the configured owner.</p> : null}
      <form className="report-form" onSubmit={update}>
        <label className="inspector-field">Frequency<select className="text-input" disabled={editingDisabled} value={cadence} onChange={event => setCadence(event.target.value as ReportCadence)}>
          <option value="weekly">Weekly on Monday</option><option value="monthly">Monthly on the first</option>
        </select></label>
        <fieldset disabled={editingDisabled}><legend>Recipients</legend>
          {settings.operators.map(operator => {
            const previous = schedule?.recipients.find(recipient => recipient.operatorId === operator.id)
            return <label key={operator.id}><input type="checkbox" checked={operatorIds.includes(operator.id)}
              onChange={event => setOperatorIds(event.target.checked ? [...operatorIds, operator.id] : operatorIds.filter(id => id !== operator.id))} />
              <span>{operator.displayName} ({operator.email}){previous?.lastStatus ? <small><br />{deliveryLabel[previous.lastStatus]} · {previous.lastDueDate}</small> : null}</span>
            </label>
          })}
          {!settings.operators.length ? <p>No active operators are available.</p> : null}
        </fieldset>
        <button className="secondary-button focus-ring" type="submit" disabled={editingDisabled || !operatorIds.length}>Save email schedule</button>
      </form>
      {schedule?.enabled ? <button className="quiet-button focus-ring" type="button" disabled={busy} onClick={() => void update()}>Pause schedule</button> : null}
    </> : null}
  </details>
}
