import { sessionCollectorAdmissionSql } from '../collectors'
import { admittedResponseSql } from '../payments/admission'
import type { AnswerInput } from './path'

const chunkCharacters = 64 * 1024

function answerChunks(answers: string) {
  const chunks: string[] = []
  for (let start = 0; start < answers.length;) {
    let end = Math.min(answers.length, start + chunkCharacters)
    const last = answers.charCodeAt(end - 1)
    // Keep both halves of a Unicode surrogate pair in the same UTF-8 value.
    if (end < answers.length && last >= 0xD800 && last <= 0xDBFF) end--
    chunks.push(answers.slice(start, end))
    start = end
  }
  return chunks
}

type HandoffRow = {
  session_id: string
  revision_id: string
  token_hash: string
  request_hash: string
  answers_json: string | null
  quarantine_reason: string | null
  response_id: string | null
  expires_at: string
}

export class HandoffRepository {
  constructor(private readonly db: D1Database) {}

  byToken(hash: string, slug: string, now: string) {
    return this.db.prepare(`SELECT h.* FROM respondent_handoffs h JOIN flow_revisions r ON r.id=h.revision_id
      JOIN flows f ON f.id=r.flow_id WHERE h.token_hash=? AND f.slug=? AND h.expires_at>?`)
      .bind(hash, slug, now).first<HandoffRow>()
  }

  byFirstSession(sessionId: string, hash: string, slug: string, now: string) {
    return this.db.prepare(`SELECT h.* FROM respondent_handoffs h JOIN flow_revisions r ON r.id=h.revision_id
      JOIN flows f ON f.id=r.flow_id WHERE h.session_id=? AND h.first_token_hash=? AND f.slug=? AND h.expires_at>?`)
      .bind(sessionId, hash, slug, now).first<HandoffRow>()
  }

  async firstSectionAnswers(row: Pick<HandoffRow, 'session_id' | 'response_id' | 'answers_json'>) {
    if (row.response_id) return null
    if (row.answers_json !== null) return JSON.parse(row.answers_json) as AnswerInput[]
    const { results } = await this.db.prepare(`SELECT content FROM respondent_handoff_answer_chunks
      WHERE session_id=? ORDER BY position`).bind(row.session_id).all<{ content: string }>()
    return results.length ? JSON.parse(results.map(chunk => chunk.content).join('')) as AnswerInput[] : null
  }

  async create(input: {
    sessionId: string; revisionId: string; firstHash: string; tokenHash: string; requestHash: string
    answers: string; quarantineReason: string | null; now: string
  }) {
    const collector = sessionCollectorAdmissionSql('s.id', 'f.id', input.now, 's.source')
    const chunks = input.answers.length > chunkCharacters ? answerChunks(input.answers) : []
    const insert = this.db.prepare(`INSERT INTO respondent_handoffs
      (session_id, revision_id, first_token_hash, token_hash, request_hash, answers_json, quarantine_reason, expires_at, created_at)
      SELECT s.id,s.revision_id,s.session_token_hash,?,?,?,?,s.expires_at,?
      FROM respondent_sessions s JOIN flow_revisions r ON r.id=s.revision_id JOIN flows f ON f.id=r.flow_id
      WHERE s.id=? AND s.revision_id=? AND s.session_token_hash=? AND s.completed_at IS NULL AND s.expires_at>?
        AND s.source!='invitation' AND f.status IN ('open','closed') AND r.admission_closed_at IS NULL
        AND (r.deadline_at IS NULL OR r.deadline_at>?)
        AND (r.target_completed_responses IS NULL OR (SELECT count(*) FROM responses admitted
          WHERE admitted.revision_id=r.id AND ${admittedResponseSql('admitted')})<r.target_completed_responses)
        AND ${collector.sql}
      ON CONFLICT(session_id) DO NOTHING RETURNING session_id`)
      .bind(input.tokenHash, input.requestHash, chunks.length ? null : input.answers, input.quarantineReason, input.now,
        input.sessionId, input.revisionId, input.firstHash, input.now, input.now, ...collector.params)
    if (!chunks.length) return (await insert.all()).results.length === 1
    const [result] = await this.db.batch([insert, ...chunks.map((content, position) =>
      this.db.prepare(`INSERT INTO respondent_handoff_answer_chunks (session_id, position, content)
        SELECT session_id,?,? FROM respondent_handoffs
        WHERE session_id=? AND token_hash=? AND request_hash=? AND response_id IS NULL AND answers_json IS NULL
        ON CONFLICT(session_id, position) DO NOTHING`)
        .bind(position, content, input.sessionId, input.tokenHash, input.requestHash))])
    return result.results.length === 1
  }
}
