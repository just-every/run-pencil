import { z } from 'zod'
import { approvalStepParams } from '../features/submissions/approvalModel'

const capability = z.string().regex(/^[a-f0-9]{64}$/)
export function invalidCapabilityPath(path: string): boolean {
  if (path.startsWith('/approval/')) {
    const [responseId, stepId, ...rest] = path.slice('/approval/'.length).split('/')
    if (rest.length || !responseId || !stepId) return true
    try { return !approvalStepParams.safeParse({ responseId: decodeURIComponent(responseId), stepId: decodeURIComponent(stepId) }).success }
    catch { return true }
  }
  const prefix = ['/i/', '/optout/', '/reports/'].find(value => path.startsWith(value))
  if (!prefix) return false
  try { return !capability.safeParse(decodeURIComponent(path.slice(prefix.length))).success }
  catch { return true }
}
