import type { JsonSchema } from '../base/agent-door/index.ts'

/** A native ID, or the stable ID an imported form, question, choice or answer keeps. */
export const nativeId: JsonSchema = { type: 'string', pattern: '^([0-9A-HJKMNP-TV-Z]{26}|i_[a-f0-9]{28})$' }
