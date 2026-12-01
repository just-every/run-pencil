import { useEffect, useState } from 'react'
import { newThemeDesign, type FormTheme, type ThemeAssetSlot, type ThemeDesign, type ThemeEntry } from '../../../shared/formTheme'
import { brandColors } from '../brand'
import { brandApi } from '../api'
import { logoByteLimit } from '../logo'
import { themeApi } from '../theme-api'
import type { ThemeUpload } from '../theme-assets'
import { ThemeFields } from './ThemeFields'

function designOnly({ image: _image, font: _font, ...design }: FormTheme): ThemeDesign { return design }

async function readUpload(slot: ThemeAssetSlot, file: File): Promise<ThemeUpload> {
  if (file.size > logoByteLimit) throw new Error(`Choose a file of at most ${logoByteLimit} bytes.`)
  const bytes = new Uint8Array(await file.arrayBuffer())
  return { mime: slot === 'font' ? 'font/woff2' : file.type as ThemeUpload['mime'], base64: btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')) }
}

function ThemeEditor({ current, initial, disabled, onSave, onRemove, onDuplicate }: {
  current?: ThemeEntry
  initial: ThemeDesign
  disabled: boolean
  onSave: (input: Parameters<typeof themeApi.save>[0]) => void
  onRemove: () => void
  onDuplicate: (name: string) => void
}) {
  const [name, setName] = useState(current?.name ?? '')
  const [design, setDesign] = useState<ThemeDesign>(initial)
  const [files, setFiles] = useState<Partial<Record<ThemeAssetSlot, ThemeUpload | null>>>({})
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const pick = async (slot: ThemeAssetSlot, file?: File) => {
    if (!file) return
    setReading(true)
    setError('')
    try { setFiles(previous => ({ ...previous, [slot]: undefined })); const upload = await readUpload(slot, file); setFiles(previous => ({ ...previous, [slot]: upload })) }
    catch (reason) { setError((reason as Error).message) }
    finally { setReading(false) }
  }
  return <form className="quiet-panel theme-editor" onSubmit={event => { event.preventDefault(); onSave({ name, design, ...files }) }}>
    <fieldset className="plain-fieldset" disabled={disabled || reading}>
      <legend>{current ? 'Edit theme' : 'New theme'}</legend>
      <label className="inspector-field">Theme name<input className="text-input" required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      <ThemeFields design={design} onChange={setDesign} />
      <div className="theme-fields">
        {(['image', 'font'] as const).map(slot => {
          const label = slot === 'image' ? 'Background image' : 'Custom font (WOFF2)'
          return <div key={slot}>
            <label className="inspector-field">{label}<input type="file" accept={slot === 'image' ? 'image/png,image/jpeg,image/webp' : '.woff2,font/woff2'} onChange={event => void pick(slot, event.target.files?.[0])} /></label>
            {files[slot] || files[slot] !== null && current?.appearance[slot] ? <button className="quiet-button focus-ring" type="button" onClick={event => {
              const field = event.currentTarget.parentElement?.querySelector('input')
              if (field) field.value = ''
              setFiles(previous => ({ ...previous, [slot]: null }))
            }}>Remove {slot === 'image' ? 'background image' : 'custom font'}</button> : null}
          </div>
        })}
      </div>
      {current?.forms.length ? <p>Used by {current.forms.map(form => form.title).join(', ')}. Published forms pick up changes when republished.</p> : null}
      {current?.templates.length ? <p>Used by team templates {current.templates.join(', ')}.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <div className="builder-actions">
        <button className="primary-button focus-ring" type="submit">Save theme</button>
        {current ? <>
          <button className="secondary-button focus-ring" type="button" onClick={() => onDuplicate(name !== current.name ? name : `${current.name.slice(0, 95)} copy`)}>Duplicate theme</button>
          <button className="danger-button focus-ring" type="button" disabled={current.forms.length > 0 || current.templates.length > 0} onClick={onRemove}>Delete theme</button>
        </> : null}
      </div>
    </fieldset>
  </form>
}

export function ThemePicker({ themeId, disabled, onApply, onLibraryChange }: {
  themeId?: string
  disabled: boolean
  onApply: (themeId?: string) => Promise<unknown>
  onLibraryChange: () => Promise<unknown>
}) {
  const [open, setOpen] = useState(false)
  const [library, setLibrary] = useState<ThemeEntry[]>()
  const [defaults, setDefaults] = useState<ThemeDesign>()
  const [editing, setEditing] = useState<string>()
  const [selected, setSelected] = useState(themeId ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const refresh = async () => {
    const [themes, brand] = await Promise.all([themeApi.list(), brandApi.get()])
    setLibrary(themes)
    setDefaults(newThemeDesign(brand.accent, brandColors(brand.accent).accentText))
  }
  useEffect(() => {
    if (open) void refresh().catch(reason => setError((reason as Error).message))
  }, [open])
  useEffect(() => setSelected(themeId ?? ''), [themeId])

  const submit = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true)
    setError('')
    setMessage('')
    try { await work(); setMessage(success) }
    catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }
  const current = library?.find(theme => theme.id === editing)
  const appearance: FormTheme | undefined = current?.appearance ?? defaults
  return <details className="quiet-panel theme-picker" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="focus-ring">Form design</summary>
    {error ? <p className="status-note" data-tone="error" role="alert">{error} {!library ? <button className="quiet-button" type="button" onClick={() => void submit(refresh, 'Theme library loaded.')}>Retry</button> : null}</p> : null}
    {message ? <p className="status-note" role="status">{message}</p> : null}
    {open && library && defaults ? <>
      <fieldset className="plain-fieldset" disabled={disabled || busy}>
        <legend className="sr-only">Theme selection</legend>
        <label className="inspector-field">Form theme<select className="text-input" value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">Workspace branding</option>
          {library.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
        </select></label>
        <div className="builder-actions">
          <button className="primary-button focus-ring" type="button" disabled={selected === (themeId ?? '')} onClick={() => void submit(async () => {
            await onApply(selected || undefined)
            await refresh()
          }, 'Theme applied to draft.')}>Apply theme</button>
        </div>
        <label className="inspector-field">Theme library<select className="text-input" value={editing ?? ''} onChange={event => setEditing(event.target.value || undefined)}>
          <option value="">Choose a theme to edit</option>
          <option value="new">Create a theme</option>
          {library.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
        </select></label>
      </fieldset>
      {appearance && editing && (current || editing === 'new') ? <ThemeEditor key={current ? `${current.id}:${current.version}` : 'new'} current={current} initial={designOnly(appearance)} disabled={disabled || busy}
        onSave={input => void submit(async () => {
          const record = await themeApi.save(input, current)
          setEditing(record.id)
          await Promise.all([refresh(), onLibraryChange()])
        }, 'Theme saved.')}
        onDuplicate={name => void submit(async () => {
          const record = await themeApi.duplicate(current!.id, name)
          setEditing(record.id)
          await refresh()
        }, 'Theme duplicated.')}
        onRemove={() => void submit(async () => {
          await themeApi.remove(current!.id)
          setEditing(undefined)
          if (selected === current!.id) setSelected(themeId ?? '')
          await refresh()
        }, 'Theme deleted.')} /> : null}
    </> : open && !error ? <p role="status">Loading theme library…</p> : null}
  </details>
}
