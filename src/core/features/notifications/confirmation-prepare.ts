import { confirmationEditLink } from '../responses'
import { z } from 'zod'
import type { PublicFlow } from '../../app/api'
import { createDatabase } from '../../platform/db/repository'
import { formSettings, type ResponseContext } from '../../shared/hiddenFields'
import { revisionBranchSelection } from '../../shared/flowPolicies'
import { visiblePath } from '../../shared/flowPath'
import { answerIssue } from '../../shared/answers'
import { FlowRepository, publicSteps, publicChoices, publicRules } from '../flows'
import { runtimeAnswerValue } from '../responses'
import { readNotificationBrand } from './brand'
import { composeRespondentConfirmation } from './confirmation-compose'
import { serializeConfirmation } from './confirmation-message'
export type ConfirmationCandidate={id:string;workspaceId:string;revisionId:string;contextJson:string;settingsJson:string;policyJson:string|null;participantEmail:string|null}
/** The mail to send, or why this person gets none. The reason is shown to the team and their agents, so it never names an address. */
export async function prepareConfirmation(db:D1Database,row:ConfirmationCandidate,origin='http://localhost'):Promise<{recipient:string;messageJson:string}|{withheld:string}> {
 // Such an order may be old. Whoever kept the place hears it from a person, not from a late first email.
 if(await db.prepare("SELECT 1 FROM response_payments WHERE response_id=? AND state='partially_refunded'").bind(row.id).first())return {withheld:'Part of the payment went back before this email was sent.'}
 const repository=new FlowRepository(createDatabase(db),db)
 const [graph,revision,answers,brand]=await Promise.all([
  repository.getRevisionGraph(row.revisionId),repository.findRevisionById(row.revisionId),
  db.prepare('SELECT step_id AS stepId,value_json AS valueJson FROM response_answers WHERE response_id=?').bind(row.id).all<{stepId:string;valueJson:string}>(),
  readNotificationBrand(db,row.workspaceId),
 ])
 if(!revision) throw new Error('Missing published revision.')
 const settings=formSettings(row.settingsJson), confirmation=settings.confirmation
 if(!confirmation?.enabled) throw new Error('Confirmation is not enabled.')
 const context=JSON.parse(row.contextJson) as ResponseContext
 const values=Object.fromEntries(answers.results.map(answer=>[answer.stepId,runtimeAnswerValue(graph.steps.find(step=>step.stableId===answer.stepId),JSON.parse(answer.valueJson))]))
 const flow:PublicFlow={flow:{id:revision.flowId,slug:'',title:revision.title},revision:{id:revision.id,number:revision.number,publishedAt:revision.publishedAt,deadlineAt:revision.deadlineAt,targetCompletedResponses:revision.targetCompletedResponses},
  steps:publicSteps(graph.steps),choices:publicChoices(graph.steps,graph.choices),branchRules:publicRules(graph.rules),formSettings:settings,hiddenContext:context,branchSelection:revisionBranchSelection(row.policyJson)}
 const path=visiblePath(flow,values), completion=path.at(-1)
 if(completion?.kind!=='completion') throw new Error('Retained response has no completion.')
 let recipient:unknown=row.participantEmail
 if(confirmation.emailStepId) {
  const step=path.find(step=>step.id===confirmation.emailStepId && step.kind==='question' && step.questionType==='email')
  if(!step || answerIssue(step,[],values[step.id])) return {withheld:'No email address was given for it.'}
  recipient=values[step.id]
  if(['unchanged','locked'].includes(context.prefill?.[step.id]??'') && recipient!==row.participantEmail)return {withheld:'A link filled the address in, and it is not the address that was invited.'}
 }
 const mailbox=z.email().safeParse(recipient)
 if(!mailbox.success) return {withheld:recipient?'No mail can be sent to the address given.':'No email address was given for it.'}
 const suppressed=await db.prepare(`SELECT 'This person asked for no more email.' AS reason FROM distribution_contacts WHERE workspace_id=? AND lower(email)=lower(?) AND opted_out_at IS NOT NULL
 UNION ALL SELECT 'Earlier mail to this address came back.' FROM invitation_participants WHERE workspace_id=? AND lower(email_snapshot)=lower(?) AND delivery_status='bounced' LIMIT 1`)
  .bind(row.workspaceId,mailbox.data,row.workspaceId,mailbox.data).first<{reason:string}>()
 if(suppressed)return {withheld:suppressed.reason}
 const accepted=Object.fromEntries(path.filter(step=>step.kind==='question' && Object.hasOwn(values,step.id) && !answerIssue(step,flow.choices.filter(choice=>choice.stepId===step.id).map(choice=>choice.id),values[step.id])).map(step=>[step.id,values[step.id]]))
 const message=composeRespondentConfirmation({brand,flow,answers:accepted,completionStepId:completion.id,settings:confirmation})
 const editLink=settings.responseEdits?.enabled?await confirmationEditLink(db,row.id,settings.responseEdits.deadline):undefined
 if(editLink){const absolute=new URL(editLink,origin).href;message.text+=`\n\nEdit your response before ${settings.responseEdits!.deadline}: ${absolute}`;message.html=message.html.replace('</main>',`<p><a href="${absolute}">Edit your response</a> before ${settings.responseEdits!.deadline}</p></main>`)}
 return {recipient:mailbox.data,messageJson:serializeConfirmation(message)}
}
