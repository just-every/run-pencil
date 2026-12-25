import { pencilTrust } from '../../agent-door/trust'
import { ResumeReminders } from '../features/distribution/resume-reminders'
import { FollowUpEmail } from '../features/distribution/follow-up-email'
import { AnswerAlerts } from '../features/notifications/answer-alerts'
import { ChatIntegrations } from '../features/chat-integrations'
import { GoogleOAuth,GoogleSheets } from '../features/google-sheets'
import { SmsService } from '../features/sms'
import { FormAddresses } from '../features/addresses/service'
import { RespondentConfirmationDispatcher } from '../features/notifications/confirmation-dispatcher'
import { LinkPreviewAssets } from '../features/link-preview/assets'
import { LinkPreviews } from '../features/link-preview/service'
import { ActionReminderDispatcher } from '../features/notifications/action-reminder-dispatcher'
import { RetentionService } from '../features/retention/service'
import { RestrictedAccess } from '../features/restricted-access/service'
import { TrafficService } from '../features/traffic'
import { TeamTemplates } from '../features/flows'
import { ResumeService, ResumeRepository } from '../features/resuming'
import { CollectorRepository, CollectorService } from '../features/collectors'
import { DigestDispatcher } from '../features/notifications/digest-dispatcher'
import { AiHold } from '../platform/ai/hold'
import { AnalysisAttention } from '../features/analysis/attention'
import { DraftRewrites } from '../features/analysis/rewrites'
import { eraseResponseAndImportCustody } from '../features/importing/erasure'
import { readNotificationBrand } from '../features/notifications/brand'
import type { MailSender } from '../../base/operator-auth/index.mjs'
import { notificationConfigurationFailure } from '../features/notifications/failure'
import { NotificationDispatcher } from '../features/notifications/dispatcher'
import { NotificationRepository } from '../features/notifications/repository'
import { notificationSenderError } from '../features/notifications/compose'
import { BrandRepository } from '../features/brand/repository'
import { BrandService } from '../features/brand/service'
import { DistributionDispatcher } from '../features/distribution/dispatcher'
import { baseMailSender } from '../platform/mail/base.server'
import { reminderSender } from '../platform/mail/production.server'
import { mailReachesRespondents, respondentMailProblem } from '../platform/mail'
import { mountServerExtensions } from './mountExtensions.server'
import { DistributionSegments } from '../features/distribution/segments'
import { ContactImport } from '../features/distribution/contact-import'
import { DistributionContacts } from '../features/distribution/contacts'
import { InvitationLaunches } from '../features/distribution/launches'
import { MailDeliveries } from '../features/distribution/deliveries'
import { responseContext } from '../features/reporting/response-context'
import { outsideEvents, readSignUps } from '../features/submissions'
import { ReportingRepository } from '../features/reporting/repository'
import { ReportingService } from '../features/reporting/service'
import { FlowRepository } from '../features/flows/repository'
import { FlowService } from '../features/flows/service'
import { AuthRepository } from '../features/auth/repository'
import { AuthService } from '../features/auth/service'
import { AuditRepository, AuditService } from '../features/audit'
import { ResponseRepository } from '../features/responses/repository'
import { ResponseService } from '../features/responses/service'
import { WorkspaceRepository } from '../features/workspace/repository'
import { WorkspaceService } from '../features/workspace/service'
import type { PencilPlatform } from '../platform/runtime'
import { ActionService, TaskDeliveries } from '../features/actions'
import { AnalysisService } from '../features/analysis'
import { IntegrationConnections } from '../platform/config/connections'
import { PaymentRepository, PaymentService } from '../features/payments'
import { PaymentResponses } from '../features/responses/payment-responses'
import { IntegrationLedger, ResponseEventDeliveries, ResponseEventDispatcher, ResponseWebhooks } from '../features/webhooks'

export function createPencilServices(platform: PencilPlatform) {
  const { database } = platform
  const extensions = mountServerExtensions()
  const workspaceRepository = new WorkspaceRepository(database)
  const flowRepository = new FlowRepository(database, platform.databaseBinding)
  const responseRepository = new ResponseRepository(database, platform.databaseBinding, eraseResponseAndImportCustody)
  const authRepository = new AuthRepository(database, platform.databaseBatch)
  const audit = new AuditService(new AuditRepository(database))

  const collectors = new CollectorService(new CollectorRepository(platform.databaseBinding))
  const deliveries = new MailDeliveries(platform.databaseBinding, () => pencilTrust(platform))
  let sender: MailSender
  let senderFailure: string | null = null
  try { sender = baseMailSender(platform.configuration.mail, platform.databaseBinding) }
  catch (error) {
    senderFailure = notificationConfigurationFailure(error)
    if (!senderFailure) throw error
    // Preserve the genuine failure for mail callers while collection remains available.
    sender = { send: async () => { throw error } }
  }
  const connections = new IntegrationConnections(platform)
  const hold = new AiHold(platform.databaseBinding, platform.management.ownerClaim)
  const googleOAuth = new GoogleOAuth(platform.databaseBinding,connections,platform.configuration.sessionSecret,platform.configuration.appOrigin)
  const sheets = new GoogleSheets(platform.databaseBinding,googleOAuth)
  const sms = new SmsService(platform.databaseBinding,connections,platform.configuration.appOrigin)
  const dispatcher = new DistributionDispatcher(platform.databaseBinding, deliveries, sender, platform.configuration.appOrigin, platform.configuration.mail.kind === 'local-development' ? 'no-reply@pencil.test' : platform.configuration.mail.from,sms)
  const from = platform.configuration.mail.kind === 'local-development' ? 'no-reply@pencil.test' : platform.configuration.mail.from
  const mailProvider = platform.configuration.mail.kind
  const access = new RestrictedAccess(platform.databaseBinding,platform.configuration.sessionSecret,sender,{from,local:mailProvider==='local-development'})
  const previewAssets = new LinkPreviewAssets(platform.formAssets)
  const brandRepository = new BrandRepository(database)
  const flows = new FlowService(flowRepository,responseRepository,extensions.flowPolicies,access,async workspaceId => {
    const row = await brandRepository.get(workspaceId)
    return { background: '#fbfaf6', ...(row?.brandLogoBase64 && row.brandLogoMime ? {image:{base64:row.brandLogoBase64,mime:row.brandLogoMime,alt:row.name}} : {}) }
  },previewAssets,flowId=>payments.endOvertaken({flowId}))
  const brand = new BrandService(brandRepository,slug=>flows.getPublicFlow(slug))
  const payments = new PaymentService(new PaymentRepository(platform.databaseBinding), connections, { appOrigin: platform.configuration.appOrigin, apiOrigin: platform.configuration.paymentApiOrigin, secret: platform.configuration.sessionSecret })
  const responses = new ResponseService(flowRepository, responseRepository, collectors, platform.configuration.sessionSecret, access, new PaymentResponses(flowRepository, responseRepository, payments, platform.configuration.sessionSecret))
  return {
    chat: new ChatIntegrations(platform.databaseBinding,connections,{origin:platform.configuration.appOrigin,local:platform.configuration.isLocalDevelopment}),
    addresses: new FormAddresses(platform.databaseBinding),
    googleOAuth,
    sheets,
    sms,
    access,
    previewAssets,
    previews: new LinkPreviews(platform.databaseBinding, platform.configuration.appOrigin, previewAssets),
    retention: new RetentionService(platform.databaseBinding),
    resuming: new ResumeService(new ResumeRepository(platform.databaseBinding), responseRepository, flowRepository, collectors, responses, sender, {origin:platform.configuration.appOrigin,from,secret:platform.configuration.sessionSecret,local:platform.configuration.mail.kind==='local-development',available:mailReachesRespondents(platform.configuration.mail)}),
    traffic: new TrafficService(platform.databaseBinding,flows,responses,collectors,platform.configuration.sessionSecret),
    templates: new TeamTemplates(platform.databaseBinding, flowRepository, previewAssets),
    collectors,
    connections,
    payments,
    webhooks: { endpoints: new ResponseWebhooks(platform.databaseBinding, platform.configuration.sessionSecret, platform.configuration.isLocalDevelopment), deliveries: new ResponseEventDeliveries(platform.databaseBinding), ledger: new IntegrationLedger(platform.databaseBinding), dispatcher: new ResponseEventDispatcher(platform.databaseBinding, platform.configuration.sessionSecret, platform.configuration.isLocalDevelopment) },
    notifications: {
      answerAlerts: new AnswerAlerts(platform.databaseBinding,sender,platform.configuration.appOrigin,from,senderFailure,mailProvider),
      respondentProblem: senderFailure ?? respondentMailProblem(platform.configuration.mail),
      confirmations: new RespondentConfirmationDispatcher(platform.databaseBinding,sender,from,senderFailure,platform.configuration.appOrigin),
      actionReminders: new ActionReminderDispatcher(platform.databaseBinding,sender,platform.configuration.appOrigin,from,senderFailure,mailProvider),
      digest: new DigestDispatcher(platform.databaseBinding,sender,platform.configuration.appOrigin,from,undefined,senderFailure,mailProvider),
      preferences: new NotificationRepository(platform.databaseBinding, notificationSenderError(from,mailProvider) ?? senderFailure, mailProvider === 'local-development', platform.configuration.isHostedDemo),
      dispatcher: new NotificationDispatcher(platform.databaseBinding,sender,platform.configuration.appOrigin,from,workspaceId => readNotificationBrand(platform.databaseBinding,workspaceId),senderFailure,mailProvider),
    },
    resumeReminders: new ResumeReminders(platform.databaseBinding, platform.configuration.sessionSecret,
      !senderFailure && mailReachesRespondents(platform.configuration.mail) && mailProvider !== 'local-development' && !platform.configuration.isHostedDemo,
      reminderSender(platform.configuration.mail), from, platform.configuration.appOrigin, () => pencilTrust(platform)),
    followUpEmail: new FollowUpEmail(platform.databaseBinding, sender, from, platform.configuration.appOrigin,
      senderFailure || !mailReachesRespondents(platform.configuration.mail) || mailProvider === 'local-development' || platform.configuration.isHostedDemo
        ? 'respondent_email_unavailable' : null, () => pencilTrust(platform)),
    distribution: { segments: new DistributionSegments(platform.databaseBinding), importer: new ContactImport(platform.databaseBinding), contacts: new DistributionContacts(platform.databaseBinding,sms), launches: new InvitationLaunches(platform.databaseBinding, extensions.distributionPolicies, collectors, mailReachesRespondents(platform.configuration.mail), () => pencilTrust(platform)), deliveries, dispatcher },
    responseContext: responseContext.bind(null, platform.databaseBinding, platform.configuration.sessionSecret),
    signUps: readSignUps.bind(null, platform.databaseBinding),
    outside: outsideEvents.bind(null, platform.databaseBinding),
    reporting: new ReportingService(new ReportingRepository(platform.databaseBinding)),
    audit,
    brand,
    auth: new AuthService(authRepository, platform, audit, sender),
    workspace: new WorkspaceService(workspaceRepository, extensions.distributionPolicies['flow.reminder-schedule.v1'].delayHours),
    flows,
    responses,
    // Actions take no extension configuration: nothing but an operator's request can set a verdict (ACT-005).
    // Analysis reads only released responses and validates every provider answer before anything is shown (ANLY-002, ANLY-012).
    attention: new AnalysisAttention(platform.databaseBinding),
    rewrites: new DraftRewrites(platform.databaseBinding, platform.ai, hold),
    analysis: new AnalysisService(platform.databaseBinding, platform.ai, hold),
    actions: { records: new ActionService(platform.databaseBinding, notificationSenderError(from,mailProvider) ?? senderFailure, mailProvider === 'local-development' || platform.configuration.isHostedDemo), tasks: new TaskDeliveries(platform.databaseBinding, platform.configuration.task, platform.configuration.appOrigin) },
  }
}

export type PencilServices = ReturnType<typeof createPencilServices>
