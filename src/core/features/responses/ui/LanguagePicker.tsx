import type { FormLanguage } from '../../../shared/formLanguage'

export function LanguagePicker({ language, onChange, disabled }: { language: FormLanguage; onChange: (language: FormLanguage) => void; disabled?: boolean }) {
  return <label className="inspector-field respondent-language">
    {language === 'es-US' ? 'Idioma' : 'Language'}
    <select className="text-input" value={language} disabled={disabled} onChange={event => onChange(event.target.value === 'es-US' ? 'es-US' : 'en-US')}>
      <option lang="en-US" value="en-US">English</option>
      <option lang="es-US" value="es-US">Español</option>
    </select>
  </label>
}
