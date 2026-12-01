import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
export const seedManifest = require('../../seed.json') as typeof import('../../seed.json')
