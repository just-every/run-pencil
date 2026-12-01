import { attachmentBase64 } from '../../shared/upload-content.mjs'
import { uploadLimits } from '../../shared/fileUploads'
import { signatureAnswerSchema } from '../../shared/signatures'
import { HandoffRepository } from '../responses/handoff-repository'
import { identifierCte } from './identity'
import type { PrivacySelection } from './selection'
import type { PrivacyIntegration } from './integrations'

type PrivacyFile = { responseId: string; id: string; stepId: string; name: string; mime: string; size: number; key: string }

export async function privacyBundle(db: D1Database, selected: PrivacySelection, integrations: PrivacyIntegration[]) {
  const signerEmails = new Set(selected.identifiers.filter(identifier => identifier.kind === 'email').map(identifier => identifier.value))
  const responses = [], files: PrivacyFile[] = []
  for (const response of selected.responses) {
    const answers = (await db.prepare(`SELECT a.step_id AS stepId,s.id AS questionId,s.prompt,s.question_type AS questionType,a.value_json AS value FROM response_answers a JOIN flow_steps s ON s.stable_id=a.step_id AND s.revision_id=? WHERE a.response_id=? ORDER BY s.position,s.id`)
      .bind(response.revisionId, response.id).all<{ stepId: string; questionId: string; prompt: string; questionType: string; value: string }>()).results
    const versions = (await db.prepare('SELECT number,answers_json AS answers,context_json AS context,created_at AS createdAt FROM response_versions WHERE response_id=? ORDER BY number')
      .bind(response.id).all<{ number: number; answers: string; context: string; createdAt: string }>()).results
    const { contextJson, ...record } = response
    const portableAnswers = []
    for (const {questionId, ...answer} of answers) {
      const options = (await db.prepare('SELECT stable_id AS id,value,label FROM choice_options WHERE step_id=? ORDER BY position,id').bind(questionId).all()).results
      portableAnswers.push({...answer, value: JSON.parse(answer.value), options})
    }
    const attachments = (await db.prepare(`SELECT id,step_id AS stepId,name,mime,size_bytes AS size,object_key AS key
      FROM response_attachments WHERE response_id=? ORDER BY name,id`).bind(response.id).all<Omit<PrivacyFile, 'responseId'>>()).results
    files.push(...attachments.map(file => ({ ...file, responseId: response.id })))
    const signatures = (await db.prepare(`${identifierCte} SELECT version,step_id AS stepId,evidence_json AS evidence FROM response_signatures
      WHERE response_id=? AND signer_email IN(SELECT value FROM identifiers WHERE kind='email') ORDER BY version,step_id`)
      .bind(selected.known, response.id).all<{ version: number; stepId: string; evidence: string }>()).results
    responses.push({ ...record, ...(signatures.length ? { signatures: signatures.map(signature => ({ ...signature, evidence: JSON.parse(signature.evidence) })) } : {}), context: JSON.parse(contextJson), answers: portableAnswers, versions: versions.map(version => ({ ...version, answers: JSON.parse(version.answers), context: JSON.parse(version.context) })) })
  }
  const automatic = []
  for (const { contextJson, ...partial } of selected.automatic) {
    const rows = (await db.prepare('SELECT step_id AS stepId,value_json AS value FROM partial_response_answers WHERE session_id=? ORDER BY step_id')
      .bind(partial.sessionId).all<{stepId:string;value:string}>()).results
    if (rows.length) automatic.push({ ...partial, context: JSON.parse(contextJson ?? '{}'),
      answers: rows.map(({ stepId, value }) => ({ stepId, value: JSON.parse(value) })), source: 'automatic' })
  }
  const handoffs = []
  const repository = new HandoffRepository(db)
  for (const { session_id, response_id, answers_json, ...partial } of selected.handoffs) {
    const answers = await repository.firstSectionAnswers({ session_id, response_id, answers_json })
    if (answers) handoffs.push({ ...partial, sessionId: session_id, context: {}, answers, source: 'handoff' })
  }
  const contactIds = JSON.stringify(selected.contacts.map(row => row.id))
  const consent = (await db.prepare('SELECT contact_id AS contactId,consent,source,created_at AS createdAt FROM contact_consent_events WHERE contact_id IN(SELECT value FROM json_each(?)) ORDER BY created_at,id').bind(contactIds).all()).results
  const smsConsent = (await db.prepare('SELECT contact_id AS contactId,mobile,given,wording,source,created_at AS createdAt FROM sms_consent_events WHERE contact_id IN(SELECT value FROM json_each(?)) ORDER BY created_at,id').bind(contactIds).all()).results
  const bundle = {
    format: 'pencil-privacy-request.v1', generatedAt: new Date().toISOString(), identifier: selected.identifier,
    forms: selected.forms, contacts: selected.contacts.map(({ fieldsJson, ...row }) => ({ ...row, fields: JSON.parse(fieldsJson) })), consent, smsConsent,
    invitations: selected.participants, responses,
    partials: [...selected.partials.map(({ answersJson, contextJson, ...row }) => {
      const answers = (JSON.parse(answersJson) as { stepId: string; value: unknown }[]).filter(({ value }) => {
        const signature = signatureAnswerSchema.safeParse(value)
        return !signature.success || signerEmails.has(signature.data.email.toLowerCase())
      })
      return { ...row, answers, context: JSON.parse(contextJson ?? '{}') }
    }), ...automatic, ...handoffs],
    paymentReferences: selected.payments, integrations,
    // These data classes have no collection door yet; this is no claim that a provider removed data.
    uncollected: [],
  }
  return { bundle, files }
}

export function streamPrivacyAttachments(bundle: object, files: PrivacyFile[], bucket: R2Bucket) {
  const encoder = new TextEncoder()
  async function* parts() {
    yield encoder.encode(JSON.stringify(bundle).slice(0, -1) + ',"attachments":[')
    for (const [index, { key, ...record }] of files.entries()) {
      const object = await bucket.get(key)
      if (!object || object.size !== record.size || object.size > uploadLimits.bytesPerFile || object.httpMetadata?.contentType !== record.mime) {
        throw new Error('A selected attachment is missing or no longer available.')
      }
      const data = attachmentBase64(new Uint8Array(await object.arrayBuffer()))
      yield encoder.encode((index ? ',' : '') + JSON.stringify({ ...record, data }))
    }
    yield encoder.encode(']}')
  }
  const stream = parts()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await stream.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() { await stream.return(undefined) },
  })
}
