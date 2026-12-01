import { AnnotationFlags, PDFDocument, PDFName, PDFTextField } from 'pdf-lib'
import type { LedgerResponse } from '../reporting'
import { ValidationError } from '../../shared/errors'
import { embedPdfFont, pdfText } from './pdf-text.server'
import { pdfLimits, type PdfMapping } from './pdf-input'
import { fittedTextAppearance } from './pdf-template-appearance.server'

async function openTemplate(bytes: ArrayBuffer) {
  if (!new TextDecoder().decode(bytes.slice(0, 5)).startsWith('%PDF-')) throw new ValidationError('Choose a valid fillable PDF.')
  const pdf = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false })
  if (pdf.getPageCount() < 1 || pdf.getPageCount() > pdfLimits.pages) throw new ValidationError(`Choose a PDF with 1 to ${pdfLimits.pages} pages.`)
  // getForm() strips XFA data. Check before it can change the template.
  if (pdf.catalog.getAcroForm()?.dict.has(PDFName.of('XFA'))) throw new ValidationError('Choose an AcroForm PDF template without XFA.')
  const form = pdf.getForm()
  const fields = form.getFields()
  if (fields.length > pdfLimits.fields) throw new ValidationError(`Choose a PDF with up to ${pdfLimits.fields} fields.`)
  // Flattening paints widget appearances even when the template hides them.
  for (const field of fields) {
    const widgets = field.acroField.getWidgets()
    for (let index = widgets.length - 1; index >= 0; index--) {
      if (widgets[index].hasFlag(AnnotationFlags.Hidden) || widgets[index].hasFlag(AnnotationFlags.NoView)) {
        field.acroField.removeWidget(index)
      }
    }
  }
  const textFields = new Map(fields.flatMap(field => {
    if (!(field instanceof PDFTextField) || field.isReadOnly() || field.isPassword() || field.isFileSelector() || !field.acroField.getWidgets().length) return []
    const name = field.getName()
    return name && name.length <= 300 ? [[name, field] as const] : []
  }))
  if (!textFields.size) throw new ValidationError('The PDF has no editable text fields to map.')
  return { pdf, form, textFields }
}

async function withTemplate<T>(bytes: ArrayBuffer, use: (template: Awaited<ReturnType<typeof openTemplate>>) => T | Promise<T>) {
  try {
    return await use(await openTemplate(bytes))
  } catch (error) {
    if (error instanceof ValidationError) throw error
    throw new ValidationError('Pencil could not read or fill this PDF. Check that it is an unencrypted AcroForm with valid field appearances.')
  }
}

export function templateFieldNames(bytes: ArrayBuffer) {
  return withTemplate(bytes, ({ textFields }) => [...textFields.keys()])
}

// Keep page drawing and geometry after flattening. Drop document and page actions,
// annotations, and other interactive data carried by the supplied template.
const pageDrawing = new Set(['Type', 'Parent', 'Resources', 'Contents', 'MediaBox', 'CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Rotate', 'Group', 'UserUnit'])

export function fillSubmissionPdf(bytes: ArrayBuffer, row: LedgerResponse, mapping: PdfMapping) {
  return withTemplate(bytes, async ({ pdf, form, textFields }) => {
    const answers = new Map(row.answers.map(answer => [answer.stepId, answer.displayValue]))
    const questions = new Set([...answers.keys(), ...row.omittedQuestions.map(question => question.stepId)])
    const font = await embedPdfFont(pdf)
    for (const { field: name, stepId } of mapping) {
      const field = textFields.get(name)
      if (!field || !questions.has(stepId)) throw new ValidationError('Choose an editable template field and a question from this submission’s revision.')
      const text = pdfText(answers.get(stepId) ?? '', font)
      const maxLength = field.getMaxLength()
      if (maxLength !== undefined && text.length > maxLength) throw new ValidationError(`The answer exceeds the length of PDF field “${name}”.`)
      if (field.isCombed() && (maxLength ?? 0) > 1_000) throw new ValidationError(`Use at most 1,000 cells in PDF field “${name}”.`)
      if (!field.isMultiline() && text.includes('\n')) throw new ValidationError(`Use a multiline PDF field for the answer mapped to “${name}”.`)
      field.setText(text)
      field.updateAppearances(font, fittedTextAppearance)
    }
    form.flatten({ updateFieldAppearances: false })
    for (const page of pdf.getPages()) {
      for (const key of page.node.keys()) if (!pageDrawing.has(key.decodeText())) page.node.delete(key)
    }
    const output = await PDFDocument.create()
    for (const page of await output.copyPages(pdf, pdf.getPageIndices())) output.addPage(page)
    return output.save()
  })
}
