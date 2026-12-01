import { canManageRole, roleNames, workspaceRoles, type WorkspaceRole } from '../../../shared/workspaceRoles'
import { LogOut, ShieldCheck, Trash2, UserRoundPlus } from 'lucide-react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { api, ApiError, type Operator } from '../../../app/api'
import { useProtectUnsavedChanges, useUnsavedChanges } from '../../../shared/ui/UnsavedChanges'

type Notice = { tone: 'error' | 'success'; message: string }

export function OperatorAccess({ initialOperators, operatorId, actorRole }: { initialOperators: Operator[]; operatorId: string; actorRole: WorkspaceRole }) {
  const navigate = useNavigate()
  const [operators, setOperators] = useState(initialOperators)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('editor')
  const [changing, setChanging] = useState<string>()
  const [notice, setNotice] = useState<Notice>()
  const [inviting, setInviting] = useState(false)
  const [removing, setRemoving] = useState<string>()
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [sessionEnded, setSessionEnded] = useState(false)
  const [needsEmailProof, setNeedsEmailProof] = useState(false)
  useProtectUnsavedChanges(!!email || !!name || inviteRole !== 'editor')
  const { dirty } = useUnsavedChanges()
  const refresh = async (outcome?: Notice) => {
    try { setOperators(await api.operators()); setNeedsRefresh(false); setNotice(outcome) }
    catch (reason) {
      setNeedsRefresh(true)
      setSessionEnded(reason instanceof ApiError && reason.status === 401)
      setNotice({ tone: 'error', message: `${outcome?.message ?? ''} Access list could not refresh. ${reason instanceof Error ? reason.message : 'Try again.'}`.trim() })
    }
  }
  const invite = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setInviting(true); setNotice(undefined); setNeedsEmailProof(false)
    try {
      await api.inviteOperator({ email, displayName: name, role: inviteRole })
      setEmail(''); setName(''); setInviteRole('editor')
      await refresh({ tone: 'success', message: 'Operator invited. Their sign-in link was sent.' })
    } catch (reason) {
      const needsProof = reason instanceof ApiError && reason.code === 'step_up_required'
      setNeedsEmailProof(needsProof)
      const error: Notice = { tone: 'error', message: needsProof ? 'Before inviting another operator, sign in again using your email link. Then return here and send the invitation.' : reason instanceof Error ? reason.message : 'The operator could not be invited.' }
      setNotice(error)
      if (reason instanceof ApiError && reason.code === 'INVITATION_RECOVERY_REQUIRED') await refresh(error)
    } finally { setInviting(false) }
  }
  const changeRole = async (operator: Operator, role: WorkspaceRole) => {
    if (operator.id === operatorId && !window.confirm(`Change your role to ${roleNames[role]}?${dirty ? ' Unsaved changes will be discarded.' : ''}`)) return
    setChanging(operator.id); setNotice(undefined)
    try {
      await api.changeOperatorRole(operator.id, role)
      if (operator.id === operatorId) window.location.assign('/app')
      else await refresh({ tone: 'success', message: `${operator.displayName} is now ${roleNames[role]}.` })
    } catch (reason) {
      setNotice({ tone: 'error', message: reason instanceof Error ? reason.message : 'The role could not be changed.' })
    } finally { setChanging(undefined) }
  }
  const remove = async (operator: Operator) => {
    const self = operator.id === operatorId
    const message = self ? `Remove your operator access? Your session will end.${dirty ? ' Unsaved changes will be discarded.' : ''}` : `Remove ${operator.displayName}? Their sessions and sign-in credentials will be erased.`
    if (!window.confirm(message)) return
    setRemoving(operator.id); setNotice(undefined)
    try {
      await api.removeOperator(operator.id)
      if (self) await navigate({ to: '/signin', search: { notice: 'access-removed' }, ignoreBlocker: true })
      else await refresh({ tone: 'success', message: `${operator.displayName} was removed.` })
    } catch (reason) { setNotice({ tone: 'error', message: reason instanceof Error ? reason.message : 'The operator could not be removed.' }) }
    finally { setRemoving(undefined) }
  }
  return <section className="panel settings-card" aria-labelledby="operators-title">
    <header className="card-title"><ShieldCheck aria-hidden="true" size={22} strokeWidth={1.75} /><h2 className="display" id="operators-title">Operator access</h2></header>
    {notice ? <p className="status-note" data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.message}</p> : null}
    {needsEmailProof ? <a className="secondary-button focus-ring" href="/signin" target="_blank" rel="noopener">Sign in again in a new tab</a> : null}
    {needsRefresh && !sessionEnded ? <button className="quiet-button focus-ring" type="button" onClick={() => void refresh()}>Reload operators</button> : null}
    {sessionEnded ? <Link className="secondary-button focus-ring" to="/signin">Sign in again</Link> : null}
    <div className="operator-list">
      {operators.map(operator => {
        const self = operator.id === operatorId
        const manageable = canManageRole(actorRole, operator.role)
        const lastOwner = operator.role === 'owner' && operators.filter(person => person.role === 'owner').length === 1
        const canRemove = !lastOwner && operators.length > 1 && (self || (manageable && !operator.isSetupOperator))
        const busy = !!removing || !!changing || sessionEnded || needsRefresh
        return <article aria-label={operator.email} className="quiet-panel operator-row" key={operator.id}>
          <div><strong className="operator-name">{operator.displayName}{self ? ' · you' : ''}{operator.isSetupOperator ? ' · set up this workspace' : ''}</strong><span className="muted operator-email">{operator.email}</span></div>
          {manageable && !lastOwner ? <label className="inspector-field">Role
            <select className="text-input" aria-label={`Role for ${operator.displayName}`} value={operator.role} disabled={busy}
              onChange={event => void changeRole(operator, event.target.value as WorkspaceRole)}>
              {workspaceRoles.filter(role => canManageRole(actorRole, role)).map(role => <option key={role} value={role}>{roleNames[role]}</option>)}
            </select>
          </label> : <span className="muted">{lastOwner ? 'Only Owner' : roleNames[operator.role]}</span>}
          {canRemove ? <button className="quiet-button danger-quiet focus-ring" type="button"
            aria-label={self ? undefined : `Remove ${operator.displayName}`} disabled={busy} onClick={() => void remove(operator)}>
            {self ? <LogOut aria-hidden="true" size={15} /> : <Trash2 aria-hidden="true" size={15} />}
            {removing === operator.id ? (self ? 'Leaving…' : 'Removing…') : (self ? 'Leave workspace' : 'Remove')}
          </button> : null}
        </article>
      })}
    </div>
    <form className="operator-invite" onSubmit={invite}>
      <p className="eyebrow">Invite an operator</p>
      <label className="inspector-field">Name<input disabled={sessionEnded || inviting} autoComplete="name" className="text-input" onChange={(event) => setName(event.target.value)} required value={name} /></label>
      <label className="inspector-field">Email<input disabled={sessionEnded || inviting} autoComplete="email" className="text-input" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} /></label>
      <label className="inspector-field">Role<select className="text-input" disabled={sessionEnded || inviting} value={inviteRole}
        onChange={event => setInviteRole(event.target.value as WorkspaceRole)}>
        {workspaceRoles.filter(role => role !== 'owner' && canManageRole(actorRole, role)).map(role => <option key={role} value={role}>{roleNames[role]}</option>)}
      </select></label>
      <button className="secondary-button operator-invite-button focus-ring" disabled={inviting || sessionEnded} type="submit"><UserRoundPlus aria-hidden="true" size={16} /> {inviting ? 'Sending…' : 'Invite operator'}</button>
    </form>
  </section>
}
