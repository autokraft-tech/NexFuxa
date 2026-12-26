# NexFuxa Git workflow

Use the [project rules](../AGENTS.md) for scope and safety, [NexFuxa CI](../.github/workflows/nexfuxa-ci.yml) for executable checks and [UPSTREAM_CHANGES.md](UPSTREAM_CHANGES.md) for the official baseline and native changes. Engineering has its own repository and tests.

## Branches and remotes

| Reference | Purpose |
| --- | --- |
| `upstream/master` | Official source at `https://github.com/frangoteam/FUXA.git` |
| `origin/master` | Fast-forward-only mirror at `https://github.com/autokraft-tech/NexFuxa.git` |
| `origin/nexfuxa` | Default customization branch and PR base |
| `feature/*` | Work based on a verified, current `origin/nexfuxa` |
| `feature/integrate-upstream-YYYYMMDD` | Dedicated branch for one official integration |

Keep custom commits off `master`. Never force-push, force-reset `nexfuxa` or rewrite published shared history. Preserve local edits and untracked files. Never use reset or clean to discard them.

## Authorization and operation modes

These examples grant no permissions. Run only the stages covered by the request. Distinguish local changes, commits, integration, push, PR creation, merge, release and deployment. Stop at the authorized boundary.

Run examples from the repository root in one PowerShell 7.4+ session. Set both preferences first so a failed native command stops the current script block. Run each block as a unit and stop on error before starting another.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
git --no-optional-locks status -sb
git remote -v
git branch -vv
```

- **Strict inspection** uses existing refs or read-only queries such as `git ls-remote upstream refs/heads/master`. Do not fetch, switch branches or write files. Report stale refs, missing objects and checks you could not complete.
- **Refreshed comparison** permits an authorized fetch, which writes Git metadata. Leave local branches and the working tree untouched. For official updates, stop after [comparison](#compare-the-two-histories).
- **Development or integration** requires a clean working tree before switching. If it is dirty, preserve it and use an isolated checkout when authorized. Verify the remotes above first.

## Feature development

### Create a branch

For a new feature, replace the example name. Start directly from the refreshed remote tip so local-only commits on `nexfuxa` cannot enter the branch by accident.

```powershell
$branch = 'feature/my-feature'
git fetch origin nexfuxa
$base = git rev-parse --verify origin/nexfuxa
git switch --no-track -c $branch $base
```

Use the [architecture boundaries](../AGENTS.md#architecture-boundaries). Check adapters before modifying native files. Register unavoidable changes without advancing the official baseline. Run the [relevant checks](#verification-and-ci).

### Commit Scope / Artifact Hygiene

Apply the [repository artifact policy](../AGENTS.md#repository-artifact--documentation-policy). Keep temporary evidence in ignored `_reports/` or outside the repository. Ignore rules do not protect files already tracked.

1. Inspect `git status --short`, `git diff` and `git ls-files -- <path>`. Read new files individually.
2. Stage only reviewed paths with `git add -- <path>`. Avoid bulk staging. Preserve unrelated staged work.
3. Review `git diff --cached --name-status`, `git diff --cached` and `git diff --cached --check`. If the index includes unrelated changes, stop before committing. Commit only the intended changes when authorized.

### Publish and review

Verify the current branch and intended head SHA before publishing. With push authorization, run `git push -u origin $branch`. With PR authorization, create a draft targeting the explicit base.

```powershell
gh pr create --draft --repo autokraft-tech/NexFuxa --base nexfuxa --head $branch
```

Include the scope, checks actually run, gaps and risks. Review the diff and resolve failures with new commits. Before an approved merge, check the base and head SHAs, reviews, required checks and tested merge tree. Revalidate if either SHA changes. Ordinary feature PRs may use squash merge. Official integrations require a merge commit.

After merging, run `git fetch origin nexfuxa` when authorized. Verify the actual merge commit's tree against the approved result and check its push CI. If the branch advanced, verify the merge is in its history. Retain the feature branch until verification succeeds.

## Verification and CI

[NexFuxa CI](../.github/workflows/nexfuxa-ci.yml) runs on PRs targeting `nexfuxa`, pushes to `nexfuxa` and manual dispatch. It uses Ubuntu 24.04 and Node.js 24 for Node jobs. Check repository protections separately for enforced checks. Select local checks based on the diff. Run all four jobs for official integration.

| Job | Coverage |
| --- | --- |
| `plc-model-tests` | Baseline ancestry, native allowlist, Valve model, both SVG profiles, command delivery and module tests |
| `server-tests` | TypeScript build and server tests with QuestDB |
| `client-build` | Node regressions, production build and four Python Playwright suites |
| `docker-build` | Image build only. Startup, restart persistence and registry publication are outside this job. |

### Local build isolation

Use a disposable checkout of the exact candidate for full builds. Both `client/dist/` and `server/dist/` contain tracked files. Dependency installation also changes local state. Use disposable test data, no production credentials and no live PLC. Keep test services on loopback.

### Native and PLC checks

Use full Git history and run both inline Python checks from `plc-model-tests` at the repository root. The allowlist compares the documented baseline to committed `HEAD`. Review staged and unstaged changes separately. The profile check covers six read-only BOOL inputs and four write commands with `onlineOnceNoRestore`. Run the module tests too.

```powershell
node --test client/test/nexfuxa.test.mjs custom/widgets/valves/NexPlc_Valve.test.cjs
```

### Server and client checks

Provide an isolated QuestDB 9.2.3 instance on loopback ports 8812 and 9000. Use a disposable Python environment with Python Playwright 1.56.0 and its Chromium headless shell. Follow the workflow for Linux browser dependencies and [client tests](../client/test/README.md) for individual checks.

```powershell
$env:QUESTDB_HOST = '127.0.0.1'
npm ci --prefix server
npm --prefix server run build
npm --prefix server test
npm ci --prefix client
Push-Location client
try {
    npx --no-install playwright install chromium
    node --test test/*.test.cjs
} finally {
    Pop-Location
}
```

Use a fresh absolute output directory for the production client. The four suites share the [fixture runner](../client/test/widget-prefix-e2e.py). Use the same session for the build and tests.

```powershell
$env:FUXA_TEST_CLIENT_DIST = Join-Path ([IO.Path]::GetTempPath()) ('nexfuxa-' + [guid]::NewGuid())
npm --prefix client run build -- --configuration production --output-path $env:FUXA_TEST_CLIENT_DIST
foreach ($suite in 'widget-prefix','valve-symbol','faceplate','view-instance') {
    python "client/test/$suite-e2e.py"
}
```

Verify Prefix/Inherit read-only behavior, independent instances, subscription cleanup and ADS command no-Restore/no-replay. Record any runtime behavior that remains unverified. Static contract checks alone cannot establish runtime delivery.

### Docker verification

CI runs `docker build --build-arg INSTALL_ODBC=false --tag nexfuxa:ci .`. Use a fresh local tag if needed to preserve existing images. Run any additional runtime checks with isolated storage. Keep existing volumes untouched.

## Official updates

### Compare the two histories

For an authorized refresh, run `git fetch upstream master` and `git fetch origin master nexfuxa`. Skip both for strict inspection. Read the baseline dynamically, record the full target SHA and verify ancestry before comparing.

```powershell
$guide = Get-Content -Raw -Encoding utf8 docs/UPSTREAM_CHANGES.md
$baseline = [regex]::Match($guide, 'frangoteam/FUXA `([0-9a-f]{40})`').Groups[1].Value
if (!$baseline) { throw 'Missing official baseline' }
$target = git rev-parse --verify upstream/master
$base = git rev-parse --verify origin/nexfuxa
$target
git merge-base --is-ancestor $baseline $target
git merge-base --is-ancestor $baseline $base
git diff --name-status $baseline $target
git diff --name-status $baseline $base
```

Inspect overlapping files and upstream API changes affecting adapters. For ancestry tests, exit 1 means the first commit is not an ancestor. Other errors can indicate missing history or invalid refs. Stop and diagnose any failure. **Comparison requests end here.**

### Deployment preflight

Before moving the mirror, inspect the target's workflows with `git ls-tree -r --name-only $target -- .github/workflows` and `git show "${target}:.github/workflows/docs.yml"` where present. Review all relevant triggers, repository Actions settings and Pages configuration. A push to `master` can [deploy Pages](../.github/workflows/docs.yml). Stop if deployment risk is unapproved or cannot be established. Preserve official workflows and repository protections.

### Advance the official mirror

Use the recorded target in a clean checkout. Verify the fetched mirror and local branch independently. If the target changed, restart comparison and preflight.

```powershell
if ((git rev-parse upstream/master) -ne $target) { throw 'Target changed' }
git merge-base --is-ancestor origin/master $target
git merge-base --is-ancestor master $target
git switch master
git merge --ff-only $target
if ((git rev-parse master) -ne $target) { throw 'Unexpected mirror tip' }
```

Recheck the live upstream tip with `git ls-remote upstream refs/heads/master` before an authorized `git push origin master`. Stop on mismatch, divergence, failed fast-forward or rejected push. Verify `git ls-remote origin refs/heads/master`, local `master` and refreshed `origin/master` all match the target. Skip integration if `origin/nexfuxa` already contains it.

### Integrate and audit

Refresh the fork refs and recheck the reviewed inputs. Use the actual integration date. Never reuse an existing branch name by resetting it.

```powershell
git fetch origin master nexfuxa
if ((git rev-parse origin/master) -ne $target) { throw 'Mirror changed' }
if ((git rev-parse origin/nexfuxa) -ne $base) { throw 'Repeat comparison' }
$branch = 'feature/integrate-upstream-' + (Get-Date -Format yyyyMMdd)
git switch --no-track -c $branch $base
git merge origin/master
```

If the merge stops, follow [conflict resolution](#conflict-resolution). After completing the merge, run `git diff --no-renames --name-status $target HEAD`. Inspect native changes including deletions. Review documentation before and after integration for obsolete instructions or duplicated reports.

Update [UPSTREAM_CHANGES.md](UPSTREAM_CHANGES.md) to the full target SHA, preserving the CI-parsed baseline and table format. Remove obsolete entries and document each remaining native path, purpose, module and native alternative. Never broaden the allowlist to silence CI. Commit the reviewed changes before repeating the audit against the final candidate.

### Verify and publish

Run the [full verification](#verification-and-ci). Follow [publication and review](#publish-and-review) with the integration branch. Include baseline, target, conflicts, resolutions, native diff and results in the PR. After the approved merge commit, also verify `git merge-base --is-ancestor $target origin/nexfuxa`. Keep release and deployment separate.

## Conflict resolution

Review each conflict against both upstream behavior and the customization. Prefer an equivalent official fix where verified. Do not accept a whole side merely to clear conflicts. Preserve [SVG reuse](SVG_REUSE_POLICY.md), frozen [UI contracts](component-ui/README.md), PLC bindings and runtime exclusions. Never edit saved project databases to resolve source conflicts.

Pause uncertain business or contract decisions and report the options. For a merge in progress, stage reviewed resolutions individually, check the staged diff, then complete the authorized merge with `git merge --continue`. Test the combined result. Push subsequent fixes as new commits only when authorized.

## NexFuxa release

The independent [release workflow](../.github/workflows/nexfuxa-release.yml) builds a Linux amd64 Runtime and a self-contained Windows x64 EventLogger Bridge. It reuses the upstream server build stage and the [NexFuxa deployment scripts](../server/nexfuxa/deployment/). Upstream Docker workflows, Compose files and the mirror branch are independent of this process.

### One-time setup

1. Create a **public** Docker Hub repository. Give the publishing account write access and issue a read/write access token without delete permission. Both the image and the full offline bundle will be public.
2. In GitHub Settings → Secrets and variables → Actions → Variables, set repository variable `DOCKERHUB_REPOSITORY` to the lower-case `namespace/nexfuxa` without hostname or tag.
3. Under Settings → Environments, create `nexfuxa-release`. Restrict deployments to tags matching `nexfuxa-v*`. Add environment variable `DOCKERHUB_USERNAME` for the account that owns the token and environment secret `DOCKERHUB_TOKEN`. Restrict creation, updates and deletion of release tags through a GitHub tag ruleset. Use required reviewers if your release process needs approval.
4. Allow the workflow's GitHub-maintained actions and the publish job's `contents: write` permission. The built-in GitHub token creates the release. No separate GitHub PAT or PLC credentials are needed.

### Preview and publish

Run **Actions → NexFuxa Release → Run workflow** on `nexfuxa` to build without publishing. Release-related PRs also run the build job. The seven-day preview artifact uses a local image name and version 0.0.0. Its online ZIP tests layout only and does not pull from Docker Hub. Only the tag job receives registry credentials.

After release authorization, select the exact reviewed commit whose `nexfuxa` push CI passed. Use a new annotated tag for each stable version. For example, after confirming the remote tip is the intended release commit:

```powershell
git fetch origin nexfuxa
git log -1 origin/nexfuxa
git tag -a nexfuxa-v0.1.0 origin/nexfuxa -m "NexFuxa 0.1.0"
git push origin refs/tags/nexfuxa-v0.1.0
```

The tag job validates ancestry, the tag object and CI. It loads the tested offline image, publishes the version and `sha-<12 hex digits>` tags, and updates `latest` for the highest stable version. The GitHub Release includes online and offline ZIPs plus `SHA256SUMS`. Use `Get-FileHash -Algorithm SHA256` to compare the downloaded ZIP with the published checksum. The online Compose file pins the registry digest. Follow the [Windows deployment guide](Alarm-Providers.md) for both packages.

Docker Hub and GitHub publication are separate operations. If one fails, inspect the registry tags, digest and GitHub drafts before retrying. Never move an existing release tag. For a deployment rollback use the previous verified bundle and a compatible backup.

## Releases and runtime data

- Release a reviewed, merged and tested `nexfuxa` SHA. Build and test that exact commit. With release authorization, create and publish an immutable annotated tag such as `nexfuxa-v0.1.0`. Record the SHA, upstream sync point, build results and limitations. Corrections need a new tag.
- Deploy only with separate authorization. Build from the tagged source and back up the target first. Retain the prior artifact and compatible backup. Roll back using those artifacts and verified restoration instructions without moving tags or rewriting history.
- Protect `.local/fuxa-dev`, existing volumes and production data. Never stop, recreate, migrate or delete runtime data without separate approval. Keep runtime files and backups out of Git. The [root Compose file](../compose.yml) references the official FUXA image. Verify the actual NexFuxa deployment configuration and recovery procedure before operating on it.

## Historical references

The initial mirror sync on 2026-10-13 was `2efc900f09931a36ae32e0b196ea3b808f445e22`. [PR #2](https://github.com/autokraft-tech/NexFuxa/pull/2) was squash-merged as `6c62fafcf18f7664cbd4ac6b1db741678d6cb5d1`. The one-time `rewrite/nexfuxa-v2` started from `cd5ced49bcae2c6c9efedd734101d077a826c930`. These are historical references only. Some checkouts retain `legacy-fuxa` for the former `autokraft-tech/FUXA` fork. Use `origin` for NexFuxa.
