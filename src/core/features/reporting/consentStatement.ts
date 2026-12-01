/** Return the matching revision's translated statement without loading the whole catalog into reports. */
export const spanishConsentStatement = `(SELECT translation.value
  FROM flow_revisions published, json_each(published.form_settings_json, '$.spanish') translation
  WHERE published.id = s.revision_id AND translation.key = json_array('step', s.stable_id, 'statement')
    AND translation.type = 'text')`

/** Earlier retained answers may use the original published wording. Both statements are revision-bound. */
export const matchesConsentStatement = `(json_extract(a.value_json, '$.statement') = json_extract(s.question_settings_json, '$.statement')
  OR COALESCE(json_extract(a.value_json, '$.statement') = ${spanishConsentStatement}, 0))`
