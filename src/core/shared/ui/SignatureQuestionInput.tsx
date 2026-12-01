import { useId, useRef, useState, type PointerEvent } from 'react'
import type { FlowStep } from '../../app/api'
import { signatureHeight, signaturePointLimit, signatureStrokeLimit, signatureWidth, type SignaturePoint } from '../signatures'
import { useAnswerAccessibility } from './AnswerFieldset'
import './signature.css'

type Draft = { name: string; email: string; consent: boolean; method: 'typed' | 'drawn'; strokes?: SignaturePoint[][] }
const blank: Draft = { name: '', email: '', consent: false, method: 'typed' }

export function SignatureQuestionInput({ step, value, onChange }: { step: FlowStep; value: unknown; onChange: (value: unknown) => void }) {
  const id = useId()
  const accessibility = useAnswerAccessibility()
  const draft = value && typeof value === 'object' && 'method' in value ? value as Draft : blank
  const strokes = draft.strokes ?? []
  const changes = (update: Partial<Draft>) => {
    const next = { ...draft, ...update }
    if (next.strokes === undefined || next.method === 'typed') delete next.strokes
    onChange(next)
  }
  const [drawing, setDrawing] = useState<SignaturePoint[]>([])
  const active = useRef<{ pointerId: number; points: SignaturePoint[] } | undefined>(undefined)
  const remaining = signaturePointLimit - strokes.reduce((count, stroke) => count + stroke.length, 0)
  const full = strokes.length >= signatureStrokeLimit || remaining < 2

  function position(event: PointerEvent<SVGSVGElement>): SignaturePoint {
    const rect = event.currentTarget.getBoundingClientRect()
    const scale = (offset: number, size: number, max: number) => Math.round(Math.max(0, Math.min(max, offset * max / size)))
    return [scale(event.clientX - rect.left, rect.width, signatureWidth), scale(event.clientY - rect.top, rect.height, signatureHeight)]
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (active.current || full || event.button !== 0 || event.currentTarget.closest('fieldset:disabled')) return
    const points = [position(event)]
    active.current = { pointerId: event.pointerId, points }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrawing(points)
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = active.current
    if (!current || current.pointerId !== event.pointerId || current.points.length >= remaining) return
    const next = position(event)
    const [x, y] = current.points.at(-1)!
    if (Math.hypot(x - next[0], y - next[1]) < 2) return
    current.points = [...current.points, next]
    setDrawing(current.points)
  }
  function finish(event: PointerEvent<SVGSVGElement>) {
    if (active.current?.pointerId !== event.pointerId) return
    const { points } = active.current
    active.current = undefined
    setDrawing([])
    if (event.type === 'pointerup' && points.length > 1) changes({ strokes: [...strokes, points] })
  }

  return <div className="signature-input">
    <label>Signer name<input {...accessibility()} aria-required={step.required} autoComplete="name" className="text-input" maxLength={120} value={draft.name} onChange={event => changes({ name: event.target.value })} /></label>
    <label>Signer email<input {...accessibility()} aria-required={step.required} autoComplete="email" className="text-input" type="email" maxLength={254} value={draft.email} onChange={event => changes({ email: event.target.value })} /></label>
    <p className="signature-consent" id={`${id}-statement`}>{String(step.questionSettings?.statement ?? '')}</p>
    <label className="signature-option"><input {...accessibility(`${id}-statement`)} aria-required={step.required} type="checkbox" checked={draft.consent} onChange={event => changes({ consent: event.target.checked, strokes: undefined })} /> I agree to sign electronically</label>
    {draft.consent ? <fieldset className="signature-method">
      <legend>Signature method</legend>
      <div className="signature-method-options">
        <label className="signature-option"><input type="radio" name={id} checked={draft.method === 'typed'} onChange={() => changes({ method: 'typed', strokes: undefined })} /> Type signature</label>
        <label className="signature-option"><input type="radio" name={id} checked={draft.method === 'drawn'} onChange={() => changes({ method: 'drawn', strokes: [] })} /> Draw signature</label>
      </div>
      {draft.method === 'typed' ? <p className="signature-typed" aria-label="Typed signature preview">{draft.name || 'Enter your signer name to preview your signature.'}</p> : <>
        <p className="status-note" id={`${id}-draw`}>Draw with a mouse, finger, or stylus.</p>
        <div className="signature-pad">
          <svg aria-label="Draw your signature here" aria-describedby={`${id}-draw`} role="img" viewBox={`0 0 ${signatureWidth} ${signatureHeight}`}
            onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
            <g fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              {[...strokes, drawing].filter(stroke => stroke.length > 1).map((stroke, index) => <polyline key={index} points={stroke.map(point => point.join(',')).join(' ')} />)}
            </g>
          </svg>
        </div>
        {full ? <p className="status-note" role="status">Drawing area is full. Clear the drawing to start again.</p> : null}
        <button type="button" className="quiet-button focus-ring" disabled={!strokes.length} onClick={() => changes({ strokes: [] })}>Clear drawing</button>
      </>}
    </fieldset> : null}
    {!step.required && value != null ? <button type="button" className="quiet-button focus-ring" onClick={() => onChange(undefined)}>Clear signature answer</button> : null}
  </div>
}
