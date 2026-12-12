# Pencil: agent instructions

Pencil is a Run Edit Run seed at just-every/run-pencil with the run site run-pencil.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
List new Markdown in `docs/site.json` as a page or GitHub-only file.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Working on Pencil

- Use `rer-setup.json` for owner and mail fields. In the private answers file,
  set `company.name` and `company.timeZone` to the company name and IANA zone.
  `company.offers` is optional and takes objects with a `name`. See `src/first-run.json`.
- When the company's website collects waitlist sign-ups, set
  `company.firstForm` to `"waitlist"` in the deploy answers. The owner opens
  an editable waitlist draft at `/app` and can review it before publishing.
  Company setup otherwise publishes anonymous feedback at `/`. Without
  company content the owner finishes `/setup`. Keep the first-run insert
  atomic and preserve established workspaces.
- For an authorized export of past signups, use **Import a form → Signup CSV**.
  Map work email and the original timestamp. Match optional company, invite code
  and source columns, then check the preview. The import creates a separate
  private draft and closed history. Leave any current form and site unchanged.
  Read back in Results. Retry with the identical file or continue from Import
  history. Reconcile overlapping exports before importing. Use Undo import on
  the matching job before editing its draft.
- Read `CONTRACT.md`, `BASELINE.md`, and `OPERATIONS.md` for Pencil's guarantees
  and commands. Keep clause IDs stable. Regenerate the contract views for
  changed IDs with `node scripts/contract-docs.mjs write CLAUSE`, then run
  the matching `check`. Stage changes before regenerating the edition lock.
- Keep respondent answers out of mail and external tasks. Enforce consent and
  erasure on the server, and preserve the archive's custody rules. Never
  overwrite an existing workspace or replay mail during restoration.
- `agent-surface.json` declares the native tools. Keep version guards and
  sponsor attribution on writes and retain approval and Pause at `/agents`.
- Run affected project tests and `pnpm typecheck` locally. CI runs the full
  verification on the candidate commit. See `docs/HOSTING.md` for upgrades
  and `docs/LOCAL-DATA-RECOVERY.md` for backup and restore.

Lander-Regenerate: node scripts/contract-docs.mjs write BASE-AGENT-001 BASE-AGENT-002 BASE-AGENT-003 BASE-AGENT-004 BASE-AGENT-005 BASE-AGENT-006 BASE-AGENT-007 BASE-AGENT-008 BASE-AGENT-009 BASE-AGENT-010 BASE-AGENT-011 BASE-AGENT-012 BASE-AGENT-013
