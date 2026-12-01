import { themeFonts, themePlacements, themeScreens, type ThemeDesign } from '../../../shared/formTheme'

const colors = { question: 'Question colour', answer: 'Answer colour', button: 'Button colour', buttonText: 'Button text colour', background: 'Background colour' } as const
const placements = { above: 'Above the form', left: 'Left of the form', right: 'Right of the form', backdrop: 'Backdrop' }
const screens = { welcome: 'Welcome', question: 'Question', completion: 'Completion' }
const dimensions = [['brightness', 'Image brightness', -100], ['focalX', 'Horizontal focal point', 0], ['focalY', 'Vertical focal point', 0]] as const

export function ThemeFields({ design, onChange }: { design: ThemeDesign; onChange: (value: ThemeDesign) => void }) {
  const set = <K extends keyof ThemeDesign>(key: K, value: ThemeDesign[K]) => onChange({ ...design, [key]: value })
  return <>
    <div className="theme-fields">
      {(['questionFont', 'answerFont'] as const).map((field, index) => <label key={field} className="inspector-field">
        {index === 0 ? 'Question font' : 'Answer and button font'}
        <select className="text-input" value={design[field]} onChange={event => set(field, event.target.value as ThemeDesign[typeof field])}>
          {Object.entries(themeFonts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>)}
      {(Object.keys(colors) as (keyof typeof colors)[]).map(field => <label className="inspector-field" key={field}>{colors[field]}
        <input type="color" value={design[field]} onChange={event => set(field, event.target.value)} />
      </label>)}
      <label className="inspector-field">Corners<select className="text-input" value={design.corners} onChange={event => set('corners', event.target.value as ThemeDesign['corners'])}>
        <option value="square">Square</option><option value="soft">Soft</option><option value="round">Round</option>
      </select></label>
      {dimensions.map(([field, label, min]) => <label className="inspector-field" key={field}>{label}
        <input className="text-input" type="number" min={min} max={100} required value={Number.isFinite(design[field]) ? design[field] : ''} onChange={event => set(field, event.target.valueAsNumber)} />
      </label>)}
    </div>
    <fieldset className="plain-fieldset">
      <legend>Image placement by screen</legend>
      <div className="theme-fields">
        {themeScreens.flatMap(screen => (['desktop', 'phone'] as const).map(device => <label className="inspector-field" key={screen + device}>{screens[screen]} layout on {device}
          <select className="text-input" value={design.layouts[screen][device]} onChange={event => set('layouts', {
            ...design.layouts, [screen]: { ...design.layouts[screen], [device]: event.target.value },
          })}>
            {themePlacements.map(value => <option key={value} value={value}>{placements[value]}</option>)}
          </select>
        </label>))}
      </div>
    </fieldset>
  </>
}
