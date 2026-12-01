import { QuestionImage, type QuestionImageSource } from './QuestionImage'
import { questionAccentStyle } from '../stepAccessibility'
import { AnswerFieldset } from './AnswerFieldset'
import type { ChoiceOption, FlowStep } from '../../app/api'
import { QuestionInput } from './QuestionInput'

export function ScreenQuestions({steps,choices,answers,errors,disabled,recall,onChange,prefills,confirmationStepId,imageSource}:{imageSource?:QuestionImageSource;confirmationStepId?:string;prefills?:Record<string,import('../knownDataPrefill').PrefilledAnswer>;steps:FlowStep[];choices:ChoiceOption[];answers:Record<string,unknown>;errors:Record<string,string>;disabled:boolean;recall:(text:string,stepId:string)=>string;onChange:(id:string,value:unknown)=>void}) {
  return <div className="screen-questions">{steps.filter(step=>step.kind==='question').map(step=>{
    const displayed={...step,prompt:recall(step.prompt,step.id),helperText:step.helperText?recall(step.helperText,step.id):null}
    const options=choices.filter(choice=>choice.stepId===step.id).map(choice=>({...choice,label:recall(choice.label,step.id)}))
    return <section key={step.id} className="screen-question" aria-labelledby={`question-${step.id}`}>
      <h2 className="display" style={questionAccentStyle(step.questionSettings?.promptAccent)} id={`question-${step.id}`}>{displayed.prompt}</h2>
      {displayed.helperText?<p className="respondent-helper">{displayed.helperText}</p>:null}
      {imageSource ? <QuestionImage value={step.questionSettings?.image} source={imageSource} stepId={step.id} /> : null}
      {confirmationStepId===step.id?<p className="respondent-required">Send my confirmation here</p>:null}
      {prefills?.[step.id] ? <p className="respondent-required">Prefilled{prefills[step.id].locked ? ' · locked by the operator' : ' · you can edit this answer'}</p> : null}
      {step.required?<p className="respondent-required">Required</p>:null}
      <AnswerFieldset id={step.id} disabled={disabled || prefills?.[step.id]?.locked === true} labelledBy={`question-${step.id}`} error={errors[step.id]}>
        <QuestionInput step={displayed} choices={options} value={answers[step.id]} onChange={value=>onChange(step.id,value)}/>
      </AnswerFieldset>
    </section>
  })}</div>
}
