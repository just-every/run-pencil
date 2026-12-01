import type { SubmissionBulkInput, SubmissionDetail, SubmissionOptions, SubmissionRead, SubmissionStatus } from '../model'
import { ApiError } from '../../../app/api'
import type { FinishWork, ScheduleWork, SubmissionWork } from '../work-model'
async function call<T>(path: string, body?: unknown): Promise<T> {
 const response = await fetch(path, { credentials: 'same-origin', ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
 const value = await response.json() as T & { error?: string; message?: string }
 if (!response.ok) throw new ApiError(value.error ?? 'REQUEST_FAILED', value.message ?? 'Submission handling could not complete. Refresh and try again.', response.status)
 return value
}
const base = (id: string) => `/api/app/flows/${encodeURIComponent(id)}/submissions`
const workPath = (id: string, responseId: string) => base(id) + '/' + encodeURIComponent(responseId) + '/work'
export const submissionsApi = {
 options: (id: string) => call<SubmissionOptions>(base(id)+'/options'),
 read: (id: string, responseIds: string[]) => call<SubmissionRead>(base(id)+'/read', { responseIds }),
 detail: (id: string, responseId: string, offset = 0) => call<SubmissionDetail>(base(id)+'/'+encodeURIComponent(responseId)+'?notesOffset='+offset),
 update: (id: string, input: SubmissionBulkInput) => call<SubmissionRead>(base(id)+'/bulk', input),
 createStatus: (id: string, name: string) => call<{status: SubmissionStatus}>(base(id)+'/statuses', { name }),
 work: (id: string, responseId: string) => call<{ work: SubmissionWork | null }>(workPath(id, responseId)),
 scheduleWork: (id: string, responseId: string, input: ScheduleWork) => call<{ work: SubmissionWork }>(workPath(id, responseId), input),
 finishWork: (id: string, responseId: string, workId: string, input: FinishWork) =>
   call<{ work: SubmissionWork }>(workPath(id, responseId) + '/' + encodeURIComponent(workId), input),
}
