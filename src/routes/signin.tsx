import { editorLeaf } from '../editor/leaf'
import { createFileRoute } from '@tanstack/react-router'
import { loadSignIn } from '../core/app/loaders'
import { SignInPage, type SignInNotice } from '../core/features/auth/ui/SignInPage'
import { normalizeEmail } from '../base/operator-auth/policy.mjs'

/** What sign-in answers to a confirmation link asked for at /agents/keys or /auth/owner-key. */
const confirming: SignInNotice[] = ['step_up_sent', 'rate_limited', 'mail_unavailable']
const notices: SignInNotice[] = ['access-removed', ...confirming]

function emailHint(value: unknown) {
  try { return normalizeEmail(value) } catch { return undefined }
}

export const Route = createFileRoute('/signin')({
  validateSearch: (search: Record<string, unknown>): { invalid?: string; notice?: SignInNotice; login_hint?: string } => ({
    invalid: typeof search.invalid === 'string' ? search.invalid : undefined,
    notice: notices.find(notice => notice === search.notice),
    login_hint: emailHint(search.login_hint) ?? emailHint(search.email),
  }),
  loaderDeps: ({ search }) => ({ confirming: !!search.notice && confirming.includes(search.notice) }),
  loader: ({ deps }) => loadSignIn({ data: deps }),
  component: editorLeaf(Page),
})

function Page() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  return <SignInPage {...data} emailHint={search.login_hint} invalid={search.invalid} notice={search.notice} />
}
