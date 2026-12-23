import { businessOpenSession } from '@runeditrun/rer/internal/cli/hosted-business-open.mjs'

/** The cookies of an owner who just pressed Open in the invented Business. The installation claim and first setup sign
 * the same owner in, but show only that somebody holds the deployment, so those sessions cannot say yes.
 * `fetch` reaches the tested Worker, which reads X-Test-Navigate as a browser's own form post. */
export function openFromBusiness({ database, origin, fetch, signer, ownerId }) {
  return businessOpenSession({
    origin, preparation: async () => ({ database }),
    navigate: (path, { headers, body }) => fetch(`${origin}/${path}`, { method: 'POST', redirect: 'manual', body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Test-Navigate': '1', ...headers } }),
  }, { signer, ownerId })
}

/** For the Worker under test: fetch() may not set Sec-Fetch headers, which only a browser sends. */
export const navigated = `request => {
  if (!request.headers.has('X-Test-Navigate')) return request;
  const headers = new Headers(request.headers);
  headers.delete('X-Test-Navigate');
  headers.set('Sec-Fetch-Mode', 'navigate');
  headers.set('Sec-Fetch-Dest', 'document');
  return new Request(request, { headers });
}`
