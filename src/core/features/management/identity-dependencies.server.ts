import { createDependencies } from '../../../base/dependencies/index.mjs'
import { createIdpOwnerClaimHandler } from '../../../base/owner-claim/index.mjs'
import type { OperatorAuth } from '../../../base/operator-auth/index.mjs'
import { mountServerExtensions } from '../../app/mountExtensions.server'
import type { PencilPlatform } from '../../platform/runtime'
import { nativeAuthConfiguration, ownerClaimDatabase } from '../auth'

export function isIdentityDependencyPath(path: string) {
  return path === '/.well-known/rer-dependencies' || path === '/.well-known/rer-link' || path.startsWith('/.well-known/rer-link/')
}

function idpOwnerClaim(platform: PencilPlatform, request: Request) {
  const { configuration, databaseBinding } = platform
  return createIdpOwnerClaimHandler({
    db: ownerClaimDatabase(databaseBinding),
    authConfig: nativeAuthConfiguration(configuration),
    clientIp: () => configuration.isLocalDevelopment ? 'loopback' : request.headers.get('CF-Connecting-IP') ?? '',
  })
}

export async function claimLinkedOwner(request: Request, platform: PencilPlatform) {
  if (!platform.configuration.identity) return null
  return idpOwnerClaim(platform, request)(request)
}

export async function identityDependencyResponse(request: Request, platform: PencilPlatform, auth: OperatorAuth) {
  const { configuration, databaseBinding } = platform
  const identity = configuration.identity
  if (!identity) return null
  const origin = configuration.appOrigin
  return createDependencies({
    db: databaseBinding,
    INSTALLATION_KEY: identity.installationKey,
    INSTALLATION_KEY_PREVIOUS: identity.previousInstallationKey,
    origin,
    name: mountServerExtensions().publicSeedConfig.productName,
    provider: identity.provider,
    local: configuration.isLocalDevelopment,
    auth,
    claimOwner: token => idpOwnerClaim(platform, request)(new Request(origin + '/auth/owner-claim', {
      method: 'POST',
      headers: { Origin: origin, Host: new URL(origin).host, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })),
  }).handle(request)
}
