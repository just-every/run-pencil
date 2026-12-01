import { RetentionPolicies } from './policy'
import { retainedItemsSql } from './items'
import { eraseRetainedItem } from './erase'
import { noticeMilliseconds, type RetainedItem } from './model'

export class RetentionService extends RetentionPolicies {
  constructor(private readonly binding:D1Database) {super(binding)}
  /** Bounded cron batches; a missed tick grants more time, never less notice. */
  async run(now:string,flowId?:string) {
    const expired = `SELECT s.session_id FROM partial_responses s JOIN flow_revisions r ON r.id=s.revision_id
      LEFT JOIN form_retention policy ON policy.flow_id=r.flow_id
      WHERE s.expires_at<=? AND policy.flow_id IS NULL ${flowId ? 'AND r.flow_id=?' : ''}
      ORDER BY s.expires_at,s.session_id LIMIT 500`
    const args = flowId ? [now, flowId] : [now]
    const [, , purged] = await this.binding.batch([
      this.binding.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT lower(hex(randomblob(16))),f.workspace_id,'retention.partial-erased','flow',f.id,json_object('count',count(*)),?
        FROM partial_responses p JOIN flow_revisions r ON r.id=p.revision_id JOIN flows f ON f.id=r.flow_id
        WHERE p.session_id IN (${expired}) GROUP BY f.id`).bind(now, ...args),
      this.binding.prepare(`UPDATE respondent_sessions SET partial_capture_ended=1 WHERE id IN (${expired})`).bind(...args),
      this.binding.prepare(`DELETE FROM partial_responses WHERE session_id IN (${expired}) RETURNING session_id`).bind(...args),
      this.binding.prepare(`INSERT INTO restore_erasure_checkpoint(singleton,epoch)
        SELECT 1,1 WHERE changes()>0 ON CONFLICT(singleton) DO UPDATE SET epoch=epoch+1`),
    ])
    const windowEnd=new Date(Date.parse(now)+noticeMilliseconds).toISOString()
    await this.binding.prepare(`INSERT INTO retention_notices(flow_id,kind,item_id,policy_version,notified_at,delete_after)
      SELECT flow_id,kind,item_id,version,?,max(expires_at,?) FROM (${retainedItemsSql}) item
      WHERE expires_at<=? ${flowId?'AND flow_id=?':''}
      AND NOT EXISTS(SELECT 1 FROM retention_notices n WHERE n.flow_id=item.flow_id AND n.kind=item.kind AND n.item_id=item.item_id)
      ORDER BY expires_at,item_id LIMIT 500`).bind(now,windowEnd,windowEnd,...flowId?[flowId]:[]).run()
    const {results}=await this.binding.prepare(`SELECT item.* FROM (${retainedItemsSql}) item JOIN retention_notices n
      ON n.flow_id=item.flow_id AND n.kind=item.kind AND n.item_id=item.item_id AND n.policy_version=item.version
      WHERE n.delete_after<=? AND item.expires_at<=? ${flowId?'AND item.flow_id=?':''}
      ORDER BY n.delete_after,item.item_id LIMIT 25`).bind(now,now,...flowId?[flowId]:[]).all<RetainedItem>()
    for(const item of results)await eraseRetainedItem(this.binding,item,now)
    return {erased:results.length + purged.results.length,moreWorkMayRemain:results.length===25 || purged.results.length>=500}
  }
}
