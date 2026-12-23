import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { signedWorker } from './helpers/signed-worker'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { exported, forms } from './agent-door/typeform-company.mjs'

// Move the whole company after a build. All nine forms take several minutes; MOVE_TRACE keeps every call:
// MOVE_FORMS=all MOVE_TRACE=/path/move.json pnpm exec vitest run tests/moving-in.emitted.test.ts
// MOVE_FORMS=booking,feedback moves only those. Undo is checked in the default run.
type Source = (typeof forms)[number]
const company = process.env.MOVE_FORMS
const chosen = company === 'all' ? forms.map(form => form.key) : company?.split(',') ?? ['certificate']
const trace: unknown[] = []

/** What the agent changes in its copy of a definition after reading the review, so no answer is left behind. */
function corrected(source: Source) {
  const definition = structuredClone(source.definition)
  const walk = (fields: any[]): any[] => fields.flatMap(field => [field, ...walk(field.properties?.fields ?? [])])
  for (const field of walk(definition.fields)) {
    if (['file_upload', 'payment'].includes(field.type)) field.type = 'long_text'
    if (['Note', 'Job title', 'A referee we can ask'].includes(field.title)) field.type = 'long_text'
    if (field.ref === 'enq_topic') field.properties.choices.push({ id: 'food', ref: 'enq_topic_food', label: 'Food hygiene' })
  }
  return definition
}

contract(['IMPORT-002', 'IMPORT-003', 'IMPORT-004'], 'an agent moves a company in while its old forms keep collecting: every answer once, none sent out, and undo takes it back', async () => {
  const sent: unknown[] = []
  let reviewed: string | undefined
  const worker = await signedWorker(async request => { sent.push(request.url); return new Response(null, { status: 202 }) })
  try {
    const { door, api } = worker
    const ask = async (name: string, args: object, write = false) => {
      const at = Date.now(), answer = await door.tool(`pencil.${name}`, write ? { ...args, idempotency_key: randomUUID() } : args), refused = errorCode(answer)
      const short = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === 'string' && value.length > 300 ? `${value.length} characters` : value]))
      trace.push({ name, ms: Date.now() - at, args: short, ...(refused ? { refused, detail: answer.result?._meta?.['com.runeditrun/error'] } : { result: answer.result.structuredContent }) })
      return { refused, value: answer.result?.structuredContent }
    }
    const call = async (name: string, args: object, write = false) => {
      const { refused, value } = await ask(name, args, write)
      expect(refused, name).toBeNull()
      return value
    }
    const finish = async (importId: string, state: string) => {
      for (;;) { const now = await call('imports.continue', { importId }, true); if (now.state === state) return now }
    }
    const bringIn = async (files: object, review: any) => {
      const started = await call('imports.start', { ...files, fingerprint: review.fingerprint, plannedAt: review.plannedAt, acceptDifferences: true }, true)
      return finish(started.importId, 'completed')
    }
    /** What Results shows for the imported publication, against what the reviews counted. */
    const compare = async (job: any, reviews: any[]) => {
      const { questions } = await call('flows.results', { flowId: job.flowId, revisionId: job.importedRevisionId })
      for (const question of reviews[0].questions) {
        const counted = reviews.reduce((sum, review) => sum + review.questions.find((item: any) => item.id === question.id).answered, 0)
        expect(questions.find((item: any) => item.id === question.id).importedAnswered, question.prompt).toBe(counted)
      }
    }

    for (const source of forms.filter(form => chosen.includes(form.key))) {
      const files = { definition: JSON.stringify(corrected(source)), csv: exported(source).csv, ...(source.definition.hidden ? { keepHidden: source.definition.hidden } : {}) }
      if (company) await ask('imports.review', { definition: JSON.stringify(source.definition), csv: files.csv }) // What the files give before any correction.
      const first = await call('imports.review', files)
      expect(first.problems).toEqual([])
      const complete = (late: boolean) => exported(source, late).records.filter((record: any) => !record.unfinished).length
      const sentIn = complete(false), late = complete(true) - sentIn
      expect(first.responses).toMatchObject({ new: sentIn, alreadyHere: 0 })
      const moved = await bringIn(files, first)
      await compare(moved, [first])

      // The same files again bring nothing.
      expect((await call('imports.review', files)).responses).toMatchObject({ new: 0, alreadyHere: sentIn })
      // The old form collected more before its links changed. Only those answers are added, to the same form.
      const later = { ...files, csv: exported(source, true).csv }
      const second = await call('imports.review', later)
      expect(second).toMatchObject({ flowId: moved.flowId, addsToEarlierImport: true, responses: { new: late, alreadyHere: sentIn } })
      if (!company) {
        // The old form renamed a question in between. The review names both ends, and mapping the column brings its answers.
        const asked = second.questions.find((item: any) => item.answered && second.columns.some((column: any) => column.target === item.id && !column.choice)), heading = 'Asked in other words'
        const renamed = { ...later, csv: later.csv.replace(asked.prompt, heading) }, unmapped = await call('imports.review', renamed)
        const left = (review: any, change: string) => review.differences.filter((item: any) => item.change === change).flatMap((item: any) => item.items)
        expect(left(unmapped, 'No column holds its answers')).toEqual([asked.prompt])
        expect(left(unmapped, 'Never imported')).toContain(heading)
        expect(unmapped.questions.find((item: any) => item.id === asked.id).answered).toBe(0)
        const mapped = await call('imports.review', { ...renamed, columns: unmapped.columns.map(({ column, target, choice }: any) => ({ column, target: second.columns[column].target === asked.id ? asked.id : target, ...(choice ? { choice } : {}) })) })
        expect(mapped).toMatchObject({ addsToEarlierImport: true, questions: second.questions })
        expect(left(mapped, 'No column holds its answers')).toEqual([])
        const reworded = await call('imports.review', { ...renamed, definition: renamed.definition.replace(JSON.stringify(asked.prompt), JSON.stringify(heading)) })
        expect(reworded.addsToEarlierImport).toBe(false)
        expect(reworded.differences.find((item: any) => item.change === 'New answers go to a separate form').reason).toContain(`“${heading}”`)
      }
      const added = await bringIn(later, second)
      await compare(moved, [first, second])
      expect((await call('flows.list', {})).flows.filter((flow: any) => flow.title === source.definition.title)).toHaveLength(1)
      if (company) continue

      // The import that made the form cannot be taken back from under the answers added later.
      expect((await ask('imports.undo', { importId: moved.importId }, true)).refused).toBe('VALIDATION_ERROR')
      for (const { importId } of [added, moved]) {
        const undone = await call('imports.undo', { importId }, true)
        if (undone.state !== 'undone') await finish(importId, 'undone')
      }
      expect((await call('flows.list', {})).flows.some((flow: any) => flow.id === moved.flowId)).toBe(false)
      const third = await call('imports.review', later), again = await bringIn(later, third)
      expect(again).toMatchObject({ state: 'completed', done: sentIn + late + 1 })

      // Someone asks to be erased. The next export still holds their answer, and it stays out.
      const { items } = await call('flows.response_context', { flowId: again.flowId, revisionId: again.importedRevisionId, questionIds: [third.questions.find((item: any) => item.questionType === 'short_text').id], imported: true, search: '"Clo" Martin' })
      const asked = items.sort((a: any, b: any) => a.submittedAt.localeCompare(b.submittedAt))[0] // sent in before the first export
      const db = await worker.runtime.getD1Database('DB'), short = third.questions.find((item: any) => item.questionType === 'short_text').id
      const said = (await db.prepare('SELECT step_id AS question,json_extract(value_json,\'$\') AS value FROM response_answers WHERE response_id=?').bind(asked.responseId).all<{ question: string; value: string }>()).results
      const email = said.find(answer => String(answer.value).includes('@'))!.value, name = said.find(answer => answer.question === short)!.value
      // The agent looked them up under a policy that lists such reads for the owner. The list keeps none of the words it looked for.
      const listed = autonomousPolicy()
      await door.adopt({ ...listed, reviewers: ['sponsor'], rules: [{ id: 'answers', class: 'sensitive', do: 'review' }, ...listed.rules] }, { revision: door.revision + 1 })
      for (const search of [email, name, name.toUpperCase(), 'nobody@mail.example']) await call('flows.response_context', { flowId: again.flowId, revisionId: again.importedRevisionId, questionIds: [short], imported: true, search })
      await door.adopt(autonomousPolicy(), { revision: door.revision + 1 })
      await api('/api/app/privacy/erase', { identifier: email, confirm: true })
      const listedReads = (await db.prepare("SELECT saved FROM agent_door_reviews WHERE json_extract(saved,'$.tool')='pencil.flows.response_context'").all<{ saved: string }>()).results
      expect(listedReads).toHaveLength(4)
      for (const words of [email, name, 'nobody@mail.example']) expect(JSON.stringify(listedReads).toLowerCase()).not.toContain(String(words).toLowerCase())
      const next = await call('imports.review', { ...later, csv: `${later.csv.trimEnd()}\r\n\r\n` })
      expect(next.responses).toMatchObject({ new: 0, alreadyHere: sentIn + late })

      // Undo takes the form away, but not the erasure: the same files are refused, and another export leaves that person out.
      for (let state = (await call('imports.undo', { importId: again.importId }, true)).state; state !== 'undone';) state = (await call('imports.continue', { importId: again.importId }, true)).state
      expect((await call('imports.review', later)).ready).toBe(false)
      expect((await call('imports.review', files)).responses).toMatchObject({ new: sentIn - 1, alreadyHere: 1 })

      // Under a policy that lists calls for review, the record keeps the decision and not everybody's answers.
      await door.adopt(heldPolicy(), { revision: door.revision + 1 })
      await call('imports.review', files)
      reviewed = exported(source).records[0].token

      // The owner lets an agent of their own in. It is shown its key once, reads, and is refused a write. Stop ends it at once.
      const owner = (path: string, body: object = {}) => door.personRequest('/agents/api/' + path, { method: 'POST', body: JSON.stringify(body) })
      const { key } = await (await owner('keys', { name: 'My reader', access: 'look', days: 7 })).json() as any
      const mine = (name: string, args: object = {}) => door.tool(name, args, { token: key.token })
      expect(await (await door.personRequest('/agents/api/keys')).text()).not.toContain(key.token)
      expect(errorCode(await mine('pencil.flows.list'))).toBeNull()
      expect((await mine('pencil.flows.create', { title: 'Mine', slug: 'mine', idempotency_key: randomUUID() })).status).toBe(403)
      expect((await owner(`agents/${encodeURIComponent(key.agent)}/revoke`)).status).toBe(200)
      expect((await mine('pencil.flows.list')).status).toBe(401)

      // The owner turns imports off and on again.
      await door.adopt(autonomousPolicy(), { revision: door.revision + 1 })
      const fresh = await call('imports.review', files), start = { ...files, fingerprint: fresh.fingerprint, plannedAt: fresh.plannedAt, acceptDifferences: true }
      await owner('imports/off')
      expect((await ask('imports.start', start, true)).refused).toBe('imports_closed')
      await owner('imports/on')
      await call('imports.start', start, true)
    }
    expect((await (await worker.runtime.getWorker()).scheduled({ scheduledTime: new Date() })).outcome).toBe('ok')
    expect(sent).toEqual([])
    if (reviewed) expect(await (await worker.runtime.getD1Database('DB')).prepare("SELECT count(*) calls,sum(instr(saved,?)) files FROM agent_door_reviews WHERE json_extract(saved,'$.tool')='pencil.imports.review'").bind(reviewed).first()).toEqual({ calls: 1, files: 0 })
  } finally {
    if (process.env.MOVE_TRACE) writeFileSync(process.env.MOVE_TRACE, JSON.stringify(trace, null, 1))
    await worker.runtime.dispose()
  }
}, company ? 1_500_000 : 60_000)
