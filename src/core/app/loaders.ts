import { decodePublicSlug } from './public-slug'
import { createServerFn } from '@tanstack/react-start'
import { notFound, redirect } from '@tanstack/react-router'
import { z } from 'zod'

export const loadPublicConfig = createServerFn({ method: 'GET' }).handler(async () => {
  const { mountServerExtensions } = await import('./mountExtensions.server')
  const { requestServices } = await import('../platform/request.server')
  const { publicBrandConfig, withFormBrand } = await import('../features/brand/brand')
  const { services, request, platform } = await requestServices()
  const publicPath = /^\/(?:f|embed)\/([^/]+)$/.exec(new URL(request.url).pathname)
  const slug = publicPath ? decodePublicSlug(publicPath[1]) : undefined
  if (publicPath && !slug) throw notFound()
  const source = slug ? await services.flows.getPublicBrandSource(slug) : undefined
  const brandWorkspace = source?.workspaceId
  const workspaceBrand = await services.brand.get(brandWorkspace)
  // The landing page at / shows the chosen landing form, so it takes that form's own brand too.
  const formBrand = slug ? source?.brand : new URL(request.url).pathname === '/' && workspaceBrand.publicFlowSlug ? (await services.flows.getPublicBrandSource(workspaceBrand.publicFlowSlug))?.brand : undefined
  const config = withFormBrand(publicBrandConfig(workspaceBrand, mountServerExtensions().publicSeedConfig), formBrand)
  // Analysis sends only selected written answers, and only while the provider is on (analysis/evidence.ts).
  config.answersMayReachAi = platform.ai.state === 'on'
  const { mailReachesRespondents } = await import('../platform/mail')
  config.resumeReminders = services.resumeReminders.available
  config.resumeByEmail = mailReachesRespondents(platform.configuration.mail)
  if (new URL(request.url).pathname.startsWith('/embed/')) {
    let host: string | undefined
    try { host = new URL(request.headers.get('Referer') ?? '').origin } catch { /* no parent protocol */ }
    const workspaceId = brandWorkspace
    if (workspaceId && host && (await services.workspace.getSettings(workspaceId)).embedAllowedOrigins.includes(host)) config.embedHostOrigin = host
  }
  return config
})

export const loadPublicFlow = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ slug: z.string().min(1).max(120), identityLink:z.string().max(40000).optional(), collectorKey:z.string().regex(/^[a-f0-9]{32}$/).optional(), source:z.enum(['direct','embed']).default('direct') }))
  .handler(async ({ data }) => {
    const { requestServices } = await import('../platform/request.server')
    const { services, platform } = await requestServices()
    let flow: Awaited<ReturnType<typeof services.flows.getPublicFlow>> | undefined
    try {
      flow=await services.flows.getPublicFlow(data.slug,undefined,data.identityLink,platform.configuration.sessionSecret)
      const link=await services.collectors.requireOpen(flow.flow.id,data.source,data.collectorKey)
      if(link.responseLimit!==null)await services.responses.requireFree({id:flow.flow.id,title:flow.flow.title,slug:flow.flow.slug},link.id)
      return { state: 'open' as const, flow, collectorKey:data.collectorKey }
    } catch (error) {
      const {IdentityLinkError}=await import('../features/flows/identity-link')
      if(error instanceof IdentityLinkError)return {state:'closed' as const,flow:{title:'Identifying link unavailable',slug:data.slug,message:error.message}}
      const {AccessRequiredError}=await import('../features/restricted-access/service')
      if(error instanceof AccessRequiredError)return {state:'restricted' as const,restriction:error.requirement,collectorKey:data.collectorKey}
      const { FlowClosedError, PencilError } = await import('../shared/errors')
      if (error instanceof PencilError && error.code === 'NOT_FOUND') throw notFound()
      if(error instanceof PencilError && error.code==='COLLECTOR_CLOSED' && flow)return {state:'closed' as const,flow:{title:flow.flow.title,slug:flow.flow.slug,collectionClosed:true}}
      if (error instanceof FlowClosedError) {
        return { state: 'closed' as const, flow: error.flow }
      }
      throw error
    }
  })

export const requireOperator = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ requestServices }] = await Promise.all([
    import('../platform/request.server'), import('../features/auth'),
  ])
  const { services, platform, request } = await requestServices()
  const session = await services.auth.getSession(request)
  if (!session) throw redirect({ to: '/signin' })
  const { unfinishedOwnerSetup } = await import('../features/workspace/setup')
  if (await unfinishedOwnerSetup(services, request)) throw redirect({ to: '/setup' })
  return { ...session, editorEnabled: Boolean(platform.management.editor.managementOrigin || platform.management.editor.installationId) }
})

export const loadSignIn = createServerFn({ method: 'GET' }).inputValidator((value: { confirming: boolean }) => value).handler(async ({ data: { confirming } }) => {
  const { requestServices } = await import('../platform/request.server')
  const { services, platform, request } = await requestServices()
  const { mountServerExtensions } = await import('./mountExtensions.server')
  if (await services.auth.needsBootstrap()) throw redirect({ to: '/setup' })
  const session = await services.auth.getSession(request)
  // Who asked for a confirmation link is signed in already and reads here where it went.
  if (session && !confirming) {
    const { unfinishedOwnerSetup } = await import('../features/workspace/setup')
    throw redirect({ to: await unfinishedOwnerSetup(services, request) ? '/setup' : '/app' })
  }
  // Never read an operator's email here: the form is prefilled only from a link's login_hint (routes/signin.tsx).
  return { config: mountServerExtensions().publicSeedConfig, local: platform.configuration.isLocalDevelopment, signedIn: !!session }
})

export const loadSetup = createServerFn({ method: 'GET' }).handler(async () => {
  const { requestServices } = await import('../platform/request.server')
  const { mountServerExtensions } = await import('./mountExtensions.server')
  const { services, platform, request } = await requestServices()
  const productName = mountServerExtensions().publicSeedConfig.productName
  if (await services.auth.needsBootstrap()) return { bootstrap: true, local: platform.configuration.isLocalDevelopment, productName }
  const session = await services.auth.getSession(request)
  if (!session) throw redirect({ to: '/signin' })
  const native = await services.auth.native.getSession(request)
  if (!native || native.operator.role !== 'owner') throw redirect({ to: '/app' })
  const state = await services.workspace.setupState(session.workspaceId)
  if (state.complete) throw redirect({ to: '/app' })
  return { bootstrap: false, local: platform.configuration.isLocalDevelopment, name: state.name, timeZone: state.timeZone, productName }
})

export const loadPrivateDashboard = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ requestServices }] = await Promise.all([
    import('../platform/request.server'), import('../features/auth'),
  ])
  const { services, request } = await requestServices()
  const session = await services.auth.getSession(request)
  if (!session) throw redirect({ to: '/signin' })
  const { unfinishedOwnerSetup } = await import('../features/workspace/setup')
  if (await unfinishedOwnerSetup(services, request)) throw redirect({ to: '/setup' })
  const [flows, workspace] = await Promise.all([services.flows.listDashboard(session.workspaceId), services.workspace.getSettings(session.workspaceId)])
  const hasFlows = flows.length > 0 || (await services.flows.listDashboard(session.workspaceId, 'archived')).length > 0
  return { flows, workspace, hasFlows }
})

export const loadInvitation = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }))
  .handler(async ({ data }) => {
    const { requestServices } = await import('../platform/request.server')
    const { services } = await requestServices()
    try {
      const context = await services.responses.invitationFlow(data.token)
      return { state: 'open' as const, flow: context.publicFlow }
    } catch (error) {
      const {AccessRequiredError}=await import('../features/restricted-access/service')
      if(error instanceof AccessRequiredError)return {state:'restricted' as const,restriction:error.requirement}
      const { FlowClosedError, PencilError } = await import('../shared/errors')
      if (error instanceof PencilError && error.code === 'NOT_FOUND') throw notFound()
      if (error instanceof FlowClosedError) return { state: 'closed' as const, flow: error.flow }
      const {CollectorClosedError}=await import('../features/collectors')
      if(error instanceof CollectorClosedError && error.flow)return {state:'closed' as const,flow:error.flow}
      throw error
    }
  })

/** Metadata is selected only from the published revision, independent of answer-bearing transports. */
export const loadDocumentPreview = createServerFn({ method: 'GET' })
  .inputValidator(z.object({path:z.string().max(2048),search:z.string().max(8192)}))
  .handler(async ({data}) => {
    const { requestServices } = await import('../platform/request.server')
    const { services, request } = await requestServices()
    const match = /^\/(?:f|embed)\/([^/]+)$/.exec(data.path)
    const slug = match ? decodePublicSlug(match[1]) : data.path === '/' ? (await services.brand.get()).publicFlowSlug : undefined
    return slug ? await services.previews.document(slug,data.path,data.search,new URL(request.url).origin) : undefined
  })
