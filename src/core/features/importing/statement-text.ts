/** Imported descriptions are source text. Keep punctuation and links literal until an operator edits the draft. */
export function importedStatementText(text: string) {
  return text.replace(/[!"#$%&'()*+,./:;<=>?@[\]\\^`_{|}~\-]/g, '\\$&')
}
