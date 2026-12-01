import type { DevPersona } from '../../../base/operator-auth/dev/index.mjs'

// Local dev personas: real operators at <as>@dev.localhost, created only by local dev sign-in and suspended in exports.
// The setup identity is Owner; the `operator` persona exercises workspace administration.
// Respondents have no accounts. Only src/server.dev.ts uses this file.
export function devPersonas(): DevPersona[] {
  return [{ as: 'operator', role: 'admin', displayName: 'Dev operator' }]
}
