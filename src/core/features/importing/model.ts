import type { FormSettings } from '../../shared/hiddenFields'

export const mappingVersion = 'documented-form-v1'
export type QuestionType = 'short_text' | 'long_text' | 'email' | 'single_choice' | 'multiple_choice' | 'dropdown' | 'yes_no' | 'rating' | 'nps' | 'number' | 'date' | 'consent' | 'priority' | 'matrix'
export type ImportStep = { id: string; sourceId: string; groupSourceId?: string; sourceType: string; kind: 'question' | 'welcome' | 'completion'; questionType: QuestionType | null; prompt: string; helperText: string | null; required: boolean; settings: Record<string, unknown>; choices: { id: string; sourceId: string; label: string }[]; next: string | null }
export type ImportRule = { source: string; destination: string; predicate: string; expected: unknown; position: number }
export type ReportItem = { location: string; label: string; sourceType: string; state: 'imported' | 'changed' | 'unsupported'; change: string; reason: string }
export type ImportForm = { title: string; settings?: FormSettings; steps: ImportStep[]; rules: ImportRule[]; report: ReportItem[] }
export type ColumnMapping = { column: number; target: string; choice?: string }
export type ImportSource = 'typeform' | 'google-forms' | 'surveymonkey' | 'jotform' | 'signup-csv'
export type GoogleQuestion = { sourceId: string; type: QuestionType; choices?: string[]; min?: number; max?: number; confirmYesNo?: boolean; yesLabel?: string; noLabel?: string }
export type GoogleSettings = { timeZone?: string; dateOrder?: 'DMY' | 'MDY' | 'YMD'; title?: string; questions?: GoogleQuestion[] }
export type GoogleReview = { mode: 'definition' | 'csv-only'; timeZone?: string; dateOrder?: 'DMY' | 'MDY' | 'YMD'; firstTimestamp?: { local: string; utc: string }; lastTimestamp?: { local: string; utc: string }; proposals: { sourceId: string; column: number; title: string; observedChoices: string[]; suggestedType?: string; driveFiles?: true }[] }
/** `notes` come from reading a source's own files into this shape. No caller supplies them. */
export type ImportInput = { source?: ImportSource; keepHidden?: string[]; definition: string; csv: string; plannedAt?: string; columns?: ColumnMapping[]; google?: GoogleSettings; notes?: ReportItem[] }
export type RowError = { row: number; column: string; message: string }
/** `id` is set when the source names each response, so another export of the same form recognizes it. */
export type ParsedResponse = { id?: string; tags?: string[]; row: number; startedAt: string | null; submittedAt: string; answers: Record<string, unknown>; context?: import('../../shared/hiddenFields').ResponseContext }
export type ImportReview = { source?: ImportSource; signupPreview?: ParsedResponse[]; google?: GoogleReview; settings?: FormSettings; plannedAt: string; fingerprint: string; flowId: string; title: string; report: ReportItem[]; headers: string[]; forbiddenColumns: number[]; columns: ColumnMapping[]; questions: ImportStep[]; rowErrors: RowError[]; responseCount: number; answered?: Record<string, number>; alreadyHere?: number; unfinished?: number; joins?: string; lossRequired: boolean; alreadyImported: boolean; heldByOtherOperator: boolean; jobId?: string; jobState?: string; pendingCustody?: string }
/** Network and IP metadata, never a question such as "Which social network do you use?". */
export const forbiddenColumn = (name: string) => /(^|[^a-z])(ip|ipv4|ipv6)([^a-z]|$)|ipaddress|^\s*network\s*$|network[^a-z]*(?:id|identity|identifier|address|hash)(?![a-z])/i.test(name)
export const googleIdentity = (title: string) => /^(?:email address|respondent email|verified(?: email(?: address)?| identity| account)?|workspace(?: email(?: address)?| identity| account)?|username)$/i.test(title.trim())
