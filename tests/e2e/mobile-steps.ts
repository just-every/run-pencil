import { test, type TestInfo } from '@playwright/test'

// Surface work outside Playwright's own actions, including consuming the
// stream after the download event. Leave desktop calls unwrapped.
export function mobileSteps(info: TestInfo) {
  if (info.project.name === 'mobile') return test.step
  return <T>(_: string, run: () => Promise<T>) => run()
}
