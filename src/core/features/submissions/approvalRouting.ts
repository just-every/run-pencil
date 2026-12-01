import { admittedResponseSql } from '../payments/admission'

/** Run after answers are written, in the same transaction that admits or edits the response. */
export function routeSubmissionApprovals(db: D1Database, responseId: string, version: number, gate = { sql: '1', params: [] as string[] }) {
  return db.prepare(`WITH candidates AS (
    SELECT r.id AS response_id,r.workspace_id,s.key AS position,s.value AS step,p.notify_respondent,
      json_extract(s.value,'$.condition.comparison') AS comparison,
      CASE WHEN f.question_type='currency' THEN json_extract(a.value_json,'$.minorUnits') ELSE json_extract(a.value_json,'$') END AS answer,
      CASE WHEN f.question_type='currency' THEN round(json_extract(s.value,'$.condition.value')*100) ELSE json_extract(s.value,'$.condition.value') END AS expected,
      CASE WHEN f.question_type='currency' THEN json_type(a.value_json,'$.minorUnits') ELSE json_type(a.value_json) END AS answer_type,
      json_type(s.value,'$.condition.value') AS expected_type
    FROM responses r JOIN submission_approval_plans p ON p.flow_id=r.flow_id JOIN json_each(p.steps_json) s
    LEFT JOIN response_answers a ON a.response_id=r.id AND a.step_id=json_extract(s.value,'$.condition.fieldId')
    LEFT JOIN flow_steps f ON f.revision_id=r.revision_id AND f.stable_id=a.step_id
    WHERE r.id=? AND r.source<>'imported' AND ${admittedResponseSql('r')} AND (${gate.sql})
  )
  INSERT INTO submission_approval_steps
    (id,response_id,response_version,stage,position,reviewer_operator_id,external_name,allowed_fields_json,notify_respondent)
  SELECT lower(hex(randomblob(16))),response_id,?,json_extract(step,'$.stage'),position,
    (SELECT o.id FROM operators o WHERE o.workspace_id=c.workspace_id AND o.id=json_extract(step,'$.reviewer.operatorId')),
    json_extract(step,'$.reviewer.name'),COALESCE(json_extract(step,'$.reviewer.allowedFields'),'[]'),notify_respondent
  FROM candidates c WHERE comparison IS NULL OR
    CASE comparison
      WHEN 'equals' THEN (answer_type=expected_type OR (answer_type IN ('integer','real') AND expected_type IN ('integer','real'))) AND answer=expected
      WHEN 'greater_than' THEN answer_type IN ('integer','real') AND expected_type IN ('integer','real') AND answer>expected
      WHEN 'at_least' THEN answer_type IN ('integer','real') AND expected_type IN ('integer','real') AND answer>=expected
      WHEN 'less_than' THEN answer_type IN ('integer','real') AND expected_type IN ('integer','real') AND answer<expected
      WHEN 'at_most' THEN answer_type IN ('integer','real') AND expected_type IN ('integer','real') AND answer<=expected
    END
  ON CONFLICT(response_id,response_version,position) DO NOTHING`).bind(responseId, ...gate.params, version)
}
