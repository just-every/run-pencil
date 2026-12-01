export const reportFormats = ['pdf', 'pptx', 'xlsx'] as const
export type ReportFormat = typeof reportFormats[number]
