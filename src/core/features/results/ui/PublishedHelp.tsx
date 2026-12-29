/** Show the wording as question context, separate from the respondent's answer. */
export function PublishedHelp({ text }: { text: string | null }) {
  if (!text) return null
  return <span className="published-help"><span>Published help</span>{text}</span>
}
