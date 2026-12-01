import type { Context } from 'hono'
import type { WorkerEnvironment } from './environment'
import { ForbiddenError } from '../shared/errors'
import { can, permissionMessage } from '../shared/workspaceRoles'

export function requireConnectionManager(context: Context<WorkerEnvironment>) {
  const permission = 'manage connections'
  if (!can(context.get('operatorSession').role, permission)) throw new ForbiddenError(permissionMessage(permission))
}
