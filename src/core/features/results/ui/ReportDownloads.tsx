import { useState } from 'react'
import { reportFormats, type ReportFormat } from '../../reporting/reportFormat'
import type { SavedViewDefinition } from '../../reporting'

const labels = { pdf: 'PDF', pptx: 'PowerPoint', xlsx: 'Excel' } satisfies Record<ReportFormat, string>
type DownloadSource = { viewId: string } | { flowId: string; definition: SavedViewDefinition; allRevisions: boolean }

export function ReportDownloads({ source, label, disabled }: { source: DownloadSource; label: string; disabled?: boolean }) {
  const [busy, setBusy] = useState<ReportFormat>()
  const [error, setError] = useState('')
  async function download(format: ReportFormat) {
    setBusy(format)
    setError('')
    try {
      const query = `?format=${format}`
      const response = 'viewId' in source
        ? await fetch(`/api/app/saved-views/${source.viewId}/download${query}`)
        : await fetch(`/api/app/flows/${source.flowId}/report-download${query}${source.allRevisions ? '&allRevisions=true' : ''}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(source.definition),
        })
      const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
      if (!response.ok || !filename) {
        const problem = await response.json().catch(() => null) as { message?: string } | null
        throw new Error(problem?.message ?? 'The report could not be downloaded. Try again.')
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The report could not be downloaded. Try again.')
    } finally {
      setBusy(undefined)
    }
  }
  return <div className="report-downloads" role="group" aria-label={label}>
    <p>{label}</p>
    <div className="builder-actions">{reportFormats.map(format =>
      <button key={format} className="secondary-button focus-ring" type="button" disabled={disabled || !!busy} onClick={() => void download(format)}>
        Download {labels[format]}
      </button>)}</div>
    {busy ? <p role="status">Preparing {labels[busy]}…</p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>
}
