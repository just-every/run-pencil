import { and, eq, getTableColumns, sql } from 'drizzle-orm'
import { ulid } from 'ulid'
import { canManageRole, type WorkspaceRole } from '../../shared/workspaceRoles'
import { operatorCustodyStatements } from './operatorCustody'
import type { D1BatchExecutor } from '../../platform/db/batch'
import type { PencilDatabase } from '../../platform/db/repository'
import { operators, workspaces } from '../../platform/db/schema'

const otherActiveOwner = `EXISTS (
  SELECT 1 FROM operators owner
  JOIN operator_auth_links link ON link.operator_id = owner.id
  JOIN oa_operators account ON account.id = link.auth_id AND account.status = 'active'
  WHERE owner.workspace_id = target.workspace_id AND owner.id <> target.id AND owner.role = 'owner'
)`

export class AuthRepository {
  constructor(
    private readonly database: PencilDatabase,
    private readonly batch: D1BatchExecutor,
  ) {}

  async findOperatorByAuthId(authId: string) {
    const [operator] = await this.database
      .select(getTableColumns(operators))
      .from(operators)
      .innerJoin(sql`operator_auth_links`, sql`operator_auth_links.operator_id = ${operators.id}`)
      .where(sql`operator_auth_links.auth_id = ${authId}`)
      .limit(1)
    return operator
  }

  async findOperatorByEmail(email: string) {
    const [operator] = await this.database
      .select()
      .from(operators)
      .where(sql`lower(${operators.email}) = lower(${email})`)
      .limit(1)
    return operator
  }

  async listOperators(workspaceId: string) {
    return this.database
      .select({
        id: operators.id,
        email: operators.email,
        displayName: operators.displayName,
        isSetupOperator: operators.isSetupOperator,
        role: operators.role,
        createdAt: operators.createdAt,
      })
      .from(operators)
      .where(eq(operators.workspaceId, workspaceId))
      .orderBy(operators.createdAt)
  }

  async discardUninvitedOperator(workspaceId: string, operatorId: string) {
    const [target] = await this.database.select({ id: operators.id, email: operators.email }).from(operators)
      .where(and(eq(operators.id, operatorId), eq(operators.workspaceId, workspaceId))).limit(1)
    if (!target) return 'missing' as const
    const guard = `EXISTS (SELECT 1 FROM operators target WHERE id = ? AND workspace_id = ? AND is_setup_operator = 0
        AND (role <> 'owner' OR ${otherActiveOwner}))
      AND (SELECT count(*) FROM operators WHERE workspace_id = ?) > 1`
    const parameters = [operatorId, workspaceId, workspaceId]
    const custody = await operatorCustodyStatements(this.database, target, guard, parameters)
    const results = await this.batch.execute([
      ...custody,
      { sql: `INSERT INTO audit_entries (id, workspace_id, kind, actor_operator_id, subject_type, subject_id, details_json, created_at)
          SELECT ?, ?, 'operator.invitation_rolled_back', NULL, 'operator', NULL, '{"feature":"auth.invitation"}', ? WHERE ${guard}`,
        parameters: [ulid(), workspaceId, new Date().toISOString(), ...parameters] },
      { sql: `DELETE FROM operators WHERE id = ? AND ${guard}`, parameters: [operatorId, ...parameters] },
    ])
    if (results.at(-1)?.changes === 1) return 'discarded' as const
    const [retained] = await this.database.select({ id: operators.id }).from(operators)
      .where(and(eq(operators.id, operatorId), eq(operators.workspaceId, workspaceId))).limit(1)
    return retained ? 'protected' as const : 'missing' as const
  }

  async initializeSetupOperator(input: { workspaceId: string; email: string; now: string }) {
    const [workspace] = await this.database
      .select({ initializedAt: workspaces.setupOperatorInitializedAt })
      .from(workspaces)
      .where(eq(workspaces.id, input.workspaceId))
      .limit(1)
    if (!workspace) return { kind: 'missing-workspace' as const }
    if (workspace.initializedAt) return { kind: 'already-initialized' as const }

    const [existing] = await this.database
      .select({ id: operators.id, workspaceId: operators.workspaceId })
      .from(operators)
      .where(sql`lower(${operators.email}) = lower(${input.email})`)
      .limit(1)
    if (existing && existing.workspaceId !== input.workspaceId) return { kind: 'conflict' as const }

    // D1 rejects SQL BEGIN emitted by Drizzle's transaction helper. A D1 batch
    // commits or rolls back sequential statements together, so the first
    // conditional update is our durable one-time bootstrap claim. The second
    // statement runs only when that claim changed exactly one workspace row.
    const claim = {
      sql: `
      UPDATE workspaces
      SET setup_operator_initialized_at = ?, updated_at = ?
      WHERE id = ?
        AND setup_operator_initialized_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM operators
          WHERE lower(email) = lower(?) AND workspace_id <> ?
        )
    `,
      parameters: [input.now, input.now, input.workspaceId, input.email, input.workspaceId],
    }

    const operatorId = existing?.id ?? ulid()
    const applyOperator = existing
      ? {
          sql: `
          UPDATE operators
          SET is_setup_operator = 1, role = 'owner', updated_at = ?
          WHERE id = ? AND workspace_id = ? AND changes() = 1
        `,
          parameters: [input.now, existing.id, input.workspaceId],
        }
      : {
          sql: `
          INSERT INTO operators (id, workspace_id, email, display_name, is_setup_operator, role, created_at, updated_at)
          SELECT ?, ?, ?, 'Setup operator', 1, 'owner', ?, ?
          WHERE changes() = 1
        `,
          parameters: [operatorId, input.workspaceId, input.email, input.now, input.now],
        }

    const [claimed] = await this.batch.execute([claim, applyOperator])
    if (claimed?.changes === 1) {
      return { kind: 'initialized' as const, operatorId, created: !existing }
    }

    const [currentWorkspace] = await this.database
      .select({ initializedAt: workspaces.setupOperatorInitializedAt })
      .from(workspaces)
      .where(eq(workspaces.id, input.workspaceId))
      .limit(1)
    if (!currentWorkspace) return { kind: 'missing-workspace' as const }
    if (currentWorkspace.initializedAt) return { kind: 'already-initialized' as const }
    return { kind: 'conflict' as const }
  }

  async changeOperatorRole(input: { workspaceId: string; actorOperatorId: string; targetOperatorId: string; role: WorkspaceRole }) {
    const { workspaceId, actorOperatorId, targetOperatorId, role } = input
    const identity = (id: string) => and(eq(operators.workspaceId, workspaceId), eq(operators.id, id))
    const [[actor], [target]] = await Promise.all([
      this.database.select({ role: operators.role }).from(operators).where(identity(actorOperatorId)),
      this.database.select({ role: operators.role }).from(operators).where(identity(targetOperatorId)),
    ])
    if (!target) return 'missing'
    if (!actor || !canManageRole(actor.role, target.role) || !canManageRole(actor.role, role)) return 'role-protected'
    if (target.role === role) return 'ok'
    const activeTarget = sql`SELECT a.id FROM oa_operators a JOIN operator_auth_links l ON l.auth_id = a.id WHERE l.operator_id = ${targetOperatorId} AND a.status = 'active'`
    if (role === 'owner' && !await this.database.get(activeTarget)) return 'pending'
    const now = new Date().toISOString()
    const [updated] = await this.batch.execute([
      { sql: `UPDATE operators AS target SET role = ?, updated_at = ?
        WHERE target.id = ? AND target.workspace_id = ? AND target.role = ?
        AND EXISTS (SELECT 1 FROM operators WHERE id = ? AND workspace_id = ? AND role = ?)
        AND (target.role <> 'owner' OR ${otherActiveOwner})
        AND (? <> 'owner' OR EXISTS (SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id = l.auth_id
          WHERE l.operator_id = target.id AND a.status = 'active'))`,
      parameters: [role, now, targetOperatorId, workspaceId, target.role, actorOperatorId, workspaceId, actor.role, role] },
      { sql: `INSERT INTO audit_entries (id, workspace_id, kind, actor_operator_id, subject_type, subject_id, details_json, created_at)
        SELECT ?, ?, 'operator.role_changed', ?, 'operator', ?, ?, ? WHERE changes() = 1`,
      parameters: [ulid(), workspaceId, actorOperatorId, targetOperatorId, JSON.stringify({ role }), now] },
      // Base retains its own last-owner protection, so any promoted account
      // must also be a native Owner before the original account can leave.
      { sql: `UPDATE oa_operators SET role = 'owner' WHERE changes() = 1 AND ? = 'owner' AND role <> 'owner'
        AND id = (SELECT auth_id FROM operator_auth_links WHERE operator_id = ?)`,
      parameters: [role, targetOperatorId] },
    ])
    if (updated?.changes === 1) return 'ok'
    return target.role === 'owner' ? 'last-owner' : 'changed'
  }

  async removeOperator(input: { workspaceId: string; actorOperatorId: string; targetOperatorId: string }) {
    const [target] = await this.database
      .select({ id: operators.id, email: operators.email, isSetupOperator: operators.isSetupOperator, role: operators.role })
      .from(operators)
      .where(and(eq(operators.workspaceId, input.workspaceId), eq(operators.id, input.targetOperatorId)))
      .limit(1)
    if (!target) return 'missing' as const
    if (target.isSetupOperator && target.id !== input.actorOperatorId) return 'setup-protected' as const

    const [actor] = await this.database.select({ role: operators.role }).from(operators)
      .where(and(eq(operators.workspaceId, input.workspaceId), eq(operators.id, input.actorOperatorId)))
    if (!actor || (target.id !== input.actorOperatorId && !canManageRole(actor.role, target.role))) return 'role-protected' as const

    const guard = `EXISTS (SELECT 1 FROM operators target WHERE id = ? AND workspace_id = ? AND role = ?
        AND (is_setup_operator = 0 OR id = ?) AND (role <> 'owner' OR ${otherActiveOwner}))
      AND EXISTS (SELECT 1 FROM operators WHERE id = ? AND workspace_id = ? AND role = ?)
      AND (SELECT count(*) FROM operators WHERE workspace_id = ?) > 1`
    const guardParameters = [target.id, input.workspaceId, target.role, input.actorOperatorId,
      input.actorOperatorId, input.workspaceId, actor.role, input.workspaceId]
    const now = new Date().toISOString()
    const results = await this.batch.execute([
      ...await operatorCustodyStatements(this.database, target, guard, guardParameters, input.actorOperatorId),
      { sql: `INSERT INTO audit_entries (id, workspace_id, kind, actor_operator_id, subject_type, subject_id, details_json, created_at)
        SELECT ?, ?, 'operator.removed', CASE WHEN ? <> ? AND EXISTS (
          SELECT 1 FROM operators WHERE id = ? AND workspace_id = ?) THEN ? ELSE NULL END,
          'operator', NULL, '{}', ? WHERE ${guard}`,
        parameters: [ulid(), input.workspaceId, input.actorOperatorId, target.id, input.actorOperatorId,
          input.workspaceId, input.actorOperatorId, now, ...guardParameters] },
      { sql: `DELETE FROM operators WHERE id = ? AND ${guard}`, parameters: [target.id, ...guardParameters] },
    ])
    // D1 counts FK cascades too; removing one operator can anonymise multiple
    // rewrites and delete preferences. The guarded primary-key delete is still
    // the only statement here that can report a nonzero final result.
    return (results.at(-1)?.changes ?? 0) > 0 ? 'removed' as const : target.role === 'owner' ? 'last-owner' as const : 'last-operator' as const
  }
}
