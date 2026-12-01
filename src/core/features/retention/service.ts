import { RetentionPolicies } from './policy'
import { restoreCheckpoint } from '../../platform/restore/checkpoint'
import { retainedItemsSql, ungovernedPartialSql } from './items'
import { eraseRetainedItem } from './erase'
import { noticeMilliseconds, type RetainedItem } from './model'

export class RetentionService extends RetentionPolicies {
  constructor(private readonly binding:D1Database) {super(binding)}
  /** Bounded cron batches; a missed tick grants more time, never less notice. */
  async run(now:string,flowId?:string) {
    const expired = `SELECT s.session_id FROM partial_responses s JOIN flow_revisions r ON r.id=s.revision_id
      WHERE s.expires_at<=? AND ${ungovernedPartialSql('r.id')} ${flowId ? 'AND r.flow_id=?' : ''}
      ORDER BY s.expires_at,s.session_id LIMIT 500`
    const args = flowId ? [now, flowId] : [now]
    const [purged] = await this.binding.batch([
      this.binding.prepare(`DELETE FROM partial_responses WHERE session_id IN (${expired})`).bind(...args),
      this.binding.prepare(restoreCheckpoint.sql.replace('VALUES(1,1)', 'SELECT 1,1 WHERE changes()>0')),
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
    return {erased:results.length + purged.meta.changes,moreWorkMayRemain:results.length===25 || purged.meta.changes>=500}
  }
}
