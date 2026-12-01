import { sessionCollectorAdmissionSql } from '../collectors'
import { admittedResponseSql } from '../payments/admission'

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

  async create(input: {
    sessionId: string; revisionId: string; firstHash: string; tokenHash: string; requestHash: string
    answers: string; quarantineReason: string | null; now: string
  }) {
    const collector = sessionCollectorAdmissionSql('s.id', 'f.id', input.now, 's.source')
    const result = await this.db.prepare(`INSERT INTO respondent_handoffs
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
      .bind(input.tokenHash, input.requestHash, input.answers, input.quarantineReason, input.now,
        input.sessionId, input.revisionId, input.firstHash, input.now, input.now, ...collector.params).all()
    return result.results.length === 1
  }
}
