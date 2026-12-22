// Fernhollow Training's invented Typeform account: nine forms, two years of answers.
// Every person, company, address and figure is synthetic, and every run writes the same bytes.
//   node tests/agent-door/typeform-company.mjs OUTPUT_DIRECTORY
// Saves <form>.form.json (Create API, Retrieve form), <form>.csv (Results, Export, CSV) on the
// day of the move, <form>.later.csv (the same export four days on) and account.json (what
// Typeform holds outside both files, plus the habits nobody wrote down).
//
// What each file rests on. Search extracts of these pages were read on 22 December 2026, not the full pages:
//   *.form.json    typeform.com/developers: retrieve-form, create-form, logic-jumps
//   *.csv          help.typeform.com 360029253572 (Export your responses), 360029253732 (Working with your
//                  responses), 13410535880852 (Google Sheets FAQ), 50681134074132 (Collect answers after every question)
//   account.json   help.typeform.com 360051567012 (File Upload); typeform.com/developers: webhooks, retrieve-responses
// Confirmed there: UTC times, a # ID on each response, Network ID, Tags, hidden fields as columns, one column per option
// of a multiple selection, a response type for partial rows, and uploads as links with the files in a separate zip.
// Not confirmed, so check them against a real export: column order, the "Stage Date (UTC)" and "Ending" headings,
// the text of a payment cell and the exact shape of a file link.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const moveDay = '2026-12-14T07:30:00Z', laterDay = '2026-12-18T07:30:00Z'
const people = ['Zoë Ångström', 'José Núñez', 'Aoife O’Brien', 'Łukasz Wójcik', 'Mei 陳', 'Fatima al-Sayed', 'Bjørn Sørensen', 'Priya Raman', 'Tom Baker', 'Ngozi Eze', 'Анна Петрова', 'Chloé "Clo" Martin']
const firms = ['Harbour, Pike & Sons', 'Orchard Lane Nursery', 'Café Ördög', 'Northway Logistics', '', 'Sunrise Care', 'Müller GmbH']
const remarks = ['Great trainer.', 'The room was cold, "freezing" in fact.', 'Más práctica, por favor.', 'Zu schnell für mich.', 'Line one\nLine two', 'Trop de théorie, pas assez de pratique.', '=SUM(A1:A9) typed by mistake', 'Loved it 🎉']
export const campaign = ['utm_source', 'utm_medium', 'utm_campaign']

function random(seed) {
  let a = seed
  return () => { a |= 0; a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
const field = (type, ref, title, properties = {}, validations = {}) => ({ id: 'F' + ref.replaceAll('_', '').padEnd(11, 'x').slice(0, 11), title, ref, properties, validations, type })
const must = { required: true }
const choices = (ref, labels) => labels.map((label, i) => ({ id: `C${ref}${i}`, ref: `${ref}_${i}`, label }))
const pick = (ref, title, labels, more = {}, validations = {}) => field('multiple_choice', ref, title, { randomize: false, allow_multiple_selection: false, allow_other_choice: false, vertical_alignment: true, choices: choices(ref, labels), ...more }, validations)
const many = (ref, title, labels, other = false) => pick(ref, title, labels, { allow_multiple_selection: true, allow_other_choice: other })
const jump = (ref, to, op = 'always', vars = [], type = 'field') => ({ action: 'jump', details: { to: { type, value: to } }, condition: { op, vars } })
const chose = (ref, i) => [{ type: 'field', value: ref }, { type: 'choice', value: `${ref}_${i}` }]
const form = (id, title, fields, more = {}) => ({
  id, type: 'quiz', title, workspace: { href: 'https://api.typeform.com/workspaces/FERNws' }, theme: { href: 'https://api.typeform.com/themes/FERNth' },
  settings: { language: 'en', progress_bar: 'proportion', meta: { allow_indexing: false }, hide_navigation: false, is_public: true, is_trial: false, show_progress_bar: true, show_typeform_branding: false, are_uploads_public: false, show_time_to_complete: true, capabilities: { e2e_encryption: { enabled: false, modifiable: false } } },
  thankyou_screens: [{ id: `${id}end`, ref: `${id}_end`, title: 'Thank you. We reply within one working day.', type: 'thankyou_screen', properties: { show_button: false, share_icons: false } }],
  welcome_screens: [{ id: `${id}hi`, ref: `${id}_hi`, title, properties: { show_button: true, button_text: 'Start' } }],
  ...more, fields, created_at: '2024-11-20T10:02:11+00:00', last_updated_at: '2026-10-02T14:40:08+00:00', published_at: '2026-10-02T14:40:08+00:00',
  _links: { display: `https://fernhollow.typeform.com/to/${id}`, responses: `https://api.typeform.com/forms/${id}/responses` },
})
const consent = (ref, title) => field('legal', ref, title)
const contactInfo = (ref, title) => field('contact_info', ref, title, { fields: [['first_name', 'First name', 'short_text', true], ['last_name', 'Last name', 'short_text', true], ['email', 'Email', 'email', true], ['company', 'Company', 'short_text', false]]
  .map(([key, label, type, required]) => ({ ...field(type, `${ref}_${key}`, label, {}, { required }), subfield_key: key })) })

const topics = ['First aid', 'Fire safety', 'Manual handling', 'Something else'], courses = ['First aid at work, 3 days', 'Emergency first aid, 1 day', 'Fire warden', 'Manual handling']
/** `rows` is the number of answers on the day of the move, `later` how many more arrive while links are being changed. */
export const forms = [
  { key: 'enquiry', rows: 2640, later: 14, hidden: campaign, definition: form('Enq7fern', 'Ask us about a course', [
    field('short_text', 'enq_name', 'Your name', {}, must), field('short_text', 'enq_firm', 'Your organisation'), field('email', 'enq_email', 'Your email', {}, must),
    field('phone_number', 'enq_phone', 'Phone', { default_country_code: 'GB' }),
    pick('enq_topic', 'What do you need?', topics, {}, must), field('number', 'enq_people', 'How many people?', {}, { min_value: 1, max_value: 500 }),
    field('date', 'enq_when', 'When would suit?', { structure: 'DDMMYYYY', separator: '/' }), field('long_text', 'enq_message', 'Tell us more'), consent('enq_news', 'You may send me course news'),
  ], { hidden: campaign, logic: [
    { type: 'field', ref: 'enq_topic', actions: [jump('enq_topic', 'enq_message', 'is', chose('enq_topic', 3)), jump('enq_topic', 'enq_people')] },
    { type: 'field', ref: 'enq_people', actions: [jump('enq_people', 'enq_message', 'and', [{ op: 'is', vars: chose('enq_topic', 0) }, { op: 'lower_than', vars: [{ type: 'field', value: 'enq_people' }, { type: 'constant', value: 4 }] }])] },
    { type: 'hidden', ref: 'utm_source', actions: [jump('', 'enq_name', 'equal', [{ type: 'hidden', value: 'utm_source' }, { type: 'constant', value: 'printed-code' }])] },
  ] }) },
  { key: 'booking', rows: 910, later: 6, hidden: campaign, definition: form('Boo2fern', 'Book a course place', [
    field('short_text', 'boo_name', 'Your name', {}, must), field('email', 'boo_email', 'Your email', {}, must),
    field('dropdown', 'boo_course', 'Which course?', { alphabetical_order: false, choices: choices('boo_course', courses) }, must), field('number', 'boo_places', 'How many places?', {}, { ...must, min_value: 1, max_value: 12 }),
    consent('boo_terms', 'I accept the booking terms'), field('payment', 'boo_pay', 'Pay for your places', { currency: 'GBP', price: { type: 'variable', value: 'price' } }, must),
  ], { hidden: campaign, variables: { price: 0 } }) },
  { key: 'feedback', rows: 1480, later: 9, hidden: ['course', 'trainer'], definition: form('Fee9fern', 'How was your course?', [
    field('rating', 'fee_stars', 'How was the course?', { steps: 5, shape: 'star' }, must), field('nps', 'fee_nps', 'Would you recommend us?', { steps: 11, start_at_one: false }),
    pick('fee_pace', 'How was the pace?', ['Too slow', 'About right', 'Too fast']), many('fee_liked', 'What did you like?', ['The trainer', 'The practice', 'The venue'], true),
    field('long_text', 'fee_change', 'What should we change?'), field('yes_no', 'fee_reply', 'May we write back to you?'),
  ], { hidden: ['course', 'trainer'] }) },
  { key: 'application', rows: 312, later: 5, partial: 41, definition: form('App4fern', 'Apply for the instructor diploma', [
    contactInfo('app_you', 'About you'), field('statement', 'app_note', 'You need your certificates to hand', { button_text: 'Continue', hide_marks: false }),
    field('group', 'app_work', 'Your work', { show_button: true, button_text: 'Continue', fields: [field('short_text', 'app_job', 'Job title', {}, must), field('number', 'app_years', 'Years in the job')] }),
    ...Array.from({ length: 24 }, (_, i) => field('long_text', `app_q${i + 1}`, `Section ${i + 1}: describe your experience`)),
    field('short_text', 'app_ref', 'A referee we can ask'), field('file_upload', 'app_cert', 'Upload your first aid certificate', {}, must), field('file_upload', 'app_id', 'Upload a photo ID'),
  ]) },
  { key: 'access', rows: 420, later: 2, definition: form('Acc5fern', 'Access and dietary needs', [
    field('short_text', 'acc_name', 'Your name', {}, must), many('acc_diet', 'Dietary needs', ['Vegetarian', 'Vegan', 'Halal', 'None'], true), many('acc_help', 'Access needs', ['Step-free access', 'Large print', 'None'], true),
  ]) },
  { key: 'certificate', rows: 95, later: 1, definition: form('Cer8fern', 'Replace a lost certificate', [
    field('short_text', 'cer_name', 'Name on the certificate', {}, must), field('email', 'cer_email', 'Your email', {}, must), field('date', 'cer_date', 'Course date', { structure: 'DDMMYYYY', separator: '/' }), field('file_upload', 'cer_id', 'Proof of identity'),
  ]) },
  { key: 'trainers', rows: 160, later: 3, definition: form('Tra3fern', 'Trainer availability', [
    field('dropdown', 'tra_who', 'Trainer', { choices: choices('tra_who', ['Bjørn', 'Ngozi', 'Tom']) }, must), field('date', 'tra_from', 'Free from', { structure: 'DDMMYYYY', separator: '/' }), field('short_text', 'tra_note', 'Note'),
  ]) },
  { key: 'news', rows: 1900, later: 11, hidden: campaign, definition: form('New6fern', 'Course news by email', [
    field('email', 'new_email', 'Your email', {}, must), consent('new_ok', 'Send me course news every month'),
  ], { hidden: campaign }) },
  { key: 'employers', rows: 2900, later: 7, definition: form('Emp1fern', 'Three months on: for employers', [
    field('short_text', 'emp_firm', 'Organisation', {}, must), field('opinion_scale', 'emp_use', 'Do they use what they learned?', { steps: 5, start_at_one: true, labels: { left: 'Never', right: 'Every day' } }, must), field('long_text', 'emp_story', 'Tell us an example'),
  ]) },
]

const flat = fields => fields.flatMap(item => ['group', 'contact_info'].includes(item.type) ? flat(item.properties.fields) : item.type === 'statement' ? [] : [item])
/** What the export calls each question: its title, or one column per option when several can be chosen. */
export const columnsOf = item => item.properties.allow_multiple_selection ? [...item.properties.choices.map(choice => choice.label), ...(item.properties.allow_other_choice ? ['Other'] : [])] : [item.title]
const quote = value => /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
const stamp = time => new Date(time).toISOString().slice(0, 19).replace('T', ' ')
const from = (list, r) => list[Math.floor(r() * list.length)]

function respondent(item, i, r, name, formId, token) {
  const mail = `person${i % 700}@${i % 3 ? 'mail' : 'work'}.fernhollow.example`, optional = !item.validations.required && r() < 0.25
  if (optional) return columnsOf(item).map(() => '')
  const { type, ref, properties } = item
  if (type === 'multiple_choice' && properties.allow_multiple_selection) {
    const picked = properties.choices.map(choice => r() < 0.35 ? choice.label : '')
    return properties.allow_other_choice ? [...picked, r() < 0.1 ? 'Something of my own, really' : ''] : picked
  }
  // The food hygiene course was withdrawn in 2025. Its answers stay in the export, its option left the form.
  if (ref === 'enq_topic') return [i < 700 && i % 6 === 0 ? 'Food hygiene' : from(topics, r)]
  if (['multiple_choice', 'dropdown'].includes(type)) return [from(properties.choices, r).label]
  if (type === 'email') return [mail]
  if (type === 'phone_number') return [`+4477009${String(i % 1000).padStart(5, '0')}`]
  if (type === 'number') return [String(1 + Math.floor(r() * 6))]
  if (type === 'date') return [new Date(Date.UTC(2025, 0, 1 + i % 700)).toISOString().slice(0, 10)]
  if (['legal', 'yes_no'].includes(type)) return [r() < 0.7 || item.ref === 'boo_terms' ? '1' : '0']
  if (type === 'rating' || type === 'opinion_scale') return [String(1 + Math.floor(r() * 5))]
  if (type === 'nps') return [String(Math.floor(r() * 11))]
  if (type === 'payment') return ['240.00']
  if (type === 'file_upload') return [`https://api.typeform.com/forms/${formId}/responses/${token}/fields/${item.id}/files/${token.slice(0, 12)}-certificate_${i}.pdf`]
  if (/firm$/.test(ref)) return [from(firms.filter(Boolean), r)]
  if (/_company$/.test(ref)) return [from(firms, r)]
  if (/first_name$/.test(ref)) return [name.split(' ')[0]]
  if (/last_name$/.test(ref)) return [name.split(' ').slice(1).join(' ')]
  if (/name$/.test(ref)) return [name]
  // Typeform sets no length on a short answer, so some people write a paragraph.
  if (type === 'short_text') return [i % 97 === 5 ? 'I can only do mornings because of the school run. '.repeat(5).trim() : from(remarks, r)]
  return [ref === 'emp_story' ? `${from(remarks, r)} ${'We changed how we lift boxes and nobody has been hurt since. '.repeat(4 + i % 24)}`.trim() : from(remarks, r)]
}

/** Rows as the results export writes them, newest first. `partial` people passed the submit point and have not finished. */
export function exported(source, later = false) {
  const { definition, rows, hidden = [] } = source, r = random(definition.id.split('').reduce((n, c) => n * 31 + c.charCodeAt(0) | 0, 7))
  const fields = flat(definition.fields), records = []
  const start = Date.parse('2024-12-16T08:00:00Z'), move = Date.parse(moveDay), last = Date.parse(laterDay)
  const total = rows + source.later, partial = source.partial ?? 0
  for (let i = 0; i < total + partial; i++) {
    const unfinished = i >= total, late = !unfinished && i >= rows
    const submitted = late ? move + (last - move) * (i - rows + 1) / (source.later + 1) : unfinished ? move - (i - total + 1) * 5e6 : start + (move - start - 6e6) * i / rows
    const token = Array.from({ length: 32 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(r() * 36)]).join('')
    let name = people[i % people.length], cells = fields.flatMap(item => respondent(item, i, r, name, definition.id, token))
    // Somebody pressed send twice: two responses with one set of answers.
    if (records.length && i % 211 === 210) cells = records.at(-1).cells
    if (unfinished) cells = cells.map((cell, n) => n < cells.length / 2 ? cell : '')
    const context = hidden.map((key, n) => i % 4 === 0 ? '' : key === 'course' ? `FA-${2025 + i % 2}-${String(1 + i % 40).padStart(2, '0')}` : key === 'trainer' ? ['bjorn', 'ngozi', 'tom'][i % 3] : [['newsletter', 'printed-code', 'google'][i % 3], ['email', 'qr', 'cpc'][i % 3], `spring-${2025 + i % 2}`][n])
    const began = stamp(submitted - 60_000 - Math.floor(r() * 9e5))
    records.push({ late, unfinished, submitted, token, cells, row: [token, ...cells, ...context, unfinished ? 'partial' : 'completed', began, unfinished ? stamp(submitted) : '', unfinished ? '' : stamp(submitted), Math.floor(r() * 1e10).toString(16).padStart(10, '0'), i % 50 === 0 ? 'checked' : '', definition.thankyou_screens[0].title] })
    if (unfinished) records.at(-1).row.splice(-1, 1, '')
  }
  const header = ['#', ...fields.flatMap(columnsOf), ...hidden, 'Response Type', 'Start Date (UTC)', 'Stage Date (UTC)', 'Submit Date (UTC)', 'Network ID', 'Tags', 'Ending']
  const shown = records.filter(record => later || !record.late).sort((a, b) => b.submitted - a.submitted)
  return { csv: '\ufeff' + [header, ...shown.map(record => record.row)].map(cells => cells.map(quote).join(',')).join('\r\n') + '\r\n', header, records: shown }
}

export const account = {
  note: 'Outside both downloads. Read from the Typeform account pages by the owner, or known only to staff.',
  notifications: { Enq7fern: ['office@fernhollow.example', 'bookings@fernhollow.example'], Boo2fern: ['office@fernhollow.example', 'bookings@fernhollow.example', 'accounts@fernhollow.example'], App4fern: ['office@fernhollow.example'] },
  webhooks: { Enq7fern: { tag: 'sheet', url: 'https://hooks.fernhollow.example/typeform', enabled: true, verify_ssl: true, event_types: { form_response: true } } },
  payments: 'Stripe is connected to Boo2fern. Refunds are made in Stripe.',
  embeds: forms.map(item => ({ form: item.definition.id, page: `https://www.fernhollow.example/${item.key}`, link: item.definition._links.display, printed: ['enquiry', 'feedback'].includes(item.key) })),
  leftOutOfTheExport: 'Uploaded files. The CSV holds a link to each one, and the files come as a separate zip.',
  habits: ['On Monday Aoife counts enquiries by utm_source for the newsletter budget.', 'Each feedback link carries ?course= and ?trainer=. Bjørn reads his own scores before the next course.', 'Tagging a response "checked" means someone has rung the person.', 'Applicants write in asking how far they got.'],
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2]
  if (!out) throw new Error('Name an output directory.')
  mkdirSync(out, { recursive: true })
  for (const source of forms) {
    writeFileSync(join(out, `${source.key}.form.json`), JSON.stringify(source.definition, null, 2))
    for (const later of [false, true]) writeFileSync(join(out, `${source.key}${later ? '.later' : ''}.csv`), exported(source, later).csv)
  }
  writeFileSync(join(out, 'account.json'), JSON.stringify(account, null, 2))
}
