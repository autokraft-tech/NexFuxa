# NexFuxa project instructions

## Architecture boundaries

- Keep custom logic in `client/src/app/nexfuxa/`, `server/nexfuxa/` and `custom/widgets/`. Only adapters may access FUXA internals.
- Keep Engineering separate as an offline application. Preserve frozen UI, SVG and PLC binding contracts.
- Check existing adapters before editing native FUXA files. Record unavoidable changes in [UPSTREAM_CHANGES.md](docs/UPSTREAM_CHANGES.md) with path, purpose, module and native alternative.
- Preserve the CI-parsed format. Change the baseline only during verified upstream integration. Never expand the allowlist just to pass CI.

## PLC and runtime safety

- Preserve Prefix/Inherit binding, read-only profiles, instance isolation and subscription cleanup.
- Keep ADS commands online-only and single-delivery. Never Restore, buffer, retry or replay commands.
- Verify PLC signals, permissions and runtime capabilities against actual sources. Distinguish design requirements from implemented behavior.
- Test with isolated data and disposable storage. Live PLC writes and production changes require explicit authorization.
- Preserve `.local/fuxa-dev`, existing Docker volumes and production data. Never stop, recreate, migrate or delete runtime data without separate authorization.

## Component UI

- For Component, Symbol or Faceplate generation or changes, use [nexfuxa-component-ui](.agents/skills/nexfuxa-component-ui/SKILL.md).
- Read only the relevant [authoritative specifications](docs/component-ui/README.md). Generic UI and motion guidance must respect them.
- Keep frozen specifications intact during ordinary development. Semantic changes require an explicitly authorized, versioned specification change.

## SVG asset reuse

- For new or replacement HMI equipment geometry, search `D:\Will\Documents\source\repos\FUXA-SVG-Widgets` first. Prioritize `Proc. Engineering\Proc. Eng. Valves` for valves.
- Compare appearance, equipment type and function. Follow [SVG reuse policy](docs/SVG_REUSE_POLICY.md) for licensing, provenance, PLC profiles, rendering, runtime updates and multi-instance checks.
- Edit only a permitted copy in `custom/widgets/`. Preserve recognizable geometry and the read-only source library. Keep approved geometry for unrelated changes.
- Never redraw for convenience. If no suitable permitted asset exists, report the search and alternatives and obtain explicit approval before drawing an original SVG.

## Git workflow

- `origin` is `https://github.com/autokraft-tech/NexFuxa.git`. `upstream` is `https://github.com/frangoteam/FUXA.git`.
- Reserve `master` for the official mirror. Create `feature/*` from current `nexfuxa`, the default customization branch. Target reviewed, tested PRs there. Historical rewrite branches are reference only.
- Never force-push, force-reset `nexfuxa` or rewrite published shared history.
- Follow the [Git guide](docs/GIT_WORKFLOW.md) only for authorized stages. Local integration, push, PR creation, PR merge, release and deployment each require authorization.

### Synchronizing upstream into NexFuxa V2

**Inspect. Stop here for comparisons.**

- Preserve local work. Check `git --no-optional-locks status -sb` and `git remote -v`.
- For strict read-only requests, use local refs or read-only remote queries. Do not fetch. Report stale refs, missing objects and verification gaps.
- When refresh is authorized, run `git fetch upstream master` and `git fetch origin master nexfuxa`.
- Record the full `upstream/master` target SHA. Verify the documented baseline is an ancestor of both target and `origin/nexfuxa`.
- Compare `git diff --name-status <baseline> <target>` with `git diff --name-status <baseline> origin/nexfuxa`. Inspect overlaps and adapter API changes.

**Advance the mirror.**

- Inspect target workflows, Actions settings and Pages configuration. Pushing `master` can deploy Pages via `.github/workflows/docs.yml`. Stop on unapproved deployment risk. Preserve workflows and protections.
- Require `git merge-base --is-ancestor <ref> <target>` for both `origin/master` and local `master`. Follow [fast-forward-only updates](docs/GIT_WORKFLOW.md#official-updates).
- Stop on divergence, changed target or rejected push. Verify local `master` and remote `origin/master` match the target after pushing. Skip integration if already in `origin/nexfuxa`.

**Integrate and audit.**

- Create `feature/integrate-upstream-YYYYMMDD` from refreshed `origin/nexfuxa`. Merge verified `origin/master` there.
- [Resolve conflicts](docs/GIT_WORKFLOW.md#conflict-resolution) individually. Prefer equivalent official fixes. Pause uncertain business or contract decisions for review.
- Audit `git diff --no-renames --name-status <target> HEAD`, including deletions. Set the baseline to the full target SHA, prune obsolete entries and document remaining native changes.
- Audit documentation before and after integration for obsolete reports, duplicate rules and contradictions.

**Verify and finish after approval.**

- Run the full checks below without a live PLC. Report baseline, target, conflicts, native diff and results in the PR targeting `nexfuxa`.
- Recheck PR base, head and required checks. Revalidate the tested merge tree if either branch moves. Upstream integration PRs require a merge commit.
- After approved merge, run `git fetch origin nexfuxa`, verify the approved tree and upstream ancestry, then check post-merge CI. Keep release and deployment separate.

## Verification

- Use [current V2 CI](.github/workflows/nexfuxa-ci.yml) for jobs, dependencies and commands. Ignore legacy check lists. Select checks relevant to ordinary changes.
- Full integration requires client and server builds and tests, native allowlist and PLC contract checks, module tests, Widget/Valve/Faceplate/View regressions and Docker build.
- Verify applicable PLC and runtime safeguards above, including Prefix/Inherit read-only behavior, instance isolation, cleanup and ADS no-Restore/no-replay.

## Repository Artifact & Documentation Policy

- Track product source, required configuration, formal assets and licenses, types, schemas, authorized specs, templates, tokens, reusable tests and fixtures, AGENTS.md, formal Skills and durable guides.
- Keep runtime data, databases, logs and backups out of Git. Put temporary artifacts in ignored `_reports/` or outside the repository. Reuse existing ignore rules.
- Never stage, commit or push one-off research, reports, test output, screenshots, recordings, previews, builds, debug notes, duplicate drafts or PR evidence without explicit request, regardless of name or location.
- Do not generate development summaries automatically. Report results, acceptance steps and risks in chat or a requested PR description.
- Check relevant authoritative sources before development. Update existing guides for verified, lasting changes. Before removing documentation, review unique knowledge, history and incoming links, preserve valid content and repair navigation.
- Follow [commit scope checks](docs/GIT_WORKFLOW.md#commit-scope--artifact-hygiene). Review every file, especially additions. Stage intended paths explicitly. Avoid unrelated changes.
