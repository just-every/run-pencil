/** Published wording whose own https addresses can be followed. An address that an answer or a link brought into the text stays plain. */
export function LinkedText({ text, recall }: { text: string; recall: (text: string) => string }) {
  return <>{text.split(/(https:\/\/[^\s{}]+(?!\S*\{))/).map((part, index) => {
    if (index % 2 === 0) return recall(part)
    const address = part.replace(/[.,;:!?)\]'"’”]+$/, '')
    return URL.canParse(address) ? <span key={index}><a href={address} target="_blank" rel="noopener noreferrer">{address}</a>{part.slice(address.length)}</span> : part
  })}</>
}
