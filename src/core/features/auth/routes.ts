import type { Hono } from 'hono'
import { AuthError, createAuthHandler, securityHeaders } from '../../../base/operator-auth/index.mjs'
import { z } from 'zod'
import { nativeAuthConfiguration } from './native-config'
// @ts-expect-error The pinned rer owner-sign-in adapter is server-only JavaScript.
import { ownerSignInResponse } from './owner-signin.server.mjs'
// @ts-expect-error Base's owner key (rer 0.2.217), server-only JavaScript.
import { createOwnerKeyHandler, ownerSigninRequest, OWNER_KEY_PATH, OWNER_KEY_SIGNIN_PATH } from './owner-key.server.mjs'
// @ts-expect-error Maintained Base bounded duplicate-aware parser.
import { readInput, readParameters } from '../../../base/operator-auth/input.mjs'
import type { WorkerEnvironment } from '../../app/environment'
import type { RuntimeConfiguration } from '../../platform/config/runtime'
import type { PencilServices } from '../../app/services'
import type { RequestServices, RequestConfiguration } from '../../app/request-context'

const postSchemas: Record<string, z.ZodType> = {
  '/auth/magic-link': z.object({ email: z.string().trim().email(), returnTo: z.string().max(2048).optional() }).strict(),
  '/auth/bootstrap': z.object({ token: z.string().min(1).max(1024), displayName: z.string().min(1).max(100), returnTo: z.string().max(2048).optional() }).strict(),
  '/auth/confirm': z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict(),
  '/auth/owner-signin': z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict(),
  '/auth/signout': z.object({}).strict(),
  '/auth/setup-complete': z.object({}).strict(),
}
const invalid = () => Response.json({ error: 'VALIDATION_ERROR', message: 'Invalid request body.' }, { status: 400, headers: securityHeaders() })
// /auth/setup-complete: `rer setup` closes first setup once the owner exists when rer-setup.json declares dependencies;
// Base answers it only to the local CLI's proof on loopback.
const exposed = new Set(['/auth/bootstrap', '/auth/magic-link', '/auth/confirm', '/auth/owner-signin', '/auth/session', '/auth/signout', '/auth/setup-complete'])
export function registerAuthRoutes(app: Hono<WorkerEnvironment>, services: PencilServices | RequestServices, runtime: RuntimeConfiguration | RequestConfiguration) {
  const getServices = typeof services === 'function' ? services : () => services
  const getRuntime = typeof runtime === 'function' ? runtime : () => runtime
  app.all('/auth/*', async context => {
    // The owner key (Base): the signed-in owner makes it at /auth/owner-key and signs in with it at /auth/owner-key/signin,
    // with mail off and no rer signin link, through the same owner grant /auth/owner-signin consumes.
    if (context.req.path === OWNER_KEY_PATH || context.req.path === OWNER_KEY_SIGNIN_PATH) {
      const db = context.get('platform').databaseBinding, config = nativeAuthConfiguration(getRuntime(context)), native = getServices(context).auth.native
      const handler = createOwnerKeyHandler({ db, config: { origin: config.origin, local: config.local, branding: { ...native.presentation } },
        async owner(request: Request) { const session = await native.getSession(request); return session?.operator.role === 'owner' && session.operator.status === 'active' ? session.operator.id : null },
        signIn: (request: Request, token: string) => ownerSignInResponse(ownerSigninRequest(request, token), db, config) })
      try { return (await handler(context.req.raw)) ?? context.notFound() }
      catch (error) {
        if (error instanceof AuthError) return Response.json({ error: error.code }, { status: error.status, headers: securityHeaders() })
        throw error
      }
    }
    if (!exposed.has(context.req.path)) return new Response('Not found', { status: 404, headers: securityHeaders() })
    let request = context.req.raw
    try {
      // The hosted demo forwards the sign-out POST as received. Its empty
      // body can arrive as a stream at the application Worker.
      if (context.req.path === '/auth/signout' && request.method === 'POST'
        && !request.headers.has('content-type')) {
        const body = request.body?.getReader()
        const first = await body?.read()
        if (first && !first.done) {
          void body?.cancel().catch(() => {})
          throw new AuthError('unsupported_media_type', 415)
        }
        const headers = new Headers(request.headers)
        headers.delete('content-length')
        headers.set('content-type', 'application/json')
        request = new Request(request.url, { method: 'POST', headers, body: '{}' })
      }
      const query = readParameters(new URL(request.url).searchParams)
      if (request.method === 'POST') {
        if ('token' in query) return invalid()
        const schema = postSchemas[context.req.path]
        if (schema && !schema.safeParse(await readInput(request.clone())).success) return invalid()
      }
    } catch (error) {
      if (error instanceof AuthError && error.status !== 400) return Response.json({ error: error.code }, { status: error.status, headers: securityHeaders() })
      return invalid()
    }
    if (context.req.path === '/auth/owner-signin') return ownerSignInResponse(request, context.get('platform').databaseBinding, nativeAuthConfiguration(getRuntime(context)))
    const response = await createAuthHandler(getServices(context).auth.native)(request)
    if (response?.status === 400 && response.headers.get('content-type')?.includes('application/json')) return invalid()
    if (response && context.req.path === '/auth/magic-link') {
      // Base revokes failed deliveries before reporting mail_unavailable. Exposing
      // that address-dependent failure would identify admitted operators. This
      // acknowledges the request only; sender diagnostics remain private.
      const failedDelivery = response.status === 503
        && z.object({ error: z.literal('mail_unavailable') }).safeParse(await response.clone().json()).success
      if (response.status === 202 || failedDelivery) {
        return Response.json({ status: 'accepted', delivery: 'email' }, { status: 202, headers: securityHeaders() })
      }
    }
    return response ?? context.notFound()
  })
}
