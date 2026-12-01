// Test harness only: a loopback edge that reads exported documents with published, independent
// readers in Node, so the Worker test checks Pencil's writers against code they share nothing with.
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import readXlsxFile from 'read-excel-file/node'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import type * as SavReaderModule from 'sav-reader'
import type { TestProject } from 'vitest/node'

// sav-reader publishes only a CommonJS entry.
const { SavBufferReader } = createRequire(import.meta.url)('sav-reader') as typeof SavReaderModule
const body = (request: IncomingMessage) => new Promise<Buffer>(resolve => { const chunks: Buffer[] = []; request.on('data', chunk => chunks.push(chunk)); request.on('end', () => resolve(Buffer.concat(chunks))) })

async function readXlsx(bytes: Buffer) {
  return { sheets: (await readXlsxFile(bytes)).map(sheet => ({ name: sheet.sheet, rows: sheet.data })) }
}

async function readSav(bytes: Buffer) {
  const reader = new SavBufferReader(bytes)
  await reader.open()
  const rows = await reader.readAllRows(true)
  return { header: { n_cases: reader.meta.header.n_cases, encoding: reader.meta.header.encoding }, variables: reader.meta.sysvars.map(variable => ({ name: variable.name, label: variable.label, type: variable.type })), valueLabels: reader.meta.valueLabels.map(set => ({ appliesTo: set.appliesToNames, entries: set.entries })), rows }
}

async function readPdf(bytes: Buffer) {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const resolve = createRequire(import.meta.url).resolve
  GlobalWorkerOptions.workerSrc = resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
  const standardFontDataUrl = join(dirname(resolve('pdfjs-dist/package.json')), 'standard_fonts') + sep
  const pdf = await getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, standardFontDataUrl }).promise
  try {
    const pages = []
    const textItems = []
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const content = await page.getTextContent()
      const items = content.items.flatMap(item => 'str' in item && item.str.trim() ? [{ text: item.str.trim(), width: item.width }] : [])
      pages.push(items.map(item => item.text).join(' '))
      textItems.push(...items)
    }
    return { pages, textItems, formFields: Object.keys(await pdf.getFieldObjects() ?? {}) }
  } finally {
    await pdf.destroy()
  }
}

export default async function setup(project: TestProject) {
  const server = createServer(async (request, response) => {
    try {
      const bytes = await body(request)
      const result = request.url === '/xlsx' ? await readXlsx(bytes) : request.url === '/sav' ? await readSav(bytes) : request.url === '/pdf' ? await readPdf(bytes) : undefined
      response.writeHead(result ? 200 : 404, { 'content-type': 'application/json' }); response.end(JSON.stringify(result ?? { error: 'unknown reader' }))
    } catch (error) { response.writeHead(422, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) })) }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  project.provide('exportReaderOrigin', `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  return () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) })
}

declare module 'vitest' {
  export interface ProvidedContext { exportReaderOrigin: string }
}
