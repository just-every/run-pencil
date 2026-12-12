export const signupCsv = [
  'work_email,company,invite_code,created_at,source,IP address',
  'ava@example.test,"Harbor, Inc.",0042,2026-06-12T10:30:00+10:00,Conference,192.0.2.83',
  'bo@example.test,,,2026-06-13T09:15:00Z,Newsletter,192.0.2.84',
].join('\n')
export const signupInput = { source: 'signup-csv' as const, definition: '', csv: signupCsv }
