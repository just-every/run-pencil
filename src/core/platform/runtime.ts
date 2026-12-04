import seed from '../../../seed.json'
import { createDatabase, type PencilDatabase } from './db/repository'
import { createD1BatchExecutor, type D1BatchExecutor } from './db/batch'
import { readRuntimeConfiguration, type RuntimeConfiguration } from './config/runtime'
import type { WorkerBindings } from '../app/environment'
import { readManagementConfiguration, type ManagementConfiguration } from './management'
import { deploymentHealth } from './deployment-health'
import { readAiProvider, type AiProvider } from './ai/provider'

type MailProofDeployment = Pick<WorkerBindings,
  'RER_DEPLOY_FINGERPRINT' | 'RER_DEPLOY_VERSION' | 'RER_VERSION' | 'RER_DEMO' | 'MAIL_PROVIDER' | 'MAIL_RELAY_URL'>

export type PencilPlatform = {
  readonly database: PencilDatabase
  readonly formAssets: R2Bucket
  readonly databaseBinding: D1Database
  readonly databaseBatch: D1BatchExecutor
  readonly configuration: RuntimeConfiguration
  readonly management: ManagementConfiguration
  /** Which source, release and Worker version answer /health. */
  readonly deployment: ReturnType<typeof deploymentHealth>
  readonly mailProofDeployment: MailProofDeployment
  fetchAsset(request: Request): Promise<Response>
  /** ai.provider.v1 for analysis: off until configured (WS-003); a local runtime uses the dev client server.dev.ts supplies. */
  readonly ai: AiProvider
}

export function createPencilPlatform(requestUrl: string, environment: WorkerBindings): PencilPlatform {
  const configuration = readRuntimeConfiguration(requestUrl, environment)
  const deployment = deploymentHealth(environment)
  const { fingerprint, versionId } = deployment.deployment
  return {
    database: createDatabase(environment.DB),
    databaseBinding: environment.DB,
    formAssets: environment.FORM_ASSETS,
    databaseBatch: createD1BatchExecutor(environment.DB),
    configuration,
    management: readManagementConfiguration(environment),
    deployment,
    mailProofDeployment: {
      RER_DEPLOY_FINGERPRINT: fingerprint ?? undefined,
      RER_DEPLOY_VERSION: environment.RER_RELEASE_DIGEST === undefined ? environment.RER_DEPLOY_VERSION : seed.version,
      RER_VERSION: versionId ? { id: versionId } : undefined,
      RER_DEMO: environment.RER_DEMO,
      MAIL_PROVIDER: environment.MAIL_PROVIDER,
      MAIL_RELAY_URL: environment.MAIL_RELAY_URL,
    },
    fetchAsset: (request) => environment.ASSETS.fetch(request),
    ai: readAiProvider(environment, configuration.isLocalDevelopment),
  }
}

export function createRequestPlatform(context: { req: { url: string }; env: WorkerBindings }) {
  return createPencilPlatform(context.req.url, context.env)
}

export function createScheduledPencilPlatform(environment: WorkerBindings): PencilPlatform {
  return createPencilPlatform(environment.APP_ORIGIN ?? 'http://localhost', environment)
}
