import type { AuditService } from '../audit'
import { ConflictError, ForbiddenError, PencilError, ValidationError } from '../../shared/errors'
import type { AuthRepository } from './repository'
import { createOperatorAuth, type OperatorAuth, type MailSender } from '../../../base/operator-auth/index.mjs'
import { baseMailSender } from '../../platform/mail/base.server'
import type { PencilPlatform } from '../../platform/runtime'
import { sendAuthMail } from './mailDelivery'
import { nativeAuthConfiguration } from './native-config'
import { invitationWitness, productAdmission, type InvitationAdmission } from './product-admission'
import { can, canManageRole, type WorkspaceRole } from '../../shared/workspaceRoles'

export type AuthRuntimeConfiguration = { readonly appOrigin: string }

function normalizeEmail(value: string) {
  const email = value.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Enter a valid operator email address.')
  }
  return email
}

export class AuthService {
  private invitation?: Omit<InvitationAdmission, 'tokenId'> & { email: string; role: WorkspaceRole }
  private readonly deliveredInvitations = new Set<string>()
  readonly native: OperatorAuth
  private readonly binding: D1Database
  constructor(
    private readonly repository: AuthRepository,
    platform: PencilPlatform,
    private readonly audit: Pick<AuditService, 'record'>,
    sender: MailSender = baseMailSender(platform.configuration.mail, platform.databaseBinding),
  ) {
    this.binding = platform.databaseBinding
    const config = platform.configuration
    const native = createOperatorAuth({ db: this.binding,
      config: nativeAuthConfiguration(config),
      mailSender: { send: async message => {
        await this.attachTokenOperator(message.deliveryId)
        const target = await this.repository.findOperatorByEmail(message.to[0])
        if (target) await this.audit.record({ workspaceId: target.workspaceId, kind: 'auth.magic_link_prepared', subjectType: 'operator', subjectId: target.id, details: { feature: 'operator-auth' } })
        const result = await sendAuthMail(sender, message, { audit: this.audit, operator: target, configuration: config })
        if (result.status === 'accepted' || result.status === 'development') {
          const operator = await this.repository.findOperatorByEmail(message.to[0])
          if (operator) await this.audit.record({ workspaceId: operator.workspaceId, kind: 'auth.magic_link_sent', subjectType: 'operator', subjectId: operator.id, details: { provider: result.provider, providerMessageId: result.providerMessageId } })
        }
        return result
      } },
      clientIp: request => config.isLocalDevelopment ? 'loopback' : request.headers.get('CF-Connecting-IP') ?? '',
      rolePolicy: async ({ action, actor }) => {
        if (action !== 'operators:invite') return false
        const operator = await this.repository.findOperatorByAuthId(actor.id)
        if (!operator || !can(operator.role, 'manage operators')) return false
        const invitation = this.invitation
        return !invitation || (operator.id === invitation.actorOperatorId && canManageRole(operator.role, invitation.role))
      },
    })
    this.native = { ...native, bootstrap: async (request, input) => {
      const result = await native.bootstrap(request, input)
      await this.attachOperator(result.operator.id, true)
      return result
    } }
  }

  private async attachTokenOperator(tokenId: string) {
    const invitation = this.invitation
    if (!invitation) return
    const token = await this.binding.prepare(`SELECT t.operator_id FROM oa_tokens t JOIN oa_operators o ON o.id=t.operator_id
      WHERE t.id=? AND t.kind='invite' AND o.email=?`).bind(tokenId, invitation.email).first<{ operator_id: string }>()
    if (!token) throw new Error('The invitation does not match its intended recipient.')
    const input = { ...invitation, tokenId }
    const admission = productAdmission(this.binding, token.operator_id, false, invitation.role, input)
    const witness = invitationWitness(input, token.operator_id, invitation.role)
    const results = await this.binding.batch([...admission.statements, this.binding.prepare(`SELECT p.id FROM operators p
      JOIN operator_auth_links l ON l.operator_id=p.id WHERE l.auth_id=? AND p.workspace_id=? AND p.role=? AND EXISTS (${witness.sql})`)
      .bind(token.operator_id, invitation.workspaceId, invitation.role, ...witness.args)])
    if (results[0].meta.changes > 0) this.deliveredInvitations.add(admission.operatorId)
    if (!results.at(-1)?.results.length) throw new Error('The recipient or invitation authority changed.')
  }

  private async attachOperator(authId: string, setup: boolean) {
    const linked = await this.binding.prepare('SELECT operator_id FROM operator_auth_links WHERE auth_id=?').bind(authId).first()
    if (linked) return
    const admission = productAdmission(this.binding, authId, setup)
    const [inserted] = await this.binding.batch(admission.statements)
    if (inserted.meta.changes > 0) return admission.operatorId
  }

  async ensureSetupOperator(input: { workspaceId: string; email: string }) {
    const email = normalizeEmail(input.email)
    const now = new Date().toISOString()
    const initialized = await this.repository.initializeSetupOperator({ workspaceId: input.workspaceId, email, now })
    if (initialized.kind === 'missing-workspace') throw new PencilError('SETUP_OPERATOR_CONFLICT', 'The configured setup workspace could not be found.')
    if (initialized.kind === 'conflict') throw new PencilError('SETUP_OPERATOR_CONFLICT', 'The configured setup operator belongs to a different workspace.')
    if (initialized.kind !== 'initialized') return undefined

    await this.audit.record({
      workspaceId: input.workspaceId,
      kind: 'operator.setup_bootstrapped',
      subjectType: 'operator',
      subjectId: initialized.operatorId,
      details: {},
    })
    return initialized.operatorId
  }

  async needsBootstrap() {
    return !await this.binding.prepare('SELECT id FROM oa_operators LIMIT 1').first()
  }

  async inviteOperator(input: { workspaceId: string; actorOperatorId: string; actorRole: WorkspaceRole; role?: WorkspaceRole; email: string; displayName: string; runtime: AuthRuntimeConfiguration; request: Request }) {
    const email = normalizeEmail(input.email)
    const displayName = input.displayName.trim()
    if (!displayName || displayName.length > 100) throw new ValidationError('Enter an operator name of at most 100 characters.')

    const role = input.role ?? (input.actorRole === 'owner' ? 'admin' : 'editor')
    if (role === 'owner') throw new ValidationError('Invite the operator first. You can assign Owner after they accept.')
    if (!canManageRole(input.actorRole, role)) throw new ForbiddenError('Your workspace role does not have permission to assign this role.')

    let created: Awaited<ReturnType<AuthRepository['findOperatorByEmail']>>
    try {
      const existing = await this.repository.findOperatorByEmail(email)
      if (existing && (existing.workspaceId !== input.workspaceId || existing.role !== role)) {
        throw new ConflictError('That address is already in use. Review the operator list.')
      }
      await this.native.requireStepUp(input.request, 'owner:transfer')
      this.invitation = { email, role, workspaceId: input.workspaceId, actorOperatorId: input.actorOperatorId }
      await this.native.invite(input.request, { email, displayName, role: 'member' })
      created = await this.repository.findOperatorByEmail(email)
      if (!created || created.workspaceId !== input.workspaceId || created.role !== role) throw new ConflictError('The invitation or role changed. Reload the operator list.')
      await this.audit.record({
        workspaceId: input.workspaceId,
        kind: 'operator.invited',
        actorOperatorId: input.actorOperatorId,
        subjectType: 'operator',
        subjectId: created.id,
        details: {},
      })
    } catch (error) {
      created = await this.repository.findOperatorByEmail(email)
      if (!created || !this.deliveredInvitations.delete(created.id)) throw error
      let cleanup: Awaited<ReturnType<AuthRepository['discardUninvitedOperator']>>
      try { cleanup = await this.repository.discardUninvitedOperator(input.workspaceId, created.id) }
      catch {
        throw new PencilError('INVITATION_RECOVERY_REQUIRED', 'The invitation could not finish and its cleanup could not complete. Operator access may remain; reload the operator list before retrying.')
      }
      if (cleanup === 'protected') {
        // Delivery may have completed before the inviter removed themselves.
        // Never revoke the last remaining or setup operator during recovery.
        let recoveryAudited = true
        try {
          await this.audit.record({ workspaceId: input.workspaceId, kind: 'operator.invitation_retained',
            actorOperatorId: input.actorOperatorId, subjectType: 'operator', subjectId: created.id,
            details: { reason: 'last-or-setup-operator-protection' } })
        } catch { recoveryAudited = false }
        throw new PencilError('INVITATION_RECOVERY_REQUIRED', `The invitation could not finish. The added operator remains to preserve protected workspace access. Sign in again to review operators before retrying.${recoveryAudited ? '' : ' The recovery audit could not be recorded.'}`)
      }
      throw error
    } finally { this.invitation = undefined }
    this.deliveredInvitations.delete(created.id)
    return { id: created.id }
  }

  async listOperators(workspaceId: string) {
    return this.repository.listOperators(workspaceId)
  }

  async removeOperator(input: { workspaceId: string; actorOperatorId: string; targetOperatorId: string }) {
    const result = await this.repository.removeOperator(input)
    if (result === 'missing') throw new ValidationError('That operator no longer exists in this workspace.')
    if (result === 'setup-protected') throw new ForbiddenError('The setup operator can remove themselves, but no other operator can remove them.')
    if (result === 'role-protected') throw new ForbiddenError('Your workspace role does not have permission to remove this operator.')
    if (result === 'last-owner') throw new ForbiddenError('The last Owner cannot be removed.')
    if (result === 'last-operator') throw new ForbiddenError('The last operator cannot be removed.')

  }

  async changeOperatorRole(input: { workspaceId: string; actorOperatorId: string; targetOperatorId: string; role: WorkspaceRole }) {
    const result = await this.repository.changeOperatorRole(input)
    if (result === 'missing') throw new PencilError('NOT_FOUND', 'That operator does not exist in this workspace.')
    if (result === 'role-protected') throw new ForbiddenError('Your workspace role does not have permission to assign this role or change this operator’s role.')
    if (result === 'pending') throw new ConflictError('This operator must accept their invitation before becoming Owner.')
    if (result === 'last-owner') throw new ForbiddenError('The last Owner cannot be demoted.')
    if (result === 'changed') throw new ConflictError('Operator access changed. Reload the list before trying again.')
  }

  async expireSessions(now: string, limit: number) {
    const result = await this.binding.prepare('DELETE FROM oa_sessions WHERE id IN (SELECT id FROM oa_sessions WHERE expires_at <= ? ORDER BY expires_at,id LIMIT ?)').bind(Date.parse(now), limit).run()
    await this.binding.prepare('DELETE FROM oa_limits WHERE window < ?').bind(Math.floor(Date.parse(now) / (15 * 60_000)) - 1).run()
    return result.meta.changes
  }

  async getSession(request: Request) {
    const session = await this.native.getSession(request)
    if (!session) return undefined
    const operator = await this.repository.findOperatorByAuthId(session.operatorId)
    if (!operator) return undefined
    return { id: session.id, expiresAt: new Date(session.expiresAt).toISOString(), operatorId: operator.id,
      email: operator.email, displayName: operator.displayName, workspaceId: operator.workspaceId, role: operator.role }
  }
}
