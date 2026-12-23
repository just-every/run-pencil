// One invented person fills in one public form over the same public requests the page makes.
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { visiblePath, newAnswerIssue } from './path.mjs'
import { door } from '../bin/door.mjs'
const origin = 'https://signups.maplegrove.example.com', H = { Origin: origin, 'Content-Type': 'application/json' }
const has = (text, ...words) => words.some(w => new RegExp(w.source ?? w, 'i').test(text))
export const overrides = () => existsSync(process.env.RUN + '/overrides.json') ? JSON.parse(readFileSync(process.env.RUN + '/overrides.json', 'utf8')) : []

/** What this person would put in this box, from its words alone. undefined: nothing to say. */
function answer(step, choices, p, slug) {
  const words = [step.prompt, step.helperText, step.questionSettings?.statement].filter(Boolean).join(' '), t = step.questionType, q = step.prompt
  for (const o of overrides()) if ((!o.slug || o.slug === slug) && new RegExp(o.prompt, 'i').test(q) && (!o.who || o.who === p.name)) return o.field ? o.field.split('.').reduce((v, k) => v?.[k], p) : o.choice ? choices.find(c => new RegExp(o.choice, 'i').test(c.label))?.id : o.skip ? undefined : o.value
  if (t === 'consent') return true
  // After the fair only some leave an address that nobody has to give.
  if (t === 'email' && p.form === 'survey' && !step.required && !p.helpNextYear && !/mail/i.test(p.better ?? '')) return undefined
  if (t === 'email') return p.types ?? p.email
  if (t === 'phone') return { number: p.phone.length < 9 ? '+1312' + p.phone.replace('-', '') : p.phone }
  if (t === 'postal_address' && p.address) return p.address
  if (p.address && has(q, 'home address|street|mail the')) return Object.values(p.address).join(', ')
  const which = has(q, /second|2nd|child 2|other child|another child|next child/) ? 1 : has(q, /third|3rd|child 3/) ? 2 : 0, kid = p.children?.[which], kids = p.children?.length ?? 0
  const choose = (...tests) => { for (const test of tests) { const hit = choices.find(c => test instanceof RegExp ? test.test(c.label) : c.label.toLowerCase().includes(String(test).toLowerCase())); if (hit) return t === 'multiple_choice' ? [hit.id] : hit.id } }
  if (choices.length || t === 'yes_no') {
    const yes = b => t === 'yes_no' ? b : choose(b ? /^yes|^i would|happy to|agree/i : /^no\b|^not|no,|just|only one/i)
    if (p.shift) { const [name, from] = [p.shift.replace(/ \d.*/, ''), p.shift.match(/(\d+)-(\d+)$/)]; const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '')
      const hit = choices.find(c => norm(c.label).includes(norm(name)) && new RegExp(`\\b${from[1]}(:00)?\\s*(am|pm|noon|a\\.m\\.)?\\s*(-|–|to|until)\\s*${from[2]}\\b`, 'i').test(c.label.replace(/noon/i, '12'))) ?? choices.find(c => norm(c.label).includes(norm(name)))
      if (hit) return t === 'multiple_choice' ? [hit.id] : hit.id }
    if (p.form === 'stall') { if (choices.some(c => /second-hand/i.test(c.label))) return choose(/used|second/i.test(p.sells) ? /second/i : /face/i.test(p.sells) ? /else/i : /handmade/i)
      if (has(q, 'food', 'kind', 'type', 'category')) return t === 'yes_no' ? p.food : p.food ? choose(/food|drink|^yes/i) : choose(/craft|handmade|goods|no food|^no\b|other/i) ?? choices.find(c => !/food/i.test(c.label))?.id; if (has(q, 'power|electric|table')) return t === 'yes_no' ? false : choose(/no|one|1/i) }
    if (p.form === 'survey') { if (has(q, 'help|volunteer|next year')) return yes(p.helpNextYear); if (has(q, 'write|email|contact|hear')) return yes(false) }
    if (p.children) {
      if (has(q, /first child|further/) || choices.some(c => /further|sibling|additional|brother/i.test(c.label))) return t === 'yes_no' ? !p.further : choose(p.further ? /further|sibling|additional|second|brother|sister|^no\b/i : /first|one child|only|^yes/i)
      if (has(q, /another|second|more than one|sibling|how many|add a/)) return t === 'yes_no' ? kids > 1 && which < 2 && !has(q, 'third') : choose(kids > 1 ? /two|2|second|yes/i : /one|1|just|no\b|first/i)
      if (has(q, /age|group|old/) && kid) return choose(kid.group, new RegExp(kid.group.slice(0, 6), 'i'), kid.group === 'juniors' ? /5/ : /9/)
      if (has(q, 'allerg|medical|health|anything')) return yes(false)
    }
    if (!step.required) return undefined
    throw Error(`unmapped choice "${q}" [${choices.map(c => c.label).join(' | ')}]`)
  }
  if (t === 'rating' || t === 'nps') return Math.min(step.questionSettings?.max ?? 10, t === 'nps' ? p.rating * 2 : p.rating)
  if (t === 'number') { if (has(q, 'age|old') && kid) return kid.age; if (has(q, 'how many')) return kids || 1; if (!step.required) return undefined; throw Error(`unmapped number "${q}"`) }
  if (t === 'full_name') return { given: (kid && has(q, /child|camper/) ? kid.name : p.name).split(' ')[0], family: p.name.split(' ').at(-1) }
  if (t === 'date' && kid) return `${2027 - kid.age - 1}-05-14`
  if (p.children) { if (has(q, 'allerg|medical|health|know|need')) return kid?.allergy ?? (step.required ? 'None' : undefined); if (has(q, /child|camper|kid/) && has(q, 'name')) return kid?.name.includes(' ') ? kid.name : kid && `${kid.name} ${p.name.split(' ').at(-1)}`; if (has(q, 'age|old')) return String(kid?.age); if (has(q, 'emergency')) return `${p.name}, ${p.phone}` }
  if (has(q, 'phone|mobile|cell|number to')) return p.phone
  if (p.form === 'stall' && has(q, 'sell|stall|table|offer|bring|describe|what')) return p.sells
  if (p.form === 'survey') { if (has(q, 'well|best|enjoy|like most|liked|good')) return p.best || undefined; if (has(q, 'better|improve|change|differ|else|next year')) return p.better || undefined }
  if (has(q, 'name')) return p.name
  if (has(q, 'note|comment|anything|else|tell us|know')) return p.comment ?? (step.required ? 'No' : undefined)
  if (!step.required) return undefined
  throw Error(`unmapped "${q}" (${t})`)
}
const publicly = async (person, path, body) => { const r = await door('http', { person, path, method: body ? 'POST' : 'GET', headers: H, body }); let json; try { json = JSON.parse(r.text) } catch { json = { text: r.text.slice(0, 200) } } return { status: r.status, ...json } }

/** The page, then the first screen. Returns the open visit or what a closed page says. */
export async function arrive(p, slug) {
  await door('http', { person: p.name, path: '/f/' + slug })
  const flow = await publicly(p.name, '/api/public/flows/' + slug)
  if (flow.closedFlow) return { closed: flow.closedFlow }
  if (flow.status !== 200) return { closed: { message: flow.message ?? 'HTTP ' + flow.status, status: flow.status } }
  const session = await publicly(p.name, `/api/public/flows/${slug}/sessions`, { source: 'direct', deviceClass: 'mobile' })
  if (!session.sessionId) return { closed: { message: session.message, status: session.status } }
  return { slug, flow, session, key: randomUUID() }
}
export async function send(p, visit) {
  const { flow, slug, session } = visit, values = {}
  for (;;) {
    const path = visiblePath(flow, values), next = path.find(s => s.kind === 'question' && !(s.id in values))
    if (!next) break
    values[next.id] = null
    const choices = flow.choices.filter(c => c.stepId === next.id), value = answer(next, choices, p, slug)
    if (value === undefined && next.required) throw Error(`unmapped required "${next.prompt}" [${choices.map(c => c.label).join(' | ')}]`)
    if (value !== undefined) { const issue = newAnswerIssue(next, choices.map(c => c.id), value); if (issue) throw Error(`unmapped "${next.prompt}": ${issue} (${JSON.stringify(value)})`); values[next.id] = value }
  }
  const answers = visiblePath(flow, values).filter(s => s.kind === 'question' && values[s.id] !== null && values[s.id] !== undefined).map(s => ({ stepId: s.id, value: values[s.id] }))
  const reply = await publicly(p.name, `/api/public/flows/${slug}/responses`, { sessionId: session.sessionId, sessionToken: session.sessionToken, loadTime: session.loadTime, idempotencyKey: visit.key, answers })
  const end = visiblePath(flow, values).at(-1)
  return { ...reply, oneChildEach: !flow.steps.some(s => s.kind === 'question' && /second|2nd|child 2|other child|another child|next child/i.test(s.prompt)), answers: answers.map(a => [flow.steps.find(s => s.id === a.stepId).prompt, a.value]), saw: end?.kind === 'completion' ? [end.prompt, end.helperText].filter(Boolean).join(' / ') : undefined }
}
