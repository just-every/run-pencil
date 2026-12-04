# Pencil: agent instructions

Pencil is a Run Edit Run seed at just-every/run-pencil with the run site run-pencil.com.
Run commands from the seed root with Node 22 or later. In a package-pinned
seed, `rer VERB` means `npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`,
where `PIN` is the exact `@runeditrun/rer` version in `package.json`.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Start from a fresh checkout of the chosen public release. Read `rer-setup.json`
and the seed's notes below. Fill in the declared answers from approved company
records, including the owner's mailbox, and use the seed's defaults where
appropriate. Keep the JSON answers file outside the checkout with mode 0600.
Let rer generate fields the manifest marks as generated.

```sh
rer install
rer setup --answers PATH --non-interactive
rer dev
```

Check the local owner session using `RER_OPEN` and complete the seed's
first-run setup and initial content from the approved answers. Share
`RER_READY` and the verified handover steps with the owner. Share `RER_OPEN`
only privately with the owner. Keep private answers, credentials and links
out of Git and logs. Check source changes from setup for approved public
branding and content. Obtain owner approval before connecting live accounts,
granting agent access, sending real messages, incurring charges or deploying.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the tests
your change touches and `rer build`. Exercise the affected journeys. CI runs
`rer verify`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

Every private route and server function checks the native session and role
itself; a route guard is not enough. A lookup by a request-derived name uses
`Object.hasOwn`. Deploy secrets and mail settings go in a private mode-0600
`--env-file`, never in deploy.json or on a command line.

## Take an update

Read the target tag's release notes (RELEASE.json and CHANGELOG.md in a
published seed) and confirm its provenance. Record the current
commit, back up the installation and rehearse restore as described below.
Commit the owner's source changes before creating a separate update worktree.
Replace `vX.Y.Z` with the exact seed release tag:

```sh
git worktree add -b review-update ../seed-update HEAD
cd ../seed-update
git fetch https://github.com/just-every/run-pencil.git refs/tags/vX.Y.Z
git merge-base HEAD FETCH_HEAD && git merge FETCH_HEAD
```

Merge when the release and checkout share Git history. For a managed copy
with separate history, use its documented updater, or review the diff between
the previous and target release and apply it on the candidate. Preserve owner
changes, settings and applied migration files. Rehearse a schema change by
restoring at the old revision first, then switching to the candidate in that
disposable checkout. Run the candidate's `rer install` and `rer setup` with
the same local owner and origin to apply pending migrations. Check the
restored data, sign-in, owner requirements and affected journeys. Stop the app,
refresh the edition source lock if present, then run `rer verify`. Keep the
pre-update source and tested backup together for rollback.

Once the owner approves the cutover, stop the app and take a fresh backup.
For a local install, return to the original checkout and run
`git merge --ff-only review-update`, then repeat the tested install, setup
and sign-in checks there. If the owner branch has changed, reconcile the
candidate and rehearse again. For hosted cutover, follow the seed's
deployment procedure with the approved environment and credentials.

A seed release may already carry its new rer pin. For a separate pin move
with recorded agent-door copies, use a public Base checkout. From the seed
root, run:

```sh
git clone https://github.com/runeditrun/base.git ../base
node ../base/foundation/pin-move.mjs --to VERSION
```

Use the target rer version for `VERSION`. Review the reported edition
migrations and pass `--edition-migration ID` for the ones the owner approves.
Run the seed's door tests. For an edition with a source lock, stage the
reviewed source changes and run `rer run source:lock` if declared, or use
the seed's documented lock command. Run its source check after locking.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Use the product’s signed-in move-in flow to review and reconcile
incoming records.
List new Markdown in `docs/site.json` as a page or GitHub-only file.

## Back up and restore

Stop running dev and preview servers before taking a local backup.

```sh
rer export --output exports/before-change.rer
```

Keep the archive private, encrypted and separate from the installation.
Record its checksum, source revision and rer pin. For a restore drill, make
a separate empty checkout at the recorded revision. Use local-only setup
answers for the drill. Stage a mode-0600 copy of the archive under its
`exports/` and run:

```sh
rer install
rer import --input exports/before-change.rer --yes
rer setup --answers PATH --non-interactive
rer dev
```

Check records, attachments and owner access. Sessions and credentials stay
outside the archive. Before a real cutover, confirm how staff will receive
fresh invites and which provider connections and agent grants require
renewed approval. Keep private settings separately. If recovering an older
archive, follow the seed's erasure policy and use a later erasure journal
with `--journal` when available. Keep the live installation intact during
the drill.

Plain `rer export` backs up the local copy. For a hosted install, use the
seed's documented hosted backup and restore for the correct environment.
Run `rer describe` to inspect the seed's capabilities. Some seeds support
`rer export --target remote` through their adapter.
Verify coverage of databases, files and other durable data before relying
on a hosted backup. A database-only dump leaves object storage behind.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Working on Pencil

- Use `rer-setup.json` for owner and mail fields. In the private answers file,
  set `company.name` and `company.timeZone` to the company name and IANA zone.
  `company.offers` is optional and takes objects with a `name`. See `src/first-run.json`.
- Company setup publishes an anonymous feedback form at `/` and opens the
  owner dashboard at `/app`. Without company content the owner finishes `/setup`.
  Keep the first-run insert atomic and leave existing workspaces alone.
- Read `CONTRACT.md`, `BASELINE.md`, and `OPERATIONS.md` for Pencil's guarantees
  and commands. Keep clause IDs stable. Regenerate the contract views for
  changed IDs with `node scripts/contract-docs.mjs write CLAUSE`, then run
  the matching `check`. Stage changes before regenerating the edition lock.
- A paired agent requests scoped access with `rer business call app.access`
  for Pencil's installation and the scopes it needs. The owner approves under
  native authority. See the [paired Business door](https://github.com/runeditrun/agent-harness/blob/d988a618fe3654f82ce77114d139969b72731bf5/skills/operate/SKILL.md#the-door).
- Scheduled work needs its own approved authority and limits. See the
  [scheduled work guidance](https://github.com/runeditrun/agent-harness/blob/d988a618fe3654f82ce77114d139969b72731bf5/skills/manage-on-schedule/SKILL.md#scheduled-authority).
- Keep respondent answers out of mail and external tasks. Enforce consent and
  erasure on the server, and preserve the archive's custody rules. Never
  overwrite an existing workspace or replay mail during restoration.
- `agent-surface.json` declares the native tools. Keep version guards and
  sponsor attribution on writes and retain approval and Pause at `/agents`.
- Run affected project tests and `pnpm typecheck` locally. CI runs the full
  verification on the candidate commit. See `docs/HOSTING.md` for upgrades
  and `docs/LOCAL-DATA-RECOVERY.md` for backup and restore.

Lander-Regenerate: node scripts/contract-docs.mjs write BASE-AGENT-001 BASE-AGENT-002 BASE-AGENT-003 BASE-AGENT-004 BASE-AGENT-005 BASE-AGENT-006 BASE-AGENT-007 BASE-AGENT-008 BASE-AGENT-009 BASE-AGENT-010 BASE-AGENT-011 BASE-AGENT-012 BASE-AGENT-013
