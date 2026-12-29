import { randomUUID } from 'node:crypto'
import readXlsxFile from 'read-excel-file/node'
import { expect, vi } from 'vitest'
import { accessToken } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { contract } from '../src/test/contract'
import { signedWorker } from './helpers/signed-worker'

contract(['LEDG-001', 'LEDG-004', 'LEDG-005', 'RSLT-005'], 'a late request keeps the offer when only the question help changed', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const worker = await signedWorker(async () => { throw new Error('Unexpected outbound request') })
  const { api, door } = worker
  try {
    const slug = 'print-review', prompt = 'Which review would you like?'
    const first = 'One print critique for $15.', second = 'Three print critiques for $45.'
    const statement = 'You may email me about this request.'
    const { id: flowId } = await api('/api/app/flows', { title: 'Print review requests', slug })
    const path = '/api/app/flows/' + flowId, form = '/api/public/flows/' + slug
    const draft = () => api(path + '/draft')
    const version = async () => ({ expectedVersion: (await draft()).flow.draftVersion })
    const add = async (step: object) => api(path + '/draft/steps', { ...await version(), step })
    await add({ kind: 'question', questionType: 'email', prompt: 'Email for the estimate', required: true })
    const email = (await draft()).steps[0].id
    await add({ kind: 'question', questionType: 'single_choice', prompt, required: true, helperText: first,
      choices: [{ label: 'Studio review', value: 'studio' }, { label: 'Written feedback', value: 'written' }] })
    const other = `Optional notes for {{${email}}}`
    await add({ kind: 'question', questionType: 'short_text', prompt, required: false, helperText: other })
    await add({ kind: 'question', questionType: 'consent', prompt: 'Follow up', required: false,
      questionSettings: { purpose: 'feedback_follow_up', statement } })
    await add({ kind: 'completion', questionType: null, prompt: 'Thank you' })
    const { steps: [, offer, notes, consent], choices: [choice] } = await draft()
    const edit = async (helperText: string) => api(path + '/draft', { ...await version(), stepId: offer.id, prompt, required: true, helperText }, 'PUT')
    const open = async () => {
      await api(path + '/publish', await version())
      return api(form + '/sessions', { source: 'direct', deviceClass: 'desktop' })
    }
    const submit = async ({ sessionId, sessionToken, loadTime }, address: string, accept: boolean) => {
      vi.setSystemTime(Date.now() + 6000)
      const result = await api(form + '/responses', { sessionId, sessionToken, loadTime, idempotencyKey: randomUUID(),
        answers: [{ stepId: email, value: address }, { stepId: offer.id, value: choice.id }, ...(accept ? [{ stepId: consent.id, value: true }] : [])] })
      expect(result.disposition).toBe('released')
      return result.responseId
    }
    const old = await open()
    vi.setSystemTime(Date.now() + 60000)
    await edit(second)
    const current = await open()
    const fresh = await submit(current, 'sol@example.test', false)
    await edit('Four print critiques for $60.')
    await worker.restart()
    const late = await submit(old, 'pip@example.test', true)
    await worker.restart()

    const read = async (verb: string, args: object, scope: string) => {
      const reply = await door.tool('pencil.flows.' + verb, { flowId, ...args }, { token: await accessToken(door, { scope }) })
      expect(errorCode(reply), verb).toBeNull()
      return reply.result.structuredContent
    }
    const ledger = await api(path + '/ledger')
    const comparison = await api(path + '/questions/compare')
    const results = await read('results', {}, 'pencil.flows.read')
    const signUps = await read('sign_ups', {}, 'pencil.signups.read')
    const download = async (format: string) => {
      const url = path + '/responses/export'
      let { token } = await api(url + '/start?format=' + format)
      const chunks = []
      while (token) {
        const part = await door.personRequest(url + '?token=' + encodeURIComponent(token))
        expect(part.ok).toBe(true)
        chunks.push(Buffer.from(await part.arrayBuffer()))
        token = part.headers.get('x-export-next')
      }
      return Buffer.concat(chunks)
    }
    const json = JSON.parse((await download('json')).toString())
    const [responses, questions] = await readXlsxFile(await download('xlsx'))
    const rows = ({ data }) => data.slice(1).map(row => Object.fromEntries(data[0].map((key, index) => [key, row[index]])))
    expect(ledger.responses.map(row => row.id)).toEqual([late, fresh])
    for (const [id, revisionId, helperText] of [[late, old.revisionId, first], [fresh, current.revisionId, second]]) {
      for (const report of [ledger, json]) {
        const row = report.responses.find(item => item.id === id)
        expect(row.revisionId).toBe(revisionId)
        expect(row.answers.find(answer => answer.stepId === offer.id)).toMatchObject({ label: prompt, helperText, displayValue: choice.label })
        expect(row.omittedQuestions).toContainEqual(expect.objectContaining({ stepId: notes.id, helperText: other }))
        if (id === late) expect(row.answers.find(a => a.stepId === consent.id)).toMatchObject({ helperText: null, value: { accepted: true, statement } })
        else expect(row.omittedQuestions).toContainEqual(expect.objectContaining({ stepId: consent.id, helperText: null }))
      }
      expect(comparison.questions.find(q => q.id === offer.id).versions.find(v => v.revisionId === revisionId).helperText).toBe(helperText)
      expect(results.questions.find(q => q.revisionId === revisionId && q.id === offer.id).helperText).toBe(helperText)
      const selected = await read('response_context', { revisionId, responseId: id, questionIds: [offer.id, notes.id] }, 'pencil.responses.read')
      expect(selected.items[0].answers).toMatchObject([{ questionId: offer.id, helperText, labels: [choice.label] }, { questionId: notes.id, helperText: other, value: null }])
      expect(JSON.stringify(selected)).not.toContain('@example.test')
      const signup = signUps.items.find(item => item.responseId === id)
      expect(signup.answers.find(a => a.questionId === offer.id).helperText).toBe(helperText)
      expect(signup.payment).toBeNull()
      const response = rows(responses).find(row => row.response_id === id)
      expect(response.revision_id).toBe(revisionId)
      expect(JSON.parse(response.answers_json)).toEqual(json.responses.find(row => row.id === id).answers)
      expect(rows(questions).find(q => q.revision_id === revisionId && q.step_id === offer.id && q.choice_id === choice.id))
        .toMatchObject({ helper_text: helperText, choice_label: choice.label, choice_value: choice.value })
    }
  } finally {
    await worker.runtime.dispose()
    vi.useRealTimers()
  }
}, 60000)
