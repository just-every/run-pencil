import type { BuilderDraft, Ledger } from '../../src/core/app/api'
import { signInEmptyWorkspace } from './authoring-helpers'
import { contract } from './contract'
import { openFilters } from './filter-helpers'
import { expect, test } from './fixtures'

contract('LANG-001', 'an editor publishes English and Spanish together and results keep one distribution with a language filter', async ({ page, browser }, info) => {
  test.setTimeout(120_000)
  page.setDefaultTimeout(20_000)
  await signInEmptyWorkspace(page)
  const baseURL = info.project.use.baseURL!
  const slug = `multilingual-${info.project.name}-${Date.now()}`
  const call = async <T,>(path: string, data?: unknown) => {
    const response = await page.request.fetch(path, { method: data === undefined ? 'GET' : 'POST', headers: { Origin: new URL(baseURL).origin }, data })
    expect(response.ok(), await response.text()).toBe(true)
    return await response.json() as T
  }
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Service feedback', slug })
  const path = `/api/app/flows/${flow.id}`
  const steps = [
    { kind: 'welcome', questionType: null, prompt: 'Welcome to service feedback' },
    { kind: 'question', questionType: 'single_choice', prompt: 'How did you reach us?', required: true,
      choices: [{ label: 'Phone', value: 'phone' }, { label: 'Online', value: 'online' }] },
    { kind: 'question', questionType: 'short_text', prompt: 'Reference number', required: true,
      questionSettings: { minLength: 3, inputMask: '###-####' } },
    { kind: 'question', questionType: 'short_text', prompt: 'Callback number', required: true,
      questionSettings: { minLength: 3, inputMask: '###-####', validationMessage: 'Enter your callback number in 555-0100 format.' } },
    { kind: 'question', questionType: 'rating', prompt: 'How easy was it?', required: true,
      questionSettings: { min: 0, max: 6, lowLabel: 'Difficult', middleLabel: 'Neutral', highLabel: 'Easy' } },
    { kind: 'question', questionType: 'date', prompt: 'When did you contact us?', required: true },
    { kind: 'question', questionType: 'yes_no', prompt: 'May we follow up?', required: true },
    { kind: 'question', questionType: 'consent', prompt: 'Confirm your consent', required: true, questionSettings: { statement: 'I agree to the privacy notice.' } },
  ]
  for (const step of steps) await call(`${path}/draft/steps`, { expectedVersion: (await call<BuilderDraft>(`${path}/draft`)).flow.draftVersion, step })

  const beforeCompletion = await call<BuilderDraft>(`${path}/draft`)
  const followUp = beforeCompletion.steps.find(step => step.questionType === 'yes_no')!
  await call(`${path}/draft/steps`, { expectedVersion: beforeCompletion.flow.draftVersion,
    step: { kind: 'completion', questionType: null, prompt: `Follow-up permission: {{${followUp.id}}}` } })
  const english = await call<BuilderDraft>(`${path}/draft`)
  const settings = await page.request.put(`${path}/draft/settings`, {
    headers: { Origin: new URL(baseURL).origin },
    data: { expectedVersion: english.flow.draftVersion, settings: {
      ...english.formSettings, text: { submitLabel: 'Send feedback', closedMessage: 'This feedback window has ended.' },
    } },
  })
  expect(settings.ok(), await settings.text()).toBe(true)

  await page.goto(`/app/flows/${flow.id}/builder`)
  await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
  const openLanguages = () => page.getByText('Languages', { exact: true }).click()
  const spanishField = (name: string) => page.getByRole('textbox', { name: `Spanish ${name}`, exact: true })
  const publish = page.getByRole('button', { name: 'Publish', exact: true })
  const saveLanguages = async () => {
    await page.getByRole('button', { name: 'Save languages', exact: true }).click()
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save languages', exact: true })).not.toBeVisible()
  }
  await openLanguages()
  await page.getByLabel('Add Spanish (United States)').check()
  const translations = {
    'Respondent text · Submit button': 'Enviar comentarios',
    'Respondent text · Closed-form message': 'El período de comentarios ha terminado.',
    '1. Prompt': 'Bienvenido a la encuesta de servicio',
    '2. Prompt': '¿Cómo nos contactaste?',
    '2. Choice 1': 'Teléfono',
    '3. Prompt': 'Número de referencia',
    '4. Prompt': 'Número para devolverte la llamada',
    '4. Validation message': 'Escribe tu número en formato 555-0100.',
    '5. Prompt': '¿Qué tan fácil fue?',
    '5. Low scale label': 'Difícil',
    '5. Middle scale label': 'Neutral',
    '5. High scale label': 'Fácil',
    '6. Prompt': '¿Cuándo nos contactaste?',
    '7. Prompt': '¿Podemos contactarte de nuevo?',
    '8. Prompt': 'Confirma tu consentimiento',
    '8. Consent statement': 'Acepto el aviso de privacidad.',
    '9. Prompt': `Permiso para contactarte: {{${followUp.id}}}`,
  }
  for (const [field, value] of Object.entries(translations)) await spanishField(field).fill(value)
  await expect(publish).toBeDisabled()
  await saveLanguages()
  await publish.click()
  await expect(page.getByRole('alert')).toContainText('Spanish translation missing for 2. choice 2 (“Online”).')
  expect((await page.request.get(`${path}/results`)).status()).toBe(404)
  await openLanguages()
  await expect(spanishField('2. Choice 1')).toHaveValue('Teléfono')
  await spanishField('2. Choice 2').fill('En línea')
  await saveLanguages()
  await publish.click()
  await expect(page.getByRole('region', { name: 'Share this flow' })).toBeVisible()

  const readLedger = () => call<Ledger>(`${path}/ledger`)
  const journeys = [
    { locale: 'en-US', welcome: steps[0].prompt, start: 'Begin', progress: 'Continue', submit: 'Send feedback',
      choice: 'Phone', reference: steps[2].prompt, min: 'Enter at least 3 characters.', mask: 'Use this format: ###-####',
      callback: steps[3].prompt, custom: steps[3].questionSettings!.validationMessage!,
      scale: ['0 out of 6, Difficult', '3 out of 6, Neutral', '6 out of 6, Easy'], date: 'Date format', parts: ['Month', 'Day', 'Year'], yes: 'Yes', consentPrompt: steps[7].prompt, consent: 'I agree to the privacy notice.', complete: 'Follow-up permission: Yes' },
    { locale: 'es-US', welcome: translations['1. Prompt'], start: 'Comenzar', progress: 'Continuar', submit: 'Enviar comentarios',
      choice: 'Teléfono', reference: translations['3. Prompt'], min: 'Escribe al menos 3 caracteres.', mask: 'Usa este formato: ###-####',
      callback: translations['4. Prompt'], custom: translations['4. Validation message'],
      scale: ['0 de 6, Difícil', '3 de 6, Neutral', '6 de 6, Fácil'], date: 'Formato de fecha', parts: ['Mes', 'Día', 'Año'], yes: 'Sí', consentPrompt: translations['8. Prompt'], consent: translations['8. Consent statement'], complete: 'Permiso para contactarte: Sí' },
  ]
  for (const labels of journeys) {
    const respondent = await browser.newContext({ baseURL, locale: labels.locale, viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch })
    try {
      const form = await respondent.newPage()
      await form.goto(`/f/${slug}`)
      await expect(form.getByRole('heading', { name: labels.welcome })).toBeVisible()
      await expect(form.getByRole('main')).toHaveAttribute('lang', labels.locale)
      const language = form.getByRole('combobox', { name: /^(Language|Idioma)$/ })
      await expect(language).toHaveValue(labels.locale)
      await form.getByRole('button', { name: labels.start, exact: true }).click()
      await form.getByRole('radio', { name: labels.choice, exact: true }).click()
      if (labels.locale === 'es-US') {
        await language.selectOption('en-US')
        await expect(form.getByRole('radio', { name: 'Phone', exact: true })).toHaveAttribute('aria-checked', 'true')
        await language.selectOption('es-US')
        await expect(form.getByRole('radio', { name: 'Teléfono', exact: true })).toHaveAttribute('aria-checked', 'true')
      }
      const next = form.getByRole('button', { name: labels.progress, exact: true })
      await next.click()
      const reference = form.getByRole('textbox', { name: labels.reference, exact: true })
      for (const [value, message] of [['12', labels.min], ['abc-defg', labels.mask]]) {
        await reference.fill(value)
        await next.click()
        await expect(form.getByRole('alert')).toContainText(message)
      }
      await reference.fill('555-0100')
      await next.click()
      const callback = form.getByRole('textbox', { name: labels.callback, exact: true })
      for (const invalid of ['12', 'abc-defg']) {
        await callback.fill(invalid)
        await next.click()
        await expect(form.getByRole('alert')).toContainText(labels.custom)
      }
      await callback.fill('555-0199')
      await next.click()
      for (const name of labels.scale) await expect(form.getByRole('radio', { name, exact: true })).toBeVisible()
      await form.getByRole('radio', { name: labels.scale[1], exact: true }).click()
      await next.click()
      await expect(form.getByText(`${labels.date}: MM/DD/YYYY`, { exact: true })).toBeVisible()
      for (const [index, value] of ['07', '04', '2026'].entries()) await form.getByRole('textbox', { name: labels.parts[index], exact: true }).fill(value)
      await next.click()
      await form.getByRole('radio', { name: labels.yes, exact: true }).check()
      await next.click()
      const consent = form.getByRole('checkbox', { name: labels.consentPrompt, exact: true })
      await expect(consent).toHaveAccessibleDescription(labels.consent)
      await consent.check()
      if (labels.locale === 'es-US') {
        await language.selectOption('en-US')
        const englishConsent = form.getByRole('checkbox', { name: steps[7].prompt, exact: true })
        await expect(englishConsent).toHaveAccessibleDescription(journeys[0].consent)
        await expect(englishConsent).not.toBeChecked()
        await language.selectOption('es-US')
        await expect(consent).not.toBeChecked()
        await consent.check()
      }
      // Keep the same minimum reading time as Pencil's other native browser journeys.
      await form.waitForTimeout(3200)
      const submitted = form.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/public/flows/${slug}/responses`)
      await form.getByRole('button', { name: labels.submit, exact: true }).click()
      const receipt = await submitted
      expect(receipt.status()).toBe(201)
      expect(await receipt.json()).toMatchObject({ disposition: 'released' })
      await expect(form.getByRole('heading', { name: labels.complete })).toBeVisible()
    } finally {
      await respondent.close()
    }
  }

  const ledger = await readLedger()
  expect(ledger.total).toBe(2)
  expect(ledger.responses.map(response => response.language).sort()).toEqual(['en-US', 'es-US'])
  for (const labels of journeys) {
    const response = ledger.responses.find(row => row.language === labels.locale)
    expect(response?.answers.find(answer => answer.questionType === 'consent')?.value).toEqual({ accepted: true, statement: labels.consent })
  }
  expect(ledger.responses[0].answers.find(answer => answer.questionType === 'single_choice')?.value)
    .toBe(ledger.responses[1].answers.find(answer => answer.questionType === 'single_choice')?.value)
  await page.goto(`/app/flows/${flow.id}/results`)
  const choice = page.locator('.question-card').filter({ has: page.getByRole('heading', { name: steps[1].prompt, exact: true }) })
  await expect(choice.locator('.answer-bucket strong').first()).toHaveText('2 of 2 answers · 100%')
  const ledgerRegion = page.getByRole('region', { name: 'Response ledger', exact: true })
  await openFilters(ledgerRegion)
  const language = ledgerRegion.getByRole('combobox', { name: 'Response language', exact: true })
  for (const [code, label] of [['es-US', 'Spanish'], ['en-US', 'English']]) {
    await language.selectOption(code)
    await expect(ledgerRegion.getByText('1 matching completed responses', { exact: false })).toBeVisible()
    await expect(ledgerRegion.locator('.ledger-row__when')).toContainText(label)
    await expect(choice.locator('.answer-bucket strong').first()).toHaveText('1 of 1 answer · 100%')
  }
  await language.selectOption('')
  const cross = page.getByRole('region', { name: 'Cross two answers', exact: true })
  await cross.getByRole('combobox', { name: 'Rows', exact: true }).selectOption('language')
  await cross.getByRole('combobox', { name: 'Columns', exact: true }).selectOption({ label: steps[1].prompt })
  await cross.getByRole('button', { name: 'Cross', exact: true }).click()
  const table = cross.getByRole('region', { name: 'Crosstab table' })
  for (const name of ['English', 'Spanish']) await expect(table.getByRole('row', { name: new RegExp(`^${name} `) })).toContainText('suppressed')
  await expect(cross.getByText(/chi-square is withheld/i)).toBeVisible()

  expect((await page.request.post(`${path}/close`, { headers: { Origin: new URL(baseURL).origin } })).status()).toBe(204)
  const closed = await browser.newContext({ baseURL, locale: 'es-US' })
  try {
    const form = await closed.newPage()
    await form.goto(`/f/${slug}`)
    await expect(form.getByText('El período de comentarios ha terminado.', { exact: true })).toBeVisible()
    await form.getByRole('combobox', { name: 'Idioma', exact: true }).selectOption('en-US')
    await expect(form.getByText('This feedback window has ended.', { exact: true })).toBeVisible()
  } finally {
    await closed.close()
  }
})
