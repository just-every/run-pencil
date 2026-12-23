// Synthetic Jotform API answers: GET /form/{id}, /form/{id}/questions and /form/{id}/submissions.
// Shapes follow published clients and samples of Jotform's API, not a real account. A payment answer and an upload
// answer are the least certain, so check those against a real account.
const envelope = (content: unknown) => ({ responseCode: 200, message: 'success', content, 'limit-left': 990 })
const formId = '270000000000001'
const questions = {
  1: { qid: '1', type: 'control_head', name: 'heading', text: 'Summer sign-up', order: '1' },
  3: { qid: '3', type: 'control_fullname', name: 'parentName', text: 'Parent &amp; guardian', order: '2', required: 'Yes' },
  4: { qid: '4', type: 'control_email', name: 'email', text: 'E-mail', order: '3', required: 'Yes' },
  5: { qid: '5', type: 'control_phone', name: 'phone', text: 'Phone', order: '4' },
  6: { qid: '6', type: 'control_datetime', name: 'born', text: 'Date of birth', order: '5' },
  // Asked last, though its number is lower than some before it.
  7: { qid: '7', type: 'control_checkbox', name: 'heard', text: 'How did you hear about us?', order: '12', options: 'Friend|Flyer', allowOther: 'Yes' },
  8: { qid: '8', type: 'control_dropdown', name: 'course', text: 'Course', order: '6', required: 'Yes', options: 'Pottery|Chefs, junior', special: 'None' },
  9: { qid: '9', type: 'control_textarea', name: 'notes', text: 'Allergies', order: '7' },
  10: { qid: '10', type: 'control_fileupload', name: 'papers', text: 'Medical form', order: '8' },
  11: { qid: '11', type: 'control_stripe', name: 'deposit', text: 'Deposit', order: '9' },
  12: { qid: '12', type: 'control_pagebreak', name: 'page', text: 'Page Break', order: '10' },
  2: { qid: '2', type: 'control_button', name: 'submit', text: 'Submit', order: '13' },
}
type Given = Record<number, unknown>
const submission = (id: string, created_at: string, given: Given, more = {}) => ({ id, form_id: formId, ip: '192.0.2.44', created_at, status: 'ACTIVE', new: '0', flag: '0', notes: '', updated_at: null,
  answers: Object.fromEntries(Object.values(questions).map(({ qid, type, name, text, order }) => [qid, { type, name, text, order, ...(given[Number(qid)] === undefined ? {} : { answer: given[Number(qid)] }) }])), ...more })
const paid = { 1: 'Pottery deposit (Amount: 75.00 USD, Quantity: 1)', paymentArray: '{"product":["Pottery deposit"],"currency":"USD","total":"75.00"}' }
const first = [
  submission('6100000000000000101', '2027-01-11 08:05:00', { 3: { first: 'Zoë', last: 'Ångström' }, 4: 'zoe@example.test', 5: { full: '(802) 555-0147' }, 6: { month: '4', day: '09', year: '2018' }, 7: ['Friend', 'My boss, at work'], 8: 'Chefs, junior', 9: 'Peanuts,\nand "bees"', 10: ['https://www.jotform.com/uploads/demo/1/101/a.pdf'], 11: paid }),
  submission('6100000000000000102', '2026-07-11 08:05:00', { 3: { first: 'Bo', last: 'Ek' }, 4: 'bo@example.test', 8: 'Pottery' }, { notes: 'refunded 5/2' }),
  submission('6100000000000000103', '2027-01-12 08:05:00', { 3: { first: 'Test', last: 'Test' }, 4: 'test@example.test', 8: 'Pottery' }, { status: 'DELETED' }),
]
export const jotformLate = submission('6100000000000000104', '2027-03-01 20:12:07', { 3: { first: 'Ann', last: 'Ito' }, 4: 'ann@example.test', 8: 'Pottery', 11: paid })
export const jotformDefinition = (change: (all: Record<string, any>) => void = () => {}) => {
  const all = structuredClone(questions); change(all)
  return JSON.stringify({ form: envelope({ id: formId, title: 'Summer sign-up 2027', status: 'ENABLED', count: '3' }), questions: envelope(all) })
}
/** Newest first, as Jotform lists them. */
export const jotformSubmissions = (...later: unknown[]) => JSON.stringify(envelope([...later, ...first.toReversed()]))
