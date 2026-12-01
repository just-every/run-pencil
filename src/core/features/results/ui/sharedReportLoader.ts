import { createServerFn } from '@tanstack/react-start'
import { notFound, redirect } from '@tanstack/react-router'
import { z } from 'zod'

export const loadSharedReport = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }))
  .handler(async ({ data }) => {
    const { requestServices } = await import('../../../platform/request.server')
    const { readSharedReport } = await import('../../reporting/server')
    const { NotFoundError } = await import('../../../shared/errors')
    const { platform } = await requestServices()
    try { return await readSharedReport(platform.databaseBinding, data.token) }
    catch (error) { if (error instanceof NotFoundError) throw notFound(); throw error }
  })

export const loadSavedReport = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ viewId: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/) }))
  .handler(async ({ data }) => {
    const { requestServices } = await import('../../../platform/request.server')
    const { savedViewDetail } = await import('../../reporting/server')
    const { NotFoundError } = await import('../../../shared/errors')
    const { services, platform, request } = await requestServices()
    const session = await services.auth.getSession(request)
    if (!session) throw redirect({ to: '/signin' })
    try {
      const { view, report } = await savedViewDetail(platform.databaseBinding, session.workspaceId, data.viewId)
      return { flowId: view.flowId, report }
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound()
      throw error
    }
  })
