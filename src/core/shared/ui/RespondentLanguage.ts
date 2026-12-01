import { createContext, useContext } from 'react'
import type { FormLanguage } from '../formLanguage'

export const RespondentLanguage = createContext<FormLanguage>('en-US')
export function useSpanish() {
  return useContext(RespondentLanguage) === 'es-US'
}
