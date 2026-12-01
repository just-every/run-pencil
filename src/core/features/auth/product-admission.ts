import type { WorkspaceRole } from '../../shared/workspaceRoles'
import { ulid } from 'ulid'

export type InvitationAdmission = { tokenId: string; actorOperatorId: string; workspaceId: string }

// Recheck the exact issuing session's account and workspace authority at the
// product write. Base's invitation fence covers its own account transaction.
export function invitationWitness({ tokenId, actorOperatorId, workspaceId }: InvitationAdmission, authId: string, role: WorkspaceRole) {
  return {
    sql: `SELECT 1 FROM oa_tokens t
      JOIN oa_operators a ON a.id=t.issuer_id AND a.status='active' AND a.version=t.issuer_version
      JOIN operator_auth_links l ON l.auth_id=a.id
      JOIN operators issuer ON issuer.id=l.operator_id
      WHERE t.id=? AND t.operator_id=? AND t.kind='invite' AND t.revoked_at IS NULL AND t.consumed_at IS NULL
        AND issuer.id=? AND issuer.workspace_id=? AND (issuer.role='owner' OR (issuer.role='admin' AND ?<>'admin'))`,
    args: [tokenId, authId, actorOperatorId, workspaceId, role],
  }
}

// Native admission and the product mapping share these statements. Reads never
// create mappings: a lost mapping must continue to deny access.
export function productAdmission(database: D1Database, authId: string, setup: boolean, role: WorkspaceRole = setup ? 'owner' : 'editor', invitation?: InvitationAdmission) {
  const operatorId = ulid(), now = new Date().toISOString()
  const witness = invitation && invitationWitness(invitation, authId, role)
  return { operatorId, statements: [
    database.prepare(`INSERT INTO operators(id,workspace_id,email,display_name,is_setup_operator,role,created_at,updated_at)
      SELECT ?,w.id,o.email,o.display_name,CASE WHEN ? AND w.setup_operator_initialized_at IS NULL THEN 1 ELSE 0 END,?,?,?
      FROM oa_operators o JOIN workspaces w ON w.id=COALESCE(
        ?,
        (SELECT id FROM workspaces ORDER BY created_at,id LIMIT 1))
      WHERE o.id=? AND NOT EXISTS(SELECT 1 FROM operator_auth_links WHERE auth_id=o.id)
        ${witness ? `AND EXISTS (${witness.sql})` : ''}`)
      .bind(operatorId, setup ? 1 : 0, role, now, now, invitation?.workspaceId ?? null, authId, ...(witness?.args ?? [])),
    database.prepare(`UPDATE workspaces SET setup_operator_initialized_at=COALESCE(setup_operator_initialized_at,?)
      WHERE id IN (SELECT workspace_id FROM operators WHERE id=? AND is_setup_operator=1)`).bind(now, operatorId),
    database.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,workspace_id,'operator.setup_bootstrapped',id,'operator',id,'{"feature":"operator-auth"}',?
      FROM operators WHERE id=? AND is_setup_operator=1`).bind(ulid(), now, operatorId),
  ] }
}
