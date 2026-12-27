import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

export function vitestPassedTests(report) {
  if (!Array.isArray(report.testResults)) throw new Error('Vitest evidence needs testResults.')
  const outcomes = new Map()
  for (const file of report.testResults) {
    for (const test of file.assertionResults ?? []) {
      const key = `${file.name}\u0000${test.title}`
      outcomes.set(key, (outcomes.get(key) ?? true) && test.status === 'passed')
    }
  }
  return new Set([...outcomes].filter(([, passed]) => passed).map(([key]) => key))
}

export function vitestRunSummary(run) {
  const unique = new Map()
  const priority = status => status === 'failed' ? 2 : status === 'passed' ? 0 : 1
  for (const file of run.report.testResults) {
    for (const test of file.assertionResults ?? []) {
      const key = `${file.name}\u0000${test.title}`
      const previous = unique.get(key)
      if (!previous || priority(test.status) > priority(previous.status)) unique.set(key, { file: file.name, ...test })
    }
  }
  const assertions = [...unique.values()]
  return { code: run.code, passed: assertions.filter(test => test.status === 'passed').length,
    failed: assertions.filter(test => test.status === 'failed').length,
    pending: assertions.filter(test => test.status !== 'passed' && test.status !== 'failed').length,
    failures: assertions.filter(test => test.status === 'failed').map(test => ({ file: test.file, title: test.title, messages: test.failureMessages })) }
}

/** Where a failed assertion stands, for public logs: authored coordinates only, never its values. */
export function failureLocation(failure) {
  const trace = failure.messages.join('\n').match(/([^\s()]+\/(?:tests|src)\/[^\s():]+):(\d+):(\d+)/)
  return trace ? trace.slice(1).join(':') : failure.file
}

export async function runVitestJson(root, { config, files = [], exclude = [], env = {}, shard, reporters = ['json'], spawnChild = spawn } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'pencil-contract-coverage-'))
  const output = join(directory, 'results.json')
  try {
    const args = ['./node_modules/vitest/vitest.mjs', 'run', ...files, '--maxWorkers=2', '--outputFile', output]
    for (const reporter of reporters) args.push('--reporter=' + reporter)
    for (const pattern of exclude) args.push('--exclude', pattern)
    if (config) args.push('--config', config)
    if (shard) args.push('--shard', shard)
    const inheritedEnv = { ...process.env }
    for (const key of ['PENCIL_ARCHIVE_GROUP', 'PENCIL_PREVIOUS_MIGRATIONS_DIR', 'PENCIL_UPGRADE_FIXTURE_PATH', 'PENCIL_UPGRADE_CHECKS_JSON']) delete inheritedEnv[key]
    const result = await new Promise((resolve, reject) => {
      const child = spawnChild(process.execPath, args, { cwd: root, env: { ...inheritedEnv, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      child.stdout.on('data', chunk => { stdout += chunk })
      let stderr = ''
      child.stderr.on('data', chunk => { stderr += chunk })
      child.on('error', reject)
      child.on('close', code => resolve({ code: code ?? 1, stderr, stdout }))
    })
    let report
    try { report = JSON.parse(await readFile(output, 'utf8')); vitestPassedTests(report) } catch (error) {
      throw new Error(`Vitest exited ${result.code} without valid fresh evidence: ${error.message}`)
    }
    return { ...result, report }
  } finally { await rm(directory, { recursive: true, force: true }) }
}
