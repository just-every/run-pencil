import { z } from 'zod'

export const signatureWidth = 600
export const signatureHeight = 180
export const signatureStrokeLimit = 24
export const signaturePointLimit = 500
export const signatureConsentLimit = 1000
export const defaultSignatureConsent = 'I consent to use electronic records and signatures for this submission under the U.S. ESIGN Act and applicable state law, including UETA. By submitting this form, I intend my electronic signature to sign the answers I submit.'

const coordinate = (max: number) => z.number().int().min(0).max(max)
const point = z.tuple([coordinate(signatureWidth), coordinate(signatureHeight)])
export type SignaturePoint = z.infer<typeof point>

const signer = {
  name: z.string().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u),
  email: z.string().trim().max(254).pipe(z.email()),
}
export const signatureStrokes = z.array(z.array(point).min(2).max(signaturePointLimit)).min(1).max(signatureStrokeLimit).refine(strokes =>
  strokes.reduce((total, stroke) => total + stroke.length, 0) <= signaturePointLimit &&
  strokes.some(stroke => stroke.some(([x, y]) => x !== stroke[0][0] || y !== stroke[0][1])))

export const signatureAnswerSchema = z.discriminatedUnion('method', [
  z.object({ ...signer, method: z.literal('typed'), consent: z.literal(true) }).strict(),
  z.object({ ...signer, method: z.literal('drawn'), consent: z.literal(true), strokes: signatureStrokes }).strict(),
])
export type SignatureAnswer = z.infer<typeof signatureAnswerSchema>

export function signatureConsentValid(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= signatureConsentLimit && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
}

export function isSignedAnswer(value: unknown): value is { signed: true } {
  return !!value && typeof value === 'object' && 'signed' in value && value.signed === true && Object.keys(value).length === 1
}
