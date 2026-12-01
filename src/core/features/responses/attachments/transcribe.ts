import { AiError } from '../../../../base/ai/index.mjs'
import type { PencilPlatform } from '../../../platform/runtime'
import { maximumTranscriptCharacters } from '../../../shared/recordings'

const maxAttempts = 3
const responseBytes = 64 * 1024

async function transcriptionText(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Transcription response has no body')
  const decoder = new TextDecoder()
  let bytes = 0, json = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > responseBytes) throw new Error('Transcription response exceeds its size limit')
      json += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel()
  }
  const result: unknown = JSON.parse(json + decoder.decode())
  if (!result || typeof result !== 'object' || !('text' in result) || typeof result.text !== 'string') {
    throw new Error('Transcription response has no text')
  }
  return result.text.trim().slice(0, maximumTranscriptCharacters)
}

export async function transcribeRecordings(platform: PencilPlatform, clock: Date) {
  const { ai, databaseBinding: db, formAssets: bucket } = platform
  if (ai.state !== 'on' || !ai.client.transcriptions || ai.recordingWorkspaceId === null) return
  const workspaceId = ai.recordingWorkspaceId ?? null
  const now = clock.toISOString()
  const { results } = await db.prepare(`SELECT a.id FROM response_attachments a
    JOIN responses r ON r.id=a.response_id
    WHERE a.transcription_state='queued' AND (a.transcription_after IS NULL OR a.transcription_after<=?)
      AND r.state='released' AND r.completed_at IS NOT NULL AND (? IS NULL OR r.workspace_id=?)
    ORDER BY a.transcription_after, a.id LIMIT 4`).bind(now, workspaceId, workspaceId).all<{ id: string }>()

  // Claim each job before egress. An expired lease can be recovered, and a stale worker cannot write its result.
  for (const { id } of results) {
    const lease = new Date(Date.now() + 45_000).toISOString()
    const job = await db.prepare(`UPDATE response_attachments SET transcription_attempts=transcription_attempts+1, transcription_after=?
      WHERE id=? AND transcription_state='queued' AND (transcription_after IS NULL OR transcription_after<=?)
      AND EXISTS (SELECT 1 FROM responses r WHERE r.id=response_id AND r.state='released' AND r.completed_at IS NOT NULL
        AND (? IS NULL OR r.workspace_id=?))
      RETURNING response_id AS responseId, step_id AS stepId, object_key AS key, name, mime, size_bytes AS size, transcription_attempts AS attempt`)
      .bind(lease, id, now, workspaceId, workspaceId).first<{ responseId: string; stepId: string; key: string; name: string; mime: string; size: number; attempt: number }>()
    if (!job) continue
    let state = 'failed', transcript = '', next: string | null = null
    try {
      if (job.attempt <= maxAttempts) {
        const object = await bucket.get(job.key)
        if (!object || object.size !== job.size || object.httpMetadata?.contentType !== job.mime) throw new Error('Recording is unavailable')
        const file = new File([await object.arrayBuffer()], job.name, { type: job.mime })
        const response = await ai.client.transcriptions({ file, model: 'whisper-1' }, { feature: 'pencil.recording_transcription', signal: AbortSignal.timeout(15_000) })
        transcript = await transcriptionText(response)
        state = transcript ? 'complete' : 'empty'
      }
    } catch (error) {
      if (error instanceof AiError && error.code === 'upstream_limited' && job.attempt < maxAttempts) {
        state = 'queued'
        next = new Date(Date.now() + job.attempt * 60_000).toISOString()
      }
    }
    const update = db.prepare(`UPDATE response_attachments SET transcription_state=?, transcription_after=?
      WHERE id=? AND transcription_attempts=? AND transcription_state='queued'`).bind(state, next, id, job.attempt)
    if (!transcript) {
      await update.run()
      continue
    }
    await db.batch([
      db.prepare(`UPDATE response_answers SET value_json=?, updated_at=?
        WHERE response_id=? AND step_id=? AND value_json='true'
        AND EXISTS (SELECT 1 FROM response_attachments WHERE id=? AND transcription_attempts=? AND transcription_state='queued')
        AND EXISTS (SELECT 1 FROM responses WHERE id=? AND state='released')`)
        .bind(JSON.stringify(transcript), new Date().toISOString(), job.responseId, job.stepId, id, job.attempt, job.responseId),
      update,
    ])
  }
}
