import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
import { expect } from 'vitest'
import type { BuilderDraft } from '../../src/core/app/api'
import { contract } from '../../src/test/contract'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/mail-capture.mjs'
import { matureLoad } from './load-time-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]

contract(['WORK-005', 'FIELD-015'], 'operators download released submissions as default, custom and filled PDFs using the released revision’s answers', async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  let cookie = '', serial = 0
  function request(path: string, input?: unknown, method = input === undefined ? 'GET' : 'POST', session = cookie) {
    const body = input instanceof FormData ? input : input === undefined ? undefined : JSON.stringify(input)
    return SELF.fetch('http://localhost' + path, {
      method, body, redirect: 'manual',
      headers: { Host: 'localhost', Origin: 'http://localhost', Cookie: session, 'CF-Connecting-IP': `198.18.219.${++serial % 250}`, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
    })
  }
  async function call<T>(path: string, input?: unknown, method?: string): Promise<T> {
    const response = await request(path, input, method)
    expect(response.ok, response.ok ? path : `${path}: ${await response.text()}`).toBe(true)
    return response.json<T>()
  }
  async function signIn(email: string) {
    await call('/auth/magic-link', { email })
    const inbox = await developmentInbox(path => SELF.fetch('http://localhost' + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), email)
    const login = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
    expect(login.status).toBe(303)
    return login.headers.get('set-cookie')!.split(';')[0]
  }
  await call('/health')
  const owner = await env.DB.prepare('SELECT email FROM operators ORDER BY created_at,id LIMIT 1').first<{ email: string }>()
  cookie = await signIn(owner!.email)

  const slug = 'synthetic-pencil-submission-pdf'
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Booking requests', slug })
  const root = `/api/app/flows/${flow.id}`, draft = () => call<BuilderDraft>(root + '/draft')
  const version = async () => (await draft()).flow.draftVersion
  const add = async (step: unknown) => call(root + '/draft/steps', { expectedVersion: await version(), step })
  const publish = async () => expect(await call(root + '/publish', { expectedVersion: await version() })).toMatchObject({ kind: 'published' })
  await add({ kind: 'question', questionType: 'long_text', prompt: 'Name', required: true })
  await add({ kind: 'question', questionType: 'date', prompt: 'Booking date', required: true, questionSettings: { displayFormat: 'DD/MM/YYYY', separator: '.' } })
  await add({ kind: 'question', questionType: 'short_text', prompt: 'Additional details', required: false })
  await add({ kind: 'completion', questionType: null, prompt: 'Received' })
  const [name, date, optional] = (await draft()).steps
  await publish()
  const answer = 'Zoë Núñez'
  async function submit(honeypot = '', submittedName = answer) {
    const publicRoot = `/api/public/flows/${slug}`
    const session = await call<{ sessionId: string; sessionToken: string; loadTime: string }>(publicRoot + '/sessions', { source: 'direct', deviceClass: 'desktop' })
    await matureLoad(session)
    return call<{ responseId: string; disposition: string }>(publicRoot + '/responses', {
      ...session, honeypot, idempotencyKey: crypto.randomUUID(),
      answers: [{ stepId: name.id, value: submittedName }, { stepId: date.id, value: '2026-07-04' }],
    })
  }
  const released = await submit(), held = await submit('https://spam.example.test')
  const long = await submit('', 'Booking '.repeat(50).trim())
  expect(released.disposition).toBe('released')
  expect(held.disposition).toBe('quarantined')
  await call(root + '/draft', { expectedVersion: await version(), stepId: date.id, prompt: 'Revised date', required: true, questionSettings: { displayFormat: 'MM/DD/YYYY', separator: '/' } }, 'PUT')
  await publish()

  const note = 'Internal note for the booking team'
  await call(root + '/submissions/bulk', { responses: [{ id: released.responseId, version: 0 }], changes: { note } })
  const path = `${root}/submissions/${released.responseId}/pdf`
  const expectedDate = '04.07.2026'
  async function extract(response: Response) {
    expect(response.status, response.ok ? 'PDF download' : await response.text()).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="pencil-submission-${released.responseId}.pdf"`)
    expect(response.headers.get('cache-control')).toContain('no-store')
    const reader = await fetch(env.EXPORT_READER_ORIGIN + '/pdf', { method: 'POST', body: await response.arrayBuffer() })
    expect(reader.ok, reader.ok ? 'PDF text extraction' : await reader.text()).toBe(true)
    return reader.json<{ pages: string[]; formFields: string[]; textItems: Array<{ text: string; width: number }> }>()
  }

  const standard = await extract(await request(path))
  expect(standard.pages.join(' ')).toContain(`Name ${answer} Booking date ${expectedDate}`)
  expect(standard.pages.join(' ')).toContain('Additional details Not answered')
  expect(standard.pages.join(' ')).not.toContain('07/04/2026')
  expect(standard.pages.join(' ')).not.toContain(note)
  const layout = { layout: `Booking confirmation\nFor {{${name.id}}} on {{${date.id}}}.
Details: [{{${optional.id}}}]` }
  const custom = await extract(await request(path + '/layout', layout))
  expect(custom.pages).toEqual([`Booking confirmation For ${answer} on ${expectedDate}. Details: []`])
  const multiPage = await extract(await request(path + '/layout', { layout: 'Booking entry\n'.repeat(90) + `Last date {{${date.id}}}` }))
  expect(multiPage.pages.length).toBeGreaterThan(1)
  expect(multiPage.pages.at(-1)).toContain(`Last date ${expectedDate}`)
  expect((await request(path + '/layout', { layout: '{{unknown-question}}' })).status).toBe(400)
  for (const [id, oversizedLayout] of [
    [long.responseId, `{{${name.id}}}`.repeat(300)],
    [released.responseId, 'First' + '\n'.repeat(5_000) + 'Last'],
  ]) {
    const oversized = await request(`${root}/submissions/${id}/pdf/layout`, { layout: oversizedLayout })
    expect(oversized.status).toBe(400)
    expect(await oversized.json()).toMatchObject({ message: expect.stringContaining('Shorten the layout') })
  }

  const template = await PDFDocument.create()
  const sheet = template.addPage()
  sheet.drawText('Booking template', { x: 40, y: 780, size: 14 })
  const form = template.getForm()
  const applicant = form.createTextField('Applicant.Name')
  applicant.addToPage(sheet, { x: 40, y: 720, width: 75 })
  applicant.acroField.getWidgets()[0].setDefaultAppearance('/Helvetica 30 Tf 0 g')
  form.createTextField('BookingDate').addToPage(sheet, { x: 40, y: 675, width: 220 })
  const reference = form.createTextField('Reference')
  reference.addToPage(sheet, { x: 40, y: 630, width: 220 })
  reference.setText('Preprinted reference')
  const hidden = form.createTextField('Internal')
  hidden.addToPage(sheet, { x: 40, y: 600, width: 400, hidden: true })
  hidden.setText('Hidden template text')
  const bytes = await template.save()
  function upload(mapping?: unknown) {
    const body = new FormData()
    body.set('template', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), 'booking.pdf')
    if (mapping !== undefined) body.set('mapping', JSON.stringify(mapping))
    return body
  }
  const mapping = [{ field: 'Applicant.Name', stepId: name.id }, { field: 'BookingDate', stepId: date.id }]
  expect(await call(path + '/fields', upload())).toEqual({ fields: ['Applicant.Name', 'BookingDate', 'Reference'] })
  const filled = await extract(await request(path + '/template', upload(mapping)))
  const filledText = filled.pages.join(' ')
  for (const text of ['Booking template', answer, expectedDate, 'Preprinted reference']) expect(filledText).toContain(text)
  expect(filled.textItems.find(item => item.text === answer)?.width).toBeLessThan(75)
  expect(filledText).not.toContain('Hidden template text')
  expect(filledText).not.toContain('07/04/2026')
  expect(filled.formFields).toEqual([])
  const tooNarrow = await request(`${root}/submissions/${long.responseId}/pdf/template`, upload(mapping))
  expect(tooNarrow.status).toBe(400)
  expect(await tooNarrow.json()).toMatchObject({ message: expect.stringContaining('Use a larger field') })
  expect((await request(path + '/template', upload([{ field: 'BookingDate', stepId: 'unknown-question' }]))).status).toBe(400)
  expect((await request(path + '/template', upload([mapping[0], mapping[0]]))).status).toBe(400)
  const invalidPdf = new FormData()
  invalidPdf.set('template', new Blob(['This is not a PDF.']), 'invalid.pdf')
  expect((await request(path + '/fields', invalidPdf)).status).toBe(400)
  template.catalog.getAcroForm()!.dict.set(PDFName.of('XFA'), PDFString.of('Synthetic XFA data'))
  const hybrid = new FormData()
  hybrid.set('template', new Blob([new Uint8Array(await template.save({ updateFieldAppearances: false }))], { type: 'application/pdf' }), 'hybrid.pdf')
  const unsupported = await request(path + '/fields', hybrid)
  expect(unsupported.status).toBe(400)
  expect(await unsupported.json()).toMatchObject({ message: expect.stringContaining('without XFA') })

  const foreignWorkspace = crypto.randomUUID(), foreignEmail = 'synthetic-pencil-pdf-foreign@example.test', now = new Date().toISOString()
  await env.DB.prepare('INSERT INTO workspaces(id,name,time_zone,created_at,updated_at) VALUES(?,?,?,?,?)')
    .bind(foreignWorkspace, 'Other PDF workspace', 'UTC', now, now).run()
  await env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,is_setup_operator,created_at,updated_at) VALUES(?,?,?,?,0,?,?)')
    .bind(crypto.randomUUID(), foreignWorkspace, foreignEmail, 'Foreign PDF operator', now, now).run()
  const foreignCookie = await signIn(foreignEmail)
  for (const [suffix, input] of [['', undefined], ['/layout', layout], ['/fields', upload()], ['/template', upload(mapping)]] as const) {
    const method = input === undefined ? 'GET' : 'POST'
    expect((await request(path + suffix, input, method, '')).status).toBe(401)
    const foreign = await request(path + suffix, input, method, foreignCookie)
    expect(foreign.status).toBe(404)
    expect(await foreign.text()).not.toContain(answer)
  }
  const other = await call<{ id: string }>('/api/app/flows', { title: 'Wrong form', slug: slug + '-other' })
  expect((await request(`/api/app/flows/${other.id}/submissions/${released.responseId}/pdf`)).status).toBe(404)
  expect((await request(`${root}/submissions/${held.responseId}/pdf`)).status).toBe(404)
  expect((await request(`/api/app/responses/${released.responseId}`, undefined, 'DELETE')).status).toBe(204)
  expect((await request(path)).status).toBe(404)
}, 60_000)
