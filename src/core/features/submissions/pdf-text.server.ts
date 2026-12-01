import fontkit from '@pdf-lib/fontkit'
import type { PDFDocument, PDFFont } from 'pdf-lib'
import fontUrl from 'dejavu-fonts-ttf/ttf/DejaVuSans.ttf?inline'
import { ValidationError } from '../../shared/errors'

let fontBytes: Uint8Array<ArrayBuffer> | undefined
const characterSets = new WeakMap<PDFFont, Set<number>>()

export function embedPdfFont(document: PDFDocument) {
  fontBytes ??= Uint8Array.from(atob(fontUrl.slice(fontUrl.indexOf(',') + 1)), char => char.charCodeAt(0))
  document.registerFontkit(fontkit)
  return document.embedFont(fontBytes, { subset: true })
}

export function pdfText(text: string, font: PDFFont) {
  let characters = characterSets.get(font)
  if (!characters) {
    characters = new Set(font.getCharacterSet())
    characterSets.set(font, characters)
  }
  const printable = text.normalize('NFC').replace(/\r\n?|\u2028|\u2029/g, '\n').replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
  if ([...printable].some(char => char !== '\n' && !characters.has(char.codePointAt(0)!))) {
    throw new ValidationError('The PDF font does not support one or more characters in this document.')
  }
  return printable
}

export function* wrapPdfText(text: string, font: PDFFont, size: number, width: number) {
  const measure = (value: string) => font.widthOfTextAtSize(value, size)
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const word of paragraph.match(/\s*\S+/g) ?? []) {
      if (measure(line + word) <= width) {
        line += word
        continue
      }
      if (line) yield line
      line = word.trimStart()
      if (measure(line) <= width) continue
      const longWord = line
      line = ''
      for (const char of longWord) {
        if (measure(line + char) > width) {
          yield line
          line = ''
        }
        line += char
      }
    }
    yield line
  }
}
