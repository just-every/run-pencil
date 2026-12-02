import { z } from 'zod'
import { ulid } from 'ulid'
import { canonicalJson, sha256 } from '../../../base/import-kit/src/d1/index'
import { ConflictError, ForbiddenError, ValidationError } from '../../shared/errors'
import { importContext, type ImportActor } from './service'

const rosterLimit = 500
const emailSchema = z.email().max(254).transform(value => value.toLowerCase())
export const typeformWorkspaceInput = z.object({
  workspace: z.string().max(512 * 1024),
  activeOwners: z.array(z.number().int().min(1).max(rosterLimit)).max(rosterLimit).default([]),
}).strict()

const workspaceSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  members: z.array(z.unknown()).max(rosterLimit),
})
const memberEmail = z.object({ email: emailSchema })
const memberSchema = memberEmail.extend({
  name: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f\x7f]+$/),
  role: z.string(),
})

type Input = z.infer<typeof typeformWorkspaceInput>
type Member = z.infer<typeof memberSchema>
type Destination = { email: string; id: string | null; workspace: string | null; name: string | null; status: string; role: string }
type Row =
  | { row: number; state: 'unsupported'; reason: string }
  | { row: number; state: 'ready' }
  | { row: number; state: 'existing' | 'added'; operatorId: string }

const auditKind = 'typeform.workspace_roster_imported'
const receipt = (workspaceId: string, rows: Row[], alreadyApplied: boolean) => {
  const counts = { input: rows.length, ready: 0, added: 0, existing: 0, unsupported: 0 }
  for (const row of rows) counts[row.state]++
  return { workspaceId, counts, rows, alreadyApplied }
}

export class TypeformWorkspaceImport {
  constructor(private readonly db: D1Database, private readonly actor: ImportActor) {}

  private authority() {
    const context = importContext(this.db, this.actor, 'typeform-workspace')
    const session = context.authorization.predicate('create', context.destination)
    // Reuse the live session fence and require its native workspace owner.
    return {
      sql: `(${session.sql}) AND EXISTS (
        SELECT 1 FROM operator_auth_links l JOIN oa_operators o ON o.id=l.auth_id
        WHERE l.operator_id=? AND o.status='active' AND o.role='owner')`,
      params: [...session.params ?? [], this.actor.operatorId],
    }
  }

  private async plan(input: Input) {
    const authority = this.authority()
    if (!await this.db.prepare(`SELECT 1 WHERE ${authority.sql}`).bind(...authority.params).first()) {
      throw new ForbiddenError('A current Pencil workspace owner session is required to review or import a Typeform roster.')
    }
    if (new TextEncoder().encode(input.workspace).length > 512 * 1024) throw new ValidationError('Typeform workspace JSON exceeds 512 KiB.')
    let raw: unknown
    try { raw = JSON.parse(input.workspace) } catch { throw new ValidationError('Typeform workspace JSON is invalid.') }
    const source = workspaceSchema.safeParse(raw)
    if (!source.success) throw new ValidationError('Use a Typeform Retrieve workspace JSON file containing its id and up to 500 members.')
    const workspace = source.data
    const selected = new Set(input.activeOwners)
    if (selected.size !== input.activeOwners.length || input.activeOwners.some(row => row > workspace.members.length)) {
      throw new ValidationError('Identify each confirmed active owner by its distinct 1-based members array position.')
    }
    const parsed = workspace.members.map(member => memberSchema.safeParse(member))
    const emailCounts = new Map<string, number>()
    for (const rawMember of workspace.members) {
      const email = memberEmail.safeParse(rawMember)
      if (email.success) emailCounts.set(email.data.email, (emailCounts.get(email.data.email) ?? 0) + 1)
    }
    // Canonical hashing recognizes the same JSON with different whitespace or property order.
    const sourceHash = sha256(canonicalJson({ id: workspace.id, members: parsed.map(member => member.success ? member.data : null) }))
    const alreadyApplied = Boolean(await this.db.prepare(
      'SELECT 1 FROM audit_entries WHERE workspace_id=? AND kind=? AND subject_id=? LIMIT 1',
    ).bind(this.actor.workspaceId, auditKind, sourceHash).first())
    const existing = (await this.db.prepare(`SELECT o.email,o.status,o.role,p.display_name AS name,p.id,p.workspace_id AS workspace
      FROM oa_operators o LEFT JOIN operator_auth_links l ON l.auth_id=o.id LEFT JOIN operators p ON p.id=l.operator_id
      WHERE o.email IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...emailCounts.keys()])).all<Destination>()).results
    const byEmail = new Map(existing.map(member => [member.email, member]))
    const additions: { row: number; member: Member }[] = []
    const matched: Destination[] = []
    const rows = parsed.map((parsedMember, index): Row => {
      const row = index + 1
      const omit = (reason: string): Row => ({ row, state: 'unsupported', reason })
      if (!parsedMember.success) return omit('The member has a missing or invalid name, email or role.')
      const member = parsedMember.data
      if (emailCounts.get(member.email) !== 1) return omit('Duplicate source email. No identity was chosen from the conflicting rows.')
      if (member.role !== 'owner') return omit('This source role has no verified equivalent. Typeform member can mean Can edit or Can view.')
      if (!selected.has(row)) return omit('The workspace API omits invitation status. Active workspace ownership has not been confirmed for this row.')
      const target = byEmail.get(member.email)
      if (target) {
        if (target.id && target.workspace === this.actor.workspaceId && target.status === 'active' && target.role === 'owner' && target.name === member.name) {
          matched.push(target)
          return { row, state: 'existing', operatorId: target.id }
        }
        return omit('A destination identity already exists with different access, name or workspace. Its record was preserved.')
      }
      if (alreadyApplied) return omit('This roster was already applied. Removed access was not granted again.')
      additions.push({ row, member })
      return { row, state: 'ready' }
    })
    const fingerprint = sha256(canonicalJson({ destination: this.actor.workspaceId, sourceHash, selected: [...selected].sort((a, b) => a - b), alreadyApplied, rows }))
    return { workspace, rows, additions, matched, authority, sourceHash, alreadyApplied, fingerprint }
  }

  async review(input: Input) {
    const plan = await this.plan(input)
    return { ...receipt(plan.workspace.id, plan.rows, plan.alreadyApplied), fingerprint: plan.fingerprint }
  }

  async commit(input: Input, fingerprint: string) {
    const plan = await this.plan(input)
    if (plan.fingerprint !== fingerprint) throw new ConflictError('Workspace access or the source selection changed. Review the roster again.')
    if (!plan.additions.length) return receipt(plan.workspace.id, plan.rows, plan.alreadyApplied)
    const { authority, sourceHash } = plan
    const now = new Date(), iso = now.toISOString()
    const people = plan.additions.map(({ row, member }) => ({ row, id: ulid(), email: member.email, name: member.name }))
    const records = JSON.stringify(people)
    // The account and product record are one transaction. The native operator
    // insert links the already-active auth row through Pencil's existing trigger.
    // No invitation, token, session or mail path is involved.
    try {
      await this.db.batch([
        this.db.prepare(`SELECT CASE WHEN (${authority.sql}) AND NOT EXISTS (
          SELECT 1 FROM audit_entries WHERE workspace_id=? AND kind=? AND subject_id=?
        ) AND NOT EXISTS (
          SELECT 1 FROM operators WHERE lower(email) IN (SELECT json_extract(value,'$.email') FROM json_each(?))
        ) AND NOT EXISTS (
          SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
            SELECT 1 FROM operators p JOIN operator_auth_links l ON l.operator_id=p.id JOIN oa_operators o ON o.id=l.auth_id
            WHERE p.id=json_extract(j.value,'$.id') AND p.workspace_id=? AND p.display_name=json_extract(j.value,'$.name')
              AND o.email=json_extract(j.value,'$.email') AND o.role='owner' AND o.status='active'
          )
        ) THEN 1 ELSE json('Typeform roster changed') END`).bind(...authority.params, this.actor.workspaceId, auditKind, sourceHash, records,
          JSON.stringify(plan.matched), this.actor.workspaceId),
        this.db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
          SELECT json_extract(value,'$.id'),json_extract(value,'$.email'),json_extract(value,'$.name'),'owner','active',?
          FROM json_each(?)`).bind(now.valueOf(), records),
        this.db.prepare(`INSERT INTO operators(id,workspace_id,email,display_name,is_setup_operator,created_at,updated_at)
          SELECT json_extract(value,'$.id'),?,json_extract(value,'$.email'),json_extract(value,'$.name'),0,?,?
          FROM json_each(?)`).bind(this.actor.workspaceId, iso, iso, records),
        this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
          VALUES(?,?,?,?,'typeform_workspace',?,?,?)`).bind(ulid(), this.actor.workspaceId, auditKind, this.actor.operatorId, sourceHash,
          JSON.stringify({ added: people.length, input: plan.rows.length }), iso),
      ])
    } catch (error) {
      if (/UNIQUE constraint|malformed JSON/.test(String(error))) throw new ConflictError('Workspace authority or access changed while importing. Review the roster again.')
      throw error
    }
    const byRow = new Map(people.map(person => [person.row, person.id]))
    const rows = plan.rows.map((row): Row => row.state === 'ready' ? { row: row.row, state: 'added', operatorId: byRow.get(row.row)! } : row)
    return receipt(plan.workspace.id, rows, true)
  }
}
