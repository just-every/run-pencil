export const workspaceRoles = ['owner', 'admin', 'editor', 'analyst', 'viewer'] as const
export type WorkspaceRole = typeof workspaceRoles[number]

export const roleNames: Record<WorkspaceRole, string> = {
  owner: 'Owner', admin: 'Admin', editor: 'Editor', analyst: 'Analyst', viewer: 'Viewer',
}

const all = workspaceRoles
const administrators = ['owner', 'admin'] as const
const editors = [...administrators, 'editor'] as const
const analysts = [...administrators, 'analyst'] as const
const rawReaders = [...editors, 'analyst'] as const

const permissions = {
  'read reports': all,
  'read flow results': rawReaders,
  'read response ledger': rawReaders,
  'export responses': rawReaders,
  'edit flows': editors,
  'publish flows': editors,
  'manage distribution': editors,
  'manage responses': editors,
  'run analysis': analysts,
  'manage actions': analysts,
  'manage settings': administrators,
  'manage operators': administrators,
  'manage connections': administrators,
  'manage retention': administrators,
  'retire templates': administrators,
  'read audit log': administrators,
  'manage privacy requests': administrators,
  'manage installation as Owner': ['owner'],
} satisfies Record<string, readonly WorkspaceRole[]>

export type WorkspacePermission = keyof typeof permissions

export function can(role: WorkspaceRole, permission: WorkspacePermission) {
  return (permissions[permission] as readonly WorkspaceRole[]).includes(role)
}

export function canManageRole(actor: WorkspaceRole, target: WorkspaceRole) {
  return actor === 'owner' || (actor === 'admin' && target !== 'owner' && target !== 'admin')
}

export function permissionMessage(permission: WorkspacePermission) {
  return `Your workspace role does not have permission to ${permission}.`
}
