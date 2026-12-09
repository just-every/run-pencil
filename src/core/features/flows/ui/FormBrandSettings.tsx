import { useEffect, useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { BuilderDraft } from '../../../app/api'
import { formBrandIssue, formBrandLimits, type FormBrand } from '../../../shared/formBrand'
import { brandApi, brandStyle, BrandIdentity, publicBrandConfig, withFormBrand, type WorkspaceBrand } from '../../brand'

/** BRAND-001: which brand respondents see on this form. The installation's brand (Settings) unless the form has its own. */
export function FormBrandSettings({ draft, hidden, disabled, onSave }: { draft: BuilderDraft; hidden: boolean; disabled: boolean; onSave: (brand: FormBrand | undefined) => Promise<void> }) {
  const saved = draft.formSettings?.brand
  const id = useId()
  const [installation, setInstallation] = useState<WorkspaceBrand>()
  const [own, setOwn] = useState(!!saved)
  const [value, setValue] = useState<FormBrand>(saved ?? { name: '', supportingLine: '', accent: '' })
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  useEffect(() => {
    void brandApi.get().then(brand => {
      setInstallation(brand)
      setValue(current => current.accent ? current : { ...current, accent: brand.accent })
    }).catch(reason => setError(reason instanceof Error ? reason.message : 'Business branding could not load.'))
  }, [])
  const next = own ? { ...value, name: value.name.trim(), supportingLine: value.supportingLine.trim() } : undefined
  const issue = next ? formBrandIssue(next) : undefined
  const changed = JSON.stringify(next ?? null) !== JSON.stringify(saved ?? null)
  const shown = installation ? (saved?.name ?? installation.name) : saved?.name
  const preview = installation && next && !issue ? withFormBrand(publicBrandConfig(installation, { productName: 'Pencil', organizationName: '', showPoweredByCredit: false }), next) : undefined

  return <details hidden={hidden} className="quiet-panel publication-options form-brand-settings">
    <summary className="focus-ring">Brand on this form{shown ? ` · ${shown}` : ''}</summary>
    <p className="muted">Respondents see this name at the top of every screen and in the privacy note. A form for another company can carry that company’s name and colour. Publish to apply.</p>
    <fieldset className="plain-fieldset" disabled={disabled || busy || !installation}>
      <legend className="sr-only">Brand on this form</legend>
      <label className="form-brand-choice"><input type="radio" name="form-brand" checked={!own} onChange={() => { setError(undefined); setOwn(false) }} /> Business branding{installation ? `: ${installation.name}` : ''} <Link to="/app/settings">(change in Settings)</Link></label>
      <label className="form-brand-choice"><input type="radio" name="form-brand" checked={own} onChange={() => { setError(undefined); setOwn(true) }} /> This form’s own brand</label>
      {own ? <>
        <label className="inspector-field">Name respondents see<input className="text-input" required maxLength={formBrandLimits.nameCharacters} placeholder="12ui" value={value.name} onChange={event => setValue({ ...value, name: event.target.value })} /></label>
        <label className="inspector-field">Supporting line<input className="text-input" maxLength={formBrandLimits.supportingLineCharacters} value={value.supportingLine} onChange={event => setValue({ ...value, supportingLine: event.target.value })} /></label>
        <div className="inspector-field"><label htmlFor={`${id}-accent`}>Accent colour</label><span className="form-brand-accent"><input type="color" aria-label="Pick the accent colour" value={/^#[0-9a-f]{6}$/i.test(value.accent) ? value.accent.toLowerCase() : '#000000'} onChange={event => setValue({ ...value, accent: event.target.value })} /><input id={`${id}-accent`} className="text-input" maxLength={7} required value={value.accent} onChange={event => setValue({ ...value, accent: event.target.value })} /></span></div>
        <p className="muted">Use #rrggbb. Button text uses black or white for readable contrast. The business logo is not shown on a form with its own brand.</p>
        {preview ? <div className="brand-surface form-brand-preview" style={brandStyle(preview)} aria-label="This form's brand"><BrandIdentity config={preview} /><button className="primary-button" type="button" tabIndex={-1}>Begin</button></div> : null}
      </> : null}
      {issue && value.name ? <p className="status-note" data-tone="error">{issue}</p> : null}
      <button className="secondary-button focus-ring" type="button" disabled={!changed || !!issue} onClick={async () => { setBusy(true); setError(undefined); try { await onSave(next) } catch (reason) { setError(reason instanceof Error ? reason.message : 'The brand could not be saved.') } finally { setBusy(false) } }}>Save brand</button>
    </fieldset>
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
  </details>
}
