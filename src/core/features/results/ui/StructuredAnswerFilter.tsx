import type { QuestionReport } from '../../../app/api'

type FilterQuestion = Pick<QuestionReport, 'id' | 'prompt' | 'questionType' | 'choices'>

function byId<T extends { id: string }>(items: T[]) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const group = groups.get(item.id)
    if (group) group.push(item)
    else groups.set(item.id, [item])
  }
  return [...groups.values()]
}

// The ledger filters on stable IDs. In a mixed selection, one choice can
// match several published labels, including ones the current form retired.
export function answerFilterQuestions(questions: FilterQuestion[]): FilterQuestion[] {
  return byId(questions).map(versions => {
    const [latest] = versions
    if (versions.length === 1) return latest
    const choices = byId(versions.flatMap(version => version.choices))
    return {
      id: latest.id, questionType: latest.questionType,
      prompt: [...new Set(versions.map(version => version.prompt))].join(' / '),
      choices: latest.choices.length ? choices.map(options => ({
        id: options[0].id, label: [...new Set(options.map(option => option.label))].join(' / '),
      })) : [],
    }
  })
}

export function StructuredAnswerFilter({ question, value, onChange }: { question: FilterQuestion; value?: string; onChange: (value: string | undefined) => void }) {
  const type = question.questionType
  const boolean = type === 'yes_no' || type === 'consent' || type === 'thumbs_rating'
  return <label className="inspector-field">Answer contains / equals
    {boolean || question.choices.length ? <select className="text-input" value={value ?? ''} onChange={event => onChange(event.target.value || undefined)}>
      <option value="">Any value</option>
      {value && !boolean && !question.choices.some(choice => choice.id === value) ? <option disabled value={value}>Unavailable in this revision</option> : null}
      {boolean ? <><option value="true">{type === 'consent' ? 'Accepted' : type === 'thumbs_rating' ? 'Thumbs up' : 'Yes'}</option><option value="false">{type === 'consent' ? 'Declined' : type === 'thumbs_rating' ? 'Thumbs down' : 'No'}</option></> : question.choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
    </select> : <input className="text-input" type={type === 'date' ? 'date' : ['number', 'nps', 'rating', 'csat', 'ces', 'emoji_rating'].includes(type ?? '') ? 'number' : 'text'} step={type === 'number' ? 'any' : undefined} value={value ?? ''} onChange={event => onChange(event.target.value || undefined)} />}
  </label>
}
