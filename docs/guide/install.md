# Install and run locally

This page takes you from the Pencil source code to a working copy on your own computer, with your first owner signed in and your workspace set up. Nothing here touches Cloudflare or sends real email. When you are ready to go online, continue with [Hosting on Cloudflare](hosting.md).

## What you need

Use macOS, Linux or Windows with WSL2, as on the Run page. Git is required; rer brings Node and pnpm.

- **Git, for the one line below.** The line installs rer with its own Node when Node 22 or later is missing. The installer leaves your shell PATH unchanged. For source checks, use the exact Node and pnpm versions in `package.json`.
- **rer, the Run Edit Run command.** The one line below fetches it for you. In the source folder it runs the exact `@runeditrun/rer` version in Pencil's `package.json` and lockfile. `rer --version` can show the global launcher and checkout versions separately; a difference does not change the checkout pin. Do not change that pin to match your global launcher.
- **The source code.** The one line below clones it from https://github.com/just-every/run-pencil into `run-pencil`.

rer installs Pencil's pinned runtime and pnpm for its own commands. It does not put Node, npm or pnpm on your shell PATH. Ordinary install, setup, build and dev commands below use the installed rer command. Starting Pencil prepares a local owner automatically; choosing your own local owner details first is optional (below).

## Start Pencil on your computer

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-pencil
```

Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-pencil` does the same. If the installer prints a line that puts `rer` on your PATH, run that line too. To start it again later, run the same line from the same folder, or `cd run-pencil && rer dev`. To set Pencil up without starting it, use `setup` in place of `dev`.

`rer dev` installs the exact locked dependencies, applies local migrations and prepares a local owner on first launch. It then prints the app’s address and a `RER_OPEN` link that opens it signed in. Later launches keep your owner, data and private settings, and apply any migration a newer source added before serving. To move to a newer Pencil, follow [Upgrading a local install](#upgrading-a-local-install). To choose local owner details, optionally run `rer setup --owner-email you@example.com --owner-name "Your Name"`; no separate setup command is needed for the normal launch.

Setup writes a private `.dev.vars` file. Keep it private. It holds your local secrets. Stop `dev` with Ctrl-C, or with `rer dev --stop`.

### Use the pinned tools through npm

If you already have a Git checkout, install the launcher with `npm install -g @runeditrun/rer`, then run `rer dev` from the checkout root. The launcher can start under Node 22 or later. The project runs under the exact `engines.node` version and uses the `packageManager` version from `package.json`.

If rer cannot fetch either version and your npm registry is reachable, put both pins on PATH for the command:

```sh
npm exec --yes --package=node@22.20.0 --package=pnpm@10.12.4 -- rer dev
```

Use your checkout's pins if they differ from the example. To run source checks the same way, replace `rer dev` with the project command, such as `pnpm typecheck`.

### Run in a container

Use an init process that reaps exited children, such as Docker's `--init`. If setup claims the owner and then reports `Your application is running locally failed (Error).` in a container, check for defunct `workerd` or `esbuild` children under PID 1. Run the launcher under Tini in subreaper mode. On Codex Cloud, the installed `docker-init` command is Tini:

```sh
docker-init -s -- npm exec --yes --package=node@22.20.0 --package=pnpm@10.12.4 -- rer dev --foreground
```

Use `tini` in place of `docker-init` where that is its installed name. This retries setup with the saved owner and data. Keep the foreground process running while you open the private owner link in a browser on the same computer.

## Sign in and finish setup

1. Open the `RER_OPEN` link that `dev` printed, on the computer that runs it. The link carries a private key for this copy, and it signs you in as the local owner.
2. You arrive at `/setup`. Enter your **Business name** and choose your time zone, then continue.

Local mail is silently suppressed. The nav and title read **Pencil Dev**. Use `rer demo` for a disposable **Pencil Demo** with the Aurora Coffee sample workspace; demo reads are real and effects that reach people return success without sending.

You land in the operator app, at `/app`, with an empty workspace. There are no sample flows and no sample responses. Until you finish `/setup`, every page of the app sends you back to it. Go on to [Build a form](build-a-form.md).

## Find your way around your copy

Your copy serves these addresses, all under the origin that setup printed:

| Address | What is there |
|---|---|
| `/signin` | Operator sign-in. |
| `/setup` | The one-time step after your first sign-in: your business name and time zone. |
| `/app` | The operator app, with **Flows**, **Audience** and **Settings**. You need to be signed in. |
| `/pencil` | Redirects to `/`. |
| `/docs` | This guide. |
| `/` | The Lobby by default: the Pencil installation name and one button, **Finish setup** until `/setup` is done and **Sign in** after. A **Public landing flow** selected in **Settings** explicitly overrides it. |

Without a selected landing flow, `/` shows the Lobby. Selecting a flow in Settings replaces it with that flow's respondent experience, including its normal closed or not-found state. See [A form on your home page](publish-and-share.md#a-form-on-your-home-page).

## Sign in again later

Open the private `RER_OPEN` link from `rer dev` again, or choose **Continue as owner** at `/signin` after opening it once. Hosted production installs use one-time email links; each link expires after 15 minutes and is consumed only when you confirm it.

## Upgrading a local install

A newer Pencil can add database migrations. Take these steps in the source folder to move your copy to the newest source with your data:

1. Stop Pencil: `rer dev --stop` (and `rer preview --stop` if you ran preview).
2. Export your product data: `mkdir -m 700 exports` once, then `rer export --output exports/before-upgrade.rer`. Credentials and private settings are excluded; preserve them separately as described in [Backup and restore](backup.md).
3. Get the new source: `git pull`. If you checked out a release tag, run `git checkout main` first.
4. Install its locked dependencies: `rer install`.
5. Apply the new migrations: `rer setup`. It keeps your owner, data and private settings.
6. Start Pencil again: `rer dev`.

If you skip step 5, `rer dev` applies the pending migrations itself before it serves, and names them in its server log. If they cannot be applied, it refuses to start and tells you to run `rer setup`; your forms never answer respondents from an out-of-date database. Keep the export until you have checked your forms and results.

## Optional local setup

| Option | What it does |
|---|---|
| `--owner-email EMAIL` | The first owner's email address. Setup asks for it if you leave it out. |
| `--owner-name NAME` | The name shown for the first owner. |
| `--port PORT` | Use a different loopback port from the default, 8787. The port must be free. |
| `--host HOST` | Listen on `127.0.0.1`, `localhost` or `::1`. Nothing else is allowed. |
| `--answers FILE` | Read the answers from a private JSON file instead of asking, with `--non-interactive`. `rer describe` lists everything the commands accept. |

To start again from nothing, run `rer reset --yes`. It prints what it will remove and removes only your local data, owner, outbox and private settings. It keeps your source, your dependencies and your exports. Export first if you want to keep the data: see [Backup and restore](backup.md).

## Look at the production build

`rer build` writes the Worker and its assets to `dist`. `rer preview` serves that build on your computer, with the same owner and data as `dev`. Stop it with Ctrl-C or `rer preview --stop`.

## Changing the source

Pencil is the complete product source. You may change the code, the database schema, the interface and the setup. Check `node --version` and `pnpm --version` against `package.json` before running source checks. If you change the source:

- After `rer install` or the first `rer dev`, run `pnpm typecheck` and the tests for the behavior you changed. Install the test browser with `pnpm exec playwright install chromium --only-shell` when you need a browser test. CI runs the full verification on the candidate head. Before a release, `npm run verify:release` runs the separate capacity and load workloads.
- Stage changes with `git add`, run `node scripts/edition-authoring/cli.mjs changes` to inspect them, then `node scripts/edition-authoring/cli.mjs lock` to record the new file hashes in `sources.lock.json`. Commit your changes together with `sources.lock.json`, then run `pnpm source:check` to check the recorded provenance.
- Never edit a migration that has already been applied. Add a new one.

`npm run verify:contract:full` checks the complete product contract. The features listed as [not in this release](overview.md#what-is-not-in-this-release) are outside Pencil's supported scope.

## What local mode is not

A local copy proves that the app works, not that email reaches inboxes or that a deployment will carry your traffic. Local mail is suppressed. Those checks belong to your real deployment: see [Hosting on Cloudflare](hosting.md).
