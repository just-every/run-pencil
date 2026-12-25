import type { OutsideEvent } from '../../../base/agent-door/index.ts'

type Row = { id: string; at: string; flowId: string; revisionId: string; asks: number; unpaid: number }

const kept = `r.source!='imported' AND r.is_test=0`
const real = `r.state='released' AND r.released_at IS NOT NULL AND ${kept}`
const asks = `EXISTS(SELECT 1 FROM flow_steps s WHERE s.revision_id=r.revision_id AND s.question_type='email')`
/** Somebody on the team trying the form is not a person outside. */
const outsider = `NOT EXISTS(SELECT 1 FROM flow_steps s JOIN response_answers a ON a.response_id=r.id AND a.step_id=s.stable_id
  JOIN operators o ON o.workspace_id=r.workspace_id AND lower(o.email)=lower(trim(json_extract(a.value_json,'$')))
  WHERE s.revision_id=r.revision_id AND s.question_type='email')`
const paid = `'paid','partially_refunded','refunded'`

/** Who signed up, paid or stopped our mail since a time. Answers to a form that asks for no address stay out: nobody waits for a
 * reply. Money still on its way is no order yet, so an unpaid sign-up waits for nobody and its payment is an event of its own.
 * That event also comes while Pencil holds the order for review: its buyer waits for a person more than anybody else. */
export async function outsideEvents(db: D1Database, workspaceId: string, { since, limit }: { since: string; limit: number }): Promise<OutsideEvent[]> {
  const [signUps, payments, stops] = await db.batch([
    // By publication, the way responses are indexed by time: a look reads the new ones, not every one there ever was.
    db.prepare(`SELECT r.id,r.released_at AS at,r.flow_id AS flowId,p.response_id IS NOT NULL AS unpaid
      FROM flows f JOIN flow_revisions v ON v.flow_id=f.id CROSS JOIN responses r ON r.revision_id=v.id AND r.completed_at>=?
        LEFT JOIN response_payments p ON p.response_id=r.id
      WHERE f.workspace_id=? AND r.workspace_id=f.workspace_id AND ${real} AND ${asks} AND ${outsider}
        AND (p.response_id IS NULL OR p.livemode=1 AND p.state NOT IN (${paid}))
      ORDER BY r.released_at LIMIT ?`).bind(since, workspaceId, limit),
    db.prepare(`SELECT m.id,m.occurred_at AS at,r.flow_id AS flowId,r.revision_id AS revisionId,${asks} AS asks
      FROM payment_movements m JOIN response_payments p ON p.response_id=m.response_id JOIN responses r ON r.id=m.response_id
      WHERE m.occurred_at>=? AND m.amount>0 AND r.workspace_id=? AND (${real} OR r.state='quarantined' AND ${kept}) AND p.livemode=1 AND p.state='paid' AND ${outsider}
      ORDER BY m.occurred_at LIMIT ?`).bind(since, workspaceId, limit),
    // Consent has no index by time. The newest rows are the last ones written, so a look goes back to the first row before since.
    db.prepare(`SELECT e.id,e.created_at AS at,v.id AS revisionId,v.flow_id AS flowId
      FROM (SELECT * FROM contact_consent_events WHERE rowid>COALESCE((SELECT rowid FROM contact_consent_events WHERE created_at<?1 ORDER BY rowid DESC LIMIT 1),0)) e JOIN distribution_contacts c ON c.id=e.contact_id
      JOIN flow_revisions v ON v.id=(SELECT i.revision_id FROM flow_revisions x CROSS JOIN invitation_participants i ON i.revision_id=x.id AND i.contact_id=e.contact_id
        ORDER BY i.created_at DESC LIMIT 1)
      WHERE e.workspace_id=?2 AND e.created_at>=?1 AND e.consent='opted-out' AND e.actor='recipient' AND c.opted_out_at IS NOT NULL
      ORDER BY e.created_at LIMIT ?3`).bind(since, workspaceId, limit),
  ])
  const from = (row: Row) => ({ tool: 'pencil.flows.sign_ups', args: { flowId: row.flowId, changedSince: row.at } })
  return [
    ...(signUps.results as Row[]).map(row => ({ id: row.id, kind: 'signed_up', at: row.at, waits: !row.unpaid, open: from(row) })),
    ...(payments.results as Row[]).map(row => ({ id: row.id, kind: 'paid', at: row.at, waits: true,
      open: row.asks ? from(row) : { tool: 'pencil.flows.payment_outcomes', args: { flowId: row.flowId, revisionId: row.revisionId } } })),
    // Pencil already writes to them no more. The company's other tools still might.
    ...(stops.results as Row[]).map(row => ({ id: row.id, kind: 'asked_to_stop', at: row.at, waits: false,
      open: { tool: 'pencil.flows.audience', args: { flowId: row.flowId, revisionId: row.revisionId } } })),
  ].sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0).slice(0, limit)
}
