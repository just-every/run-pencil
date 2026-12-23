import { isActiveOperator, type Operator } from '../base/operator-auth/index.mjs'
import type { PeopleAdapter, Person } from '../base/agent-door/index.ts'
import type { PencilServices } from '../core/app/services'

export interface NativeOperator extends Person { workspaceId: string; version: number }

/** Product IDs, authenticated through the existing operator-auth link. Reads never admit people. */
export function pencilPeople(db: D1Database, services: PencilServices, paired: boolean) {
  async function nativeOperator(id: string): Promise<NativeOperator | null> {
    const row = await db.prepare(`SELECT p.id,p.workspace_id AS workspaceId,o.email,o.display_name AS name,o.role,o.status,o.version,o.created_at AS createdAt
      FROM operators p JOIN operator_auth_links l ON l.operator_id=p.id
      JOIN oa_operators o ON o.id=l.auth_id WHERE p.id=?`).bind(id)
      .first<{ id: string; workspaceId: string; email: string; name: string; role: string; status: string; version: number; createdAt: number }>()
    if (!row) return null
    if (!isActiveOperator({ ...row, displayName: row.name } as Operator)) return null
    return { id: row.id, workspaceId: row.workspaceId, version: row.version, email: row.email, name: row.name, role: row.role, active: true }
  }
  const owner = () => db.prepare(`SELECT p.id FROM operators p
    JOIN operator_auth_links l ON l.operator_id=p.id JOIN oa_operators o ON o.id=l.auth_id
    WHERE p.is_setup_operator=1 AND o.role='owner' ORDER BY p.created_at,p.id LIMIT 1`).first<{ id: string }>()
  const settings = () => db.prepare(`SELECT owner_id, rev, (SELECT json_extract(envelope,'$.seq') FROM agent_door_state WHERE id=1) AS policySeq
    FROM bs_settings WHERE singleton=1 AND stopped=0`)
    .first<{ owner_id: string | null; rev: number; policySeq: number | null }>()
  const people: PeopleAdapter = {
    person: nativeOperator,
    // Sign-in raises this version with every change of role or status, which ends the keys made before it.
    async accessVersion(id) {
      const version = await db.prepare('SELECT o.version FROM oa_operators o JOIN operator_auth_links l ON l.auth_id=o.id WHERE l.operator_id=?')
        .bind(id).first<number>('version')
      return version === null ? null : String(version)
    },
    // The door repeats Stop inside its own D1 statements, so a held request cannot run past it.
    businessRunningSql: `EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0 AND length(owner_id)>0)
      AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='agent_door_approval_stop')`,
    async businessStopped() {
      const state = await db.prepare('SELECT stopped,owner_id FROM bs_settings WHERE singleton=1')
        .first<{ stopped: number; owner_id: string | null }>()
      // Missing state or pairing never admits a connected agent.
      return !(state?.stopped === 0 && typeof state.owner_id === 'string' && state.owner_id.length > 0)
    },
    async sponsor({ sub }) {
      const binding = await settings()
      if (!binding?.owner_id) return null
      if (binding.owner_id === sub) {
        const claimed = await owner()
        const current = claimed && await nativeOperator(claimed.id)
        // Private held decisions retain these generations for fresh readback.
        return current && { ...current, pairingRev: binding.rev, policySeq: binding.policySeq }
      }
      const member = await db.prepare("SELECT operator_id FROM bs_team WHERE business_id=? AND state IN ('active','invited')")
        .bind(sub).first<{ operator_id: string | null }>()
      return member?.operator_id ? nativeOperator(member.operator_id) : null
    },
    async businessMember(person) {
      const current = await nativeOperator(person.id)
      if (!current?.active) return null
      const binding = await settings()
      if (!binding?.owner_id) return null
      if ((await owner())?.id === current.id) return { id: binding.owner_id, role: 'owner' }
      const member = await db.prepare(`SELECT business_id,business_role FROM bs_team
        WHERE operator_id=? AND state IN ('active','invited') AND business_id IS NOT NULL`)
        .bind(current.id).first<{ business_id: string; business_role: string }>()
      // The smaller role counts.
      return member ? { id: member.business_id, role: member.business_role === 'admin' && current.role !== 'member' ? 'editor' : null } : null
    },
    async session(request) {
      const session = await services.auth.getSession(request)
      if (!session) return null
      const current = await nativeOperator(session.operatorId)
      return current?.active ? current : null
    },
    // A session the installation claim, `rer signin` or the owner key opened shows only that somebody holds the deployment.
    // It reads and pauses. In an unpaired Pencil nobody can sign an Open, so every session of its people decides.
    ...(paired ? { provesPerson: request => services.auth.native.provesPerson!(request) } : {}),
    provenNow: request => services.auth.native.provenWhereMailReaches!(request),
  }
  return { people, nativeOperator, async ownerEmail() {
    const claimed = await owner()
    return claimed ? (await nativeOperator(claimed.id))?.email ?? null : null
  } }
}
