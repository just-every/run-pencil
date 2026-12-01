// Aliases are supplied by the two SQL repositories. Experiment links are an
// explicit public door and cannot replace a restricted or identified link.
export function anonymousPublicRevisionSql(alias: 'r' | 'v' | 'c') {
  return `${alias}.state = 'published'
    AND json_extract(${alias}.form_settings_json, '$.access') IS NULL
    AND COALESCE(json_extract(${alias}.form_settings_json, '$.identityMode'), 'anonymous') = 'anonymous'`
}

export const currentAnonymousRevisionSql = `EXISTS (
  SELECT 1 FROM flow_revisions c WHERE c.flow_id = f.id AND c.is_current = 1
    AND ${anonymousPublicRevisionSql('c')}
)`
