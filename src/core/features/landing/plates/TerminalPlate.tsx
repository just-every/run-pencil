import { Fragment } from 'react'
import { PencilCircle } from '../marks/PencilCircle'
import { SketchFrame } from '../marks/SketchFrame'
import { Plate, PlateNote } from './Plate'

/** Words that wrap only between each other, never inside one such as `--output` or a path. */
function Words({ children }: { readonly children: string }) {
  return <>{children.split(' ').map((word, index) => <Fragment key={index}>{index > 0 && ' '}<span className="nowrap">{word}</span></Fragment>)}</>
}

/** A command, its `$` prompt drawn but not read. */
function Command({ children }: { readonly children: string }) {
  return (
    <>
      <span className="terminal-sheet__prompt" aria-hidden="true">$</span> <Words>{children}</Words>
    </>
  )
}

/**
 * #yours: the operator commands as docs/guide/hosting.md gives them (deploy dry run, deploy), then the ledger's Export
 * CSV button from ResponseLedger.tsx, circled for the note beneath. The commands print build output and a health line,
 * nothing the drawing could quote whole, so the sheet shows the commands only.
 */
export function TerminalPlate() {
  return (
    <Plate section="yours">
      <SketchFrame tone="sheet" radius={12} stacked className="plate-sheet terminal-sheet">
        <p className="terminal-sheet__line"><Command>pnpm run deploy -- --dry-run</Command></p>
        <p className="terminal-sheet__line"><Command>pnpm run deploy -- --environment production</Command></p>
        <p className="terminal-sheet__line">
          <PencilCircle><SketchFrame as="span" radius={8} className="drawn-button">Export CSV</SketchFrame></PencilCircle>
        </p>
      </SketchFrame>
      <PlateNote section="yours" />
    </Plate>
  )
}
