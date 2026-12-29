/** Shared headings describe the source of an insertion, never a respondent.
 * Don't expand nested prompts or choose one name for a renamed source. */
export function sharedWording(questions: readonly { id: string; prompt: string }[]) {
  const names = new Map<string, string>()
  for (const { id, prompt } of questions) {
    const name = prompt.replace(/\s+/g, ' ').trim()
    names.set(id, names.has(id) && names.get(id) !== name ? '' : name)
  }
  return (text: string) => text.replace(/\{\{([^{}]*)\}\}/g, (token, reference: string) => {
    const id = reference.trim()
    if (id.startsWith('variable:')) return '[calculated value]'
    if (id.startsWith('hidden:')) return '[hidden field]'
    const name = names.get(id)
    if (name === undefined) return token
    return name && !name.includes('{{') && name.length <= token.length ? `[${name}]` : '[earlier answer]'
  })
}
