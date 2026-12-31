<p align="center">
  <a href="https://run-pencil.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.webp">
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.webp">
      <img src=".github/assets/banner-light.webp" width="100%" alt="Pencil: Ask like you’re listening. 100% free, open source alternative to Typeform, Google Forms and Jotform.">
    </picture>
  </a>
</p>

<p align="center"><a href="https://run-pencil.com">run-pencil.com</a> · <a href="https://justevery.com">Part of Just Every</a> · <a href="LICENSE">MIT licensed</a></p>

<p align="center">
  <a href="https://justevery.com/pencil/#see-h"><img src=".github/assets/media/preview.gif" width="800" alt="Pencil: a respondent picks Could be better and is asked What could we do better?, then the answers are searched for queue and four match"></a>
</p>
<p align="center"><a href="https://justevery.com/pencil/#see-h"><b>Watch the 50-second demo on JustEvery</b></a></p>

**Try two follow-ups in Pencil** (from v0.7.50)

[Run Pencil locally](#run-it-on-your-computer) or open **Flows** in your copy. Choose **New flow** if the templates aren’t already showing.

1. Search for **Restaurant visit** and choose **Preview** beside it. The **Customer feedback** starter asks everyone the same follow-up.
2. Choose **Needs attention → Continue**. Pencil asks what to improve.
3. Choose **Back → Positive → Continue**. Now it asks what to keep doing.

**Close preview** discards the answers. To use both paths, select **Restaurant visit**, then **Create draft flow**.

Want help with setup? **Tell us what you need** under the video on JustEvery opens an optional plan request. It asks for your work email.

<p align="center">
  <img src=".github/assets/media/flow.webp" width="800" alt="Each answer leads to its own next question: Great to What made it great?, Could be better to What could we do better?">
</p>

<p align="center">
  <img src=".github/assets/media/screen-1.webp" width="800" alt="Pencil's Aurora Coffee form asking How was your visit? with Great, Good and Could be better"><br>
  <sub>One question at a time, on a card your respondents can read.</sub>
</p>

<p align="center">
  <img src=".github/assets/media/screen-2.webp" width="800" alt="Results for Post-visit feedback: 42 answers counted, and searchable answers to What made it great? and What would make it great?"><br>
  <sub>Results counted honestly, with every answer searchable.</sub>
</p>

# Pencil

Pencil is an editable form builder and feedback workspace with branching questions, published forms, results, branding, response email, embeds, a bounded Typeform JSON/CSV importer and a Google Forms CSV-first importer with an optional `forms.get` definition. To bring existing forms and historical responses into an editable draft, read the [moving-in guide](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/moving-in.md). From v0.7.38 a linked company agent can [review, run and undo the same import](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#move-a-company-in) through `/mcp`, add answers the old form collects later, then edit and publish the imported form. Before returning to v0.7.37, read [what it does with these imports](https://github.com/just-every/run-pencil/blob/v0.7.52/OPERATIONS.md#let-an-agent-move-a-company-in).

## Company agents

From v0.7.43 an agent reads [how many places are taken](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#keep-the-number-of-places-when-you-publish-again) before it publishes a form again, and which person got no confirmation email and why. From v0.7.44 all publications of a form share one count of places, so a full form stops selling on every one. From v0.7.45 a place is held for whoever is paying for it, and the agent reads held places beside the ones taken. From v0.7.46 the place stays held until Stripe says how the payment ended, and an owner or an agent of theirs can ask Stripe or offer it again. From v0.7.47 Pause and Stop also hold [Pencil’s own AI](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/analysis.md#when-agents-are-paused-or-stopped). From v0.7.48 owners get an email at once and then every day about a paid order that [waits for review](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/results.md#review-suspicious-submissions), and the agent reads when it came in, how much was paid and why it waits. From v0.7.49 somebody who [saves and finishes later](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/publish-and-share.md#save-and-finish-later) returns to the same grouped questions, also after you publish again, and you can [check a spreadsheet against Results](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/results.md#check-a-spreadsheet-against-results) by revision and response ID. From v0.7.50 you can [try the paths of a branching template](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/build-a-form.md#templates) before you create a draft from it.

From v0.7.42 an owner can [let in an agent of their own](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#let-your-own-agent-in), such as Claude Code or Codex, with a key made under **Settings → Let your own agent in**. It needs no Business. **Look only** reads; **Look and work** also changes forms, under the same policy, approvals and Pause. In a Pencil linked to a Business the owner [says yes without mail](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#say-yes-without-mail) by pressing **Open** there, and can [turn imports by agents off](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#turn-imports-off-and-on).

The shared `/mcp` door supports native form design and lifecycle work for a linked company owner under signed policy. People review approvals and Pause at `/agents`; draft edits retain native version guards and activity attribution. Publishing says who is emailed about new answers, and an agent can set that for the person it acts for. A request held for a person waits 30 days, or as long as company policy says. Ordinary form read can expose released open text, including personal details from unpaid or refunded responses, marked tests and imports. Review [which answers each grant exposes](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#which-answers-can-an-agent-read). With a separate sensitive response grant, an agent can [match cancellation reasons and help requests](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#find-requests-for-help-in-a-cancellation-survey) within each response. Submission grants let it start a feedback follow-up, page the queue and assign existing or future work. Email follow-up still needs assignment, respondent permission and audience authority. A manager with the current owner’s sensitive `pencil.orders.read` grant can [check one checkout by payment support code](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#check-one-payment-attempt) without seeing payer details or taking payment action. With the separate sensitive `pencil.movements.read` grant, a manager can [check the money Pencil recorded](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#check-money-recorded-in-a-day-or-month) for one form or one publication in a UTC day or month, including refunds of older orders, locally by default or with an explicit linked Stripe comparison. An agent can [act on a message sent through a form](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#act-on-a-message-sent-through-a-form): find the writer’s orders or stop their email without seeing the address. With the separate sensitive `pencil.signups.read` grant it can [read who signed up through a form](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#carry-sign-ups-to-your-other-tools), with their addresses and payment. Under the separate sensitive `pencil.addresses.read` grant it can [hand one request to your help desk](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#hand-a-request-to-your-help-desk) and record the ticket. Two further grants let a support agent [find a buyer’s orders and request a refund](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#find-a-buyers-order-and-refund-it), with each refund decided under the signed money policy. With the separate `pencil.payments.read` scope, the owner’s agent can check payment counts, recorded totals, refunds and subscription status for one published form revision. See the [company-agent guide](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md) for supported jobs, record links and current limits.

### Payment reads, refunds and help desk requests for managers

Each read needs the current owner's delegation over MCP with consent and its own sensitive grant. A refund request needs a separate money grant. Listing requires a catch-all rule for `sensitive` or `*` in the adopted signed policy. A narrowed rule alone cannot supply it. A catch-all can block execution. Listing grants no access. Check the installed guide, OAuth resource metadata and fresh MCP `tools/list` at the intended origin separately from the reported installation version. An HTTP 403 `insufficient_scope` signals missing authority. For `tool_not_found`, verify the installation and version. The attempt read shipped in 0.7.33, the local period read in 0.7.34, its optional comparison in 0.7.35, the order lookup and refund request in 0.7.36, and the reply address, support ticket and `stop_email` in 0.7.37. `refund_order` is listed only when the policy has a rule for all of `money` or `*`.

- **One attempt**: `pencil.flows.payment_attempt` with `{supportCode}` under `pencil.orders.read`. `evidence` is `recorded` (report only this attempt), `unresolved` (collection cannot be confirmed; the buyer should not pay again), `conflicting` (hold for the owner to reconcile) or `unavailable` (no visible match; never search other orders or infer a debt). Check `environment` first: only `live` is real money and `test` is simulated. Quote, capture, refund, discount and tax are USD cents, and null means unknown. `possibleLateSettlement`, `endedUnpaid` and `replaced` describe that code only; each replacement has its own code. Details: [Check one payment attempt](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#check-one-payment-attempt).
- **A UTC day or month**: `pencil.flows.payment_period` with `{selection: {flowId, revisionId, period, mode}}` under `pencil.movements.read`. `period` is `YYYY-MM-DD` or `YYYY-MM`, and `mode` is `live` or `test`. From v0.7.41 leave `revisionId` out to cover every published version of the form together. While `status` is `partial`, pass `next` unchanged as `continuation` with the same selection. On any refusal, discard the partial read and start again without it. A `complete` result gives `captures`, `refunds` (positive cents; `orderBeforePeriod` is the part for orders placed before the window), `refundReversals`, signed unclassified `adjustments` and `recordedNetCents` for that mode. `unattributed` movements have no provable mode and are outside the net. `lastChangeDated` counts upgraded rows dated by their last change. From v0.7.48 `underReview` is the money of orders that wait for review, outside every total until the owner releases them. `excludedMovements` counts marked tests, imports and unreleased responses. `simulated` marks test mode. This local read returns `providerComparison: "not_checked"`. See [Check money recorded in a day or month](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#check-money-recorded-in-a-day-or-month).
- **A buyer’s orders**: `pencil.flows.buyer_orders` with exactly one of `{email}`, `{supportCode}` or, from v0.7.37, `{responseId}` under sensitive `pencil.orders.find`. To return money call `pencil.flows.refund_order` with `{order, amountCents, reason, expected_revision, idempotency_key}` under `pencil.refunds.write`. It is in the money class, so company policy decides who approves. See [Find a buyer’s order and refund it](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#find-a-buyers-order-and-refund-it).
- **Places Stripe left open**: from v0.7.46, `pencil.flows.open_places` with `{}` under sensitive `pencil.places.read` lists the orders on forms with limited places whose payment is not confirmed, or that were paid without a place. `pencil.flows.settle_place` with `{order, decision, reason, expected_revision, idempotency_key}` under `pencil.places.write` asks Stripe about one of them (`ask_stripe`) or offers its place again (`offer_again`). Both are in the money class. A payment is recorded only when Stripe’s own records prove it. The installed guide has the steps under “Settle a place that Stripe left open”.
- **Everyone who signed up**: from v0.7.41, `pencil.flows.sign_ups` with `{flowId}` and optional `{changedSince, after, limit}` under sensitive `pencil.signups.read` returns each person's answers, address and recorded payment together, to carry them to a calendar, a sales record or a bill. `held` counts sign-ups waiting for a person in Results. See [Carry sign-ups to your other tools](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#carry-sign-ups-to-your-other-tools).
- **That somebody signed up or paid**: from v0.7.41, `pencil.outside.list` with `{since}` under `events:read` gives ids and times alone, so a program that starts your agent can read it every few minutes. `waits` says whether your company has to act, and `open` is the read that shows the person. See [Wake your agent when somebody signs up](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#wake-your-agent-when-somebody-signs-up).
- **A request for your help desk**: `pencil.flows.reply_address` with `{flowId, revisionId, responseId}` under sensitive `pencil.addresses.read` gives the address for one assigned request. After opening the ticket there, call `pencil.flows.record_support_ticket` with `{flowId, revisionId, responseId, version, ticket, expected_revision, idempotency_key}` under `pencil.audience.write`. See [Hand a request to your help desk](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#hand-a-request-to-your-help-desk).
- **Linked Stripe differences** use the same tool and sensitive grant. If discovery lists `compare`, request `{selection, compare: "stripe"}` without a continuation in the connected mode under company policy. Require `providerComparison.status` of `matched` or `differences`. Group `differences` by opaque `order` within this selection and delegation only, even when nets agree. Incomplete evidence yields no comparison. Only the owner can compare across all forms. See [Compare linked orders with Stripe](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#compare-linked-orders-with-stripe). A `not_checked` response proves nothing about Stripe.

An unexpired `pencil.movements.read` grant can predate the tool itself and now permit an explicit Stripe read under current policy and consent. Follow the [switch and undo procedure](https://github.com/just-every/run-pencil/blob/v0.7.52/OPERATIONS.md#compare-linked-orders-on-an-installation-with-0092) before upgrading. A per-token retirement can return HTTP 404 (unsupported) and remain pending while a page completes. Treat unresolved grants as usable until their actual expiry or verified enforcement. Stop and Pause do not revoke them. Only the owner decides whole-agent withdrawal and Resume. Named approvers decide pending requests.

Apart from the people `sign_ups` lists and the one address `reply_address` returns, these reads give no payer details, answers, provider identifiers or contact permission. They cannot move money. Only `refund_order` can return money, on one order at a time. Before returning to v0.7.36, [finish or close every follow-up marked `check_support_ticket`](https://github.com/just-every/run-pencil/blob/v0.7.52/OPERATIONS.md#let-an-agent-hand-requests-to-a-help-desk). Before returning to v0.7.35, also decide or reject held refund requests and finish due erasures. See [grants and undo](https://github.com/just-every/run-pencil/blob/v0.7.52/OPERATIONS.md#let-an-agent-find-orders-and-request-refunds). A period total is what Pencil recorded, never settlement, revenue or payout.

## Run it on your computer

Pencil runs on macOS, Linux or Windows with WSL2. Git is required; rer brings Node and pnpm. This one-liner matches the [Run page](https://run-pencil.com/run):

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-pencil
```

Or install rer first, then start Pencil:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh
"$HOME/.local/bin/rer" dev just-every/run-pencil
```

To start it again later, open a terminal in the folder containing `run-pencil` and run:

```sh
cd run-pencil && "$HOME/.local/bin/rer" dev
```

The installer does not edit your shell profiles. Use `"$HOME/.local/bin/rer"` for the other `rer` commands below if `$HOME/.local/bin` is not on your PATH; adding that directory to PATH for future terminals is optional.

If you already have Node.js 22 or later with npm on PATH, you can instead use `npx -y @runeditrun/rer dev just-every/run-pencil`. To set Pencil up without starting it, use `"$HOME/.local/bin/rer" setup just-every/run-pencil`.

The global rer installation is the launcher. Inside this checkout, rer uses the exact `@runeditrun/rer` version in `package.json` and its lockfile; `rer --version` can show both versions. A different global launcher version does not change Pencil's pin. Keep that pin when following these instructions.

`rer dev` installs locked dependencies and prepares a local owner on first launch, without a separate setup command. Optional `rer setup --owner-email owner@example.com --owner-name Owner` prepares a local owner with your chosen details; reruns preserve existing owner, data and exact private settings. Dev prints its health-gated application URL and opens signed in: it prints `RER_SIGNED_IN` (who the browser will be) and `RER_OPEN`, a link for this computer that carries this checkout's private dev key in its fragment. Open it and the app signs you in as the local owner and takes you to **`/setup`** to finish your business name and time zone; finished setup enters the app. Open the private `RER_OPEN` link to continue as the owner in one click. Local mail is silently suppressed. Use `rer dev --as operator` or `--as signed-out` to select a different dev persona. The product name and title read **Pencil Dev**, without an injected bar or captured-mail inbox.

For a company install, pass `--answers FILE` to `rer setup` or `rer deploy` with an owner-only JSON file containing a `company` object. On a fresh database, Pencil saves the company name and IANA time zone and opens the owner at `/app`. The business name can be up to 100 characters and cannot contain control characters.

For a company that collects waitlist sign-ups, set `company.firstForm` to `"waitlist"`. Choose **Edit form** on the new waitlist draft to review the work-email question before publishing. Its public link becomes available after publishing.

With the standard setup answers, Pencil publishes an anonymous feedback form at `/` and `/f/customer-feedback`. Supply `company.offers` as objects with a `name` to include those topics as an optional question. Staff can edit the form in Builder, review submissions in Results, and change the home selection in Settings. Audit log records creation of the first form. Existing workspaces keep their settings and forms.

`rer demo` runs a disposable, signed-in **Pencil Demo** with the Aurora Coffee sample workspace. Public reads run for real; mail and third-party effects return success without sending. Demo state lives in `.rer/demo/` and is removed on stop; the owner's `.wrangler/state` is preserved.

Read the guide at `/docs` on your copy (its source is [docs/guide](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/overview.md)); `/` is the Lobby (**Finish setup** until first-run setup is confirmed, then **Sign in**), with `/pencil` redirecting there. An explicitly selected public landing flow in Settings keeps its existing respondent experience at `/`; Pencil's product page is the run site, run-pencil.com, built by `rer build --site`; published forms also keep their `/f/<slug>` links.

Keep `.dev.vars` private. Use `--port PORT` for an explicit loopback port. Stop dev with Ctrl-C or `rer dev --stop`.

To upgrade a local install to newer source, stop dev, export, pull, then run `rer install`, `rer setup` and `rer dev`; [Upgrading a local install](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/install.md#upgrading-a-local-install) has the steps. `rer dev` also applies pending migrations before it serves, and refuses to start with "run rer setup" if it cannot.

The source checks below need Node.js 22 or later with npm on your shell PATH, including when you started with the no-Node installer. Check `node --version` and `npm --version` before continuing. To retry an interrupted first launch with the installer-provided command, run `cd run-pencil && "$HOME/.local/bin/rer" dev`.

```sh
npx --no-install playwright install chromium --only-shell
rer verify
```

Verify runs the functional and high-stakes wall for source changes; it is separate from deploying an unchanged checkout. After intended source changes, stage them, inspect `node scripts/edition-authoring/cli.mjs changes`, run `node scripts/edition-authoring/cli.mjs lock`, commit with `sources.lock.json`, then run `npm run source:check`; without `lock` it fails with a stale lock.

Backups contain product data, including personal data, but exclude credentials, sessions and private settings. On a hosted copy, the signed-in owner opens **Backup** (`/app/backup`) to download a consistent archive and check the saved file without pausing forms. Choose **Test restoration** on that page to restore the saved file into a new browser database and verify identical re-exported contents; no command or Cloudflare dashboard change is needed. An optional command tests restoration on your computer. Browser exports have an 8 MiB file limit and a conservative workspace size limit; larger exports use the maintainer command. `rer export` and `rer import` operate on local state only. Replacing a hosted deployment still needs a hosting maintainer; a successful file check is not a completed hosted restore. Read [Backup and restore](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/backup.md) before removing or moving a deployment.

Reset prints and removes only inventoried local data, settings, owner and drafts; source, dependencies, exports and deployment receipts survive. Stop dev or preview before exporting, and export first to retain data:

```sh
mkdir -m 700 exports
rer dev --stop
rer preview --stop
rer export --output exports/installation.rer
rer reset --yes
rer import --input exports/installation.rer
rer setup --owner-email owner@example.com --owner-name Owner
```

Import validates integrity and restores atomically into an empty destination without replaying mail. Archives retain the complete product graph, import custody, delivery history and operator identities; sessions, sign-in links, other credentials, captured mail and private settings are excluded, so everyone signs in again after a restore. These rer commands support local state; the separate maintained deployed D1 command is documented in [Backup and restore](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/backup.md).

Stop dev with Ctrl-C in its terminal before checking deployment. If it is running in the background, stop it with `rer dev --stop` first:

```sh
rer dev --stop
rer deploy --dry-run --environment pencil-check
rer describe
rer check --profile first-party
```

The example `pencil-check` environment is a local dry run. Environment names must be at most 32 characters, start with a lowercase letter and contain lowercase letters or digits separated by single hyphens. Choose the intended name before deployment and retain it for later operations; see [Hosting on Cloudflare](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/hosting.md#check-then-deploy).

Managed hosting through RER sends production email through the RER relay; you need no SendGrid or Resend account or API key. Free and Assisted installations keep the ordinary SendGrid or Resend choices.

Direct Cloudflare deployment needs the intended Cloudflare account. Leave the mail provider unset to let rer supply a relay sender when available, or supply your own provider, verified sender and API key. If rer reports that mail is off, use `rer signin`. Before deploying, find the account's Workers & Pages `workers.dev` subdomain: the default address is `https://pencil-production.<workers-subdomain>.workers.dev`. A named environment uses `https://pencil-<environment>.<workers-subdomain>.workers.dev`. rer looks up the real subdomain and sets the Worker's `APP_ORIGIN` to that generated address; you do not need to guess or supply it. Set `OWNER_EMAIL` to the hosted owner’s email and run `rer deploy` as documented in the [hosting guide](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/hosting.md): Pencil takes that input as its owner binding (`SEED_ADMIN_EMAIL` still works and wins when both are given). Deploy claims the owner automatically; sign in at `/signin` on the printed hosted address and finish `/setup`. No manual setup-token step is needed. Dry run builds and validates with zero provider calls. Read [OPERATIONS.md](OPERATIONS.md), [RUN-LOCALLY.md](https://github.com/just-every/run-pencil/blob/v0.7.52/RUN-LOCALLY.md) and [SEED-COMMAND-CONTRACT.md](https://github.com/just-every/run-pencil/blob/v0.7.52/SEED-COMMAND-CONTRACT.md).

`rer signin --environment production` uses that deployment's Cloudflare credentials to issue a private, single-use link for its recorded owner without email. See [owner sign-in](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/hosting.md#sign-in-as-the-first-owner) for requirements. Keep the printed link private.

To delete a deployment and its data after making a [hosted backup](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/backup.md#back-up-a-deployed-database):

```sh
rer deploy --remove --yes --environment production
```

Removal deletes only resources recorded as created by rer in that environment and reads back that they are gone. Keep the private deployment receipt; removal is not a way to pause a Worker for backup.

Before **every release**, run `npm run verify:release` for unchanged capacity, maximum-size native memory, browser heap and load cases. These run outside CI and default verify. Publication inspection requires Gitleaks 8.30.1; `bash scripts/install-gitleaks.sh` installs the reviewed binary after checksum verification. CI uses the same installer and complete Base scanner. The maintained release dry run runs both commands:

```sh
rer release --repo . --ref HEAD --project just-every/pencil --repository https://github.com/just-every/run-pencil --onto https://github.com/just-every/run-pencil#main --tag vVERSION --dry-run --output ../pencil-release
```

Require a complete scan with zero findings and reviews, without exclusions or an allowlist. Hosted installation, real-export validation, tags, public publication and site listing require the owner. Draft rewrites require explicit acceptance, analysis outcomes appear on the Analysis page, and each operator can choose Immediately, Daily or Off per flow. All contract clauses are active. These paths have local behavioral proof; live provider and inbox receipts remain separate. CONTRACT.md and BASELINE.md record product guarantees.

Optional managed delivery emits the actual Worker, assets, setup descriptor and ordered migrations. Signed admission creates one native owner in an empty installation; initialized stores reject further claims. The editor requires a current native owner session and revokes on sign-out. Hosted acceptance remains with the owner.
