import type { WorkerBindings } from './environment'

/** withDemo mounts Base's owner-claim-status door, which reads the owner's mailbox as OWNER_EMAIL. Pencil deploys it as
 * SEED_ADMIN_EMAIL, so the Worker's fetch hands the door the same mailbox under Base's name. A hosted demo's front
 * supplies OWNER_EMAIL itself and keeps it. */
export const ownerMailbox = (bindings: WorkerBindings): WorkerBindings =>
  bindings.OWNER_EMAIL || !bindings.SEED_ADMIN_EMAIL ? bindings : { ...bindings, OWNER_EMAIL: bindings.SEED_ADMIN_EMAIL }
