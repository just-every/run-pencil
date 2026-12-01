import { showsSharedChart, type SharedCohort, type SharedCrosstabTable, type SharedReport } from '../savedModel'

export type Figure = {
  label: string
  text: string
  heading?: boolean
  values?: [count: number, denominator?: number, columnDenominator?: number]
  bar?: number
}
const heading = (text: string): Figure => ({ label: text, text, heading: true })
const note = (text: string): Figure => ({ label: text, text })
const total = (label: string, value: SharedCrosstabTable['total']): Figure =>
  value.withheld ? note(`${label} · Withheld`) : { label, text: `${label} · ${value.count}`, values: [value.count] }

function* crossFigures(table: SharedCrosstabTable): Generator<Figure> {
  yield heading(`${table.rowDimension.label} by ${table.columnDimension.label}`)
  for (const [i, row] of table.rows.entries()) {
    for (const [j, cell] of table.cells[i].entries()) {
      const label = `${row.label} / ${table.columns[j].label}`
      if (cell.suppressed) {
        yield note(`${label} · Suppressed`)
      } else {
        const rowShare = cell.rowShare ? `${cell.rowShare.numerator} of ${cell.rowShare.denominator}` : 'withheld'
        const columnShare = cell.columnShare ? `${cell.columnShare.numerator} of ${cell.columnShare.denominator}` : 'withheld'
        yield { label, text: `${label} · ${cell.count} · Row ${rowShare} · Column ${columnShare}`, values: [cell.count, cell.rowShare?.denominator, cell.columnShare?.denominator] }
      }
    }
    yield total(`Row total · ${row.label}`, table.rowTotals[i])
  }
  for (const [j, column] of table.columns.entries()) yield total(`Column total · ${column.label}`, table.columnTotals[j])
  yield total('Crosstab total', table.total)
  const chi = table.chiSquare
  yield note(chi.offered && !chi.withheld ? `Chi-square ${chi.statistic.toFixed(3)}. ${chi.reason}` : chi.reason)
  yield* table.notes.map(note)
}

export function* figures(report: SharedReport, cohort: SharedCohort): Generator<Figure> {
  if (cohort.breakdownWithheld) {
    if (cohort.reason) yield note(cohort.reason)
    return
  }
  for (const question of cohort.questions) {
    if (!showsSharedChart(report, question)) continue
    yield heading(question.prompt)
    yield { label: 'Answers', text: `${question.answered} answers`, values: [question.answered] }
    yield { label: 'Unanswered', text: `${question.unanswered} unanswered`, values: [question.unanswered] }
    for (const bucket of question.distribution) {
      yield {
        label: bucket.label,
        text: `${bucket.label} · ${bucket.count} of ${question.answered} answers`,
        values: [bucket.count, question.answered],
        bar: question.answered ? bucket.count / question.answered : 0,
      }
    }
    if (question.note) yield note(question.note)
  }
  for (const cross of cohort.crosstabs) {
    if (cross.withheld) yield note(cross.reason)
    else yield* crossFigures(cross.table)
  }
}
