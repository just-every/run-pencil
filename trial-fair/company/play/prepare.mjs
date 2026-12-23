// Folders of a full play of five weeks. Start the world first (it makes keys.json). RUN=<folder> node prepare.mjs
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { treasurer } from './treasurer.mjs'
const run = process.env.RUN, repo = '/root/run-pencil', texts = '/root/rig/texts'
for (const who of ['fern', 'dana', 'neighbours']) { mkdirSync(`${run}/${who}`, { recursive: true }); writeFileSync(`${run}/${who}/TASK.md`, readFileSync(`${texts}/${who}-TASK.md`, 'utf8').replaceAll('/root/play/run2', run)) }
cpSync(`${texts}/dana-ABOUT.md`, `${run}/dana/ABOUT.md`)
cpSync(repo + '/README.md', run + '/fern/README.md'); cpSync(repo + '/docs/guide', run + '/fern/guide', { recursive: true })
execFileSync('node', ['/root/rig/play/files.mjs', run + '/fern/files']); execFileSync('node', ['/root/rig/play/cast.mjs', run])
treasurer(run)
// Grown by hand while the play ran, as Dana posted each address. The names are those of the first play: a new agent may choose others.
cpSync(`${texts}/forms.json`, run + '/forms.json')
console.log('ready', run)
