import { adjustDimsForRotation, defaultTextFieldAppearanceProvider, layoutMultilineText, reduceRotation, type AppearanceProviderFor } from 'pdf-lib'
import type { PDFTextField } from 'pdf-lib'
import { ValidationError } from '../../shared/errors'

// pdf-lib writes the resolved font size as the last operator in its generated appearance string.
const fontSizeOperator = /(\S+) (\d+(?:\.\d+)?) Tf$/

/** Preserve the template's typography when it fits, then try the PDF's auto-size mode. */
export const fittedTextAppearance: AppearanceProviderFor<PDFTextField> = (field, widget, font) => {
  const text = field.getText() ?? ''
  const appearance = defaultTextFieldAppearanceProvider(field, widget, font)
  if (!text) return appearance

  const rotation = reduceRotation(widget.getAppearanceCharacteristics()?.getRotation())
  const { width, height } = adjustDimsForRotation(widget.getRectangle(), rotation)
  const padding = (widget.getBorderStyle()?.getWidth() ?? 0) + (field.isCombed() ? 0 : 1)
  const bounds = { x: 0, y: 0, width: width - 2 * padding, height: height - 2 * padding }

  function fits(fontSize: number) {
    if (!fontSize || bounds.width <= 0 || bounds.height <= 0) return false
    if (field.isMultiline()) {
      const layout = layoutMultilineText(text, { alignment: field.getAlignment(), bounds, font, fontSize })
      return layout.bounds.width <= bounds.width && layout.bounds.height <= bounds.height
    }
    if (font.heightAtSize(fontSize) > bounds.height) return false
    if (field.isCombed()) {
      const cellWidth = bounds.width / (field.getMaxLength() ?? 0)
      return [...text].every(char => font.widthOfTextAtSize(char, fontSize) <= cellWidth)
    }
    return font.widthOfTextAtSize(text, fontSize) <= bounds.width
  }

  function defaultAppearance() {
    const value = widget.getDefaultAppearance()
    return value && fontSizeOperator.test(value) ? value : field.acroField.getDefaultAppearance() ?? ''
  }

  const current = defaultAppearance()
  if (fits(Number(fontSizeOperator.exec(current)?.[2]))) return appearance
  widget.setDefaultAppearance(current.replace(fontSizeOperator, '$1 0 Tf'))
  const autoSized = defaultTextFieldAppearanceProvider(field, widget, font)
  if (fits(Number(fontSizeOperator.exec(defaultAppearance())?.[2]))) return autoSized
  throw new ValidationError(`The answer does not fit PDF field “${field.getName()}”. Use a larger field.`)
}
