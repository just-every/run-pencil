import { attachmentDigest } from '../../../shared/upload-content.mjs'
import { uploadLimits } from '../../../shared/fileUploads'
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
    db.prepare(`INSERT INTO response_attachments (id,response_id,step_id,object_key,name,mime,size_bytes,transcription_state)
      SELECT ?,?,?,(SELECT object_key FROM response_attachment_cleanup WHERE object_key=? AND response_id=? AND erased=0
        AND ready_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')),?,?,?,?
      WHERE EXISTS (SELECT 1 FROM responses WHERE id=?)`)
      .bind(file.id, responseId, file.stepId, file.key, responseId, file.name, file.mime, file.size, file.transcribe ? 'queued' : 'off', responseId),
    db.prepare('DELETE FROM response_attachment_cleanup WHERE object_key=? AND EXISTS (SELECT 1 FROM responses WHERE id=?)').bind(file.key, responseId),
  ])
}

const cleanupBatchSize = 100

async function sweep(db: D1Database, bucket: R2Bucket, where: string, parameters: (string | number | null)[], batches: number) {
  let deleted = 0
  for (let index = 0; index < batches; index++) {
    const { results } = await db.prepare(`SELECT object_key FROM response_attachment_cleanup WHERE ${where} ORDER BY ready_at LIMIT ?`)
      .bind(...parameters, cleanupBatchSize).all<{object_key: string}>()
    const keys = results.map(row => row.object_key)
    if (!keys.length) break
    await bucket.delete(keys)
    await db.prepare('DELETE FROM response_attachment_cleanup WHERE object_key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(keys)).run()
    deleted += keys.length
    if (keys.length < cleanupBatchSize) break
  }
  return deleted
}

export async function cleanupAttachments(db: D1Database, bucket: R2Bucket, scope: { now: string; erasedResponses: number } | { workspaceId: string; responseId: string | null; staged?: boolean }) {
  if ('now' in scope) {
    // Keep up with a full retention batch before sweeping uploads from failed submissions.
    const erasureBatches = Math.max(1, Math.ceil(scope.erasedResponses * uploadLimits.filesPerResponse / cleanupBatchSize))
    const erased = await sweep(db, bucket, 'erased=1', [], erasureBatches)
    return erased + await sweep(db, bucket, 'erased=0 AND ready_at<=?', [scope.now], 1)
  }
  return sweep(db, bucket, 'workspace_id=? AND (? IS NULL OR response_id=?) AND erased=?',
    [scope.workspaceId, scope.responseId, scope.responseId, scope.staged ? 0 : 1], Infinity)
}
