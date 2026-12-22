import type { D1Sql } from '../../../base/import-kit/src/d1/index'

// Company policy can hold an agent's import call for a person or list it for review. That record keeps what the call
// carried: the whole export, with everybody's answers. The decision, person, digest and settings stay. The files go.
const files = `json_extract(saved,'$.tool') IN ('pencil.imports.review','pencil.imports.start')
  AND (json_type(saved,'$.args.definition') IS NOT NULL OR json_type(saved,'$.summary.arguments.definition') IS NOT NULL)`
const without = `saved=json_remove(saved,'$.args.csv','$.args.definition','$.summary.arguments.csv','$.summary.arguments.definition')`

/** Every minute: files no decision needs any more. */
export const dropDecidedImportFiles = (now: string): D1Sql[] => [
  { sql: `UPDATE agent_door_reviews SET ${without} WHERE ${files}`, params: [] },
  { sql: `UPDATE agent_door_approvals SET ${without} WHERE ${files} AND (state NOT IN ('pending','executing') OR json_extract(saved,'$.expires_at')<=?)`, params: [now] },
]
/** With one imported answer: any copy still waiting may hold it, so the agent has to ask again. */
export const dropHeldImportFiles: D1Sql[] = [
  { sql: `UPDATE agent_door_reviews SET ${without} WHERE ${files}`, params: [] },
  { sql: `UPDATE agent_door_approvals SET ${without},state=CASE state WHEN 'pending' THEN 'rejected' ELSE state END,version=version+1 WHERE ${files}`, params: [] },
]
