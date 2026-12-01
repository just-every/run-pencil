import { createContext, useContext } from 'react'
import { draftQuestionImageUrl, questionImageReference } from '../questionImages'
import './question-image.css'

/** An absent provider is the editor. Public pages provide only authorized image URLs. */
export const QuestionImageUrls = createContext<Record<string, string> | undefined>(undefined)

export function QuestionImage({ value }: { value: unknown }) {
  const urls = useContext(QuestionImageUrls)
  if (!questionImageReference(value)) return null
  const src = urls === undefined ? draftQuestionImageUrl(value.key) : urls[value.key]
  return src ? <img className="question-image" src={src} alt={value.alt} loading="lazy" referrerPolicy="no-referrer" /> : null
}
