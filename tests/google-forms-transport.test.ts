import { createServer } from 'node:http'
import { once } from 'node:events'
import { request } from '@playwright/test'
import { expect, test } from 'vitest'
import { moveGoogleForms } from '../scripts/google-forms-move-in.mjs'

test('an interrupted request identifies the operation without disclosing request headers to the calling agent', async () => {
  const server = createServer(req => req.socket.destroy())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a local TCP listener')
  const origin = `http://127.0.0.1:${address.port}`
  const marker = 'private-header-observation'
  const client = await request.newContext({ baseURL: origin, extraHTTPHeaders: { 'X-Test-Note': marker } })
  try {
    const message = await moveGoogleForms(client, { origin, csv: 'Timestamp', report() {} })
      .then(() => '', (error: Error) => error.message)
    expect(message.includes(marker)).toBe(false)
    expect(message).toContain('POST /api/app/imports/review')
  } finally {
    await client.dispose()
    server.close()
  }
})
