// Only matrix evidence attributable to this exact question supports a quality recommendation.
// A respondent may have more than one matrix answer and only one response-level quarantine reason.
export const straightLiningFlagsSql = `CASE WHEN s.question_type = 'matrix'
  AND json_extract(r.form_settings_json, '$.responseQuality.straightLining') = 1
  AND json_extract(s.question_settings_json, '$.matrixMode') IN ('single', 'likert5', 'likert7')
  AND json_array_length(s.question_settings_json, '$.matrixRows') >= 2
  THEN (SELECT COUNT(*) FROM responses held
    JOIN response_answers answer ON answer.response_id = held.id AND answer.step_id = s.stable_id
    WHERE held.revision_id = r.id AND held.state = 'quarantined' AND held.quarantine_reason = 'matrix-straight-lining'
      AND json_type(answer.value_json) = 'object'
      AND EXISTS (SELECT 1 FROM json_each(answer.value_json) GROUP BY answer.id
        HAVING COUNT(*) = json_array_length(s.question_settings_json, '$.matrixRows')
          AND MIN(type) = 'text' AND MAX(type) = 'text' AND COUNT(DISTINCT value) = 1))
  ELSE 0 END`
