import { presentFlow } from '../../../shared/presentationOrder'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PublicFlow } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'
import { formBrandStyle, publishedThemeAssets, ThemeScreen } from '../../brand'
import { RespondentFlowPage } from './RespondentFlowPage'

// A remount drops all answer, pending-submit, resume and session state. Browser
// history cannot restore that component: shared-device visits reload on pageshow.
export function KioskFlow({config,data,slug,idleSeconds,accessToken,verifiedIdentity,onResetAccess}:{config:PublicSeedConfig;data:{flow:PublicFlow;collectorKey?:string};slug:string;idleSeconds:number;accessToken?:string;verifiedIdentity?:string;onResetAccess?:()=>void}) {
  const [generation,setGeneration]=useState(0)
  const [completedFlow, setCompletedFlow] = useState<Pick<PublicFlow, 'formSettings' | 'revision'>>()
  const initialFlow=useMemo(()=>generation===0?data.flow:presentFlow(data.flow),[data.flow,generation])
  const current=useRef(0)
  const reset=()=>{if(onResetAccess){onResetAccess();return}current.current+=1;setGeneration(current.current);setCompletedFlow(undefined)}
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>
    const activity=()=>{clearTimeout(timer);timer=setTimeout(reset,idleSeconds*1000)}
    const restored=(event:PageTransitionEvent)=>{if(event.persisted)window.location.reload()}
    const hide=()=>{if(document.hidden)reset()}
    const events=['pointerdown','keydown','input','touchstart'] as const
    events.forEach(name=>window.addEventListener(name,activity,{passive:true}));window.addEventListener('pageshow',restored);document.addEventListener('visibilitychange',hide);activity()
    return()=>{clearTimeout(timer);events.forEach(name=>window.removeEventListener(name,activity));window.removeEventListener('pageshow',restored);document.removeEventListener('visibilitychange',hide)}
  },[idleSeconds,generation])
  useEffect(()=>{if(!completedFlow)return;const timer=setTimeout(reset,2500);return()=>clearTimeout(timer)},[completedFlow])
  if (completedFlow) {
    const theme = completedFlow.formSettings?.themeSnapshot
    return <main className={`pencil-canvas respondent-shell${theme ? ' brand-surface' : ''}`} data-form-theme={theme ? '' : undefined} style={theme ? formBrandStyle(config, theme) : undefined}>
      <ThemeScreen theme={theme} assets={publishedThemeAssets(completedFlow.revision.id)} kind="completion">
        <article className="respondent-card">
          <h1 className="display" tabIndex={-1} autoFocus>Thank you for your response.</h1>
          <p role="status">Ready for the next person in a moment.</p>
          <button className="primary-button focus-ring" onClick={reset}>Start next response</button>
        </article>
      </ThemeScreen>
    </main>
  }
  return <RespondentFlowPage key={generation} config={config} initialFlow={initialFlow} slug={slug} collectorKey={data.collectorKey} accessToken={accessToken} verifiedIdentity={verifiedIdentity} onKioskComplete={({ formSettings, revision }) => {
    if (current.current === generation) setCompletedFlow({ formSettings, revision })
  }} />
}
