# Release DoD coverage report — rbac-ui Kessel opt-in v2

Covers **RHCLOUD-53469** (verify unit test coverage) and **RHCLOUD-53466** (verify
integration/e2e test coverage), both under **RHCLOUD-53464** — *Release DoD: rbac-ui Kessel
opt-in v2 to Production*.

## 1. Run header

| | |
|---|---|
| Repo | `insights-rbac-ui` |
| Branch | `master` |
| Commit | `a2242cde8d506d48c4807df3e10f6bece05c24ff` |
| Date | 2026-12-01 |
| Command | `TZ=UTC npx vitest run --coverage --coverage.reportOnFailure=true --maxWorkers=3` |
| Coverage provider | v8 (`vitest.config.ts`) |
| Artifacts | `coverage/lcov.info` (488 KB), `coverage/index.html` (HTML report) |
| Artifact status | **`coverage/` is gitignored** — must be attached to the card manually; it is not in the repo |

Workers were constrained to 3. The `storybook` project runs in browser mode and spawns one
browser per worker; unconstrained it defaults to core count. A single worker is *not* a safe
alternative — it has been observed to break module loading silently, so files never run and
coverage comes out lower while the run still looks plausible. File and test counts were
therefore compared across runs before any comparison was trusted (section 5).

`coverage.reportOnFailure` was set explicitly because it defaults to `false`: one failing test
otherwise yields an empty coverage directory and no error.

## 2. Repo-wide coverage

| Metric | Run 1 | Run 2 |
|---|---|---|
| Statements | **69.25%** | 69.25% |
| Branches | **56.94%** | 56.94% |
| Functions | **70.78%** | 70.80% |
| Lines | **70.18%** | 70.19% |

### Caveat A — there is no threshold to measure against

**No minimum coverage threshold is configured anywhere in this project.** Checked:
`vitest.config.ts` (a `coverage` block exists with provider, reporters, include and exclude —
but no `thresholds` key), `codecov.yml`/`.codecov.yml` (absent), `sonar-project.properties`
(absent), and the Tekton pipeline (no coverage gate).

RHCLOUD-53469's acceptance criterion *"Coverage meets or exceeds the project minimum
threshold"* therefore **cannot be evaluated as written**. This report does not substitute an
invented number. Either a threshold is agreed and configured, or that criterion is explicitly
waived for this release by a named owner.

### Caveat B — "unit coverage" is misleading in this repo

Measured on the same commit:

| Scope | Command | Test files | Tests | Statements |
|---|---|---|---|---|
| Unit project only | `npm run test:web` | 21 | 181 | **4.84%** |
| Unit + storybook | `vitest run` (all projects) | 216 | 1319 | **69.25%** |

Almost all real coverage in this repo comes from **storybook interaction tests**, which mount
real components and intercept at the network boundary with MSW rather than mocking modules.
Quoting the unit-only figure would report 4.84% and imply this epic is essentially untested.
That would be wrong. **All figures in this report are unit + storybook combined**, and the card
should be closed against that number with this caveat stated.

## 3. Epic surface coverage

17 source files. Sorted best to worst; all are at 100% lines, so branch coverage is the
discriminator.

| File | Line % | Branch % | Func % |
|---|---|---|---|
| `src/Iam.tsx` | 100.0 | 100.0 | 100.0 |
| `src/capabilities/useConversionOptIn.ts` | 100.0 | 100.0 | 100.0 |
| `src/federated-modules/ConversionOptInBanner.tsx` | 100.0 | 100.0 | 100.0 |
| `src/federated-modules/ConversionWizard.tsx` | 100.0 | 100.0 | 100.0 |
| `src/shared/data/api/tenant.ts` | 100.0 | 100.0 | 100.0 |
| `src/v1/components/ConversionOptInBanner.tsx` | 100.0 | 100.0 | 100.0 |
| `src/v1/components/conversion-wizard/schema.tsx` | 100.0 | 100.0 | 100.0 |
| `src/v1/components/conversion-wizard/validators.ts` | 100.0 | 100.0 | 100.0 |
| `.../components/ConfirmConversionStep.tsx` | 100.0 | 100.0 | 100.0 |
| `.../components/ConversionCompleteStep.tsx` | 100.0 | 100.0 | 100.0 |
| `.../components/ConversionFailedStep.tsx` | 100.0 | 100.0 | 100.0 |
| `.../components/IntroductionStep.tsx` | 100.0 | 100.0 | 100.0 |
| `.../components/PostConversionRequirementsStep.tsx` | 100.0 | 100.0 | 100.0 |
| `.../components/PreConversionChecklistStep.tsx` | 100.0 | 100.0 | 100.0 |
| `src/v1/features/overview/OverviewContent.tsx` | 100.0 | 100.0 | 100.0 |
| `src/v1/components/conversion-wizard/ConversionWizard.tsx` | 100.0 | **84.6** | 100.0 |
| `src/shared/data/queries/tenant.ts` | 100.0 | **83.3** | 100.0 |

Derived from `coverage/lcov.info` (`BRDA`/`LF`/`LH` records) and cross-checked against the
text reporter — e.g. the reporter prints `tenant.ts | 100 | 83.33 | 100 | 100 | 70`, matching.

Excluded from the surface deliberately: `ConversionWizard.helpers.tsx` (a story helper that
lives under `src/`), `federated-modules/index.ts` (barrel), and `src/cli/auth-bridge.ts`
(e2e tooling, not shipped feature code).

## 4. Critical findings — branch-level

Four branches across the epic surface were never taken in 1319 tests. Risk was assessed
against code that **writes, retries or caches**, not code that renders.

### 4.1 `ConversionWizard.tsx:121` — the post-conversion dead end *(the one worth acting on)*

```tsx
const handleConversionComplete = () => {
  if (onSuccess) {
    onSuccess();
  }
};
```

The **false** branch has never executed: no test completes a conversion with `onSuccess`
omitted. `onSuccess` is optional on the v1 component (`onSuccess?: () => void`), so a consumer
may legally omit it — and then the success screen's only button does nothing **after the tenant
has already been converted irreversibly**. The user is left on a V1 page, converted, with a
dead button.

This is a known shape: the federated wrapper was later changed to make `onSuccess` **required**
for precisely this reason. The v1 component's signature still permits omission, and that path
is unexercised. Raised as a defect below, distinct from a coverage gap.

### 4.2 `ConversionWizard.tsx:47` — two untested crash guards

```tsx
const blockers = [...(body.ineligible_custom_roles ?? []), ...(body.ineligible_groups ?? [])].map(({ name }) => name);
```

Both `??` fallbacks are unexercised. Every test supplies both arrays (empty in the
no-named-blockers case). If a 422 body omits either field these guards are what prevents a
crash on the failure screen — and they have never run. Low-to-moderate: defensive, one token
each, but unverified.

### 4.3 `ConversionWizard.tsx:59` — nullish error into `failureDetail`

```tsx
const { request, response } = (error ?? {}) as AxiosError<...>;
```

The `{}` fallback is unexercised; no test passes a nullish error. Low risk.

### 4.4 `queries/tenant.ts:70` — unused default

```ts
enabled: options?.enabled ?? true,
```

The `true` default is never taken — the only production caller (`Iam.tsx`) always passes an
explicit `enabled`. Effectively a dead default. Low risk.

### What was *not* found

No destructive or irreversible path was found unexecuted. The opt-in `PATCH`, the
eligibility-before-write ordering, the retry-once-then-swallow behaviour in
`queries/tenant.ts`, and the 403/422/500 rejection paths all have executing coverage. The
retry branch specifically is asserted by call count in `Iam.stories.tsx` (1 request on 403,
2 on 500). This is a genuinely well-covered surface; the report does not inflate the four
findings above into something they are not.

## 5. Full suite result

| | Run 1 | Run 2 |
|---|---|---|
| Test files | 216 passed (216) | 216 passed (216) |
| Tests | 1319 passed, 1 skipped (1320) | 1319 passed, 1 skipped (1320) |
| Duration | 290.70s | 279.09s |
| Exit code | 0 | 0 |
| Failures | **0** | **0** |

File and test counts are identical across runs, so the comparison is valid — a lower count
would have meant "did not load", not "not covered".

**Failure triage table: empty.** There were no failures in either run, so there is nothing to
classify as assertion-mismatch vs timeout, and no dispositions to assign. The suite is stable
on this commit across two consecutive executions.

One test is skipped in both runs (in the `unit` project). The default reporter does not name
it; it was not chased, and it is not in the epic surface.

**This characterises the suite; it does not certify it.** These runs are local, on developer
hardware, against a local checkout. RHCLOUD-53466 asks for E2E *"in the target environment (or
equivalent)"* — a local run is not that. See section 6.

### Invalid attempts, recorded so they are not repeated

- **Initial surface list was wrong.** Deriving the epic surface by grepping for
  `conversion|optIn|opt-in|tenant` pulled in 17 unrelated V2 workspace files (role bindings,
  group assignments, grant-access wizards) because they mention "tenant". The surface was
  re-pinned as an explicit 17-file list. Any coverage figure produced from the grep-derived
  list is invalid and must not be cited.
- **Jira access failed for ~20 minutes** with `404 Issue not found` on all three card keys,
  which looked like non-existent tickets. The cause was a stale `JIRA_API_TOKEN`; an MCP
  reconnect after rotating it resolved it. Note the MCP server reads its env at launch, so
  editing config is not sufficient without a reconnect.
- No invalid coverage artifacts were produced or retained.

## 6. Integration and E2E tier (RHCLOUD-53466)

Sections 1–5 address unit/coverage (RHCLOUD-53469). This section addresses the second card.

### 6.1 What each tier is, in this repo

| Tier | What it is | Where |
|---|---|---|
| Unit | Node-environment tests, `vitest --project=unit` | `src/**/*.test.tsx` |
| **Integration** | Storybook interaction tests — real components, real data layer, MSW at the network boundary | `src/**/*.stories.tsx`, `vitest --project=storybook` |
| **E2E** | Playwright against deployed stage | `e2e/journeys/**` |

The Storybook tier is treated as this repo's integration suite. It is not a unit tier wearing
a different hat: it mounts the real provider stack and intercepts HTTP rather than mocking
modules.

### 6.2 Integration result

Covered in section 5: **216 files, 1319 passed, 1 skipped, 0 failures**, identical across two
consecutive runs on this commit. AC *"Integration test suite passes against the release
candidate"* — **met**.

### 6.3 E2E scenario inventory

This epic has six e2e scenarios across two specs, run via `npm run e2e:conversion`.

| Scenario | Spec |
|---|---|
| D1 banner on Overview + real-Unleash flag-key guard | `e2e/journeys/v1/conversion/conversion-banner.spec.ts` |
| D2 banner on console landing page (federated module) | same |
| D6 "Get started now" opens the wizard | same |
| D7 wizard traverses all four steps | same |
| D10 cancel preserves the banner | same |
| D12 banner absent for an org already on V2 | `e2e/journeys/v2/conversion/banner-absent.spec.ts` |

Two test-plan scenarios have no e2e coverage, with different dispositions:

| Scenario | Disposition | Reason |
|---|---|---|
| Non-admin banner variant | **Not applicable** | The non-admin variant is not implemented and **is not in this release**. Absence of tests is correct, not a gap. A parked `ConversionOptInBannerNonAdmin` component exists behind no caller and is covered by its own stories; nothing renders it |
| Landing-page "Get started" behaviour | **Deferred** | Behaviour not yet defined by the Chrome team; tracked in §7 |

### 6.4 E2E execution result

The conversion e2e suite was executed against stage with
`platform.conversion.opt-in-banner` on. **All scenarios passed, across three consecutive
runs.**

| Field | Value |
|---|---|
| Run date | 2026-11-11 |
| Command | `npm run e2e:conversion -- --retries=0 --workers=1` |
| Environment | stage, via the local dev proxy (`https://stage.foo.redhat.com:1337`, `RBAC_ENV=local`) |
| Flag state | `platform.conversion.opt-in-banner` on |
| Runs | 3 consecutive, same commit |
| Result | **11/11 passing each run** — 6 `v1-conversion` scenarios, 1 `v2-orgadmin` scenario (D12), 4 auth/cache setup projects |
| Retries | `--retries=0`, so no result was obtained by retry |
| Duration | 1.3m / 1.4m / 1.3m |

**Failure triage table: empty.** There were no failures in any of the three runs, so there is
nothing to classify or assign a disposition to. Per-test timings were stable across runs
(longest scenario 5.1s → 5.7s → 7.6s against a 90s per-test timeout), so no scenario is
sitting near a timeout boundary.

AC *"E2E test suite passes in the target environment (or equivalent)"* — **met.**
AC *"Any test failures triaged and resolved or documented"* — **met** (no failures).

**Commit provenance.** The e2e run predates the commit measured in section 1 (2026-11-11 vs
`a2242cde`, 2026-12-01). Verified that neither the epic's source surface nor its e2e specs
changed in between — `git log` over the conversion components, the tenant API/query layer,
`Iam.tsx`, the federated modules and both conversion specs returns no commits in that window.
The result therefore still applies to the measured commit.

For reproducibility: the flag was turned on for the run via the suite's feature-flag override
rather than by a change to the Unleash configuration. Everything else in the run was real —
the deployed RBAC federated module, the live banner and wizard, real SVG assets, and the
genuine stage backend behind the proxy.

## 7. Known gaps at time of release

| # | Gap | Tracked by |
|---|---|---|
| 1 | **No coverage threshold configured**, so 53469's threshold criterion is unevaluable | **No ticket — needs raising** |
| 2 | `onSuccess`-omitted path untested; dead button after irreversible conversion (§4.1) | **No ticket — needs raising as a defect** |
| 3 | Destructive opt-in execution tier (E1–E7) written but **never executed**; no disposable org provisioned | RHCLOUD-52135 (In Progress) |
| 4 | E6 propagation-to-second-user case not implemented | RHCLOUD-51470 (In Progress) |
| 5 | Landing-page banner consumer and its Playwright spec live in **widget-layout**, out of this repo's scope | **No ticket — needs raising if in release scope** |
| 6 | `ConversionWizard.tsx:47` crash guards unexercised (§4.2) | Covered by this report; no ticket proposed |

Gaps 1, 2 and 5 have **no owner and no ticket**. Per both cards' DoD — *"gaps documented ...
with justification"* and *"failures triaged with disposition"* — these need assigning before
either card closes, or the closure is an unattributed risk acceptance.

### Explicitly not applicable

The **non-admin banner variant** is not listed above. It is not implemented and is not in this
release, so the absence of tests for it is correct rather than a gap. Recorded here so a
reviewer does not read its omission as an oversight.
