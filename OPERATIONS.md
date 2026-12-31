# Operating Pencil

Use `rer VERB`, the command family on the Run page. Package-script aliases are documented in RUN-LOCALLY.md. `describe` lists actual capabilities and effects. `check --profile first-party` validates command contract 1 before dependencies or private configuration exist. OPERATIONS.json declares the first-party adapter.

## Local operation

Start Pencil with one line, `npx -y @runeditrun/rer dev just-every/run-pencil` (set up only: `npx -y @runeditrun/rer setup just-every/run-pencil`; without Node: `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-pencil`). It needs Node.js 22 or later including npm, and Git, on `PATH`. rer installs Pencil's pinned runtime and pnpm for its own commands; global pnpm is not required. To start it again, run `rer dev` in the checkout it made. Dev installs locked dependencies and prepares a local owner automatically. The global launcher uses the exact checkout `@runeditrun/rer` version in `package.json` and its lockfile; `rer --version` may show different launcher and checkout versions. Preserve the checkout pin.

Local `rer setup --owner-email EMAIL --owner-name NAME` is optional. Installation is frozen. Setup builds, applies ordered migrations, creates the real owner through Base operator-auth and checks local owner entry, then stops its temporary production runtime. Dev serves assets and HMR, printing readiness after application health and sign-in. Open the private RER_OPEN link and finish `/setup`. Local dev/demo mail is silently suppressed. Other app routes send an unfinished owner there; completed setup enters the app.

Private bindings are in `.dev.vars` (0600); canonical data is `.wrangler/state`. CLI bookkeeping is `.rer/local`; drafts and captures are `.seed/installer`. Setup preserves existing owner, rows and exact private bytes. Conflicting identity, ambiguous legacy state, unsafe symlinks and occupied ports fail before effects. Preserve any reported legacy location: export with compatible source, verify restoration into an empty canonical database and remove legacy state only after explicit recovery. Rer moves or deletes no ambiguous state.

Use `--port PORT` for an explicit loopback port. `preview` serves fixed production output. `outbox` prints the viewer and requests sign-in only with explicit `--owner-email EMAIL`. Remote viewer access is refused. Ctrl-C or the corresponding `--stop` tears down owned processes. `doctor` performs no provider request. `build` excludes private settings temporarily and restores their bytes and permissions.

## Reset and recovery

`rer reset --yes` prints and removes `.wrangler/state`, `.rer/local`, `.seed/installer`, `.dev.vars` and `.dev.vars.previous` when present. Active runtimes and unsafe inventory are refused. Source, dependencies, `exports` and `.rer/deploy` receipts survive. Setup after reset starts a fresh empty installation.

Create `exports` with mode 0700. `rer export --output exports/installation.rer` creates a new 0600 typed integrity archive. `rer import --input exports/installation.rer` applies ordered schema and restores atomically only into an empty database. This uses Pencil's maintained archive engine. Product data, including form graphs, response history, import custody and safe provenance (not original file bytes), contacts, invitations and operators, remains; sessions, sign-in links, credentials, plaintext secrets, captured mail and private settings are excluded, so everyone signs in again after a restore. Historical notification eligibility is disabled and no mail is replayed. Source paths and archives in other checkouts are refused; this checkout's ignored `exports` is permitted.

These rer commands support local state and refuse remote targets. Hosted recovery uses `node scripts/deployment-data-cli.mjs`, requires all routes, schedules and other writers to be stopped, and requires separately provisioning and attaching an empty migration-only D1 target. The script does not provision it, and a normal owner-claimed deployment is not empty. Read [Backup and restore](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/backup.md) before a hosted move.

Restore before setup, since setup creates owner/workspace records. Supply the retained owner's email when preparing fresh private settings after restore and sign in again. Check recovered forms, ledger, import resume/undo and delivery states before choosing the recovered installation. Never overwrite owner data or replay mail.

## Verification and release

Publication inspection uses the complete maintained Base scanner on a byte-exact parentless export. It requires Gitleaks 8.30.1; `bash scripts/install-gitleaks.sh` installs the reviewed binary after checksum verification. CI installs it before `pnpm verify:publication`. This inspection creates no tag, runs no scale case and publishes nothing.

Install Chromium with `npx --no-install playwright install chromium --only-shell`. `rer verify` runs types, product units, isolated Worker/D1, the entire recursive portable onboarding suite, native rer journeys, source provenance, archives, populated predecessor upgrades, boundaries, production build and desktop/mobile contract journeys. Internal targets have distinct names to prevent recursion. CI retains the functional and high-stakes wall.

To check [agent payment outcomes](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#check-recorded-payments), run `pnpm exec vite build` followed by `pnpm test tests/fixed-offer.emitted.test.ts`. The emitted Worker uses disposable storage, synthetic signed events and a local stand-in at the network boundary. No Stripe account is required. Have the owner review the payment grant and consent. Verify expiry or enforcement separately from the installed tool list.

To check [cancellation follow-up](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#find-requests-for-help-in-a-cancellation-survey), run `pnpm run build` then `pnpm test cancellation.emitted follow-up-results.emitted follow-up.emitted --maxWorkers=1`. The production Worker runs on disposable storage under signed synthetic Business policy with outbound requests intercepted. The cancellation case matches eight shuffled responses without a score rule, verifies one eligible self-reported payer, checks a denied request and reopens the recorded outcome after restart. It also checks the private-save boundary, historical prompts, erasure after read approval and Stop.

To withdraw this capability, pause agents, stop the minute timer and settle pending and queued work as in the [agent rollback procedure](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#follow-up-on-one-request-for-help). Revoke the sensitive grant and its Business consent. Keep the same stores, migrations, settings, erasures, opt-outs, workflow rows and audit. Restore v0.7.25 with commit `5d2e1a4` to render feedback without a score. Regenerate the edition source lock on the rollback branch before building. Older code assumes every deadline has a score. Inspect closed and open work before resuming. Never replay an attempted message.

## Compare linked orders on an installation with 0092

From v0.7.34 there is no new migration or scope. An unexpired `pencil.movements.read` grant can predate the tool itself and now permit an explicit Stripe read under current policy and consent. Omit `compare` for a local read. Only an explicit `compare: "stripe"` reads the provider. Review that use with the owner. Both requests use the sensitive class.

1. While authorized, match the installation, pairing, owner, agent and adopted policy sequence. Check the installed guide, OAuth resource metadata and fresh MCP `tools/list` at the intended origin separately from the reported installation version. Listing requires a catch-all rule for `sensitive` or `*` in the adopted signed policy. A narrowed rule alone cannot supply it. A catch-all can block execution. Listing grants no access. Check the period input schema for `compare` on v0.7.35. Inventory every page of issued access, including grants from earlier versions, actual expiries, pending retirements, consents, queued jobs and pending or approved requests. Keep the inventory private.
2. Stop new issuance and automated work. Verify adoption of Business Stop at Pencil and independently confirm local Pause. Reconcile any grants or decisions made during the stop. Isolate ingress including checkout, return routes, form writers and webhooks. Stop timers, drain requests and discard partial results, exports and continuations.
3. A per-token retirement can return HTTP 404 (unsupported) and remain pending while a page completes. Treat unresolved grants as usable until their actual expiry or verified enforcement. Stop and Pause do not revoke them. Only the owner decides whole-agent withdrawal and Resume. Named approvers decide pending requests. Keep unresolved work stopped. Never Resume to try to retire a token.
4. Back up D1, R2, the migration ledger and private settings together. Rehearse in an empty restore. Keep 0092 and matching archive tools. Switch Worker and client together. Verify both stops, owner, policy, grants and native reads in isolation. Check discovery on the restored copy under equivalent policy and again when independently authorized on the installation. A stopped door may hide tools. Start only fresh selections after the owner's decision.
5. For undo repeat the inventory, stop, isolation, drain and backup. Return only Worker and client to v0.7.34 on the same stores. Keep 0092, indexes, triggers, view, clock, marks, matching archive tools, settings, erasures, decisions and payment evidence. Check both stops and refresh discovery. A v0.7.34 Worker can ignore `compare` and return `not_checked`, which proves nothing about Stripe. Never rewind data, replay events, send messages or move money to undo a release.

Rehearse equal nets on different orders, a busy previous day, interrupted comparisons and erasure with fictional records. After building run `pnpm exec vitest run tests/payment-comparison.emitted.test.ts tests/payment-period.emitted.test.ts --maxWorkers=1`. See [the manager procedure](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#compare-linked-orders-with-stripe).

## Update the response ledger from v0.7.51

Have an operator present. This update makes no schema or export change. Check the migration ledger first. The released sequence ends at 0095. If you find 0096 for place notices, stop here. Keep that migration and the matching code. Reconcile pending decisions, notices in flight and outstanding offers under that version’s instructions before planning a separate switch.

1. Confirm independent operator access. Isolate mail, webhooks and integrations. Stop writers, timers and agents and drain in-flight work. Pause alone does not prevent all delivery. Back up and verify the current stores, migration ledger and private settings.
2. Review grants, pending decisions, opt-outs, confirmations, reminders, payment alerts, notifications and attempts. Reconcile unknown outcomes without replay. On older upgrades an HTTP 200 can carry a refusal because approval evidence changed. Review the current evidence with the decision maker. A timer can attempt an owner payment alert even while paused. Keep backup tools that match the migrated schema.
3. Switch Worker and client together. On an isolated copy, open **Results → All published revisions → View answers**. Compare a changed branch with an optional blank under the original published rules. Check a fresh [spreadsheet against Results](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/results.md#check-a-spreadsheet-against-results). Check operator access, queues, decisions and delivery settings before resuming.

### Undo to v0.7.51

Isolate and drain again. Back up and rehearse the signed v0.7.51 Worker and client together on a stopped, isolated copy of the current stores. Verify later responses and their revision IDs, corrections, erasures, opt-outs, decisions, settings and delivery history. The earlier ledger can label every omitted question as unanswered. Check the published rules and submitted answers before acting. Return the same pair on current data only after these checks. Never rewind a database. Discard interrupted downloads and start fresh. Recheck access, queues and delivery before resuming.

## Update to published help and link counts

From v0.7.50 there is no migration. Have an operator present. For older installations check every intervening update. In particular, older approvals can be refused when the evidence changes and the first timer can attempt owner mail about paid orders under review even with response mail off.

1. Stop writers, scheduled jobs and agent work, drain in-flight requests and isolate external delivery, including mail, webhooks and integrations. Pause alone leaves other delivery paths open. Let downloads finish or discard partial files. Back up and check the current stores, migration ledger and private settings. Keep independent local owner access.
2. Reconcile pending approvals with their named decision makers. Check delivery attempts and queued work, publisher notifications, respondent confirmations, reminders and payment alerts. Resolve unknown outcomes before any further action. Never replay uncertain work. A refused proposal needs a new review of current eligibility and authority before making a new request.
3. Review existing grants. `pencil.flows.read` now lets an agent recover public links and read counts. The same grant already exposes released free text in Results. `pencil.flows.write` can create links under live policy. Check sponsors and approvals. Keep response, sign-up and payment access separate. See [the link guide](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#which-link-brought-the-request).
4. Switch Worker and client together on the same stores. Check a late answer against its published revision in Results and a fresh XLSX. Read columns by name. Shared headings can change, and Questions adds `helper_text`. A null `helperText` means no help was recorded. A missing field in an older file leaves the wording unknown. A question missing from that revision differs from an unanswered one. Use saved consent evidence separately.
5. Check a named link against Direct on the same publication. A missing source or incomplete tracking cannot establish zero demand. Confirm saved colours, operator access, approvals, notification settings and queues before deliberately reopening delivery and scheduling.

### Undo to v0.7.50

Drain and isolate again. Resolve waiting requests, especially collector creation, before switching. Preserve decisions and attempts. Restore the signed v0.7.50 Worker and client together on the current stores. Keep later forms, links, responses, opt-outs, erasures, settings and delivery records. Do not restore an older snapshot. Discard partial downloads and start again.

Named links remain usable under the form’s rules. The earlier agent lacks both collector tools and the earlier reports omit published help. Use a checked private Backup and the recorded revision and question IDs if you need the original terms. Old template headings and incomplete receipts can return. Never infer missing words or a sale. Recheck access, grants, work and notifications as above. If leaving a Business, verify independent local owner access first. Confirm Stop took effect and check access again before a separate Disconnect. Issuing a sign-in link proves no access. Never chain sign-in and unpair.

## Update to trying a template before you create a draft

From v0.7.49. There is no migration, no new setting and no new permission. The update sends no mail and changes no form, draft or response.

1. Back up, then switch the Worker and client together on the same stores.
2. Open **New flow**, search for **Prototype feedback** and choose **Preview**. Answer the first question, choose **Continue**, then close the preview. [The guide](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/build-a-form.md#templates) shows both paths.
3. Check that **Your flows** lists the same forms as before. A trial never creates one.

### Undo to v0.7.49

Restore the v0.7.49 Worker and client on the same stores. Every form, draft and response stays, also drafts made from a template on v0.7.50. The preview goes away, and Enter in **Search templates** can create a draft again. Going forward again needs no extra step.

After building run `pnpm exec playwright test tests/e2e/templates.spec.ts --workers=1`.

## Update to saves and spreadsheets that keep to the published questions

From v0.7.48. There is no migration, no new setting and no new permission. The update sends no mail.

1. Back up, then switch the Worker and client together on the same stores. Private saves made before the update still open.
2. A CSV or XLSX download that is running during the switch finishes in the old layout. Start a new one for the new columns.
3. If another tool reads the files, check that it finds columns by name. `is_test` follows `payment_refunded`, and a question whose wording changed has one column for each wording.
4. Export again before you rely on an older spreadsheet of a form that was published more than once: it puts every answer under the latest wording and has no `is_test` column. Read completion rates again that were taken with a question chosen and **Any value** left; they could be too high.
5. Check one new file against Results with [these steps](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/results.md#check-a-spreadsheet-against-results).

### Undo to v0.7.48

1. Let running CSV and XLSX downloads finish, or plan to start them again. **v0.7.48 stops a download that was started on v0.7.49** with “Invalid export cursor. Start again.” Delete the partial file. JSON downloads continue.
2. Restore the v0.7.48 Worker and client on the same stores.

Every form, response, receipt and private save stays, and a save made on v0.7.49 opens on v0.7.48. The older faults return: a partly filled shuffled group may refuse to save, a chosen question with **Any value** changes the completion rate, and new spreadsheets put every answer under the latest wording without `is_test`.

Going forward again needs no extra step. Start interrupted downloads again.

After building run `pnpm exec vitest run tests/ledger-revisions.test.tsx tests/respondent-progress.test.tsx` and `pnpm exec vitest run --config vitest.worker.config.ts tests/runtime/project-requests.worker.test.ts`.

## Update to emails about every paid order that waits

From v0.7.47. There is no migration and no new setting.

1. Decide the requests that wait at `/agents` first, if you can. A refund with cents in its amount, a decision about the place of an order with cents, and a publication that keeps its closing time are refused after the update when somebody approves them. No money moves. Ask for them again.
2. Back up, then switch the Worker and client together on the same stores. Keep the minute timer running.
3. Open the results of each form that takes payments. If the top says that responses wait, look at **Quarantined responses**: each shows whether the person has paid. Release it, delete it or refund it in full.
4. Open **Payments**, choose a form and a month, and read the recorded period once.

Every owner gets an email about a paid order under review within a minute or two, **also when it already waited before the update**, and then once a day for each form until somebody decides. An order under **Payment not confirmed** is mailed about every day as well, not only once. A form gets one email of each kind a day, about the order that has waited longest.

A money period that an agent was reading in parts during the switch has to be started again.

### Undo to v0.7.47

1. Decide or reject every waiting request. v0.7.47 refuses the same kinds of request that were made on v0.7.48, and moves no money.
2. Look through the held orders. **v0.7.47 sends no email about a paid order under review**, and one email in all about an order whose payment is not confirmed.
3. Restore the v0.7.47 Worker and client on the same stores.

Every form, closing time, answer, order, payment, refund and decision stays, and a held paid order keeps its place. An email about a held order that had not left yet can go out as an ordinary new-answer email if the order is released within the hour. An alert that was already sent stays in the list.

When you go forward again, owners are mailed at once about a held order that came in meanwhile, and then every day.

After building run `pnpm exec vitest run tests/last-place.emitted.test.ts tests/payment-period.emitted.test.ts tests/buyer-orders.emitted.test.ts`.

## Update to a Pause and Stop that hold Pencil's own AI

From v0.7.46. There is no migration and no new setting.

1. Back up, then switch the Worker and client together on the same stores. Keep the minute timer running.
2. Open **Analysis**. If it says that Pencil’s own AI is on hold, it names what holds it. Resume agents there, or choose **Use AI again** after a Stop that disconnected your Business.

An installation that is paused, stopped or disconnected at the update stops its AI at once, also if that happened long ago. Until now it went on.

### Undo to v0.7.46

**v0.7.46 calls the provider while agents are paused or stopped.** If agents are paused or stopped, turn off **Analyse a revision when its flow closes** under **Analysis → Settings** first, and remove the provider connection if nothing may be sent at all. Then restore the v0.7.46 Worker and client on the same stores.

Every form, answer, analysis and usage record stays. v0.7.46 runs waiting analyses within a minute, and analyses flows that closed within the last day. It forgets a flow that closed earlier during a hold: request that analysis yourself, or go forward again. After going forward, what still waits is taken up once after Resume.

After building run `pnpm exec vitest run tests/training-week.emitted.test.ts`.

## Update to places that wait for Stripe

From v0.7.45. Migration `0095_unconfirmed_places.sql` adds five columns to `checkout_attempts`: when Stripe was asked last, what it said, when the place was offered again, whether the owner did that, and from when owners may be mailed about it.

1. Back up, apply 0095, then switch the Worker and client together on the same stores. Keep the minute timer running.
2. Open **Payments**. An order under **Payment not confirmed** waits for Stripe or for you. See [the last place](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/build-a-form.md#take-a-payment).
3. If an agent should look after these orders, grant `pencil.places.read` and `pencil.places.write`. Existing grants do not include them. Everything under `pencil.places.write` is in the money class, so check what your policy says about money.

The update sends no mail and changes no answer, order, payment, refund or count. Orders that already waited are listed under **Payment not confirmed** at once, and owners get the first email about them a day later if they still wait. A place that v0.7.45 had already given up after three days, or 14 for a bank payment, stays free, and its order is not listed. From now on no place is given up because time has passed.

An order that Stripe never settles stays held until somebody decides, so do not ignore the email.

### Undo to v0.7.45

v0.7.45 gives a place up after three days without an answer from Stripe. It can then sell a place that somebody has paid for.

1. Stop agents. Decide or reject every waiting request.
2. Settle each order under **Payment not confirmed**, or close its form.
3. Settle each order under **Paid without a place**. v0.7.45 sends a confirmation that still waits.
4. Restore the v0.7.45 Worker and client on the same stores. Keep 0095: v0.7.45 ignores its columns.

Every form, answer, payment and decision stays. When you go forward to v0.7.46 again, owners are mailed about orders that began to wait in the meantime. A place you offered again is held by v0.7.45 once more if its checkout is younger than three days. An email about a place that has not left yet can go out as an ordinary new-answer email if the order is paid.

After building run `pnpm exec vitest run tests/last-place.emitted.test.ts tests/checkout.emitted.test.ts tests/confirmation-mail.emitted.test.ts`.

## Update to places held during a payment

From v0.7.44. There is no migration.

1. Back up, then switch the Worker and client together on the same stores.
2. Keep the minute timer running. It frees a place when a checkout ends.
3. Open **Payments** once. An order under **Paid without a place** waits for your decision: refund it, or set more places.

The update sends no mail and changes no answer or refund. A checkout opened on v0.7.44 on a form with limited places holds a place from now on. The minute timer ends the ones open for more than 35 minutes, and the latest ones if more people are paying than places are left, 20 each minute. Those people were not charged. They keep their answers and can start the payment again while a place is free.

If Stripe cannot be reached when a checkout should end, its place stays held. Pencil asks each minute for a quarter of an hour, then every ten minutes. After three days the place is free without an answer. If Stripe reports a payment after that, the order counts, and every owner gets an email if it is one too many.

### Undo to v0.7.44

v0.7.44 does not know held places. While somebody is paying for a place, it sells the same place to somebody else. It opens checkouts for 24 hours again.

1. Stop agents. Decide or reject every waiting request.
2. Close each payment form with limited places. Whoever is already paying can finish.
3. Wait until the builder shows no held places, at most 35 minutes unless a bank payment or your review is open.
4. Restore the v0.7.44 Worker and client on the same stores.
5. Reopen the forms that still have places.

Every form, answer and payment stays. An email about an order paid without a place that has not left yet goes out as an ordinary new-answer email.

After building run `pnpm exec vitest run tests/last-place.emitted.test.ts tests/checkout.emitted.test.ts tests/sign-ups.emitted.test.ts`.

## Update to one count of places for all publications of a form

From v0.7.43. There is no migration.

1. Have the owner decide or reject every waiting request on `/agents`. A request to publish a form that has a limit or a deadline names its places in new words now, so one held on v0.7.43 is refused at the yes and must be asked for again.
2. Back up, then switch the Worker and client together on the same stores.

The update sends no mail and changes no answer, order or refund. A form published before the update keeps what its owner was told then: its limit counts from that publication, so the form now shows that limit plus the places taken before it. Places taken since then on earlier publications count too, so some forms are full at once, and some have too many places taken. Those stop selling on every publication and show as closed after the next visit. The minute timer asks Stripe to end the checkouts still open on them, 20 each minute. Nothing that was sold is changed.

Then open every form with limited places in the builder. It shows, for example, **14 of 12 places taken** and how many are too many. Is the number of places wrong, because somebody typed all 12 again after 5 were taken? Publish again with the right one. From then on the number is all places of the form.

### Undo to v0.7.43

v0.7.43 counts every publication on its own. A form published after the update with 12 places and 9 taken would sell up to 12 again there, and so would a full form that somebody reopens or publishes again with 12.

1. Stop agents. Decide or reject every waiting request.
2. Close each form with limited places, or write down how many places are left.
3. Restore the v0.7.43 Worker and client on the same stores.
4. Publish each of those forms again with the places left.

Every form, answer and payment stays, and a form that was full stays closed. When you update again, a publication made on v0.7.43 counts as described above.

After building run `pnpm exec vitest run tests/last-place.emitted.test.ts tests/confirmation-mail.emitted.test.ts tests/checkout.emitted.test.ts`.

## Update to forms that move in and tell their places, confirmations and stops

From v0.7.42. There is no migration.

1. Have the owner decide or reject every waiting request on `/agents`. A request to refund, to send a follow-up or a reminder, or to take back an import names its facts in new words now, so one held on v0.7.42 is refused at the yes and must be asked for again.
2. Let running imports, and imports being taken back, finish.
3. Back up, then switch the Worker and client together on the same stores.

The update sends no mail. An order partly refunded before its confirmation went out gets none; its submission says why. In the first minutes the minute timer closes forms whose deadline has passed. A part-refunded order holds its place again, so read the limits of every form with limited places. An agent's deadline with a time offset, such as `18:30-08:00`, was compared as text before this version: publish such an open form again.

In v0.7.43 itself an earlier publication keeps selling on its own count of places. The update above ends that.

### Undo to v0.7.42

1. Stop agents. Decide or reject every waiting request.
2. Let running imports, and imports being taken back, finish.
3. Restore the v0.7.42 Worker and client on the same stores.

Every form, answer, payment and recorded stop stays, and a form that its deadline closed stays closed. v0.7.42 gives the place of a part-refunded order free again, so a limited form can sell it once more: close the form first if it is full. It does not say who got no confirmation, and a contact file no longer records a stop.

After building run `pnpm exec vitest run tests/last-place.emitted.test.ts tests/confirmation-mail.emitted.test.ts tests/sign-ups.emitted.test.ts tests/moving-in.emitted.test.ts`.

## Update to an owner's own agent, a yes without mail and the import switch

From v0.7.41. Back up, let the updater apply `0094_business_open_and_import_switch.sql` after 0093, then switch the Worker and client together on the same stores. The migration adds two empty tables and changes no row. v0.7.41 runs on the migrated stores. Requests held before the update still wait and can be decided.

In a Pencil linked to a Business, a yes now needs a session that shows its person: a signed Open from the Business, or an emailed link used after the update. Sessions from before the update read and pause. Ask the owner and every approver to sign in once more. Where mail is off, the owner uses Open.

No key exists until an owner makes one, and imports by agents stay open until an owner turns them off. Setting `RER_IMPORT_DOOR` to `off` closes them for the whole installation, whatever the page says.

### Undo to v0.7.41

1. Stop agents. Stop the owner's own keys at `/agents/keys`. v0.7.41 refuses every such key, and a key you leave would work again after the next update.
2. Decide or reject every waiting request, so that none made with an own key is left to a version that does not know such keys.
3. Restore the v0.7.41 Worker and client on the same stores. Keep the two tables and the migration ledger.

On v0.7.41 the import switch means nothing, so take `pencil.imports.write` back from an agent that should not import. Every signed-in owner can decide again, also after `rer signin`. Forms, answers, payments and recorded stops stay as they are. After coming forward again an import switched off is still off.

After building run `pnpm exec vitest run tests/moving-in.emitted.test.ts tests/response-context.emitted.test.ts tests/fixed-offer.emitted.test.ts`.

## Update to forms that keep the last place, the confirmation and the stop

From v0.7.40. Switch the Worker and client together on the same stores. No migration. Requests held before the update still run once approved, and a checkout that was open before it is ended like any other when the last place is paid.

Before you update, look at each published form that sends a confirmation email. On Managed hosting those emails now leave, so read the subject and text once more. A confirmation that did not leave before the update is not sent afterwards. Afterwards check the installed guide, the OAuth resource metadata and a fresh MCP `tools/list`. `pencil.signups.read` is new, and no agent has it until the owner grants it. Agents that hold `pencil.flows.write` gain `set_messages`. Agents that hold `pencil.audience.write` can now stop email for an exact address, and agents that hold `pencil.movements.read` can read a whole form in one call.

### Undo to v0.7.40

1. Stop agents. Decide or reject every waiting request. v0.7.40 refuses a publish request made on v0.7.41 for a form that takes payment or sends a confirmation, and does not know a held `set_messages` or `sign_ups` request or a stop by address.
2. Finish or undo a running Jotform import. v0.7.40 cannot continue it. Forms and answers already moved in stay.
3. Finish due erasures. In an agent's decided requests v0.7.40 does not clear the words it searched answers for, or an address it stopped email for.
4. Take `pencil.signups.read` back from every agent. It means nothing to v0.7.40, and would count again after the next update.
5. Restore the v0.7.40 Worker and client on the same stores.

Every payment, answer, ended checkout and recorded stop stays. A person who asked for no more email stays opted out. On v0.7.40 a payment for the last place no longer ends the other open checkouts, a buyer whose card was refused gets no way back from the return link, and confirmations through the Managed relay do not leave.

After building run `pnpm exec vitest run tests/last-place.emitted.test.ts tests/checkout.emitted.test.ts tests/confirmation-mail.emitted.test.ts tests/invitation-jobs.emitted.test.ts tests/payment-period.emitted.test.ts`.

## Update to a first screen that says who the team knows

From v0.7.39. Switch the Worker and client together on the same stores. No migration, no new scope and no agent tool change. Then read the first screen of each open form. To say what the details are for, add helper text and publish.

For undo, restore the v0.7.39 Worker and client on the same stores. Nothing else needs to run, and forms read as they did before, including “anonymous” where that is not true.

After building run `pnpm exec vitest run tests/cancellation.emitted.test.ts tests/response-context.emitted.test.ts`.

## Update to requests that wait 30 days

From v0.7.38 this applies migration 0093. Before you update, decide what is waiting on /agents, or expect the agent to ask again. The update ends every request that is still waiting. Nothing runs from it, the page says the update ended it, and asking again works.

First decide or reject what is waiting on /agents. Pause agents, stop the minute timer and other writers, let running sends finish and back up D1. Apply 0093_agent_saved_authority.sql after 0092 and switch the Worker and client together on the same stores, then resume. Check the installed guide, the OAuth resource metadata and a fresh MCP tools/list. No scope is new, but agents that hold pencil.flows.write gain set_answer_mail and those that hold pencil.flows.read gain answer_mail, which shows the names of teammates who get mail.

### Undo to v0.7.38

Follow this order.

1. Stop agents. Decide or reject every waiting request, and let approved sends go out. **An approved send that still waits is cancelled by the undo, not sent.**
2. Install v0.7.38, Worker and client together, on the same stores. Keep migration 0093.
3. Wait until v0.7.38 is serving.
4. Run this statement once on the installation’s own D1 database. For a hosted copy, set the `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` you deploy with. The deploy plan names the database on its `D1 database:` line, and `pnpm exec wrangler d1 list` lists the databases of the account.

   ```sh
   pnpm exec wrangler d1 execute YOUR-DATABASE-NAME --remote --command "UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1;"
   ```

   For a local install, run it in the checkout:

   ```sh
   pnpm exec wrangler d1 execute DB --local --command "UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1;"
   ```

5. Check with one agent read, such as `pencil.flows.list`.

Without step 4, agents get `policy_unavailable` until the company policy changes. People are not affected: the pages and public forms work.

Requests made on v0.7.39 cannot run on v0.7.38, and agents need new access tokens. Closed requests stay closed and mail settings stay as they are. Updating again needs no further step.

After building run `pnpm exec vitest run tests/answer-mail.emitted.test.ts tests/cancellation.emitted.test.ts tests/follow-up.emitted.test.ts`.

## Let an agent move a company in

From v0.7.37 there is no migration. `pencil.imports.read` and `pencil.imports.write` are new, so no issued grant can import when the Worker changes. Agents that already hold form write and publish grants can now also edit and publish an imported form, and agents with `pencil.responses.read` can read imported answers when they ask for them. Switch the Worker and client together, then check the installed guide, OAuth resource metadata and fresh MCP `tools/list` at the intended origin. The `standard` policy rule decides each import call, and `destructive` decides undoing a finished import.

Undo is v0.7.37 on the same stores. First stop agents, finish or undo every import, decide held import requests and wait for one run of the minute timer. v0.7.37 refuses such a request and would keep the files it carries. What this version imported then stays: forms, publications, answers, results, the ledger and erasure keep working, and published links stay open. The agent can no longer import, or edit or publish an imported form. People still can. In v0.7.37 do not import a further export of a form already here: it makes a second form with every answer again, including those of anyone erased since. Do not undo an import there after a later export added answers or the form was published: it removes answers and then stops part way. Return to v0.7.38 for both. The [conditions for undoing v0.7.37 itself](#let-an-agent-hand-requests-to-a-help-desk) still hold.

After building run `pnpm exec vitest run tests/moving-in.emitted.test.ts`.

## Let an agent hand requests to a help desk

From v0.7.36 there is no migration. `pencil.addresses.read` is new, so no issued grant can read an address when the Worker changes. Agents that already hold `pencil.audience.write` gain `record_support_ticket` and `stop_email`. People who answered before the switch did not see the new privacy wording about reply addresses. Switch the Worker and client together, then check the installed guide, OAuth resource metadata and fresh MCP `tools/list` at the intended origin. The `sensitive` policy rule decides each read. A recorded ticket is what the agent reported. Pencil does not check it, and it is not proof of contact. It reuses the follow-up's handoff state, so exports and archives already carry it.

Before undo, stop agents and list `pencil.flows.follow_up_queue` for `check_support_ticket`. The earlier Worker keeps those items open but does not know the ticket, and would offer its own follow-up email where the person permitted one. Finish each ticket and close its item, or close it in the submission inbox with the ticket in the outcome. Decide held publish requests too, because v0.7.36 cannot match their longer summary and refuses them. Publish requests held before the upgrade still run once approved. Then restore only the v0.7.36 Worker and client on the same stores. Coming forward again shows every recorded ticket. The earlier privacy lookup does not list tickets, so check the help desk separately for erasures made in between.

After building run `pnpm exec vitest run tests/support-handoff.emitted.test.ts`.

## Let an agent carry sign-ups to other tools

From v0.7.40 there is no migration. `pencil.signups.read` is new, so no issued grant can list people when the Worker changes. Grant it only to the agent that carries sign-ups for the owner. The `sensitive` policy rule decides each read, and a held read stores no answer or address in the approval. People who answered before the switch did not see the new privacy wording about it. Switch the Worker and client together, then check the installed guide, OAuth resource metadata and fresh MCP `tools/list` at the intended origin.

Undo is [v0.7.40 on the same stores](#undo-to-v0740). It simply lacks the tool. Nothing the read returned is kept in Pencil. Copies in other tools stay there.

`pencil.outside.list` needs no migration either and stores nothing. Its scope `events:read` is an ordinary read. v0.7.40 lacks the tool, so after an undo the agent hears of a sign-up in its next planned session.

After building run `pnpm exec vitest run tests/sign-ups.emitted.test.ts`.

## Let an agent find orders and request refunds

From v0.7.35 there is no migration. `pencil.orders.find` and `pencil.refunds.write` are new, so no issued grant changes when the Worker does. Switch the Worker and client together, then check the installed guide, OAuth resource metadata and fresh MCP `tools/list` at the intended origin. Each tool is listed only when the signed policy has a rule for its whole class (`sensitive` or `money`) or for `*`. Grant the two separately: an agent can look up orders without being able to request refunds. Check the signed policy's `money` rule before granting the second one. Without a limit chosen by the owner, keep it on approval. The Stripe key needs write access to Refunds, as for the owner's own refunds.

Before undo, stop agents and decide or reject every held `refund_order` request. Restore only the v0.7.35 Worker and client on the same stores. Refunds, reservations and movements stay valid because the native refund records them. The earlier Worker cannot clear an address kept in a decided search or refund request, so complete due erasures first, and repeat any made in between after coming forward. Never repeat a refund to undo a release.

From v0.7.37 `buyer_orders` also accepts a message's `responseId`, and `stop_email` joins the existing `pencil.audience.write` grant. It can only record an opt-out. There is no migration. An earlier Worker keeps every recorded opt-out and simply lacks the tool.

After building run `pnpm exec vitest run tests/buyer-orders.emitted.test.ts`.

## Upgrade or withdraw period money reads

For the earlier schema step, follow the same access inventory, stop and isolation procedure above. Upgrade from v0.7.33 at `41eab8dd47d30d90373194c45dfe96d3b11404a3`. Pause agents, timers, checkout and return paths, form writers and webhook delivery. Drain requests and back up D1, R2, private settings and the migration ledger. Rehearse on an empty restored installation. Apply `0092_payment_period.sql` after 0091 before switching the Worker, client and archive tooling together. It adds two ledger indexes and anonymous change marks by publication and UTC day. It copies no amount, order, payer or provider identity, rewrites no movement and changes no grant. Upgraded movements keep their recorded dates; rows from before the ledger upgrade stay dated by their last change and are counted as such. A restore clears the clock's random epoch, ending every period continuation sealed before it; the next multi-part read gives it a new one.

Read [recorded money by period](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/build-a-form.md#take-a-payment) natively first, then compare the same window with Stripe as the owner. Enable `pencil.movements.read` separately under signed sensitive policy only for approved managers. Existing `pencil.payments.read` and `pencil.orders.read` grants gain nothing. The comparison makes read-only Stripe list requests and never refunds, retries or replays.

For local evidence keep the starting commit's built `dist/`, `migrations/core/` and `agent-surface.json` in one directory. Use fictional disposable stores and intercepted network traffic only.

```sh
pnpm typecheck
pnpm exec vite build
pnpm exec vitest run tests/payment-period.emitted.test.ts tests/payment-support.emitted.test.ts --maxWorkers=1
node --experimental-strip-types scripts/payment-period-undo.check.mjs /path/to/predecessor
node --test scripts/deployment-data-custody-replay.check.mjs
```

The rehearsal upgrades a store holding a paid order and 300 older orders, reads a day and a multi-part month, returns to the predecessor, records a refund of an older order and an erasure there, and comes forward again.

For undo, pause and drain again. Repeat the access checks above and keep agents stopped. Leave approvals with their approvers. Discard partial period exports. Restore only v0.7.33 on the same stores. Keep 0092, its indexes and triggers, matching archive tools, payment evidence, erasures and decisions. The triggers keep marking changes under the predecessor, so a continuation sealed before the undo is refused after the return. The predecessor's Payments page shows its earlier total-only reconciliation, which can report a match for different orders; do not rely on it. Never rewind data, refund, or replay payments or messages.

## Upgrade or withdraw single-attempt payment support

Upgrade from v0.7.32 at `56359664a11644a3d6608320681b6899a03cf630`.

Pause agents, timers, payment routes, form writers and webhook delivery. Drain requests and back up D1, R2, private settings and the migration ledger. Rehearse on an empty restored installation. Apply `0091_payment_support.sql` after 0090 before switching the Worker, client and archive tooling together. It assigns random support codes only to retained current attempts with matching payment evidence. It never reconstructs missing attempts, quotes of earlier replacements or verified ends. Missing history stays unavailable. Preserve the unique lookup index. No grant changes automatically.

Check [one incoming payment](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#check-one-payment-attempt) with the native owner first. Enable `pencil.orders.read` separately under signed sensitive policy only for approved managers. Restrict human approval and review access. These private records may contain the submitted code but retain no payment result. Erasing the response removes the attempt and scrubs its code from decisions. The private whole-data archive retains codes and evidence with their attempts. Keep it protected and honor subsequent erasures before using any restore. Ordinary ledger and privacy exports omit support codes. Keep codes out of request URLs, traces, analytics and logs.

Resume signature-checked delivery before reopening checkout. A prior unchanged Checkout completion or asynchronous success can leave a cancelled order uncertain. Check the exact session and event under separate owner authority. Never manufacture a settlement from a stored event ID, edit a receipt or replay a charge. Do not request redelivery or replay events. If the provider independently delivers the same event again, only fresh verification against the exact current cancelled session can promote an unchanged receipt to a capture once. Old unchanged events lack attempt attribution. They can prevent confirmation of an unpaid end even on a replaced attempt. A paid replacement cannot resolve the earlier attempt. Keep missing or conflicting evidence on hold, including a late capture for a replaced attempt.

For local evidence keep the starting commit’s built `dist/`, `migrations/core/` and `agent-surface.json` in one directory. Use fictional disposable stores and intercepted network traffic only.

```sh
pnpm typecheck
pnpm run build
pnpm exec vitest run tests/payment-support.emitted.test.ts tests/checkout.emitted.test.ts tests/fixed-offer.emitted.test.ts tests/response-context.emitted.test.ts tests/resume-reminders.emitted.test.ts --maxWorkers=1
node --experimental-strip-types scripts/payment-support-browser.check.mjs
node --experimental-strip-types scripts/payment-support-undo.check.mjs /path/to/predecessor
node --test scripts/deployment-data-custody-replay.check.mjs
```

The browser check accepts an installed Chromium path as its first argument. The upgrade rehearsal retains one store through application undo and forward return. It seeds an older unchanged event because the starting Worker already handles fresh signed late captures.

For undo, pause and drain again. Revoke the dedicated scope and outstanding consent, reject pending support approvals and keep agents stopped. Restore only the starting application on the same stores. Keep 0091, matching archive tools, payment evidence, erasures and decisions. The end and erasure triggers remain active even on the predecessor. Keep create and expiry claims, operation hashes, end fences and prior decisions intact. A claim timeout does not establish a provider outcome. Reconcile outstanding attempts under separate owner authority before reopening. The predecessor cannot issue codes or fence ambiguous unchanged events. Keep checkout including returns, reminder handoffs, webhook processing and payment writes stopped until the guarded Worker returns. Verify the original code, settlement, duplicate handling, erasure and current authority before restarting. Never rewind data or replay messages or payments.

## Check and withdraw response context paging

Review [which answers an agent can read](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#which-answers-can-an-agent-read) before enabling either read grant. Ordinary form read already exposes released open text, including personal details. With agents, writers and timers paused, drain calls and back up the stores, migration ledger and private settings. Apply `0090_response_context.sql` after 0089 before switching Workers. It adds views and triggers for the existing reporting generations without changing answers, orders, history or grants. The reporting log can retain workspace, revision, response eligibility time and generation after erasure. It stores no answer, response ID, amount or payment state. Protect the log and backups because times can be correlated. Discard in-progress context selections. Verify approval, scopes and consent before starting fresh.

Keep the unmodified predecessor’s `dist/`, `migrations/core/` and `agent-surface.json` together. Run `pnpm build`, then `pnpm exec vitest run tests/response-context.emitted.test.ts tests/fixed-offer.emitted.test.ts --maxWorkers=1` and `node --experimental-strip-types scripts/response-context-undo.check.mjs /path/to/predecessor`. These checks use disposable stores, fictional data and intercepted network requests. The payment journey checks that replacing one of four eligible responses after the first two have been read forces a restart while ordinary text paging continues.

For same-store undo, pause and drain again. Restore only the application at `693684e3c38661e0bd1a8eec9f9eb31f30f50591`. Keep 0090 and the matching archive tools, all decisions, erasures and current payment records. The earlier Worker cannot detect changes in payment eligibility across pages. Keep sensitive response access paused or revoke the grant and outstanding consent until the guarded Worker returns. Discard all existing context pages on either switch. Never rewind data or replay checkout or messages.

## Check and withdraw buyer checkout changes

For v0.7.31, upgrade from v0.7.30 at `e69c3ee0fc877b76f8a52b6c38fed996555c195a`. Pause writers, timers and agents, drain in-flight requests and back up private settings, D1, R2 and the migration ledger before switching. Apply `0089_checkout_attempts.sql` after 0088 and use the matching Worker and archive tools together. It records existing session ownership without guessing an operation time or unpaid end. Older or restored orders without sufficient evidence stay blocked. The archive omits checkout URLs, return credentials, operation hashes and claims. Erasing a response removes its attempts.

Switch the app, embedded forms and any custom clients together. A private return now reads status. An eligible checkout reminder offers a choice. Never call End on page load or automatically submit a replacement. Keep existing invitation, reminder and payment permissions separate.

Check Payments for outstanding attempts and conflicting references. Older cancelled or expired rows lack a verified end. An old record with no session ID cannot safely retry creation. A signed settlement that names such an order but cannot be tied to a session leaves a reference for investigation. A later contradictory settlement for a replaced attempt must never be credited to its successor. Reconcile the exact Stripe session, event, mode, payment and response before taking further payment. Keep ambiguous orders on hold. Do not infer expiry from age or automatically refund, retry or clear a conflict. Only an identical create on the original attempt within 23 hours of commit can be recovered. A lost in-flight claim may need a minute. A buyer can retry an unconfirmed end on the same session. Check signed settlement after any interruption.

For local proof keep the predecessor’s built `dist/`, `migrations/core/` and `agent-surface.json` in one directory. Build the new version with `pnpm build`, then run `pnpm exec vitest run tests/checkout.emitted.test.ts tests/resume-reminders.emitted.test.ts tests/fixed-offer.emitted.test.ts --maxWorkers=1` and `node --experimental-strip-types scripts/checkout-undo.check.mjs /path/to/predecessor`. The rehearsal uses disposable storage and intercepted Stripe requests. It crosses upgrade, undo and forward return on one store, then checks erasure.

For same-store undo pause and drain again. Keep 0089, the newer custody tools, prior decisions, attempts, erasures and opt-outs. Restore only the v0.7.30 application on the same stores. Keep payment submissions, returns, reminder handoffs, webhooks and checkout writes stopped on it. It cannot enforce these guards. Retain incoming payment evidence for reconciliation on the compatible Worker before resuming. Never roll back the data, replay mail or start another payment to test recovery.

## Check and withdraw form history

For an upgrade from v0.7.29, pause agents, stop the minute timer and all writers, drain running calls and back up. Apply `0088_flow_admissions.sql` after 0087. The migration creates two empty tables. Do not backfill them. Pencil cannot reconstruct addresses erased before 0086. Reconcile those exclusions independently before authorizing new recipients. The existing publication dates remain evidence. Current status, old audit entries, response counts and missing saves cannot reconstruct earlier admission changes or requests. Check [dated admission](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#which-offer-could-someone-start) and a known reminder request with their independent grants. No authority is added or mail queued by this migration.

For a local rehearsal retain the unmodified v0.7.29 predecessor’s built `dist/`, `migrations/core/` and `agent-surface.json` in one directory. From the candidate with the pinned runtime run `pnpm run build`, then `node --experimental-strip-types scripts/history-upgrade.check.mjs /path/to/predecessor` and `pnpm test history.emitted fixed-offer.emitted invitation-jobs.emitted reminder-recovery.emitted resume-reminders.emitted --maxWorkers=1`. These use disposable stores, synthetic signed requests and intercepted network traffic. Check archive preservation with `node --test scripts/deployment-data-custody-replay.check.mjs`.

For same-store undo, pause agents and stop writers and timers again. Drain calls, resolve unwanted pending decisions and deliveries, and back up. Return only the application to `8935fbd2b5788fa4c1e3d88c6f42a86bd52fa323`. Leave 0088, its triggers, migration-aware archive tools, private settings, opt-outs, erasures, exclusions, decisions and attempts in place. The old application loses the new reads, but the triggers continue recording changes and removing ended reminders on contact erasure. Use the 0088-aware tools for privacy exports of ended reminders and for backups. Keep changes of address and erasure on code that maintains the 0086 exclusion list and restore checkpoint. No save, link or expired permission is recovered. Never rewind a snapshot or replay mail. On either version [check pairing, grants, consent, job, decisions and deliveries](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#before-resume) independently before Resume. Business Stop alone cannot confirm detachment, withdrawal or permanent revocation. Only a confirmed rate limit with a fresh authorized review after backoff and before expiry permits a new decision.

## Check and withdraw new-recipient invitations

For v0.7.28, apply `0086_invitation_jobs.sql` before starting the Worker. It adds lookup indexes, a private pairing generation, an empty workspace exclusion table and cleanup of completed private proposals. Existing invites and reminder choices stay in place. Confirm the signed company pairing, active sponsor, respondent mail configuration and external policy for **new** recipients. Run `pnpm run build` then `pnpm test invitation-jobs.emitted` for signed synthetic [invitation and response checks](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#invite-someone-new) with intercepted mail.

Protect backups like the contact directory. Address replacement and erasure retain a workspace-scoped email fingerprint solely to refuse future agent enrollment. A guessed address can be compared to it. Pencil cannot reconstruct addresses erased before this migration. Check earlier suppressions independently before authorizing a new recipient. Human proposals retain private input while pending. Decision or expiry clears it. The timer requires live signed evidence, including the door's 30-day replay window, for delayed attempts.

For same-store undo, pause agents and stop the minute timer and other writers. Reject pending new invitations at `/agents`, revoke their grants and consents, drain running attempts and back up. Review outstanding requested reminders separately. With writes stopped, cancel only outstanding deliveries for these jobs and verify the count is zero.

```sql
UPDATE mail_deliveries SET status='cancelled', reason='Invitation withdrawn',
  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE status='pending' AND participant_id IN (
  SELECT p.id FROM invitation_participants p JOIN invitation_launches l ON l.id=p.launch_id
  WHERE json_extract(l.policy_json,'$.job') IS NOT NULL);
SELECT count(*) FROM mail_deliveries d JOIN invitation_participants p ON p.id=d.participant_id
  JOIN invitation_launches l ON l.id=p.launch_id
  WHERE json_extract(l.policy_json,'$.job') IS NOT NULL AND d.status IN ('sending','pending');
```

Restore application commit `6c48781391cf853b429f3e1d9847978f6dd7bb26` on the same stores. Retain migration 0086, migration-aware archive tooling, contacts, exclusions, opt-outs, erasures, responses, attempts and audit. The older app cannot maintain the new exclusion list. Keep address changes, contact removal and privacy erasure off the old Worker. Use the updated Worker with agents and timers paused to handle those requests on the same stores. If old code processed removals, reconcile them independently before allowing enrollment. Do not roll the database back to a snapshot. For disaster recovery, use a fresh export with writers stopped and supply the latest same-installation archive as `--journal`. An archive keeps the fingerprints but omits the pairing generation, invitation tokens and live authorizations. Restoring an older export alone can lose later exclusions. Sent invitations keep their native lifetimes. Never resend an unknown attempt. Review other queues before restarting timers.

## Withdraw reminder recovery

Apply `0087_reminder_recovery.sql` after 0086 with writers stopped. It adds nullable timing and manager fields and guards for revocation and withdrawal. It cancels previously queued voluntary reminders because their original pairing cannot be verified. Review outstanding work before upgrading. Earlier rejections remain terminal. It queues nothing. Check historical suppressions independently for addresses erased before 0086. Use `pnpm run build` then `pnpm test reminder-recovery.emitted resume-reminders.emitted invitation-jobs.emitted --maxWorkers=1` for the signed local journeys. See the [manager procedure](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#help-someone-finish-a-form-or-checkout).

Pencil records a confirmed rate limit as a rejected attempt with reason `rate_limited` for compatibility with 0085. The door reports `rate_limited` and the earliest possible `retryAt`. HTTP Retry-After accepts delay seconds or a GMT date. Without a header Pencil waits one minute. An invalid or overflowing value disables recovery. A deadline at or after expiry leaves no recovery window. No backoff extends consent. A lost acknowledgement or interrupted claim remains unknown even if mail never left the Worker.

For same-store rollback to `91211393b0e2279a489f394bd64399be58956334`, pause agents, stop the minute timer and new requests, reject pending reminder approvals, revoke their grants and drain running calls. Stop other writers and back up. With the same database, close outstanding requests before the older Worker can claim a queued retry.

```sql
UPDATE resume_reminders
SET delivery=CASE WHEN delivery='rejected' THEN delivery ELSE 'cancelled' END,
    reason='rollback', retry_at=NULL, due_at=NULL, token_hash=NULL, version=version+1
WHERE delivery IN ('requested','queued') OR (delivery='rejected' AND reason='rate_limited');
SELECT count(*) FROM resume_reminders
WHERE delivery IN ('requested','queued') OR retry_at IS NOT NULL;
```

Verify zero. Restore only the previous application over the same stores. Retain 0087 and the newer archive tools, original saves and orders, exclusions, opt-outs, erasures, decisions, audit and attempt history. Keep accepted and unknown outcomes intact. Never rewind a snapshot, retry an unknown, reinstate a replaced invitation reminder or replay a send. Review unrelated queues before resuming timers. Keep address changes, deletions and erasures on a Worker that maintains the 0086 exclusion list. A later upgrade cannot reopen the closed requests. Before switching forward again, drain or close any new voluntary reminders queued under v0.7.28. The new timer refuses a queue without a recorded manager pairing.

## Withdraw requested reminders

When upgrading from v0.7.26, apply `0085_resume_reminders.sql` before starting the Worker. It leaves existing saves and payments alone. Check the invitation mailbox, sending window, sponsorship and external policy before enabling dispatch. Run `pnpm run build` and `pnpm test resume-reminders.emitted` to exercise the [voluntary reminder](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#help-someone-finish-a-form-or-checkout) with signed synthetic policy and intercepted mail and Stripe requests.

For same-store undo, pause agents in `/agents`, stop the minute timer, reject outstanding proposals, revoke the associated Business consent, stop new requests and drain running attempts. Back up the installation. In the same database, revoke remaining reminder links and cancel unattempted requests. Keep attempted outcomes for reconciliation.

```sql
UPDATE resume_reminders
SET withdrawn_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), token_hash=NULL,
    version=version+1, reason='rollback',
    delivery=CASE WHEN attempted_at IS NULL THEN 'cancelled' ELSE delivery END
WHERE withdrawn_at IS NULL AND (delivery IN ('requested','queued') OR token_hash IS NOT NULL);
SELECT count(*) FROM resume_reminders WHERE delivery IN ('requested','queued') OR token_hash IS NOT NULL;
```

Verify zero before restoring the application at `e3a5d05f129fd69d197961b84dc6093b5471529b` over the same stores. Keep migration 0085, archive column classification, opt-outs, saves, order history and audits. Use the migration-aware archive tools for subsequent backups. Resume unrelated timers only after checking their queues. Never restore old sends or reinstate replaced invitation reminders. Email already attempted cannot be recalled. Reconcile unknowns without resending. Private save links and existing Stripe sessions keep their own lifetimes.

## Verify feedback follow-up

For a focused [agent email follow-up](https://github.com/just-every/run-pencil/blob/v0.7.52/docs/guide/agents.md#follow-up-on-one-request-for-help) check, run `pnpm run build` and then `pnpm test follow-up.emitted`. The test loads that build with a disposable database and intercepts mail at the network boundary. It configures the score rule through MCP, recovers an unassigned request, checks signed policy refresh while approval is pending, and compares the confirmed rate with Results. It exercises autonomous dispatch, review, approval, denial, recipient limits, policy changes, opt-out and consent edits, and restarts the Worker with the same storage. A missing receipt must stay unknown across restart. Only the assigned person can record confirmed contact. Check the minute timer and the respondent mail setting if authorized work stays queued. An owner-only relay cannot deliver these messages.

Run **`pnpm run verify:release` before every release** for unchanged capacity, maximum-isolate memory, browser maximum heap and load workloads/assertions/thresholds. They are absent from CI and default verify. The maintained Base producer at 6b19df1343fe21e38262790185492f46f7eca36b or a descendant runs default verify and declared `verify:release`; either failure blocks release.

`pnpm run release -- --repo . --ref HEAD --project just-every/pencil --repository https://github.com/just-every/run-pencil --onto https://github.com/just-every/run-pencil#main --tag vVERSION --dry-run --output ../pencil-release` (with the committed `RELEASE.json` version) produces one child of the public repository's current `main`, with that commit as its sole parent and a tree equal to the source tree, and runs the complete scanner over it and the public history. Edition baselines retain copied origins, and source checks compare their actual bytes. Require PASS, complete scan, zero findings and zero reviews without exclusions or allowlists. Dry run tags no source commit and pushes nothing; its `PUBLISH.md` holds the fast-forward push. No clause is deferred: `contract-profile.json` declares none, and ANLY-009, NOTIFY-001 and NOTIFY-003 are implemented.

## Hosted operation

`rer deploy --dry-run --environment pencil-check` builds real Worker/assets/migrations and validates deploy.json with zero provider calls. Names have at most 32 characters, start with a lowercase letter and contain lowercase letters or digits separated by single hyphens, with no leading, trailing or repeated hyphens. `pencil-check` is a dry-run example; choose the intended deployment name before creating resources and retain it for all later operations. Validate the intended environment before real deployment.

Actual deployment needs the intended `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `MAIL_FROM` and `MAIL_API_KEY`. Set `OWNER_EMAIL` to the hosted owner’s email, in the shell or the `--env-file`, and run `rer deploy --environment production`; Pencil’s own name for it, `SEED_ADMIN_EMAIL`, is also read and wins when both are given. rer generates hosted `SESSION_SECRET` and one-time `SETUP_TOKEN` when omitted, claims the hosted owner automatically and removes the setup token. Sign in by email at the printed hosted address and finish `/setup`. Updates keep the owner and existing secrets; leave `SETUP_TOKEN` unset after successful retirement. The declaration selects production mail and disables sample data and local capture. Keep secrets out of argv and output. Health does not prove hosted installation, delivery, permissions or capacity. Read docs/HOSTING.md.

The Base importer row identifies public just-every/pencil, whose source is https://github.com/just-every/run-pencil. Point Base at a reachable public guide commit on its `main` and verify its bytes.

## Managed delivery

`pnpm run build:delivery` builds production artifacts and `pnpm run verify:admission` exercises the actual package, signed admission and owner editor at both viewports. The trusted build workflow uses the project’s pinned Node. Apply migrations through `0036_owner_signin.sql` before serving this source. The consumed-claim ledger survives export and restore; initialized stores refuse further claims. Optional management configuration comes from the intended installation’s issuer and origin. A native owner session gates editor configuration; expiry and sign-out revoke the widget. Hosted install, issuer/account configuration and real management-edge proof require the owner.

For recovery into a fresh clone, run `rer install`, copy the archive into private `exports/`, then import before setup or build. The committed `wrangler.jsonc` supplies the schema configuration. Run setup afterwards with the restored owner email.
