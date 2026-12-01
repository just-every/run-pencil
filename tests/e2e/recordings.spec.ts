import { contract } from './contract'
import { expect, test } from './fixtures'
import { addStep, signInEmptyWorkspace } from './authoring-helpers'
import { appHeaders } from './api-headers'

contract('FIELD-009', 'records a ten-second video with explicit device access, reviews an audio answer and plays both privately', async ({ page, playwright, browser }, info) => {
  test.setTimeout(100_000)
  const title = `Recorded feedback ${info.project.name}`
  await signInEmptyWorkspace(page)
  await page.getByRole('button', { name: 'Blank flow', exact: true }).click()
  await page.getByLabel('Flow name').fill(title)
  await page.getByRole('button', { name: 'Create draft flow' }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  const editor = page.getByRole('complementary', { name: 'Step settings' })
  const rail = page.getByRole('complementary', { name: 'Flow steps' })
  async function save() {
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
  }
  for (const question of [{ prompt: 'Show us what you saw', mode: 'video', seconds: '10' }, { prompt: 'Add a spoken comment', mode: 'audio', seconds: '5' }]) {
    await addStep(rail, 'Add question')
    await editor.getByLabel('Prompt', { exact: true }).fill(question.prompt)
    await editor.getByLabel('Question type').selectOption('recording')
    await editor.getByLabel('Recording type').selectOption(question.mode)
    await editor.getByLabel('Maximum recording length (seconds)').fill(question.seconds)
    await editor.getByLabel('Required response').check()
    await save()
  }
  await addStep(rail, 'Add completion screen')
  await editor.getByLabel('Prompt', { exact: true }).fill('Recordings received')
  await save()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()
  const publicLink = await page.getByLabel('Public link', { exact: true }).inputValue()
  const flowId = /\/flows\/([^/]+)\//.exec(page.url())![1]

  const fakeDevice = await playwright.chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  const mobile = info.project.name === 'mobile'
  const respondent = await fakeDevice.newContext({ viewport: page.viewportSize()!, isMobile: mobile, hasTouch: mobile })
  const outsider = await browser.newContext()
  try {
    const form = await respondent.newPage()
    await form.addInitScript(() => {
      const requests: Array<{ video: boolean; audio: boolean; stream?: MediaStream }> = []
      Object.assign(window, { mediaRequests: requests })
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const entry = { video: !!constraints?.video, audio: !!constraints?.audio, stream: undefined as MediaStream | undefined }
        requests.push(entry)
        entry.stream = await getUserMedia(constraints)
        return entry.stream
      }
    })
    await form.goto(publicLink)
    const enableCamera = form.getByRole('button', { name: 'Enable camera and microphone' })
    await expect(enableCamera).toBeEnabled()
    const requests = () => form.evaluate(() => {
      const state = window as Window & { mediaRequests: Array<{ video: boolean; audio: boolean; stream?: MediaStream }> }
      return state.mediaRequests.map(({ video, audio, stream }) => ({ video, audio, active: stream?.active ?? false }))
    })
    expect(await requests()).toEqual([])
    await enableCamera.click()
    await form.getByRole('button', { name: 'Start recording' }).click()
    await expect(form.getByRole('status').filter({ hasText: 'Recording…' })).toBeVisible()
    const preview = form.getByLabel('Review your video')
    await expect(preview).toBeVisible({ timeout: 15_000 })
    expect(await requests()).toEqual([{ video: true, audio: true, active: false }])
    await expect.poll(() => preview.evaluate((media: HTMLVideoElement) => media.videoWidth)).toBeGreaterThan(0)
    await form.getByRole('button', { name: 'Continue', exact: true }).click()

    await form.getByRole('button', { name: 'Enable microphone' }).click()
    await form.getByRole('button', { name: 'Start recording' }).click()
    // Capture several audio packets through a real MediaRecorder on the fake device.
    await form.waitForTimeout(650)
    await form.getByRole('button', { name: 'Stop recording' }).click()
    await expect(form.getByLabel('Review your audio')).toBeVisible()
    expect(await requests()).toEqual([{ video: true, audio: true, active: false }, { video: false, audio: true, active: false }])
    const submitted = form.waitForResponse(response => new URL(response.url()).pathname.endsWith('/responses/upload'))
    await form.getByRole('button', { name: 'Submit response', exact: true }).click()
    const receipt = await (await submitted).json()
    expect(receipt).toMatchObject({ disposition: 'released', responseId: expect.any(String) })
    await expect(form.getByRole('heading', { name: 'Recordings received' })).toBeVisible()

    await page.goto(`/app/flows/${flowId}/inbox`)
    await page.getByRole('button', { name: /Open .*Recording/ }).click()
    for (const mode of ['video', 'audio']) {
      const link = page.waitForResponse(response => response.status() === 302 && new URL(response.url()).pathname.endsWith('/link'))
      await page.getByRole('button', { name: 'Open recording player' }).first().click()
      const signed = (await link).headers().location
      expect(new URL(signed, publicLink).searchParams.has('signature')).toBe(true)
      const blocked = await outsider.request.get(new URL(signed, publicLink).href)
      expect(blocked.status()).toBe(401)
      const range = await page.request.get(signed, { headers: { Range: 'bytes=0-31' } })
      expect(range.status()).toBe(206)
      expect(range.headers()['content-type']).toBe(`${mode}/webm`)
      expect(range.headers()['content-disposition']).toMatch(/^attachment;/)
      expect(range.headers()['x-content-type-options']).toBe('nosniff')
      expect((await range.body()).length).toBe(32)
      const player = page.getByLabel(`Play submitted ${mode}`)
      await player.evaluate((media: HTMLMediaElement) => media.play())
      await expect.poll(() => player.evaluate((media: HTMLMediaElement) => media.currentTime)).toBeGreaterThan(0)
      await player.evaluate((media: HTMLMediaElement) => media.pause())
      if (mode === 'video') {
        await player.evaluate((media: HTMLMediaElement) => { media.currentTime = 9.5 })
        await expect.poll(() => player.evaluate((media: HTMLMediaElement) => !media.seeking && media.currentTime >= 9.5)).toBe(true)
      }
    }
    expect((await page.request.delete(`/api/app/responses/${receipt.responseId}`, { headers: appHeaders })).status()).toBe(204)
  } finally {
    await outsider.close()
    await fakeDevice.close()
  }
})
