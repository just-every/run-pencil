import type { SharedCohort, SharedReport } from '../savedModel'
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

function reportHeader(report: SharedReport, cohort: SharedCohort, page: PageSize, measure: Measure) {
  const entries: [string, number, boolean?][] = [
    [report.name, 1.6, true],
    [cohort.name, 1.2, true],
    [`Responses · ${cohort.responseCount}`, 1, true],
    [`Evidence cutoff · ${report.cutoff} / Disclosure threshold · ${report.threshold}`, 0.85],
    ...cohort.filters.map((filter, index): [string, number] => [index ? filter : `Filters · ${filter}`, 0.85]),
  ]
  const width = page.width - 2 * page.margin
  const headerLimit = page.margin + (page.height - 2 * page.margin) * 0.64
  for (let scale = 1; ; scale *= 0.9) {
    let top = page.margin
    const lines = entries.flatMap(([text, multiplier, emphasis = false]) => {
      const size = page.text * multiplier * scale
      return wrap(text, width, value => measure(value, size, emphasis)).map(line => {
        const item = { text: line, top, size, emphasis }
        top += size * 1.28
        return item
      })
    })
    if (top <= headerLimit) return { lines, bottom: top }
  }
}

export function* reportPages(report: SharedReport, page: PageSize, measure: Measure): Generator<PageLine[]> {
  const width = page.width - 2 * page.margin
  const bottom = page.height - page.margin
  const lineHeight = (size: number) => size * 1.28
  const wrapAt = (text: string, size: number, emphasis: boolean) =>
    wrap(text, width, value => measure(value, size, emphasis))
  for (const cohort of report.cohorts) {
    const { lines: header, bottom: headerBottom } = reportHeader(report, cohort, page, measure)
    const bodyTop = headerBottom + page.text * 0.65
    let lines = [...header]
    let top = bodyTop
    const emit = () => {
      const complete = lines
      lines = [...header]
      top = bodyTop
      return complete
    }
    const body = (function* () {
      yield* figures(report, cohort)
      yield { text: report.protectionNotice }
    })()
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
