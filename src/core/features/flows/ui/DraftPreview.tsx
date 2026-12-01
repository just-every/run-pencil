import { attachmentCount } from '../../../shared/fileUploads'
import { respondentString } from '../../../shared/respondentText'
import { statementLabel } from '../../../shared/statement'
import { StatementContent } from '../../../shared/ui/StatementContent'
import { QuizFeedback } from '../../../shared/ui/QuizFeedback'
import { presentFlow } from '../../../shared/presentationOrder'
import { AnswerFieldset } from '../../../shared/ui/AnswerFieldset'
import { completionRedirect } from '../../../shared/completionRedirect'
import { normalizeHidden } from '../../../shared/hiddenFields'
import { responseScreens } from '../../../shared/screenLayout'
import { ScreenQuestions } from '../../../shared/ui/ScreenQuestions'
import { ConditionTrace } from './ConditionTrace'
import { interpolateAnswerRecall } from '../../../shared/answerRecall'
import { BrandIdentity } from '../../brand'
import { brandApi } from '../../brand'
import { publicBrandConfig, brandStyle } from '../../brand'
import type { PublicSeedConfig } from '../../../shared/config'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type BuilderDraft } from '../../../app/api'
import { answerIssue, isUnanswered } from '../../../shared/answers'
import { visiblePath } from '../../../shared/flowPath'
import { QuestionInput } from '../../../shared/ui/QuestionInput'
import { QuestionImage } from '../../../shared/ui/QuestionImage'
import { QuestionVideo } from '../../../shared/ui/QuestionVideo'
import { PaymentSummary, paymentQuoteFor } from '../../payments/ui'

type Trace = Awaited<ReturnType<typeof api.previewDraft>>
export function DraftPreview({ draft, onClose, onReload, reloadDisabled = false }: { draft: BuilderDraft; onClose: () => void; onReload: () => void; reloadDisabled?: boolean }) {
  const [presentation] = useState(() => presentFlow(draft).presentation)
  const presentedDraft = useMemo(() => ({ ...presentFlow(draft, presentation), formSettings: draft.formSettings }), [draft, presentation])
  const [hidden,setHidden]=useState<Record<string,string>>({})
  draft = useMemo(() => ({ ...presentedDraft, hiddenContext: normalizeHidden(presentedDraft.formSettings ?? { hiddenFields: [], identityMode: 'anonymous' }, hidden) }), [presentedDraft, hidden])
  const [brand, setBrand] = useState<PublicSeedConfig>()
  const [brandError, setBrandError] = useState<string>()
  useEffect(() => { void brandApi.get().then(value => setBrand(publicBrandConfig(value, { productName: 'Pencil', organizationName: '', showPoweredByCredit: false }))).catch(e => setBrandError((e as Error).message)) }, [])
  const [answers, setAnswers] = useState<Record<string, unknown>>({})
  const [index, setIndex] = useState(0)
  const [trace, setTrace] = useState<Trace>()
  const [error, setError] = useState<string>()
  const [checking, setChecking] = useState(false)
  const [stale, setStale] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const path = useMemo(() => visiblePath(draft, answers), [draft, answers])
  const screens = responseScreens(draft.steps,path,presentation)
  const screen = screens[Math.min(index,screens.length-1)]
  const ordinaryStep = screen?.steps[0]
  const step = ordinaryStep?.kind === 'completion' && trace?.quizCompletionStepId
    ? draft.steps.find(item => item.id === trace.quizCompletionStepId) ?? ordinaryStep
    : ordinaryStep
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({})
  const recall = (text: string) => step ? interpolateAnswerRecall(text, draft, answers, step.id) : text
  const displayedStep = step ? { ...step, prompt: recall(step.prompt) } : undefined
  const choices = draft.choices.filter((choice) => choice.stepId === step?.id).map(choice => ({ ...choice, label: recall(choice.label) }))
  const traceTitle = (id:string|null) => { const target=draft.steps.find(entry=>entry.id===id); return target?interpolateAnswerRecall(target.prompt,draft,answers,target.id):'' }
  const inspect = async () => {
    if (pending.current || stale) return false
    pending.current = true; setChecking(true); setError(undefined); setTrace(undefined)
    try {
      const exampleAnswers = Object.fromEntries(Object.entries(answers).map(([id, value]) => [
        id, draft.steps.find(step => step.id === id)?.questionType === 'file_upload' ? attachmentCount(value) : value,
      ]))
      const result = await api.previewDraft(draft.flow.id, exampleAnswers, hidden)
      if (!mounted.current) return false
      if (result.draftVersion !== draft.flow.draftVersion) {
        setStale(true); setError('Another operator changed this draft. Reload it before continuing the preview.')
        return false
      }
      setTrace(result)
      return true
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Preview evaluation failed.')
      return false
    } finally { pending.current = false; if (mounted.current) setChecking(false) }
  }
  const next = async () => {
    setError(undefined)
    if (!step) return
    if (step.kind === 'question') {
      const issues=Object.fromEntries(screen.steps.filter(question => question.kind === 'question').flatMap(question=>{const issue=answerIssue(question,draft.choices.filter(choice=>choice.stepId===question.id).map(choice=>choice.id),answers[question.id],draft.formSettings?.text);return issue?[[question.id,issue]]:[]}))
      setFieldErrors(issues)
      if(Object.keys(issues).length)return
    }
    if (!screens[index + 1]) { setError('Connect a default path or matching rule before continuing.'); await inspect(); return }
    if (await inspect()) setIndex((current) => current + 1)
  }
  return <section className="panel draft-preview" aria-label="Draft preview">
    <header className="toggle-row"><div><p className="eyebrow">Preview</p><p className="muted">Try your questions here. Preview answers are not collected.</p></div><button className="quiet-button" type="button" onClick={onClose}>Close preview</button></header>
    {draft.formSettings?.hiddenFields.length ? <fieldset className="quiet-panel"><legend>Preview link values</legend>{draft.formSettings.hiddenFields.map(field=><label className="inspector-field" key={field.id}>{field.name}<input aria-label={`Preview ${field.name}`} className="text-input" value={hidden[field.name] ?? ''} onChange={event=>{setHidden({...hidden,[field.name]:event.target.value});setIndex(0);setAnswers({});setTrace(undefined)}}/></label>)}</fieldset> : null}
    {brandError ? <p role="alert">{brandError}</p> : null}
    {step ? <div className="preview-surface brand-surface" style={brand ? brandStyle(brand) : undefined}>{brand ? <BrandIdentity config={brand} /> : null}<p className="eyebrow">{step.kind}</p><h2 className="display" id="preview-question-title">{screen.layout?.title ?? recall(step.prompt)}</h2>{screen.layout?.description ? <p>{screen.layout.description}</p> : !screen.layout && step.kind !== 'statement' && step.helperText ? <p>{recall(step.helperText)}</p> : null}{!screen.layout && step.kind === 'question' && step.required ? <p>Required</p> : null}{!screen.layout && step.kind === 'question' ? <QuestionVideo key={`${draft.revision.id}-${step.id}`} value={step.questionSettings?.video} disabled={checking || stale} /> : null}{!screen.layout && step.kind === 'question' ? <QuestionImage value={step.questionSettings?.image} /> : null}{step.kind === 'statement' ? <StatementContent step={step} origins={draft.formSettings?.statementOrigins ?? []} recall={recall} /> : null}{step.kind === 'payment' ? <><PaymentSummary quote={paymentQuoteFor(draft, step, answers)} /><p className="payment-note">Preview never opens Stripe or charges anyone.</p></> : null}{step.kind === 'question' && screen.layout ? <ScreenQuestions statementOrigins={draft.formSettings?.statementOrigins ?? []} steps={screen.steps} choices={draft.choices} answers={answers} errors={fieldErrors} disabled={checking||stale} recall={(text,id)=>interpolateAnswerRecall(text,draft,answers,id)} onChange={(id,value)=>{const next={...answers,[id]:value};const reachable=new Set(visiblePath(draft,next).map(step=>step.id));setAnswers(Object.fromEntries(Object.entries(next).filter(([key])=>reachable.has(key))));setFieldErrors({});setTrace(undefined)}}/> : step.kind === 'question' ? <AnswerFieldset id={`preview-${step.id}`} labelledBy="preview-question-title" disabled={checking || stale} error={fieldErrors[step.id]}><QuestionInput key={step.id} step={displayedStep!} choices={choices} value={answers[step.id]} onChange={(value) => {
      if (pending.current || stale) return
      setTrace(undefined); setError(undefined); setFieldErrors({})
      const next = { ...answers, [step.id]: value }
      const reachable = new Set(visiblePath(draft, next).map((entry) => entry.id))
      setAnswers(Object.fromEntries(Object.entries(next).filter(([id, answer]) => reachable.has(id) && !isUnanswered(answer))))
    }} /></AnswerFieldset> : null}{step.kind === 'completion' && trace?.quiz ? <QuizFeedback result={trace.quiz} steps={draft.steps} /> : null}<div className="builder-actions draft-preview-actions"><button className="quiet-button" type="button" disabled={index === 0 || checking || stale} onClick={() => { setIndex((current) => current - 1); setError(undefined) }}>Back in preview</button>{step.kind !== 'completion' ? <button className="primary-button" type="button" disabled={checking || stale} onClick={next}>{step.kind === 'statement' ? statementLabel(step) || respondentString(draft.formSettings?.text, 'nextLabel') : 'Continue preview'}</button> : <><strong>Preview complete</strong>{completionRedirect(draft,step.id,answers)?<p className="status-note" style={{overflowWrap:'anywhere',minWidth:0,flexBasis:'100%'}}>After a saved submission, redirect to: {completionRedirect(draft,step.id,answers)}</p>:null}</>}<button className="quiet-button" disabled={checking || stale} onClick={() => void inspect()} type="button">{checking ? 'Checking path…' : 'Inspect answer path'}</button></div></div> : <p>Add a first screen to preview this draft.</p>}
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
    {stale ? <button className="secondary-button focus-ring" disabled={reloadDisabled} type="button" onClick={onReload}>Reload draft</button> : null}
    {trace ? <section className="quiet-panel draft-trace" aria-label="Preview rule evaluations"><h3>Evaluated path</h3><ol>{trace.screens.map((screen) => <li key={screen.stepId}><strong>{traceTitle(screen.stepId)}</strong><ul>{screen.evaluations.map((rule, order) => <li key={rule.ruleId}>Rule {order + 1}: {rule.matched ? 'matches' : 'does not match'} → {traceTitle(rule.destinationStepId)}{rule.ruleId === screen.selectedRuleId ? ' · chosen' : ''}{rule.trace ? <ul><ConditionTrace trace={rule.trace} draft={draft}/></ul> : null}</li>)}</ul><p className="muted">{screen.selectedRuleId ? 'First matching rule' : screen.nextStepId ? 'Default path' : 'Completion'}{screen.nextStepId ? ` → ${traceTitle(screen.nextStepId)}` : ''}</p></li>)}</ol>{!trace.complete ? <p role="alert">{trace.reason}</p> : null}</section> : null}
  </section>
}
