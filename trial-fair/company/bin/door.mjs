const DOOR = 'http://127.0.0.1:' + (process.env.DOOR ?? 8700)
export async function door(job, input = {}) {
  const r = await fetch(`${DOOR}/${job}`, { method: 'POST', body: JSON.stringify(input) }), out = await r.json()
  if (out?.rigError) throw Error(out.rigError)
  return out
}
