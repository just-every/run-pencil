import { z } from 'zod'

export const surveyGrantParameter = '__pencil_survey'
export const cooldownDays = z.number().int().min(0).max(365)
export const maximumSurveyAge = 365 * 86_400_000
export const eventName = z.string().max(120).regex(/^[a-zA-Z0-9_.:-]*$/)
export const pagePath = z.string().max(1500).regex(/^\/(?!\/)[^?#\s\\]*$/)
export const surveyWorkspaceId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/)
const values = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/).refine(key => key !== 'constructor' && key !== 'prototype'),
  z.union([z.string().max(1000), z.number().finite(), z.boolean()]))
  .refine(value => Object.keys(value).length <= 24 && new TextEncoder().encode(JSON.stringify(value)).length <= 3000)

export const surveySettings = z.object({
  enabled: z.boolean(),
  path: z.union([z.literal(''), pagePath]),
  event: eventName,
  attributes: values,
  samplePercent: z.number().int().min(0).max(100),
  cooldownDays,
  version: z.number().int().nonnegative(),
}).strict()
export type SurveySettings = z.infer<typeof surveySettings>
export const defaultSurvey: SurveySettings = { enabled: false, path: '', event: '', attributes: {}, samplePercent: 100, cooldownDays: 30, version: 0 }

export const surveyWorkspaceSettings = z.object({
  cooldownDays,
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/).nullable(),
  version: z.number().int().nonnegative(),
}).strict()
export type SurveyWorkspaceSettings = z.infer<typeof surveyWorkspaceSettings>
export const defaultSurveyWorkspace: SurveyWorkspaceSettings = { cooldownDays: 14, publicKey: null, version: 0 }

export const surveyTrigger = z.object({
  path: pagePath,
  event: eventName,
  visitor: z.uuidv4(),
  attributes: values.default({}),
  hidden: values.default({}),
  identity: z.string().max(8192).optional(),
}).strict()
export type SurveyTrigger = z.infer<typeof surveyTrigger>

export const surveyIdentity = z.object({
  audience: z.string(),
  origin: z.string(),
  workspaceId: surveyWorkspaceId,
  subject: z.string().min(1).max(254).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value)),
  expiresAt: z.number().int(),
  contactId: surveyWorkspaceId.optional(),
  hidden: values.optional(),
}).strict()
