import { attachmentCount, selectedFiles, uploadLimits } from '../../../shared/fileUploads'
import { statementLabel } from '../../../shared/statement'
import { StatementContent } from '../../../shared/ui/StatementContent'
import { QuizFeedback } from '../../../shared/ui/QuizFeedback'
import { handoffSectionFlow, type SharedHandoffAnswer } from '../../../shared/formHandoff'
import { HandoffLink } from './HandoffLink'
import { respondentString } from '../../../shared/respondentText'
import { useCompletionPrivacy } from '../../link-preview'
import { ReviewAnswers } from './ReviewAnswers'
import { PaymentSummary, paymentQuoteFor } from '../../payments/ui'
import { formatUsd, type PaymentState } from '../../../shared/payments'
import { RespondentPrivacyNote } from './RespondentPrivacyNote'
import { AnswerFieldset } from '../../../shared/ui/AnswerFieldset'
import { useRespondentFocus } from '../../../shared/ui/useRespondentFocus'
import { normalizeHidden } from '../../../shared/hiddenFields'
import { responseScreens } from '../../../shared/screenLayout'
import { ScreenQuestions } from '../../../shared/ui/ScreenQuestions'
import { useViewCounter } from './useViewCounter'
import { interpolateAnswerRecall } from '../../../shared/answerRecall'
import { SaveResponse } from './SaveResponse'
import { BrandIdentity } from '../../brand'
import { brandStyle } from '../../brand'
import { useEmbedProtocol, checkoutFallbackAvailable } from '../../embedding'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { RespondentPaymentNotice } from './RespondentPaymentNotice'
import { useEffect, useMemo, useRef, useState } from 'react'
import { answerIssue, isUnanswered } from '../../../shared/answers'
import { visiblePath } from '../../../shared/flowPath'
import { QuestionInput } from '../../../shared/ui/QuestionInput'
import { QuestionImage, QuestionImageUrls } from '../../../shared/ui/QuestionImage'
import { QuestionVideo } from '../../../shared/ui/QuestionVideo'
import { PublicClosedPage } from './PublicClosedPage'
import { api, ApiError, type ClosedFlow, type ChoiceOption, type PublicFlow, type SavedResponseState } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'

type AnswerValues = Record<string, unknown>
type PendingFinal = { input: Parameters<typeof api.submitResponse>[1]; files: NonNullable<Parameters<typeof api.submitResponse>[2]> }
type SessionCredentials = { sessionId: string; sessionToken: string; revisionId: string }

function deviceClass(): 'mobile' | 'tablet' | 'desktop' {
  if (window.innerWidth < 768) return 'mobile'
  if (window.innerWidth < 1200) return 'tablet'
  return 'desktop'
}

function filled(value: unknown) {
  return value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0)
}

function choicesForStep(choices: ChoiceOption[], stepId: string) {
  return choices.filter((choice) => choice.stepId === stepId).sort((left, right) => left.position - right.position)
}

export function RespondentFlowPage({ config, slug, embedded = false, landing = false, initialFlow, initialEmailAnswer, emailLanding, invitationToken, collectorKey, resume, onKioskComplete, accessToken, verifiedIdentity, restoredAnswers, payment, editToken, sharedAnswers }: { config: PublicSeedConfig; slug: string; embedded?: boolean; landing?: boolean; initialFlow: PublicFlow; initialEmailAnswer?:{stepId:string;value:number|string}; emailLanding?:boolean; invitationToken?: string; collectorKey?:string; resume?: Extract<SavedResponseState, { state: 'open' }>; onKioskComplete?: () => void; accessToken?:string; verifiedIdentity?:string; restoredAnswers?: Array<{ stepId: string; value: unknown }>; editToken?:string; sharedAnswers?: SharedHandoffAnswer[]; payment?: { state: PaymentState; notice?: string } }) {
  const [closedFlow, setClosedFlow] = useState<ClosedFlow>()
  const [unconfirmedClosedFlow, setUnconfirmedClosedFlow] = useState<ClosedFlow>()
  const [closedRestart, setClosedRestart] = useState(false)
  const [baseFlow, setFlow] = useState<PublicFlow>(initialFlow)
  const [removeIdentity,setRemoveIdentity]=useState(initialFlow.removeIdentity===true)
  const [hidden, setHidden] = useState<Record<string,unknown>>(() => Object.fromEntries((initialFlow.formSettings?.hiddenFields ?? []).flatMap(field => initialFlow.hiddenContext?.hidden[field.id] === undefined ? [] : [[field.name,initialFlow.hiddenContext.hidden[field.id]]])))
  useEffect(() => { if (!initialFlow.survey && !resume && !restoredAnswers && !editToken) setHidden(Object.fromEntries([...new URLSearchParams(window.location.search)].filter(([name])=>!['identity','collector','resume','source','challenge','kiosk','payment-return','payment-key','__pencil_first'].includes(name) && !(initialFlow.identityLink && initialFlow.formSettings?.hiddenFields.some(field=>field.name===name&&field.category==='identifying'))).concat(initialFlow.identityLink ? (initialFlow.formSettings?.hiddenFields ?? []).filter(field=>field.category==='identifying'&&initialFlow.hiddenContext?.hidden[field.id]!==undefined).map(field=>[field.name,String(initialFlow.hiddenContext!.hidden[field.id])]) : []))) }, [])
  const hiddenContext = initialFlow.survey && initialFlow.hiddenContext ? initialFlow.hiddenContext : normalizeHidden(baseFlow.formSettings ?? {hiddenFields:[],identityMode:'anonymous'},hidden)
  const handoff = baseFlow.formSettings?.handoff
  const [handoffToken, setHandoffToken] = useState<string>()
  const respondentFlow = handoff ? handoffSectionFlow(baseFlow, handoff, 'first') : baseFlow
  const flow = {...respondentFlow,hiddenContext}
  const emailSelection=invitationToken && !resume && !restoredAnswers && !initialFlow.completedStepId ? initialEmailAnswer : undefined
  const [interacted,setInteracted]=useState(false)
  const view = useViewCounter({slug,revisionId:flow.revision.id,source:embedded?'embed':'direct',collectorKey,invitationToken,accessToken},!editToken&&!resume&&!initialFlow.completedStepId&&(!(invitationToken&&emailLanding)||interacted), resume?.loadTime)
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => { setHydrated(true) }, [])
  const responseContext = useRef(0)
  useEffect(() => {
    responseContext.current += 1
    return () => { responseContext.current += 1 }
  }, [slug, embedded, initialFlow.flow.id])
  const prefills = (invitationToken || initialFlow.survey) && !resume && !restoredAnswers ? initialFlow.prefilledAnswers ?? {} : {}
  const initialAnswers = Object.fromEntries((resume?.answers ?? restoredAnswers ?? Object.entries(prefills).map(([stepId,answer])=>({stepId,value:answer.value}))).map(answer => [answer.stepId, answer.value]))
  if(emailSelection) initialAnswers[emailSelection.stepId]=emailSelection.value
  const initialPath = visiblePath(flow, initialAnswers)
  const initialIndex = resume ? Math.max(0, responseScreens(initialFlow.steps,initialPath,initialFlow.presentation).findIndex(screen => screen.id === resume.currentStepId || screen.steps.some(step=>step.id===resume.currentStepId))) : (()=>{
    if(!emailSelection)return 0
    const screens=responseScreens(initialFlow.steps,initialPath,initialFlow.presentation)
    const first=screens.findIndex(screen=>screen.steps.some(step=>step.id===emailSelection.stepId))
    return first>=0 && screens[first].steps.length===1 && screens[first+1]?.steps[0]?.kind==='question' ? first+1 : Math.max(0,first)
  })()
  const [index, setIndex] = useState(initialIndex)
  const [reviewing, setReviewing] = useState(false)
  const [quiz, setQuiz] = useState(initialFlow.completedQuiz)
  const [completedStepId, setCompletedStepId] = useState<string | undefined>(initialFlow.completedStepId ?? undefined)
  useCompletionPrivacy(!!completedStepId)
  const requestCheckout = useEmbedProtocol(embedded, !!completedStepId, config.embedHostOrigin)
  const [pendingFinal, setPendingFinal] = useState<PendingFinal>()
  const [answers, setAnswers] = useState<AnswerValues>(initialAnswers)
  const [skipped, setSkipped] = useState<Set<string>>(new Set(initialPath.slice(0,resume?initialPath.findIndex(step=>step.id===resume.currentStepId):0).filter(step => step.kind === 'question' && !step.required && isUnanswered(initialAnswers[step.id])).map(step => step.id)))
  const [error, setError] = useState<string>()
  const [fieldErrors,setFieldErrors] = useState<Record<string,string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [sessionUnavailable, setSessionUnavailable] = useState(false)
  const [formChanged, setFormChanged] = useState(false)
  const navigating = useRef(false)
  const [honeypot, setHoneypot] = useState('')
  const sessionStart = useRef<Promise<SessionCredentials> | undefined>(resume ? Promise.resolve({ sessionId: resume.sessionId, sessionToken: resume.sessionToken, revisionId: resume.revisionId }) : undefined)
  const restartCandidate = useRef<Awaited<ReturnType<typeof api.startSession>> | undefined>(undefined)
  // A payment's cancel return keeps the response's RESP-012 key, so the next attempt replaces the cancelled one.
  const idempotencyKey = useRef(resume?.idempotencyKey ?? crypto.randomUUID())
  const [leaving, setLeaving] = useState(false)
  const [checkoutFallback, setCheckoutFallback] = useState<string>()
  const saveAttempt = useRef<{ fingerprint: string; commandKey: string } | undefined>(undefined)


  const showFailure = (reason: unknown, fallback: string, recovery?: { finalAttempt?: PendingFinal; restarting?: boolean }) => {
    if (reason instanceof ApiError && ((reason.code === 'FLOW_CLOSED' && reason.closedFlow) || reason.code==='COLLECTOR_CLOSED')) {
      const closed=reason.closedFlow ?? {title:flow.flow.title,slug:flow.flow.slug,collectionClosed:true}
      const retainedFinal = pendingFinal ?? recovery?.finalAttempt
      if (retainedFinal || recovery?.restarting) {
        if (retainedFinal) setPendingFinal(retainedFinal)
        setClosedRestart(!retainedFinal)
        setUnconfirmedClosedFlow(closed)
        setError(reason.message)
      } else { setClosedFlow(closed); setError(undefined) }
    } else {
      if (!pendingFinal && reason instanceof ApiError && reason.code === 'SESSION_UNAVAILABLE') setSessionUnavailable(true)
      setError(reason instanceof Error ? reason.message : fallback)
    }
  }

  const ensureSession = async () => {
    if(editToken)return {sessionId:'editing',sessionToken:editToken,revisionId:flow.revision.id}
    if (!sessionStart.current) {
      const context = responseContext.current
      sessionStart.current = (invitationToken ? api.startSession(slug, deviceClass(), 'direct', invitationToken,undefined,accessToken,baseFlow.presentation,initialFlow.identityLink) : api.startSession(slug, deviceClass(), embedded ? 'embed' : 'direct', undefined, collectorKey, accessToken,baseFlow.presentation,initialFlow.identityLink)).then((session) => {
        if (context === responseContext.current && session.revisionId !== flow.revision.id) {
          restartCandidate.current = session
          setFormChanged(true)
          setError('This form has changed. Your unsent answers are kept until you choose the current form.')
        }
        return { sessionId: session.sessionId, sessionToken: session.sessionToken, revisionId: session.revisionId }
      }).catch((error) => { sessionStart.current = undefined; throw error })
    }
    return sessionStart.current
  }

  const changeAnswer = (stepId: string, value: unknown) => {
    if (pendingFinal || sessionUnavailable || formChanged || prefills[stepId]?.locked) return
    setInteracted(true)
    if(!editToken)void view.begin()
    setError(undefined)
    setFieldErrors({})
    const reachableSkipped = new Set(visiblePath(flow, { ...answers, [stepId]: value }).map(step => step.id))
    setSkipped(current => new Set([...current].filter(id => id !== stepId && reachableSkipped.has(id))))
    setAnswers((current) => {
      const next = { ...current, [stepId]: value }
      const reachable = new Set(visiblePath(flow, next).map((step) => step.id))
      return Object.fromEntries(Object.entries(next).filter(([id]) => reachable.has(id)))
    })
    void ensureSession().catch((reason: unknown) => showFailure(reason, 'A response session could not start.'))
  }

  const path = useMemo(() => flow ? visiblePath(flow, answers) : [], [flow, answers])
  const screens = responseScreens(flow.steps,path,flow.presentation)
  const screen = screens[Math.min(index,Math.max(0,screens.length-1))]
  useRespondentFocus((handoffToken ? 'handoff' : completedStepId) ?? (reviewing ? 'review' : screen?.id),hydrated && !closedFlow)
  if (closedFlow) return <PublicClosedPage config={config} flow={closedFlow} landing={landing} embedded={embedded} />
  const current = completedStepId ? flow.steps.find((step) => step.id === completedStepId && step.kind === 'completion') : screen?.steps[0]
  if (!current) return <main className="pencil-canvas respondent-shell"><p className="status-note" data-tone="error">This published flow has no visible steps.</p></main>
  const questionSteps = path.filter((step) => step.kind === 'question')
  const uploadSteps = questionSteps.filter(step => step.questionType === 'file_upload')
  const selectedAttachments = uploadSteps.flatMap(step => selectedFiles(answers[step.id]).map(file => ({ stepId: step.id, file })))
  const questionPosition = questionSteps.findIndex((step) => step.id === current.id)
  const recall = (text: string) => interpolateAnswerRecall(text, flow, answers, current.id, current.kind === 'completion' && quiz !== undefined)
  const displayedStep = { ...current, prompt: recall(current.prompt), helperText: current.helperText ? recall(current.helperText) : current.helperText }
  const currentChoices = choicesForStep(flow.choices, current.id).map(choice => ({ ...choice, label: recall(choice.label) }))
  const isCompletion = current.kind === 'completion'
  const isWelcome = current.kind === 'welcome'
  const isPayment = current.kind === 'payment'
  const isStatement = current.kind === 'statement'
  const quote = isPayment ? paymentQuoteFor(flow, current, answers) : undefined
  const charge = quote && !('issue' in quote) ? quote.total : undefined
  const nextCandidate = screens[index + 1]?.steps[0]
  const questionScreens = screens.filter(entry => entry.steps[0]?.kind === 'question')
  const answered = (step: typeof questionSteps[number]) => (!step.required && skipped.has(step.id) && isUnanswered(answers[step.id])) || (!isUnanswered(answers[step.id]) && !answerIssue(step, choicesForStep(flow.choices, step.id).map(choice => choice.id), answers[step.id]))
  const units = (entry: typeof screens[number]) => entry.layout?.kind === 'page' ? 1 : entry.steps.filter(step => step.kind === 'question').length
  const screenQuestionCount = screen?.steps.filter(step => step.kind === 'question').length ?? 0
  const progressTotal = questionScreens.reduce((total, entry) => total + units(entry), 0)
  const progressDone = questionScreens.reduce((total, entry) => total + (entry.layout?.kind === 'page' ? (entry.steps.filter(step => step.kind === 'question').every(answered) ? 1 : 0) : entry.steps.filter(step => step.kind === 'question' && answered(step)).length), 0)
  const progressPosition = questionScreens.slice(0, questionScreens.findIndex(entry => entry.id === screen?.id)).reduce((total, entry) => total + units(entry), 0)
  const progress = isCompletion ? 100 : progressDone / Math.max(1, progressTotal) * 100
  const configuredTheme = brandStyle(config)

  const confirmFinal = async (attempt: PendingFinal) => {
    if (handoff) {
      const { sessionId, sessionToken, answers, loadTime, honeypot } = attempt.input
      const { token } = await api.startHandoff(slug, { sessionId, sessionToken, answers, loadTime, honeypot })
      setPendingFinal(undefined)
      setUnconfirmedClosedFlow(undefined)
      setReviewing(false)
      setHandoffToken(token)
      return
    }
    const receipt:Awaited<ReturnType<typeof api.submitResponse>> = editToken ? await (async()=>{const response=await fetch(`/api/public/flows/${encodeURIComponent(slug)}/edit`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:editToken,answers:attempt.input.answers})});const body=await response.json() as Awaited<ReturnType<typeof api.submitResponse>> & {message?:string};if(!response.ok)throw new Error(body.message??'The edit could not be saved.');return body})() : await api.submitResponse(slug, attempt.input, attempt.files)
    // PAY-001: the response is committed with payment pending; the respondent pays on Stripe's hosted Checkout page.
    if (receipt.payment?.checkoutUrl) {
      if (embedded) {
        const outcome = requestCheckout(receipt.payment)
        if (outcome === 'invalid') throw new Error('Stripe Checkout details could not be verified. Your saved answers remain pending payment.')
        if (outcome === 'unavailable') {
          if (!checkoutFallbackAvailable()) throw new Error('Payment checkout needs the script embed or the form’s direct link. Your saved answers remain pending payment.')
          setCheckoutFallback(receipt.payment.checkoutUrl); return
        }
        setCheckoutFallback(undefined); setLeaving(true)
      } else { setLeaving(true); window.location.assign(receipt.payment.checkoutUrl) }
      return
    }
    const completionStepId = receipt.completionStepId
    const completion = flow.steps.find((step) => step.id === completionStepId && step.kind === 'completion')
    if (!completion) throw new Error('The completion acknowledgement could not be read. Retry your submission.')
    if (onKioskComplete) { onKioskComplete(); return }
    setPendingFinal(undefined)
    setUnconfirmedClosedFlow(undefined)
    setReviewing(false)
    setQuiz(receipt.quiz)
    setCompletedStepId(completion.id)
    if (receipt.redirectUrl) window.location.assign(receipt.redirectUrl)
  }

  const restart = async () => {
    if (navigating.current || pendingFinal) return
    const context = responseContext.current
    navigating.current = true; setSubmitting(true)
    try {
      const session = restartCandidate.current ?? await (invitationToken ? api.startSession(slug, deviceClass(), 'direct', invitationToken,undefined,accessToken,baseFlow.presentation,initialFlow.identityLink) : api.startSession(slug, deviceClass(), embedded ? 'embed' : 'direct', undefined, collectorKey, accessToken,baseFlow.presentation,initialFlow.identityLink))
      if (context !== responseContext.current) return
      restartCandidate.current = session
      const changed = session.revisionId !== flow.revision.id
      if (changed && Object.values(answers).some(filled) && !window.confirm('The form has changed. Start a new response and clear your unsent answers?')) return
      sessionStart.current = Promise.resolve({ sessionId: session.sessionId, sessionToken: session.sessionToken, revisionId: session.revisionId })
      restartCandidate.current = undefined
      setFlow(session.flow); setIndex(0); setReviewing(false)
      if (changed) { setAnswers({}); setSkipped(new Set()); setHoneypot('') }
      setSessionUnavailable(false); setFormChanged(false); setClosedRestart(false); setUnconfirmedClosedFlow(undefined); setError(undefined)
    } catch (reason) {
      if (context === responseContext.current) showFailure(reason, 'The current form could not load. Your unsent answers have been kept.', { restarting: true })
    } finally {
      if (context === responseContext.current) { navigating.current = false; setSubmitting(false) }
    }
  }

  const next = async () => {
    if (navigating.current) return
    setInteracted(true)
    if(!editToken)void view.begin()
    setError(undefined)
    if (isCompletion) return
    if (!pendingFinal && current.kind === 'question') {
      const issues = Object.fromEntries((screen?.steps ?? [current]).filter(step=>step.kind==='question').flatMap(step=>{
        const issue=answerIssue({...step,prompt:interpolateAnswerRecall(step.prompt,flow,answers,step.id)},choicesForStep(flow.choices,step.id).map(choice=>choice.id),answers[step.id],flow.formSettings?.text)
        return issue?[[step.id,issue]]:[]
      }))
      setFieldErrors(issues)
      if(Object.keys(issues).length) return
    }
    if (!pendingFinal && !nextCandidate) {
      setError('This flow has no completion path from this screen.')
      return
    }
    navigating.current = true; setSubmitting(true)
    const context = responseContext.current
    let attemptedFinal: PendingFinal | undefined
    try {
      if (pendingFinal) { await confirmFinal(pendingFinal); return }
      const credentials = await ensureSession()
      if (context !== responseContext.current) return
      if (credentials.revisionId !== flow.revision.id) return
      const partial = !editToken && !restoredAnswers && flow.formSettings?.partialResponses === true && current.kind !== 'welcome'
        ? {
          answers: screens.slice(0, index + 1).flatMap(entry => entry.steps).flatMap(step =>
            step.kind === 'question' && filled(answers[step.id]) ? [{ stepId: step.id, value: answers[step.id] }] : []),
          hidden, identityLink: initialFlow.identityLink, removeIdentity, invitationToken, prefillProof: initialFlow.prefillProof,
        } : undefined
      if (nextCandidate!.kind === 'completion') {
        if (flow.reviewBeforeSubmit && !reviewing) {
          if (partial) await api.advanceSession(slug, { ...credentials, stepId: nextCandidate!.id, partial })
          setSkipped(previous=>new Set([...previous,...(screen?.steps??[current]).filter(step=>step.kind==='question'&&!step.required&&isUnanswered(answers[step.id])).map(step=>step.id)]))
          setReviewing(true)
          return
        }
        if (selectedAttachments.length > uploadLimits.filesPerResponse || selectedAttachments.reduce((size, { file }) => size + file.size, 0) > uploadLimits.bytesPerResponse) {
          setError('These attachments exceed the total file limit for a response. Remove some files and try again.')
          return
        }
        const submittedAnswers = questionSteps.flatMap(step => filled(answers[step.id]) ? [{
          stepId: step.id, value: step.questionType === 'file_upload' ? attachmentCount(answers[step.id]) : answers[step.id],
        }] : [])
        const attempt = { files: selectedAttachments, input: { ...credentials, idempotencyKey: idempotencyKey.current, answers: submittedAnswers, prefillProof:initialFlow.prefillProof, hidden, identityLink:initialFlow.identityLink,removeIdentity, honeypot, loadTime: editToken?'':await view.token(), ...(invitationToken ? { invitationToken } : {}) } }
        attemptedFinal = attempt
        setPendingFinal(attempt)
        await confirmFinal(attempt)
        return
      }
      if(!editToken)await api.advanceSession(slug, { ...credentials, stepId: nextCandidate!.id, partial })
      setSkipped(previous=>new Set([...previous,...(screen?.steps??[current]).filter(step=>step.kind==='question'&&!step.required&&isUnanswered(answers[step.id])).map(step=>step.id)]))
      setIndex((currentIndex) => Math.min(currentIndex + 1, screens.length - 1))
    } catch (reason) {
      // A refused first attempt did not commit. A refused retry (for example
      // a rate limit before receipt lookup) cannot resolve the original outcome.
      if (!pendingFinal && reason instanceof ApiError && reason.status >= 400 && reason.status < 500 && reason.code !== 'FLOW_CLOSED') setPendingFinal(undefined)
      if (!pendingFinal && reason instanceof ApiError && reason.details?.length) {
        const errors = reason.details
        const target = screens.findIndex(entry => entry.steps.some(step => step.id === errors[0].stepId))
        if (target >= 0) {
          setReviewing(false)
          setIndex(target)
          setFieldErrors(Object.fromEntries(errors.map(issue => [issue.stepId, issue.reason])))
          return
        }
      }
      showFailure(reason, 'The response could not be saved. Retry with the same answers.', { finalAttempt: attemptedFinal })
    } finally {
      navigating.current = false
      setSubmitting(false)
    }
  }

  const saveForLater = async (email: string) => {
    if (selectedAttachments.length) throw new Error('Submit this response to send the selected files, or remove them to save and finish later.')
    if (navigating.current) throw new Error('Wait for the current step to finish, then save again.')
    navigating.current = true; setSubmitting(true)
    try {
      const credentials = await ensureSession()
      if (credentials.revisionId !== flow.revision.id) throw new Error('This form has changed. Choose the current form before saving.')
      const input = { ...credentials, hidden, identityLink:initialFlow.identityLink,removeIdentity, email, currentStepId: current.id, answers: questionSteps.flatMap(step => filled(answers[step.id]) ? [{ stepId: step.id, value: answers[step.id] }] : []), ...(invitationToken ? { invitationToken } : {}) }
      const fingerprint = JSON.stringify(input)
      if (saveAttempt.current?.fingerprint !== fingerprint) saveAttempt.current = { fingerprint, commandKey: crypto.randomUUID() }
      return await api.saveResponse(slug, { ...input, commandKey: saveAttempt.current.commandKey })
    } finally { navigating.current = false; setSubmitting(false) }
  }

  if (unconfirmedClosedFlow && (pendingFinal || closedRestart)) return <PublicClosedPage config={config} flow={unconfirmedClosedFlow} landing={landing} embedded={embedded} recovery={{ mode: pendingFinal ? 'submission' : 'session', busy: submitting, error, onRetry: () => void (pendingFinal ? next() : restart()) }} />

  const backTo = (target: number) => {
    setInteracted(true)
    if(!editToken)void view.begin()
    setError(undefined); setFieldErrors({}); setReviewing(false)
    const earlier = new Set(screens.slice(0,target).flatMap(screen=>screen.steps.map(step=>step.id)))
    setSkipped(previous => new Set([...previous].filter(id => earlier.has(id))))
    setIndex(target)
  }
  const needsAdmission = sessionUnavailable || formChanged
  const primaryLabel = pendingFinal ? 'Retry submission' : formChanged ? 'Use current form' : sessionUnavailable ? 'Start again' : isStatement && !reviewing ? statementLabel(current) || respondentString(flow.formSettings?.text, 'nextLabel') : isWelcome ? respondentString(flow.formSettings?.text, 'startLabel') : nextCandidate?.kind === 'completion' ? flow.reviewBeforeSubmit && !reviewing ? 'Review answers' : handoff ? 'Save and get link' : !editToken && isPayment && charge !== undefined ? `Pay ${formatUsd(charge)} with Stripe` : respondentString(flow.formSettings?.text, 'submitLabel') : respondentString(flow.formSettings?.text, 'nextLabel')

  if (handoffToken) return <main className="pencil-canvas respondent-shell brand-surface" style={configuredTheme}>
    <article className="respondent-card respondent-note-sheet">
      <BrandIdentity config={config} />
      <h1 className="display" id="respondent-title" tabIndex={-1}>First section saved</h1>
      <HandoffLink slug={slug} token={handoffToken} />
    </article>
  </main>

  return (
    <QuestionImageUrls.Provider value={flow.questionImageUrls ?? {}}>
    <main className="pencil-canvas respondent-shell brand-surface" data-hydrated={hydrated} data-embedded={embedded ? 'true' : undefined} data-landing={landing ? 'true' : undefined} style={configuredTheme}>
      {landing ? <header className="respondent-landing-header"><span className="eyebrow">{config.publicFlowBusinessName}</span><a className="secondary-button focus-ring" href="/signin">Operator sign in</a></header> : null}
      <article className="respondent-card respondent-note-sheet" aria-labelledby="respondent-title">
        <BrandIdentity config={config} />
        {!isCompletion ? <><div className="respondent-top"><span>{reviewing ? 'Before you submit' : isWelcome ? 'Before you begin' : isPayment ? 'Payment' : isStatement ? 'Statement' : screen?.layout ? `${screen.layout.kind === 'page' ? 'Page' : 'Group'} ${questionScreens.findIndex(entry=>entry.id===screen.id)+1} of ${questionScreens.length} · ${screenQuestionCount} question${screenQuestionCount===1?'':'s'}` : `Question ${questionPosition + 1} of ${questionSteps.length}`}</span><span>{reviewing ? `${questionSteps.length} question${questionSteps.length === 1 ? '' : 's'}` : isWelcome ? `${questionSteps.length} question${questionSteps.length === 1 ? '' : 's'} ahead` : isPayment ? 'Last step' : respondentString(flow.formSettings?.text, 'progressText').replaceAll('{remaining}', String(Math.max(0, progressTotal - progressDone)))}</span></div><div aria-label="Response progress" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.round(progress)} className="progress-track" role="progressbar"><span style={{ width: `${progress}%` }} />{!isWelcome && current.kind === 'question' ? <span className="progress-track__here" style={{ left: `${progressPosition / Math.max(1, progressTotal) * 100}%`, width: `${(screen ? units(screen) : 1)*100 / Math.max(1, progressTotal)}%` }} /> : null}</div></> : null}
        <h1 className="display" id="respondent-title" tabIndex={-1}>{reviewing ? 'Review your answers' : screen?.layout && !isCompletion ? screen.layout.title : displayedStep.prompt}</h1>
        {sharedAnswers?.length && !isCompletion ? <details className="response-review" open>
          <summary>Answers shared from the first section</summary>
          <dl>{sharedAnswers.map(({ prompt, value }, index) => <div className="response-review-row" key={index}><dt>{prompt}</dt><dd>{value}</dd></div>)}</dl>
        </details> : null}
        {reviewing ? null : screen?.layout && !isCompletion ? screen.layout.description ? <p className="respondent-helper">{screen.layout.description}</p> : null : !isStatement && current.helperText ? <p className="respondent-helper">{displayedStep.helperText}</p> : null}
        {!reviewing && (isWelcome || isStatement && index === 0 || (!path.some((step) => step.kind === 'welcome') && current.kind === 'question' && (index === 0 || emailSelection && index === initialIndex))) ? <RespondentPrivacyNote
          config={config} flow={flow} prefilled={Object.keys(prefills).length > 0} withDestinations={!editToken}
          verifiedAs={verifiedIdentity ?? initialFlow.hiddenContext?.verifiedEmail ?? initialFlow.hiddenContext?.verifiedSubject}
          hostIdentity={initialFlow.survey === true && initialFlow.hiddenContext?.verifiedSubject !== undefined}
          identity={initialFlow.identity === 'identified' ? 'invitation' : hiddenContext.identityMode === 'identified' ? 'link' : 'anonymous'}
        /> : null}
        {!initialFlow.survey && !isCompletion && hiddenContext.identityMode === 'identified' && Object.entries(hiddenContext.hidden).some(([id])=>flow.formSettings?.hiddenFields.some(field=>field.id===id&&field.category==='identifying')) ? <aside className="privacy-card"><span>Answering as {flow.formSettings?.hiddenFields.filter(field=>field.category==='identifying'&&hiddenContext.hidden[field.id]!==undefined).map(field=>String(hiddenContext.hidden[field.id])).join(', ')}. These link-supplied values are unverified. <button type="button" className="quiet-button" disabled={submitting||!!pendingFinal} onClick={()=>{setRemoveIdentity(true);setHidden(previous=>Object.fromEntries(Object.entries(previous).filter(([name])=>!flow.formSettings?.hiddenFields.some(field=>field.name===name&&field.category==='identifying'))))}}>This isn’t me</button></span></aside> : null}
        {emailSelection && !isCompletion ? <p className="status-note">Selected from email: {flow.choices.find(choice=>choice.stepId===emailSelection.stepId&&choice.id===emailSelection.value)?.label ?? String(emailSelection.value)} · not submitted yet. Continue or submit to confirm.</p> : null}
        {!editToken && !isCompletion && flow.formSettings?.confirmation?.enabled ? <p className="status-note">After you submit, a confirmation will be emailed to {flow.formSettings.confirmation.emailStepId ? 'the address you enter in the marked question' : 'your invitation address'}, if eligible. {flow.formSettings.confirmation.includeAnswers ? 'It includes a copy of the answer types selected for this form.' : 'It does not include your answers.'}</p> : null}
        {!reviewing && isStatement ? <StatementContent headingLevel={2} step={current} origins={flow.formSettings?.statementOrigins ?? []} recall={recall} /> : null}
        {!editToken && !reviewing && current.kind==='question' && flow.formSettings?.confirmation?.enabled && flow.formSettings.confirmation.emailStepId===current.id ? <p className="respondent-required">Send my confirmation here</p> : null}
        {!reviewing && !screen?.layout && prefills[current.id] ? <p className="respondent-required">Prefilled{prefills[current.id].locked ? ' · locked by the operator' : ' · you can edit this answer'}</p> : null}
        {!reviewing && !screen?.layout && current.kind === 'question' && current.required ? <p className="respondent-required">Required</p> : null}
        {!reviewing && !screen?.layout && current.kind === 'question' ? <QuestionImage value={current.questionSettings?.image} /> : null}
        {!reviewing && !screen?.layout && current.kind === 'question' ? <QuestionVideo key={`${flow.revision.id}-${current.id}`} value={current.questionSettings?.video} disabled={!hydrated || submitting || !!pendingFinal || needsAdmission} /> : null}
        {reviewing ? <ReviewAnswers flow={flow} steps={questionSteps} answers={answers} disabled={!hydrated || submitting || !!pendingFinal || needsAdmission} onEdit={id=>backTo(screens.findIndex(entry=>entry.steps.some(step=>step.id===id)))} /> : current.kind === 'question' && screen?.layout ? <ScreenQuestions statementOrigins={flow.formSettings?.statementOrigins ?? []} confirmationStepId={!editToken&&flow.formSettings?.confirmation?.enabled?flow.formSettings.confirmation.emailStepId:undefined} prefills={prefills} steps={screen.steps} choices={flow.choices} answers={answers} errors={fieldErrors} disabled={!hydrated || submitting || !!pendingFinal || needsAdmission} recall={(text,id)=>interpolateAnswerRecall(text,flow,answers,id)} onChange={changeAnswer}/> : current.kind === 'question' ? <AnswerFieldset id={current.id} disabled={prefills[current.id]?.locked || !hydrated || submitting || !!pendingFinal || needsAdmission} labelledBy="respondent-title" error={fieldErrors[current.id]}><QuestionInput key={`${flow.revision.id}-${current.id}`} choices={currentChoices} onChange={(value) => changeAnswer(current.id, value)} step={displayedStep} value={answers[current.id]} /></AnswerFieldset> : null}
        {isPayment && payment?.notice ? <p className="status-note" role="status">{payment.notice}</p> : null}
        {!reviewing && isPayment && quote ? <><PaymentSummary quote={quote} /><p className="payment-note">You pay on Stripe’s secure checkout page. Stripe receives the items and amounts above; {config.publicFlowBusinessName} and this form never receive your card or bank details.</p></> : null}
        {!reviewing && isPayment && payment?.notice ? <ReviewAnswers flow={flow} steps={questionSteps} answers={answers} disabled={!hydrated || submitting || leaving} onEdit={id=>backTo(screens.findIndex(entry=>entry.steps.some(step=>step.id===id)))} /> : null}
        {isCompletion && quiz ? <QuizFeedback result={quiz} steps={flow.steps} /> : null}
        {isCompletion && payment ? <RespondentPaymentNotice state={payment.state} /> : null}
        <label className="respondent-honeypot" aria-hidden="true">Company website<input autoComplete="off" name="company-website" onChange={(event) => setHoneypot(event.target.value)} tabIndex={-1} value={honeypot} /></label>
        {checkoutFallback ? <p className="status-note">The embedding host could not open checkout. <a className="primary-button focus-ring" href={checkoutFallback} target="_top" onClick={()=>setLeaving(true)}>Continue to Stripe Checkout</a> opens this payment in the same tab.</p> : null}
        {pendingFinal && !submitting && !checkoutFallback ? <p className="status-note">Retry to confirm the answers already submitted.</p> : null}
        {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
        {!isCompletion && nextCandidate?.kind === 'completion' && flow.formSettings?.marketing?.purpose === 'email_marketing' ? <p className="respondent-marketing" data-testid="marketing-opt-in">{flow.formSettings.marketing.wording}</p> : null}
        {!isCompletion ? <footer className="respondent-actions">{index > 0 || reviewing ? <button className="secondary-button focus-ring" disabled={!hydrated || submitting || !!pendingFinal || needsAdmission} onClick={() => backTo(reviewing ? index : Math.max(0, index - 1))} type="button"><ArrowLeft aria-hidden="true" size={17} /> Back</button> : null}<button className="primary-button focus-ring" disabled={!hydrated || submitting || leaving || !!checkoutFallback || (needsAdmission && !!sharedAnswers) || (isPayment && !reviewing && charge === undefined)} onClick={needsAdmission && !pendingFinal ? restart : next} type="button">{leaving ? 'Opening Stripe Checkout…' : submitting ? (needsAdmission ? 'Starting again…' : pendingFinal || nextCandidate?.kind === 'completion' ? 'Submitting…' : 'Continuing…') : primaryLabel} <ArrowRight aria-hidden="true" size={17} /></button></footer> : null}
        {!initialFlow.survey && selectedAttachments.length > 0 && !isCompletion && !onKioskComplete ? <p className="muted">Files are sent on submission. Remove them to save and finish later.</p> : null}
        {!initialFlow.survey && !selectedAttachments.length && !editToken && !handoff && !sharedAnswers && !isCompletion && !isPayment && !onKioskComplete && !(invitationToken && flow.formSettings?.prefill?.length) ? <SaveResponse disabled={!hydrated || submitting || !!pendingFinal || needsAdmission} onSave={saveForLater} /> : null}
      </article>
      {landing && config.showPoweredByCredit ? <footer className="respondent-landing-credit">Powered by {config.productName} · <a href="https://runeditrun.com">runeditrun.com</a></footer> : null}
    </main>
    </QuestionImageUrls.Provider>
  )
}
