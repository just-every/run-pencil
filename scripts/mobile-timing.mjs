import { writeSync } from 'node:fs'
import { basename } from 'node:path'

// contract() registers both tests at the same wrapper location. Use the
// enclosing file and authored scenario, never the action text, as identity.
export function mobileScenario(project, file, title) {
  if (project !== 'mobile') return
  if (basename(file) === 'ledger-filters.spec.ts' && title.includes('] native and imported typed filters download exact ')) return 'ledger'
  if (basename(file) === 'notifications.spec.ts' && title.includes('] notification preference and failed delivery controls ')) return 'notifications'
}

const sources = new Map([
  ['ledger-filters.spec.ts', 'ledger'], ['notifications.spec.ts', 'notifications'],
  ['audit-export-proof.ts', 'audit'], ['filter-helpers.ts', 'filters'], ['fixtures.ts', 'fixture'],
])
const actions = new Map([
  ['Click', 'click'], ['Fill', 'fill'], ['Select', 'select'], ['Navigate', 'navigate'],
  ['Check', 'check'], ['Uncheck', 'uncheck'], ['Reload', 'reload'], ['Wait', 'wait'],
  ['Evaluate', 'evaluate'], ['Screenshot', 'screenshot'], ['GET', 'read'], ['POST', 'post'],
  ['PUT', 'put'], ['DELETE', 'delete'], ['Dismiss', 'dismiss'], ['Accept', 'accept'],
])
function action(step) {
  if (step.category === 'expect') return 'expect'
  if (step.category === 'pw:api') return actions.get(step.title.split(' ', 1)[0]) ?? 'browser'
  if (step.category === 'test.step') {
    if (step.title === 'accessibility') return 'accessibility'
    if (step.title === 'download-stream') return 'download-stream'
  }
}

// Only constants and bounded integers cross fd 3. Stdout, stderr, errors,
// annotations and the JSON reporter remain on their original private channels.
const ms = value => Number.isFinite(value) ? Math.max(0, Math.min(999999, Math.round(value))) : 0
export default class MobileTiming {
  attempts = new Map()

  printsToStdio() { return true }

  onTestBegin(test, result) {
    const scenario = mobileScenario(test.parent.project().name, test.parent.title, test.title)
    if (!scenario || ![0, 1].includes(result.retry)) return
    const emit = (status, elapsed, step) => {
      const stage = step ? step.stage : 'attempt'
      writeSync(3, `mobile-timing ${scenario} ${result.retry + 1} ${status} ${stage} line=${step?.line ?? 0} elapsed=${ms(elapsed)}ms duration=${ms(step?.duration)}ms\n`)
    }
    const state = { emit, active: new Map(), completed: 0, samples: 0 }
    this.attempts.set(result, state)
    emit('started', 0)
    // Keep showing progress even if an action never returns or the shard is killed.
    state.timer = setInterval(() => {
      if (++state.samples >= 40) clearInterval(state.timer)
      this.snapshot(state, Date.now() - result.startTime)
    }, 5000).unref()
  }

  snapshot(state, elapsed) {
    if (state.last) state.emit('last', state.last.start + state.last.duration, state.last)
    for (const step of state.active.values()) {
      state.emit('pending', elapsed, { ...step, duration: elapsed - step.start })
    }
  }

  onStepBegin(test, result, step) {
    const state = this.attempts.get(result)
    if (!state || state.frozen) return
    // Teardown can abort a pending wait and then run successful cleanup calls.
    if (step.category === 'hook' && step.title === 'After Hooks') {
      state.frozen = true
      return
    }
    const source = sources.get(basename(step.location?.file ?? ''))
    const line = step.location?.line
    const name = action(step)
    if (!source || !name || !Number.isInteger(line) || line < 1 || line > 9999 || state.active.size >= 8) return
    state.active.set(step, { stage: `${source}.${name}`, line, start: step.startTime - result.startTime })
  }

  onStepEnd(test, result, step) {
    const state = this.attempts.get(result)
    const current = state?.active.get(step)
    if (!current || state.frozen) return
    if (step.error) {
      state.frozen = true
      return
    }
    state.active.delete(step)
    state.last = { ...current, duration: step.duration }
    if ((step.duration >= 100 || current.stage.endsWith('.wait') || current.stage.endsWith('.download-stream')) && state.completed++ < 256) {
      state.emit('completed', current.start + step.duration, state.last)
    }
  }

  onTestEnd(test, result) {
    const state = this.attempts.get(result)
    if (!state) return
    clearInterval(state.timer)
    this.attempts.delete(result)
    this.snapshot(state, result.duration)
    if (['passed', 'timedOut', 'failed', 'interrupted', 'skipped'].includes(result.status)) state.emit(result.status, result.duration)
  }
}
