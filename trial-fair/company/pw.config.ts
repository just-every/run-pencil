// The repository's own browser checks, with this machine's Chrome.
import base from '/root/run-pencil/playwright.config'
const use = (base as any).use
export default { ...(base as any), testDir: '/root/run-pencil/tests/e2e', outputDir: '/root/rig/pw-results', webServer: (base as any).webServer.map((s: any) => ({ ...s, cwd: '/root/run-pencil' })),
  use: { ...use, launchOptions: { ...use.launchOptions, executablePath: '/opt/pw-browsers/chromium' } } }
