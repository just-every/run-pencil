import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { decodePDFRawStream, PDFDocument, PDFRawStream, type PDFPage } from 'pdf-lib'
import type { BuilderDraft } from '../../src/core/app/api'
import manifest from '../../seed.json' with { type: 'json' }
import { addStep, signInEmptyWorkspace } from './authoring-helpers'
import { contract } from './contract'
import { expect, test } from './fixtures'
import { openStateDatabase, stateDatabaseFile } from './state-database'

const statement = 'I accept electronic records and signatures for this request under the ESIGN Act and UETA.'
const signer = 'Sam Rivera'
const email = 'sam.rivera@example.test'

function operators(page: PDFPage) {
  const contents = page.node.Contents()!
  if (contents instanceof PDFRawStream) return Buffer.from(decodePDFRawStream(contents).decode()).toString('ascii')
  return contents.asArray().map(ref => Buffer.from(decodePDFRawStream(page.doc.context.lookup(ref, PDFRawStream)).decode()).toString('ascii')).join('\n')
}
function text(content: string) {
  return [...content.matchAll(/<([0-9A-F]+)> Tj/g)].map(match => Buffer.from(match[1], 'hex').toString('latin1')).join('\n')
}

contract(['SIGN-001', 'WORK-005'], 'authors a signature, draws it with consent, and downloads a PDF matching the stored answer hash', async ({ page, browser }, info) => {
  test.setTimeout(90_000)
  await signInEmptyWorkspace(page)
  const slug = `signed-request-${info.project.name}-${Date.now()}`
  const create = await page.request.post('/api/app/flows', { data: { slug, title: 'Signed facility request' } })
  expect(create.status()).toBe(201)
  const { id } = await create.json()
  await page.goto(`/app/flows/${id}/builder`)
  await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
  const rail = page.getByRole('complementary', { name: 'Flow steps' })
  const editor = page.getByRole('complementary', { name: 'Step settings' })
  async function saveStep() {
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
  }
  await addStep(rail, 'Add question')
  await editor.getByLabel('Prompt', { exact: true }).fill('Requested date')
  await editor.getByLabel('Question type').selectOption('date')
  await editor.getByLabel('Display format').selectOption('DD/MM/YYYY')
  await saveStep()
  await addStep(rail, 'Add question')
  await editor.getByLabel('Prompt', { exact: true }).fill('Sign your request')
  await editor.getByLabel('Question type').selectOption('signature')
  await expect(editor.getByLabel('Electronic signature consent')).toHaveValue(/ESIGN Act/)
  await editor.getByLabel('Electronic signature consent').fill(statement)
  await saveStep()
  await addStep(rail, 'Add completion screen')
  await editor.getByLabel('Prompt', { exact: true }).fill('Request received')
  await saveStep()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()
  const draft = await (await page.request.get(`/api/app/flows/${id}/draft`)).json() as BuilderDraft
  const [date, signature] = draft.steps

  const publicContext = await browser.newContext({ viewport: page.viewportSize()!, hasTouch: info.project.name === 'mobile', extraHTTPHeaders: { 'CF-Connecting-IP': '198.18.240.11' } })
  try {
    const respondent = await publicContext.newPage()
    const loaded = respondent.waitForResponse(response => new URL(response.url()).pathname.endsWith('/views') && response.request().method() === 'POST' && response.ok())
    await respondent.goto(new URL(`/f/${slug}`, page.url()).href)
    const { loadTime } = await (await loaded).json()
    const dateFields = respondent.getByRole('group', { name: 'Requested date', exact: true })
    await dateFields.getByLabel('Day', { exact: true }).fill('07')
    await dateFields.getByLabel('Month', { exact: true }).fill('12')
    await dateFields.getByLabel('Year', { exact: true }).fill('2026')
    await respondent.getByRole('button', { name: 'Continue', exact: true }).click()
    await respondent.getByLabel('Signer name').fill(signer)
    await respondent.getByLabel('Signer email').fill(email)
    const submit = respondent.getByRole('button', { name: 'Submit response', exact: true })
    await submit.click()
    await expect(respondent.getByRole('alert')).toContainText('agree to electronic signing')
    await expect(respondent.getByText(statement, { exact: true })).toBeVisible()
    await respondent.getByRole('checkbox', { name: 'I agree to sign electronically' }).check()
    await respondent.getByRole('radio', { name: 'Draw signature', exact: true }).check()
    const pad = respondent.getByRole('img', { name: 'Draw your signature here' })
    await pad.scrollIntoViewIfNeeded()
    const box = (await pad.boundingBox())!
    const points = [[0.12, 0.74], [0.24, 0.21], [0.38, 0.75], [0.58, 0.32], [0.73, 0.62]]
      .map(([x, y]) => ({ x: Math.round(box.x + box.width * x), y: Math.round(box.y + box.height * y) }))
    if (info.project.name === 'mobile') {
      const touch = await publicContext.newCDPSession(respondent)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]] })
      for (const point of points.slice(1)) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await touch.detach()
    } else {
      await respondent.mouse.move(points[0].x, points[0].y)
      await respondent.mouse.down()
      for (const point of points.slice(1)) await respondent.mouse.move(point.x, point.y)
      await respondent.mouse.up()
    }
    await expect(pad.locator('polyline')).toHaveCount(1)
    const drawn = (await pad.locator('polyline').getAttribute('points'))!.split(' ').map(pair => pair.split(',').map(Number))
    expect(drawn.length).toBeGreaterThanOrEqual(4)
    await expect.poll(() => Date.now() - Number(loadTime.split('.')[1])).toBeGreaterThanOrEqual(manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000)
    const submitted = respondent.waitForResponse(response => new URL(response.url()).pathname.endsWith('/responses') && response.request().method() === 'POST')
    await submit.click()
    const receipt = await submitted
    expect(receipt.status(), await receipt.text()).toBe(201)
    const { responseId, disposition } = await receipt.json()
    expect(disposition).toBe('released')
    await expect(respondent.getByRole('heading', { name: 'Request received' })).toBeVisible()

    const db = openStateDatabase(stateDatabaseFile(process.env.PENCIL_MIGRATION_STATE!))
    const version = db.prepare('SELECT s.evidence_json, v.answers_json FROM response_signatures s JOIN response_versions v ON v.response_id=s.response_id AND v.number=s.version WHERE s.response_id=? AND s.step_id=?')
    let evidence: { name: string; email: string; statement: string; signedAt: string; answersHash: string; strokes: number[][][] }
    let digest: string
    try {
      const row = version.get(responseId, signature.id)!
      evidence = JSON.parse(String(row.evidence_json))
      const answers = JSON.parse(String(row.answers_json)) as { stepId: string; value: unknown }[]
      expect(answers).toEqual([{ stepId: date.id, value: '2026-12-07' }, { stepId: signature.id, value: { signed: true } }])
      const ordered = answers.sort((a, b) => a.stepId < b.stepId ? -1 : 1).map(({ stepId, value }) => ({ stepId, value }))
      digest = createHash('sha256').update(JSON.stringify(ordered)).digest('hex')
      expect(evidence).toMatchObject({ name: signer, email, statement, method: 'drawn', consent: true, strokes: [drawn], answersHash: digest })
    } finally { db.close() }

    await page.goto(`/app/flows/${id}/results`)
    const result = await page.request.get(`/api/app/flows/${id}/questions`)
    expect(result.ok(), await result.text()).toBe(true)
    expect(await result.json()).toContainEqual(expect.objectContaining({ id: signature.id, answered: 1 }))
    await page.getByRole('link', { name: 'Submission inbox', exact: true }).click()
    await page.getByRole('button', { name: /^Open / }).click()
    const link = page.getByRole('link', { name: 'Download signed PDF · Version 1' })
    await expect(link).toBeVisible()
    const url = new URL((await link.getAttribute('href'))!, page.url()).href
    const denied = await respondent.request.get(url, { maxRedirects: 0 })
    expect(denied.status()).toBe(401)
    const download = page.waitForEvent('download')
    await link.click()
    const pdf = await PDFDocument.load(await readFile((await (await download).path())!))
    expect(pdf.getPageCount()).toBe(2)
    expect(text(operators(pdf.getPage(0)))).toContain('07/12/2026')
    const audit = operators(pdf.getPage(1))
    expect(text(audit)).toContain('Signature audit')
    expect(text(audit)).toContain('Electronic signature consent accepted')
    expect(text(audit).replaceAll('\n', ' ')).toContain(statement)
    expect(text(audit)).toContain(`Signer name: ${signer}`)
    expect(text(audit)).toContain(`Signer email: ${email}`)
    expect(text(audit)).toContain(evidence.signedAt)
    expect(text(audit)).toContain(digest)
    for (const [index, [x, y]] of drawn.entries()) expect(audit).toContain(`${x} ${y} ${index ? 'l' : 'm'}`)

    const otherWorkspace = await browser.newContext({ baseURL: new URL(page.url()).origin })
    try {
      await signInEmptyWorkspace(await otherWorkspace.newPage())
      expect((await otherWorkspace.request.get(url, { maxRedirects: 0 })).status()).toBe(404)
    } finally { await otherWorkspace.close() }
  } finally { await publicContext.close() }
})
