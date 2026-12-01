import { useSpanish } from '../../../shared/ui/RespondentLanguage'
import { LockKeyhole } from 'lucide-react'
import { PaymentDisclosure } from '../../payments/ui'
import { CompletionDisclosure } from './CompletionDisclosure'
import type { PublicFlow } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'

/** RESP-005: the first screen says whether the answer is anonymous and, behind one control, how answers are used. */
export function RespondentPrivacyNote({ config, flow, identity, verifiedAs, prefilled, withDestinations }: { config: PublicSeedConfig; flow: PublicFlow; identity: 'invitation' | 'link' | 'anonymous'; verifiedAs?: string; prefilled: boolean; withDestinations: boolean }) {
  const spanish = useSpanish()
  if (spanish) {
    const mode = verifiedAs ? `se identifica como ${verifiedAs} mediante el acceso verificado al formulario`
      : identity === 'invitation' ? 'se identifica mediante tu invitación'
        : identity === 'link' ? 'se identifica con los datos de este enlace. Esos datos no se han verificado. Al reenviar el enlace también reenvías esos datos'
          : 'es anónima'
    return <aside className="privacy-card respondent-privacy"><LockKeyhole aria-hidden="true" size={22} strokeWidth={1.6} /><span>
      Tu respuesta {mode}.{' '}
      <details className="respondent-privacy-details"><summary className="focus-ring">Cómo se usan tus respuestas</summary>
        <span className="respondent-privacy-body">
          El equipo de {config.publicFlowBusinessName} puede ver las respuestas que envíes. {prefilled ? 'Los datos identificativos que envíes, incluidos los campos prerrellenados, pueden identificarte ante ese equipo.' : 'Los datos identificativos que decidas escribir, como una dirección de correo electrónico, pueden identificarte ante ese equipo.'} Este servicio recibe y guarda tus respuestas.
          {config.answersMayReachAi ? <span data-disclosure="ai-analysis"> Si {config.publicFlowBusinessName} analiza los comentarios, puede enviar tus respuestas escritas al servicio de IA que haya elegido. Los datos de contacto, de invitación y de sesión se excluyen por separado. {prefilled ? 'Los nombres, correos u otros datos identificativos incluidos en el texto seleccionado, incluso los datos prerrellenados que envíes, se comparten con esas respuestas.' : 'Los nombres, correos u otros datos identificativos que escribas en el texto seleccionado se comparten con esas respuestas.'}</span> : null}
          {flow.formSettings?.googleSheets ? <span data-disclosure="google-sheets" style={{ display: 'block', marginTop: '.5rem' }}>Tus respuestas, incluidos los datos identificativos que escribas en ellas, también se envían a Google Sheets para esta empresa.</span> : null}
          {withDestinations ? <><CompletionDisclosure flow={flow} /><PaymentDisclosure flow={flow} /></> : null}
        </span>
      </details>
    </span></aside>
  }
  const mode = verifiedAs ? `identified as ${verifiedAs} through verified form access` : identity === 'invitation' ? 'identified through your invitation' : identity === 'link' ? 'identified; values supplied by this link are unverified, and forwarding the link forwards those values' : 'anonymous'
  return <aside className="privacy-card respondent-privacy"><LockKeyhole aria-hidden="true" size={22} strokeWidth={1.6} /><span>
    Your response is {mode}.{' '}
    <details className="respondent-privacy-details"><summary className="focus-ring">How your answers are used</summary>
      <span className="respondent-privacy-body">The team at {config.publicFlowBusinessName} can see the answers you submit. {prefilled ? 'Identifying details in your answers, including prefilled values you submit, identify you to them.' : 'Identifying details you choose to type, such as an email address, identify you to them.'} Your answers are received and stored by this feedback service.
        {config.answersMayReachAi ? <span data-disclosure="ai-analysis"> If {config.publicFlowBusinessName} analyses feedback, your written answers may be sent to the AI service it chose. Separate contact, invitation and session identity is excluded. {prefilled ? 'Names, emails or other identifying details in selected text answers, including submitted prefills, are sent with those answers.' : 'Names, emails or other identifying details you type in selected text answers are sent with those answers.'}</span> : null}
        {flow.formSettings?.googleSheets ? <span data-disclosure="google-sheets" style={{ display: 'block', marginTop: '.5rem' }}>Your submitted answers are also sent to Google Sheets for this business. Identifying details you type in answers are included.</span> : null}
        {withDestinations ? <><CompletionDisclosure flow={flow} /><PaymentDisclosure flow={flow} /></> : null}
      </span>
    </details>
  </span></aside>
}
