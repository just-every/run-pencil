import type { FormTheme, ThemeDesign, ThemeEntry } from '../../shared/formTheme'
import type { ThemeUpload } from './theme-assets'

const root = '/api/app/brand/themes'
async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(root + path, {
    method, credentials: 'same-origin',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const failure = await response.json() as { message?: string }
    throw new Error(failure.message ?? 'The theme request failed.')
  }
  return response.status === 204 ? undefined as T : response.json()
}

export const themeApi = {
  list: () => request<ThemeEntry[]>(''),
  get: (id: string) => request<FormTheme>(`/${id}`),
  save: (input: { name: string; design: ThemeDesign; image?: ThemeUpload | null; font?: ThemeUpload | null }, editing?: ThemeEntry) =>
    editing ? request<{ id: string }>(`/${editing.id}`, 'PUT', { ...input, version: editing.version }) : request<{ id: string }>('', 'POST', input),
  duplicate: (id: string, name: string) => request<{ id: string }>(`/${id}/duplicate`, 'POST', { name }),
  remove: (id: string) => request<void>(`/${id}`, 'DELETE'),
}
