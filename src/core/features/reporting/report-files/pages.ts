import type { SharedReport } from '../savedModel'
import { figures } from './figures'

export type PageLine = { text: string; top: number; size: number; emphasis: boolean; bar?: number }
export type PageSize = { width: number; height: number; margin: number; text: number }

function wrap(text: string, width: number, measure: (text: string) => number) {
  const lines: string[] = []
  let line = ''
  for (const word of text.trim().split(/\s+/u)) {
    if (line && measure(`${line} ${word}`) > width) {
      lines.push(line)
      line = ''
    }
    if (measure(word) <= width) {
      line = line ? `${line} ${word}` : word
      continue
    }
    for (const character of word) {
      if (line && measure(line + character) > width) {
        lines.push(line)
        line = ''
      }
      line += character
    }
  }
  if (line) lines.push(line)
  return lines
}

type Measure = (text: string, size: number, emphasis: boolean) => number
export function* reportPages(report: SharedReport, page: PageSize, measure: Measure): Generator<PageLine[]> {
  const width = page.width - 2 * page.margin
  const bottom = page.height - page.margin
  const lineHeight = (size: number) => size * 1.28
  const wrapAt = (text: string, size: number, emphasis: boolean) =>
    wrap(text, width, value => measure(value, size, emphasis))
  for (const cohort of report.cohorts) {
    const header: PageLine[] = []
    let top = page.margin
    const addHeader = (text: string, size = page.text, emphasis = false) => {
      for (const line of wrapAt(text, size, emphasis)) {
        header.push({ text: line, top, size, emphasis })
        top += lineHeight(size)
      }
    }
    addHeader(report.name, page.text * 1.6, true)
    addHeader(cohort.name, page.text * 1.2, true)
    addHeader(`Responses · ${cohort.responseCount}`, page.text, true)
    addHeader(`Evidence cutoff · ${report.cutoff} / Disclosure threshold · ${report.threshold}`, page.text * 0.85)
    for (const [i, filter] of cohort.filters.entries()) addHeader(i ? filter : `Filters · ${filter}`, page.text * 0.85)
    const bodyTop = top + page.text * 0.65
    let lines = [...header]
    top = bodyTop
    const emit = () => {
      const complete = lines
      lines = [...header]
      top = bodyTop
      return complete
    }
    const body = [...figures(report, cohort), { text: report.protectionNotice }]
    for (const figure of body) {
      const emphasis = 'heading' in figure && Boolean(figure.heading)
      const size = page.text * (emphasis ? 1.2 : 1)
      const wrapped = wrapAt(figure.text, size, emphasis)
      const bar = 'bar' in figure ? figure.bar : undefined
      const gap = emphasis ? page.text * 0.45 : 0
      const barSpace = bar === undefined ? 0 : page.text * 0.65
      const height = gap + wrapped.length * lineHeight(size) + barSpace
      const keepWithNext = emphasis ? lineHeight(page.text) : 0
      if (top > bodyTop && height + keepWithNext + top > bottom) yield emit()
      top += gap
      for (const [index, line] of wrapped.entries()) {
        const last = index === wrapped.length - 1
        if (top > bodyTop && top + lineHeight(size) + (last ? barSpace : 0) > bottom) yield emit()
        lines.push({ text: line, top, size, emphasis, ...(last ? { bar } : {}) })
        top += lineHeight(size)
      }
      top += barSpace
    }
    yield lines
  }
}
