import { PencilCircle } from '../marks/PencilCircle'
import { SketchFrame } from '../marks/SketchFrame'
import { Plate, PlateNote } from './Plate'

/** A small sketched padlock, standing in for the product's lock icon on the privacy card. */
function Padlock() {
  return (
    <svg className="padlock" viewBox="0 0 28 32" aria-hidden="true" focusable="false">
      <path d="M 8.5 14 L 8.5 9.5 C 8.6 3.6, 19.4 3.4, 19.6 9.6 L 19.5 14" />
      <rect x="4.5" y="13.5" width="19" height="15" rx="3" />
      <path d="M 14 19.5 L 14 23" />
    </svg>
  )
}

/**
 * #kind: the note that RespondentPrivacyNote.tsx shows with the first question of an anonymous form, its "How your
 * answers are used" line circled and open, cut before the sentence on company agents. The business name the note
 * inserts is drawn as a pencilled blank, "your business", so no sample name reads as a customer.
 */
export function KindPlate() {
  return (
    <Plate section="kind">
      <PlateNote section="kind" />
      <SketchFrame tone="sheet" radius={12} stacked className="plate-sheet kind-sheet">
        <Padlock />
        <p>
          <span className="kind-sheet__text">Your response is anonymous.</span>
          <PencilCircle className="kind-sheet__title">How your answers are used</PencilCircle>
          <span className="kind-sheet__text">
            The team at <span className="fill-in">your business</span> can see the answers you submit. Identifying details
            you choose to type, such as an email address, identify you to them. Your answers are received and stored by
            this feedback service.
          </span>
        </p>
      </SketchFrame>
    </Plate>
  )
}
