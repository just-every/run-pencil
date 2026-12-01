import { attachmentDigest } from '../../../shared/upload-content.mjs'
import type { ValidatedAttachment } from './validate'

type AttachmentScope = { workspaceId: string; flowId: string; responseId: string }

export async function stageAttachments(db: D1Database, bucket: R2Bucket, scope: AttachmentScope, files: ValidatedAttachment[]) {
  const readyAt = new Date(Date.now() + 15 * 60_000).toISOString()
  const staged = []
  for (const { bytes, ...file } of files) {
    const id = crypto.randomUUID()
    const hash = await attachmentDigest(file.mime, bytes)
    const key = `uploads/${scope.workspaceId}/${scope.flowId}/${scope.responseId}/${id}/${hash}`
    await db.prepare('INSERT INTO response_attachment_cleanup(object_key,workspace_id,response_id,ready_at,erased) VALUES(?,?,?,?,0)')
      .bind(key, scope.workspaceId, scope.responseId, readyAt).run()
    await bucket.put(key, bytes, { httpMetadata: { contentType: file.mime }, customMetadata: { workspaceId: scope.workspaceId, flowId: scope.flowId, mime: file.mime } })
    staged.push({ ...file, id, key, size: bytes.length })
  }
  return staged
}

type StagedAttachment = Awaited<ReturnType<typeof stageAttachments>>[number]

export function commitAttachments(db: D1Database, responseId: string, files: StagedAttachment[]) {
  return files.flatMap(file => [
    // A missing or expired staging row aborts the response batch (object_key is required).
    db.prepare(`INSERT INTO response_attachments (id,response_id,step_id,object_key,name,mime,size_bytes)
      SELECT ?,?,?,(SELECT object_key FROM response_attachment_cleanup WHERE object_key=? AND response_id=? AND erased=0
        AND ready_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')),?,?,?
      WHERE EXISTS (SELECT 1 FROM responses WHERE id=?)`)
      .bind(file.id, responseId, file.stepId, file.key, responseId, file.name, file.mime, file.size, responseId),
    db.prepare('DELETE FROM response_attachment_cleanup WHERE object_key=? AND EXISTS (SELECT 1 FROM responses WHERE id=?)').bind(file.key, responseId),
  ])
}

export async function cleanupAttachments(db: D1Database, bucket: R2Bucket, scope: { now: string } | { workspaceId: string; responseId: string | null; staged?: boolean }) {
  const scheduled = 'now' in scope
  const where = scheduled ? '(erased=1 OR ready_at<=?)' : 'workspace_id=? AND (? IS NULL OR response_id=?) AND erased=?'
  const parameters = scheduled ? [scope.now] : [scope.workspaceId, scope.responseId, scope.responseId, scope.staged ? 0 : 1]
  let deleted = 0
  do {
    const { results } = await db.prepare(`SELECT object_key FROM response_attachment_cleanup WHERE ${where} ORDER BY ready_at LIMIT 100`)
      .bind(...parameters).all<{object_key: string}>()
    const keys = results.map(row => row.object_key)
    if (!keys.length) break
    await bucket.delete(keys)
    await db.prepare('DELETE FROM response_attachment_cleanup WHERE object_key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(keys)).run()
    deleted += keys.length
    if (keys.length < 100) break
  } while (!scheduled)
  return deleted
}
