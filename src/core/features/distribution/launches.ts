import type { Trust } from '../../../base/agent-door/types'
import { jobScope, type Delegation, type JobScope, invitationAuthority, fingerprint, newContact, invitationJob, type NewInvitation } from './invitation-jobs'
import { smsDeliveryMobile } from './deliveries'
import { deliveryRetryAction, smsRefusal, smsRefusalReason } from '../sms'
import { candidateOutcome, revisionOpen } from './eligibility'
import { emailAudience, type AudienceQuery } from './audience'
import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import { bindInvitationCollectorSql, collectorAdmissionSql, invitationCollectorAdmissionSql, collectorId as collectorIdSchema, throwCollectorAdmissionFailure, type CollectorService } from '../collectors'
import { ulid } from 'ulid'
import { audienceEligibility, defaultDistributionPolicies, reminderDelayHours, type DistributionPolicies } from '../../shared/distributionPolicies'
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors'
import { DistributionSegments } from './segments'
import { contactLimits } from './contact-model'
type LaunchRow={id:string;revisionId:string;commandKey:string;resumeEnabled:number;collectorId:string|null}
export class InvitationLaunches {
  constructor(private readonly db: D1Database, private readonly policies: DistributionPolicies = defaultDistributionPolicies, private readonly collectors: CollectorService, private readonly mailAvailable = true, private readonly trust: () => Trust | null = () => null) {}
  scope(workspaceId: string, sponsor: string, actor: Delegation, flowId: string, revisionId: string, reference: string) {
    return jobScope(this.db, this.trust(), workspaceId, sponsor, actor, flowId, revisionId, reference)
  }
  job(workspaceId: string, flowId: string, revisionId: string, sponsor: string, scope: JobScope) {
    return invitationJob(this.db, workspaceId, flowId, revisionId, sponsor, scope)
  }
  async inviteNew(workspaceId: string, flowId: string, revisionId: string, request: NewInvitation) {
    const { actor, recipient } = request
    const contact = newContact(recipient)
    const authority = await invitationAuthority(this.db, this.trust, actor.operationId, workspaceId, flowId, revisionId, actor.for.id, request)
    if (!authority) throw new ConflictError('Refresh the invitation authorization.')
    return this.launch({ workspaceId, flowId, operatorId: actor.for.id, commandKey: 'agent:' + actor.operationId,
      contactIds: [ulid()], channel: 'email', agent: { ...actor, revisionId, contactVersion: new Date().toISOString(),
        enrollment: { ...contact, job: request.job, reminder: recipient.reminder, authority,
          fingerprint: await fingerprint(workspaceId, contact.email) } } })
  }
  audience(input: AudienceQuery) {
    return emailAudience(this.db, input, audienceEligibility(this.policies).excludePreviouslyInvitedToFlow, this.mailAvailable)
  }
  async commandComplete(workspaceId:string,commandKey:string) {
    const row=await this.db.prepare('SELECT id,revision_id AS revisionId,command_key AS commandKey,resume_enabled AS resumeEnabled,(SELECT collector_id FROM invitation_launch_collector WHERE launch_id=invitation_launches.id) AS collectorId FROM invitation_launches WHERE workspace_id=? AND command_key=?').bind(workspaceId,commandKey).first<LaunchRow>()
    return row ? (await this.summary(row)).complete : false
  }
  async summary(row:LaunchRow) {
    if(!row.collectorId) throw new ValidationError('This invitation launch is missing its collector attribution.')
    const outcomes=(await this.db.prepare('SELECT outcome,count(*) n FROM invitation_candidates WHERE launch_id=? GROUP BY outcome').bind(row.id).all<{outcome:string;n:number}>()).results
    const counts={invited:0,alreadyInvited:0,optedOut:0,noAddress:0,policyExcluded:0,pending:0}
    for(const entry of outcomes) counts[entry.outcome as keyof typeof counts]=entry.n
    if(!outcomes.length) counts.invited=(await this.db.prepare('SELECT count(*) n FROM invitation_participants WHERE launch_id=?').bind(row.id).first<{n:number}>())!.n
    const complete=counts.pending===0
    const {resumeEnabled,...identity}=row
    return {...identity,complete,resumable:!complete&&!!resumeEnabled,state:complete?'complete' as const:resumeEnabled?'processing' as const:'recovery-required' as const,counts}
  }
  async history(workspaceId:string,flowId:string) {
    const rows=(await this.db.prepare('SELECT l.id,l.revision_id AS revisionId,l.command_key AS commandKey,resume_enabled AS resumeEnabled,(SELECT collector_id FROM invitation_launch_collector WHERE launch_id=l.id) AS collectorId FROM invitation_launches l JOIN flow_revisions r ON r.id=l.revision_id WHERE l.workspace_id=? AND r.flow_id=? ORDER BY l.created_at DESC').bind(workspaceId,flowId).all<LaunchRow>()).results
    return Promise.all(rows.map(row=>this.summary(row)))
  }
  async launch(input: { workspaceId: string; flowId: string; contactIds?: string[]; segmentId?:string; commandKey: string; operatorId: string; collectorId?: string; channel?:'email'|'sms'
    agent?: NativeAgentAttribution & { operationId: string; revisionId: string; contactVersion: string
      enrollment?: { name: string; email: string; job: string; reminder: boolean; fingerprint: string
        authority: NonNullable<Awaited<ReturnType<typeof invitationAuthority>>> } }
  }) {
    const agent = input.agent, enrollment = agent?.enrollment
    if (agent && (!this.mailAvailable || input.channel !== 'email' || input.contactIds?.length !== 1 || input.segmentId || input.collectorId)) {
      throw new ValidationError('Choose one existing contact on an installation with respondent mail enabled.')
    }
    if(input.collectorId!==undefined&&!collectorIdSchema.safeParse(input.collectorId).success) throw new ValidationError('Choose a valid collector.')
    let row = await this.db.prepare('SELECT id, revision_id AS revisionId,command_key AS commandKey,resume_enabled AS resumeEnabled,(SELECT collector_id FROM invitation_launch_collector WHERE launch_id=invitation_launches.id) AS collectorId FROM invitation_launches WHERE workspace_id = ? AND command_key = ?').bind(input.workspaceId, input.commandKey).first<LaunchRow>()
    if (!row) {
      if(!!input.contactIds===!!input.segmentId) throw new ValidationError('Choose contacts or a segment for a new launch.')
      const ids=input.segmentId?await new DistributionSegments(this.db).ids(input.workspaceId,input.segmentId):input.contactIds??[]
      if(ids.length>contactLimits.participantsPerRevision||new Set(ids).size!==ids.length) throw new ValidationError('Choose 1–25000 distinct contacts.')
      if(input.channel==='sms'){
        const refused=await this.db.prepare('SELECT count(*) AS n FROM distribution_contacts WHERE workspace_id=? AND id IN(SELECT value FROM json_each(?)) AND (mobile IS NULL OR sms_consent_at IS NULL OR sms_stopped_at IS NOT NULL OR sms_consent_mobile IS NOT mobile)').bind(input.workspaceId,JSON.stringify(ids)).first<{n:number}>()
        if(refused?.n)throw new ValidationError('Every SMS recipient needs a mobile number and current recorded SMS consent.')
      }
      const now=new Date().toISOString(),id=ulid(),audience=audienceEligibility(this.policies)
      const revision=await this.db.prepare(`SELECT r.id FROM flow_revisions r JOIN flows f ON f.id=r.flow_id WHERE f.workspace_id=? AND f.id=? AND f.status='open' AND r.is_current=1 AND r.state='published' AND ${revisionOpen}`).bind(input.workspaceId,input.flowId,now).first<{id:string}>()
      if(!revision) throw new NotFoundError('This flow has no open published revision.')
      if (agent && revision.id !== agent.revisionId) throw new ConflictError('This publication changed.')
      const collector=input.collectorId===undefined
        ? await this.collectors.requireOpen(input.flowId,'invitation')
        : await this.collectors.requireByIdOpen(input.workspaceId,input.flowId,input.collectorId,'invitation')
      const collectorOpen=collectorAdmissionSql('?','?',now,"'invitation'")
      const owned=enrollment ? null : await this.db.prepare('SELECT count(*) n FROM distribution_contacts WHERE workspace_id=? AND id IN (SELECT value FROM json_each(?))').bind(input.workspaceId,JSON.stringify(ids)).first<{n:number}>()
      if(!enrollment && owned?.n!==ids.length) throw new NotFoundError('A selected contact is not in your workspace.')
      const settings=await this.db.prepare('SELECT reminder_delay_hours AS delay FROM workspaces WHERE id=?').bind(input.workspaceId).first<{delay:number|null}>()
      const delay=settings?.delay??reminderDelayHours(this.policies)
      const policy={ ...(enrollment ? { job: enrollment.job, reminder: enrollment.reminder, contactVersion: agent!.contactVersion } : {}),
        ...(agent ? { agentOperation: agent.operationId } : {}), channel:input.channel??'email', 'flow.audience-eligibility.v1':audience,'flow.reminder-schedule.v1':{delayHours:delay},reminderDelayHours:delay,admission:'one-completion',identity:'identified',participantIds:[] }
      const guard = enrollment ? `AND ${enrollment.authority.sql}
        AND EXISTS(SELECT 1 FROM flow_revisions r JOIN flows f ON f.id=r.flow_id
          WHERE f.id=? AND f.workspace_id=? AND f.status='open' AND r.id=? AND r.is_current=1 AND r.state='published'
          AND ${revisionOpen} AND coalesce(json_array_length(r.form_settings_json,'$.prefill'),0)=0)
        AND (SELECT count(*) FROM distribution_contacts WHERE workspace_id=?) < ?
        AND NOT EXISTS(SELECT 1 FROM distribution_contacts WHERE workspace_id=? AND lower(trim(email))=?)
        AND NOT EXISTS(SELECT 1 FROM invitation_participants WHERE workspace_id=? AND lower(trim(email_snapshot))=?)
        AND NOT EXISTS(SELECT 1 FROM invitation_exclusions WHERE workspace_id=? AND fingerprint=?)` : agent ? `AND EXISTS(SELECT 1 FROM flow_revisions r JOIN flows f ON f.id=r.flow_id
        JOIN distribution_contacts c ON c.workspace_id=f.workspace_id WHERE f.id=? AND f.status='open'
        AND r.id=? AND r.is_current=1 AND ${revisionOpen} AND c.id=? AND c.updated_at=? AND c.opted_out_at IS NULL)` : ''
      const guardArgs = enrollment ? [...enrollment.authority.values, input.flowId, input.workspaceId, revision.id, now,
        input.workspaceId, contactLimits.total, input.workspaceId, enrollment.email,
        input.workspaceId, enrollment.email, input.workspaceId, enrollment.fingerprint] : agent ? [input.flowId, agent.revisionId, now, ids[0], agent.contactVersion] : []
      try { await this.db.batch([
        this.db.prepare(`INSERT OR IGNORE INTO invitation_launches(id,workspace_id,revision_id,command_key,policy_json,actor_operator_id,created_at,resume_enabled)
          SELECT ?,?,?,?,?,(SELECT id FROM operators WHERE id=? AND workspace_id=?),?,1 WHERE ${collectorOpen.sql} ${guard}`)
          .bind(id,input.workspaceId,revision.id,input.commandKey,JSON.stringify(policy),input.operatorId,input.workspaceId,now,collector.id,input.flowId,...collectorOpen.params,...guardArgs),
        ...(enrollment ? [this.db.prepare(`INSERT INTO distribution_contacts(id,workspace_id,name,email,fields_json,created_at,updated_at)
          SELECT ?,?,?,?,'{}',?,? WHERE EXISTS(SELECT 1 FROM invitation_launches WHERE id=?)`)
          .bind(ids[0],input.workspaceId,enrollment.name,enrollment.email,agent!.contactVersion,agent!.contactVersion,id)] : []),
        ...bindInvitationCollectorSql({launchId:id,collectorId:collector.id,flowId:input.flowId,now}).map(statement=>this.db.prepare(statement.sql).bind(...statement.params)),
        this.db.prepare(`INSERT INTO invitation_candidates(id,launch_id,contact_id,email_snapshot,name_snapshot,outcome,sms_mobile_snapshot)
          SELECT substr(hex(randomblob(16)),1,26),?,c.id,c.email,c.name,
          ${candidateOutcome}, CASE WHEN ?='sms' THEN c.mobile ELSE NULL END
          FROM distribution_contacts c WHERE c.workspace_id=? AND c.id IN(SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 FROM invitation_launches WHERE id=?)`).bind(id,revision.id,revision.id,audience.excludePreviouslyInvitedToFlow?1:0,input.flowId,input.channel??'email',input.workspaceId,JSON.stringify(ids),id),
        this.db.prepare(`UPDATE flow_revisions SET invitation_reserved_count=invitation_reserved_count+(SELECT count(*) FROM invitation_candidates WHERE launch_id=? AND outcome='pending') WHERE id=?`).bind(id,revision.id),
        this.db.prepare(`UPDATE invitation_launches SET policy_json=json_set(policy_json,'$.participantIds',json((SELECT json_group_array(id) FROM invitation_candidates WHERE launch_id=? AND outcome='pending'))) WHERE id=?`).bind(id,id),
        this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at) SELECT ?,workspace_id,'audience.launched',actor_operator_id,?,?,
          json_set(?, '$.selected', ?, '$.eligible', (SELECT count(*) FROM invitation_candidates WHERE launch_id=? AND outcome='pending')),?
          FROM invitation_launches WHERE id=?`).bind(ulid(),agent?'flow':'launch',agent?input.flowId:null,
            agent ? agentAuditDetails(agent,'distribution') : '{}',ids.length,id,now,id),
        ...(enrollment ? this.enroll(id,now) : []),
      ]) } catch(error) { if(String(error).includes('invitation_reserved_count')) throw new ValidationError('Participant limit reached for this revision.');throwCollectorAdmissionFailure(error) }
      row=(await this.db.prepare('SELECT id,revision_id AS revisionId,command_key AS commandKey,resume_enabled AS resumeEnabled,(SELECT collector_id FROM invitation_launch_collector WHERE launch_id=invitation_launches.id) AS collectorId FROM invitation_launches WHERE workspace_id=? AND command_key=?').bind(input.workspaceId,input.commandKey).first<LaunchRow>())!
      if(!row) {
        await this.collectors.requireByIdOpen(input.workspaceId,input.flowId,collector.id,'invitation')
        throw new ConflictError('This invitation launch could not be created. Reload and try again.')
      }
    }
    // Validate the authoritative row after insert-or-ignore as well as on replay.
    const revision=await this.db.prepare('SELECT flow_id FROM flow_revisions WHERE id=?').bind(row.revisionId).first<{flow_id:string}>()
    if(revision?.flow_id!==input.flowId) throw new ValidationError('This launch key belongs to another flow.')
    if(!row.collectorId) throw new ValidationError('This invitation launch is missing its collector attribution.')
    if(input.collectorId!==undefined&&input.collectorId!==row.collectorId) throw new ValidationError('This launch key already belongs to a different collector.')
    const frozenCollectorId=row.collectorId
    if(!row.resumeEnabled) {
      const saved=await this.summary(row)
      if(!saved.complete) throw new ValidationError('Restored unfinished launches cannot resume. Publish a new revision and start a new launch.')
      return saved
    }
    const saved=await this.summary(row)
    if(saved.complete) return saved
    await this.collectors.requireByIdOpen(input.workspaceId,input.flowId,frozenCollectorId,'invitation')
    // Ten bounded transactions per request. The same command resumes the durable selection.
    for(let chunk=0;chunk<10;chunk++) {
      const now=new Date().toISOString()
      const result=await this.db.batch(this.enroll(row.id,now))
      if(!result[2].meta.changes) break
    }
    const completed=await this.summary(row)
    if(!completed.complete) await this.collectors.requireByIdOpen(input.workspaceId,input.flowId,frozenCollectorId,'invitation')
    return completed
  }
  private enroll(launchId: string, now: string) {
    const collectorOpen=invitationCollectorAdmissionSql('l.id','v.flow_id',now)
    return [
        this.db.prepare(`INSERT OR IGNORE INTO invitation_participants(id,launch_id,workspace_id,revision_id,contact_id,email_snapshot,name_snapshot,sms_mobile_snapshot,token,opt_out_token,delivery_status,response_status,created_at)
          SELECT c.id,l.id,l.workspace_id,l.revision_id,c.contact_id,c.email_snapshot,c.name_snapshot,c.sms_mobile_snapshot,lower(hex(randomblob(32))),lower(hex(randomblob(32))),'queued','not-started',?
          FROM invitation_candidates c JOIN invitation_launches l ON l.id=c.launch_id JOIN flow_revisions v ON v.id=l.revision_id
          WHERE c.launch_id=? AND c.outcome='pending' AND ${collectorOpen.sql} ORDER BY c.id LIMIT 100`).bind(now,launchId,...collectorOpen.params),
        this.db.prepare(`INSERT OR IGNORE INTO mail_deliveries(id,participant_id,kind,status,idempotency_key,available_at,created_at,updated_at)
          SELECT substr(hex(randomblob(16)),1,26),p.id,'invitation','pending','invitation:'||p.id,?,?,? FROM invitation_participants p JOIN invitation_candidates c ON c.id=p.id WHERE c.launch_id=? AND c.outcome='pending'`).bind(now,now,now,launchId),
        this.db.prepare("UPDATE invitation_candidates SET outcome='invited' WHERE launch_id=? AND outcome='pending' AND EXISTS(SELECT 1 FROM invitation_participants WHERE id=invitation_candidates.id)").bind(launchId),
    ]
  }
  async list(workspaceId: string, flowId: string) {
    if (!await this.db.prepare('SELECT id FROM flows WHERE id = ? AND workspace_id = ?').bind(flowId, workspaceId).first()) throw new NotFoundError('This flow is not in your workspace.')
    const rows = (await this.db.prepare(`SELECT p.id, p.name_snapshot AS name, p.email_snapshot AS email, p.revision_id AS revisionId,
      p.contact_id AS contactId, COALESCE(json_extract(l.policy_json,'$.channel'),'email') AS channel, ${smsDeliveryMobile} AS mobile, c.mobile AS currentMobile, d.refusal_code AS refusalCode,
      (c.mobile IS NOT NULL AND c.sms_consent_at IS NOT NULL AND c.sms_stopped_at IS NULL AND c.mobile=c.sms_consent_mobile) AS smsConsented, p.delivery_status AS deliveryStatus, p.response_status AS responseStatus, c.opted_out_at AS optedOutAt,
      d.id AS deliveryId, d.kind, d.status, d.reason, d.attempts, d.available_at AS availableAt FROM invitation_participants p
      JOIN flow_revisions r ON r.id = p.revision_id JOIN invitation_launches l ON l.id=p.launch_id LEFT JOIN distribution_contacts c ON c.id = p.contact_id
      JOIN mail_deliveries d ON d.participant_id = p.id WHERE p.workspace_id = ? AND r.flow_id = ? ORDER BY p.created_at DESC, d.kind`)
      .bind(workspaceId, flowId).all<{status:string;channel:string;refusalCode:number|null;mobile:string|null;currentMobile:string|null;smsConsented:number;reason:string|null}>()).results
    return rows.map(row => ({...row, refusal:smsRefusal(row.refusalCode), retryAction:deliveryRetryAction(row), reason:[21610,21211,21612,21614].includes(row.refusalCode ?? 0) ? smsRefusalReason(row.refusalCode!) : row.reason}))
  }
}
