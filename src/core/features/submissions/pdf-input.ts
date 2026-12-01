import { z } from 'zod'
import { resourceId } from '../../shared/validation'

export const pdfLimits = {
  layout: 12_000,
  expandedLayout: 100_000,
  layoutPages: 100,
  templateBytes: 2 * 1024 * 1024,
  fields: 100,
  pages: 50,
} as const
export const pdfLayoutSchema = z.object({ layout: z.string().trim().min(1).max(pdfLimits.layout) }).strict()
export const pdfMappingSchema = z.array(z.object({ field: z.string().min(1).max(300), stepId: resourceId }).strict())
  .min(1).max(pdfLimits.fields)
  .refine(mapping => new Set(mapping.map(entry => entry.field)).size === mapping.length)
export type PdfMapping = z.infer<typeof pdfMappingSchema>
