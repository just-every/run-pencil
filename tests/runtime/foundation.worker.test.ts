import { fixtureExport } from '../helpers/report-download'
import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import { foundationFixture } from './foundation-fixture'
import { respondentString } from '../../src/core/shared/respondentText'
declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

contract('FLOW-006', 'rejects all publication problems by stable ID without creating a revision and keeps the draft editable', async () => {
  const f = await foundationFixture('foundation-invalid-publication')
  await f.add({ kind: 'question', questionType: 'single_choice', prompt: 'Missing choices' })
  await expect(f.add({ kind: 'question', questionType: 'rating', prompt: 'Bad rating', questionSettings: { min: 5, max: 1 } })).rejects.toThrow('settings')
  await f.add({ kind: 'question', questionType: 'rating', prompt: 'Missing default path', questionSettings: { min: 1, max: 5 } })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Done' })
  const editable = await f.draft()
  await f.services.flows.updateBuilderDraft({ ...f.flow, stepId: editable.steps[1].id, expectedVersion: editable.flow.draftVersion, prompt: editable.steps[1].prompt, required: false, nextStepId: null })
  const before = await f.draft()
  const rows = async () => (await env.DB.prepare('SELECT * FROM flow_revisions WHERE flow_id = ? ORDER BY id').bind(f.flow.flowId).all()).results
  const revisions = await rows()
  await expect(f.publish()).rejects.toMatchObject({ details: expect.arrayContaining(before.steps.slice(0, 2).map(s => expect.objectContaining({ stepId: s.id, reason: expect.any(String) }))) })
  expect(await rows()).toEqual(revisions)
  expect(await f.draft()).toEqual(before)
  expect(await f.services.flows.updateBuilderDraft({ ...f.flow, stepId: before.steps[0].id, expectedVersion: before.flow.draftVersion, prompt: 'Still editable', required: false })).toMatchObject({ kind: 'updated' })

  // LANG-002: respondent text overrides are part of the published revision; a whitespace-only button label is refused at publish with its field named.
  const t = await foundationFixture('foundation-respondent-text')
  await t.add({ kind: 'question', questionType: 'short_text', prompt: 'Anything to add?', required: true })
  await t.add({ kind: 'question', questionType: 'full_name', prompt: 'Your name', required: true })
  await t.add({ kind: 'question', questionType: 'matrix', prompt: 'Your experience', required: true, questionSettings: { matrixMode: 'single', matrixRows: [{ id: 'support', label: 'Support' }, { id: 'speed', label: 'Speed' }] }, choices: [{ value: 'good', label: 'Good' }, { value: 'poor', label: 'Poor' }] })
  await t.add({ kind: 'completion', questionType: null, prompt: 'Done' })
  const saveText = async (text: Record<string, string>) => { const draft = await t.draft(); await t.services.flows.updateFormSettings({ ...t.flow, expectedVersion: draft.flow.draftVersion, settings: { ...draft.formSettings!, text } }) }
  await saveText({ submitLabel: '   ' })
  const textRevisions = (await env.DB.prepare('SELECT count(*) AS n FROM flow_revisions WHERE flow_id = ?').bind(t.flow.flowId).first<{ n: number }>())!.n
  await expect(t.publish()).rejects.toMatchObject({ details: [expect.objectContaining({ stepId: 'text:submitLabel' })] })
  expect((await env.DB.prepare('SELECT count(*) AS n FROM flow_revisions WHERE flow_id = ?').bind(t.flow.flowId).first<{ n: number }>())!.n).toBe(textRevisions)
  await expect(saveText({ closedMessage: 'x'.repeat(301) })).rejects.toThrow('300')
  const beforeInvalidText = await t.draft()
  await expect(saveText({ requiredMessage: 'x'.repeat(301) })).rejects.toThrow('300')
  await expect(saveText({ requiredMessage: '<b>Answer now</b>' })).rejects.toThrow('plain text')
  expect(await t.draft()).toEqual(beforeInvalidText)
  await expect(saveText({ startLabel: '<b>Go</b>' })).rejects.toThrow('plain text')
  await saveText({ submitLabel: 'Send it', nextLabel: '', closedMessage: 'We are done for now.', limitMessage: 'All places are taken.', progressText: '{remaining} left', requiredMessage: 'Please share your feedback before sending.' })
  const draft = await t.draft()
  expect(await t.services.flows.publishDraft({ ...t.flow, expectedVersion: draft.flow.draftVersion, targetCompletedResponses: 1 })).toMatchObject({ kind: 'published' })
  await saveText({ submitLabel: 'Changed after publishing', requiredMessage: 'Unpublished required wording' })
  const published = await t.services.flows.getPublicFlow(t.slug)
  expect(published.formSettings?.text).toMatchObject({ submitLabel: 'Send it', closedMessage: 'We are done for now.' })
  expect(respondentString(published.formSettings?.text, 'submitLabel')).toBe('Send it')
  expect(respondentString(published.formSettings?.text, 'nextLabel')).toBe('Continue')
  expect(respondentString(undefined, 'startLabel')).toBe('Begin')
  const session = await t.start(); await t.mature(session.sessionId)
  const [feedback, name, matrix] = published.steps
  const scale = published.choices.filter(choice => choice.stepId === matrix.id)
  const answers = [
    { stepId: feedback.id, value: 'Fine' },
    { stepId: name.id, value: { given: 'Synthetic', family: 'Respondent' } },
    { stepId: matrix.id, value: { support: scale[0].id, speed: scale[1].id } },
  ]
  const responseCount = async () => (await env.DB.prepare('SELECT count(*) AS n FROM responses WHERE flow_id = ?').bind(t.flow.flowId).first<{ n: number }>())!.n
  for (const [index, values] of [[undefined, null, '', '   ', []], [undefined, { given: '', family: '' }], [undefined, {}]].entries()) {
    const question = published.steps[index]
    for (const value of values) {
      await expect(t.final(session, [...answers.slice(0, index), ...(value === undefined ? [] : [{ stepId: question.id, value }])])).rejects.toMatchObject({
        message: `“${question.prompt}”: Please share your feedback before sending.`,
        details: [{ stepId: question.id, reason: 'Please share your feedback before sending.' }],
      })
      expect(await responseCount()).toBe(0)
    }
  }
  // A partially entered composite answer keeps its specific validation message.
  await expect(t.final(session, [answers[0], { stepId: name.id, value: { given: 'Synthetic', family: '' } }])).rejects.toMatchObject({ details: [{ stepId: name.id, reason: 'Enter a family name.' }] })
  await expect(t.final(session, [...answers.slice(0, 2), { stepId: matrix.id, value: { support: scale[0].id } }])).rejects.toMatchObject({ details: [{ stepId: matrix.id, reason: 'Choose an answer for “Speed”.' }] })
  expect(await responseCount()).toBe(0)
  await t.final(session, answers)
  expect(await responseCount()).toBe(1)
  await expect(t.services.flows.getPublicFlow(t.slug)).rejects.toMatchObject({ flow: { message: 'All places are taken.' } })
  const c = await foundationFixture('foundation-respondent-text-closed')
  await c.add({ kind: 'question', questionType: 'short_text', prompt: 'Anything to add?', required: true })
  await c.add({ kind: 'completion', questionType: null, prompt: 'Done' })
  const closedDraft = await c.draft()
  await c.services.flows.updateFormSettings({ ...c.flow, expectedVersion: closedDraft.flow.draftVersion, settings: { ...closedDraft.formSettings!, text: { closedMessage: 'We are done for now.', requiredMessage: '' } } })
  await c.publish()
  const fallbackSession = await c.start(); await c.mature(fallbackSession.sessionId)
  await expect(c.final(fallbackSession, [])).rejects.toMatchObject({ message: '“Anything to add?”: Please answer this question.' })
  expect((await env.DB.prepare('SELECT count(*) AS n FROM responses WHERE flow_id = ?').bind(c.flow.flowId).first<{ n: number }>())!.n).toBe(0)
  await c.services.flows.closeFlow(c.scope.workspaceId, c.flow.flowId, c.operatorId)
  await expect(c.services.flows.getPublicFlow(c.slug)).rejects.toMatchObject({ flow: { message: 'We are done for now.' } })

  // GOV-007: consent questions bind to a purpose, a form may be the email-marketing opt-in but never the SMS one, and each response records its consents with the published wording and the time.
  const m = await foundationFixture('foundation-marketing-consent')
  await m.add({ kind: 'question', questionType: 'consent', prompt: 'Product news by email', required: false, questionSettings: { statement: 'Email me product news.', purpose: 'email_marketing' } })
  await m.add({ kind: 'question', questionType: 'consent', prompt: 'Offers by text', required: false, questionSettings: { statement: 'Text me offers. Msg and data rates may apply. Reply STOP to opt out.', purpose: 'sms_marketing' } })
  await m.add({ kind: 'completion', questionType: null, prompt: 'Thanks' })
  const saveMarketing = async (marketing: { purpose: string; wording: string } | undefined) => { const draft = await m.draft(); const next = { ...draft.formSettings! } as Record<string, unknown>; if (marketing) next.marketing = marketing; else delete next.marketing; await m.services.flows.updateFormSettings({ ...m.flow, expectedVersion: draft.flow.draftVersion, settings: next as typeof draft.formSettings & object }) }
  const marketingRevisions = async () => (await env.DB.prepare('SELECT count(*) AS n FROM flow_revisions WHERE flow_id = ?').bind(m.flow.flowId).first<{ n: number }>())!.n
  await expect(m.services.flows.updateBuilderDraft({ ...m.flow, stepId: (await m.draft()).steps[0].id, expectedVersion: (await m.draft()).flow.draftVersion, prompt: 'Product news by email', required: false, questionSettings: { statement: 'Email me product news.', purpose: 'carrier_pigeon' } })).rejects.toThrow()
  await saveMarketing({ purpose: 'sms_marketing', wording: 'By subscribing you agree to receive texts.' })
  const marketingBefore = await marketingRevisions()
  await expect(m.publish()).rejects.toMatchObject({ details: [expect.objectContaining({ stepId: 'marketing:purpose' })] })
  expect(await marketingRevisions()).toBe(marketingBefore)
  await saveMarketing({ purpose: 'email_marketing', wording: 'By submitting you agree to receive our newsletter; unsubscribe any time.' })
  const smsStep = (await m.draft()).steps[1]
  await m.services.flows.updateBuilderDraft({ ...m.flow, stepId: smsStep.id, expectedVersion: (await m.draft()).flow.draftVersion, prompt: smsStep.prompt, required: true, questionSettings: smsStep.questionSettings! })
  await expect(m.publish()).rejects.toMatchObject({ details: [expect.objectContaining({ stepId: smsStep.id })] })
  await m.services.flows.updateBuilderDraft({ ...m.flow, stepId: smsStep.id, expectedVersion: (await m.draft()).flow.draftVersion, prompt: smsStep.prompt, required: false, questionSettings: smsStep.questionSettings! })
  expect(await m.publish()).toMatchObject({ kind: 'published' })
  const live = await m.services.flows.getPublicFlow(m.slug)
  await saveMarketing({ purpose: 'email_marketing', wording: 'Edited after publishing.' })
  const submit = async (emailConsent: boolean, smsConsent: boolean) => {
    const session = await m.start(); await m.mature(session.sessionId)
    await m.final(session, [{ stepId: live.steps[0].id, value: emailConsent }, { stepId: live.steps[1].id, value: smsConsent }])
    const row = (await env.DB.prepare('SELECT response_context_json AS context, completed_at AS at FROM responses WHERE session_id = ?').bind(session.sessionId).first<{ context: string; at: string }>())!
    return (JSON.parse(row.context) as { consents: Array<{ purpose: string; given: boolean; wording: string; at: string; source: string }> }).consents
  }
  const accepted = await submit(true, false), declined = await submit(false, false)
  expect(accepted).toEqual([
    expect.objectContaining({ purpose: 'email_marketing', given: true, source: 'form', wording: 'By submitting you agree to receive our newsletter; unsubscribe any time.' }),
    expect.objectContaining({ purpose: 'email_marketing', given: true, source: 'question', wording: 'Email me product news.' }),
    expect.objectContaining({ purpose: 'sms_marketing', given: false, source: 'question' }),
  ])
  expect(declined.filter(record => record.source === 'question').map(record => record.given)).toEqual([false, false])
  expect(Date.parse(accepted[0].at)).toBeGreaterThan(0)
}, 60_000)

contract(['RESP-006', 'RESP-010', 'FLOW-019'], 'retains no abandoned answers or identity, preserves deliberately entered email exactly and compares it without case sensitivity', async () => {
  const f = await foundationFixture('foundation-anonymous-email')
  await f.add({ kind: 'question', questionType: 'email', prompt: 'Your email', required: true })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Done' }); await f.publish()
  const session = await f.start()
  const step = session.flow.steps[0]
  await f.services.responses.advancePublicSession({ slug: f.slug, sessionId: session.sessionId, sessionToken: session.sessionToken, stepId: step.id })
  expect(await fixtureExport(env.DB, f.scope.workspaceId, f.flow.flowId, {})).toMatchObject({ responses: [] })
  const rows = await env.DB.prepare('SELECT * FROM respondent_sessions WHERE id = ?').bind(session.sessionId).first()
  expect(Object.keys(rows!)).not.toContain('participant_id')
  expect(Object.keys(rows!).some(key => /answer|email|contact|address|agent|host/.test(key))).toBe(false)
  await f.mature(session.sessionId)
  const receipt = await f.final(session, [{ stepId: step.id, value: 'Mixed.Case@Example.test' }])
  const exported = await fixtureExport(env.DB, f.scope.workspaceId, f.flow.flowId, { answerStepId: step.id, answerValue: 'mixed.case@example.TEST' })
  expect(exported.responses).toHaveLength(1)
  expect(exported.responses[0].answers[0].value).toBe('Mixed.Case@Example.test')
  expect(JSON.stringify(exported)).not.toMatch(/participant|contact|sessionToken|deviceClass|addressHash/)
  const response = await env.DB.prepare('SELECT * FROM responses WHERE id = ?').bind(receipt.responseId).first()
  expect(response!.participant_id).toBeNull()
  // RSLT-004 stores the coarse session-start class on the response; no other device, address or identity field exists.
  expect(Object.keys(response!).filter(key => /email|contact|address|device|agent|host/.test(key))).toEqual(['device_class'])
  expect(response!.device_class).toBe('mobile')
}, 60_000)

contract(['FLOW-001','FLOW-011','FLOW-015','DASH-002'], 'lifecycle preserves collected history while duplication creates an independent draft and fresh structure IDs', async () => {
  const f = await foundationFixture('foundation-lifecycle')
  await expect(f.services.flows.getPublicFlow(f.slug)).rejects.toThrow('not available')
  await f.add({ kind: 'question', questionType: 'single_choice', prompt: 'Pick one', required: true, choices: [{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }] })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Done' })
  await f.publish()
  const old = await f.start(); await f.mature(old.sessionId)
  const done = await f.final(old, [{ stepId: old.flow.steps[0].id, value: old.flow.choices[0].id }])
  const draft = await f.draft()
  const copied = await f.services.flows.duplicateFlow({ ...f.flow, title: 'Independent copy', slug: 'foundation-lifecycle-copy' })
  const copy = await f.services.flows.getBuilderDraft(f.scope.workspaceId, copied.id)
  expect(copy.flow.status).toBe('draft')
  expect(copy.steps.map(s => [s.kind, s.questionType, s.prompt, s.helperText, s.required, s.questionSettings])).toEqual(draft.steps.map(s => [s.kind, s.questionType, s.prompt, s.helperText, s.required, s.questionSettings]))
  expect(copy.steps.every(s => !draft.steps.some(old => old.id === s.id))).toBe(true)
  expect(copy.choices.every(c => !draft.choices.some(old => old.id === c.id))).toBe(true)
  expect((await fixtureExport(env.DB, f.scope.workspaceId, copied.id, {})).responses).toEqual([])
  expect(await f.services.distribution.launches.list(f.scope.workspaceId, copied.id)).toEqual([])
  await f.services.flows.closeFlow(f.scope.workspaceId, f.flow.flowId, f.operatorId)
  await expect(f.services.flows.getPublicFlow(f.slug)).rejects.toThrow('no longer accepting')
  await f.services.flows.reopenFlow(f.scope.workspaceId, f.flow.flowId, f.operatorId)
  expect((await f.services.flows.getPublicFlow(f.slug)).revision.id).toBe(old.revisionId)
  await f.services.flows.archiveFlow(f.scope.workspaceId, f.flow.flowId, f.operatorId)
  await expect(f.services.flows.getPublicFlow(f.slug)).rejects.toThrow('not available')
  await expect(f.services.flows.reopenFlow(f.scope.workspaceId, f.flow.flowId, f.operatorId)).rejects.toThrow()
  expect((await f.services.flows.listDashboard(f.scope.workspaceId)).some(flow => flow.id === f.flow.flowId)).toBe(false)
  expect((await f.services.flows.listDashboard(f.scope.workspaceId, 'archived')).find(flow => flow.id === f.flow.flowId)).toMatchObject({ completedResponses: 1, starts: 1 })
  expect((await fixtureExport(env.DB, f.scope.workspaceId, f.flow.flowId, {})).responses.map(r => r.id)).toEqual([done.responseId])
  await f.services.flows.archiveFlow(f.scope.workspaceId, copied.id, f.operatorId)
  expect((await f.services.flows.getBuilderDraft(f.scope.workspaceId, copied.id)).flow.status).toBe('archived')
}, 60_000)

contract('WS-001', 'workspace zone changes cannot move an already published deadline or its recorded zone', async () => {
  const f = await foundationFixture('foundation-zone')
  await f.services.workspace.updateSettings({ ...f.scope, timeZone: 'Australia/Brisbane', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' })
  await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Feedback' })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Done' })
  const deadline = '2080-02-01T07:00:00.000Z'
  const published = await f.services.flows.publishDraft({ ...f.flow, expectedVersion: (await f.draft()).flow.draftVersion, deadlineAt: deadline })
  expect(published.kind).toBe('published')
  if (published.kind !== 'published') throw new Error('Publication did not succeed')
  const before = await env.DB.prepare('SELECT deadline_at, deadline_time_zone FROM flow_revisions WHERE id = ?').bind(published.revision.id).first()
  expect(before).toEqual({ deadline_at: deadline, deadline_time_zone: 'Australia/Brisbane' })
  await f.services.workspace.updateSettings({ ...f.scope, timeZone: 'America/New_York', sendingWindowStart: '10:00', sendingWindowEnd: '18:00' })
  expect(await env.DB.prepare('SELECT deadline_at, deadline_time_zone FROM flow_revisions WHERE id = ?').bind(published.revision.id).first()).toEqual(before)
  // The list says closed within a minute of the deadline, also when nobody opens the form.
  const listed = async () => (await f.services.flows.listDashboard(f.scope.workspaceId)).find(flow => flow.id === f.flow.flowId)?.status
  await f.services.flows.closeExpired(new Date(Date.parse(deadline) - 1000).toISOString())
  expect(await listed()).toBe('open')
  await f.services.flows.closeExpired(new Date(Date.parse(deadline) + 1000).toISOString())
  expect(await listed()).toBe('closed')
})
