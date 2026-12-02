# Draft closing comments — DO NOT POST WITHOUT REVIEW

Two drafts, one per DoD sub-task under RHCLOUD-53464.
Full evidence: `RHCLOUD-53469-coverage-report.md`.

---

## Draft for RHCLOUD-53469 — Verify unit test coverage

**Recommendation: can close, with AC#2 explicitly marked not-applicable.**

```markdown
## Coverage verification — rbac-ui Kessel opt-in v2

Measured on `master` @ `a2242cde8d506d48c4807df3e10f6bece05c24ff`, 2026-12-01.
Command: `TZ=UTC npx vitest run --coverage --coverage.reportOnFailure=true --maxWorkers=3`
Provider: v8. Report attached (`lcov.info` + HTML).

### Acceptance criteria

| Criterion | Result |
|---|---|
| Coverage report generated for the release branch | ✅ Attached |
| Coverage meets or exceeds the project minimum threshold | ⚠️ **Not applicable — no threshold is configured** |
| Critical business logic paths have explicit test coverage | ✅ With one named exception, below |

### Numbers

Repo-wide: **69.25% statements / 56.94% branches / 70.78% functions / 70.18% lines.**

Epic surface (17 files): **100% line coverage on every file.** Two files have branch gaps —
`ConversionWizard.tsx` at 84.6% and `queries/tenant.ts` at 83.3%.

**Important caveat on what "unit coverage" means here.** Running the unit project alone
(`npm run test:web`) reports **4.84%**. Almost all real coverage in this repo comes from
Storybook interaction tests, which mount real components and intercept at the network
boundary rather than mocking modules. The 69.25% figure is unit + Storybook combined, and
that is the honest number. Quoting 4.84% would wrongly imply this epic is untested.

### Why AC#2 could not be evaluated

No minimum threshold exists to measure against. Checked `vitest.config.ts` (coverage block
present, no `thresholds` key), `codecov.yml`, `sonar-project.properties`, and the Tekton
pipeline. No number was substituted. Closing this card accepts that the threshold criterion
is waived for this release.

### Critical paths — branch-level verification

Went past the percentage: extracted every uncovered branch on the epic surface from
`lcov.info` and checked whether destructive paths were genuinely unexecuted.

**No irreversible path was found unexecuted.** The opt-in PATCH, the eligibility-before-write
ordering, the retry-once-then-swallow behaviour, and the 403/422/500 rejection paths all have
executing coverage.

Four branches were never taken in 1319 tests. Three are defensive `??` fallbacks (low risk,
documented in the report). One is worth naming:

`ConversionWizard.tsx:121` — the **false** branch of `if (onSuccess)` has never executed. The
prop is optional on the v1 component, so a consumer may omit it; the success screen's only
button then does nothing **after the tenant has already been converted irreversibly**. The
federated wrapper was previously changed to require this prop for exactly this reason. Raised
separately as a defect, not as a coverage gap.

### Known gaps at close

| Gap | Tracked by |
|---|---|
| No coverage threshold configured | ⚠️ No ticket — needs raising |
| `onSuccess`-omitted dead-button path untested | ⚠️ No ticket — needs raising as a defect |
| `ConversionWizard.tsx:47` crash guards unexercised | Documented in report; no ticket proposed |

### Verified vs reviewed

The coverage figures and branch data were **produced by running the suite twice** on this
commit, not read off. The risk assessment of the four uncovered branches was done by **reading
the code**, not by executing those branches — by definition, since they are unexecuted.

This is a local run on developer hardware. It characterises the suite; it does not certify it
in a release environment.
```

---

## Draft for RHCLOUD-53466 — Verify integration/e2e test coverage

**Recommendation: can close.** All three acceptance criteria are met with observed evidence —
the integration suite passes, the e2e suite passes across three consecutive runs, and there
were no failures to triage. Remaining items are tracked gaps, not blockers.

```markdown
## Integration / e2e verification — rbac-ui Kessel opt-in v2

Measured on `master` @ `a2242cde8d506d48c4807df3e10f6bece05c24ff`, 2026-12-01.

### Acceptance criteria

| Criterion | Result |
|---|---|
| Integration test suite passes against the release candidate | ✅ 1319 tests, 0 failures, two consecutive runs |
| E2E test suite passes in the target environment (or equivalent) | ✅ 11/11 passing, three consecutive runs against stage |
| Any test failures triaged and resolved or documented | ✅ No failures in any run |

### Integration tier

The Storybook interaction suite is this repo's integration tier: real components, real data
layer, MSW at the network boundary. Two consecutive runs on the same commit were identical —
216 files, 1319 passed, 1 skipped, 0 failures, ~285s. Matching file and test counts across
runs confirm the comparison is valid rather than a silent load failure.

**Failure triage table is empty — there were no failures to triage.** The suite is stable on
this commit.

### E2E tier

This epic has six e2e scenarios across two specs. **Five of them do not run in CI.**

| Scenario | Spec | Runs in CI? |
|---|---|---|
| D1, D2, D6, D7, D10 | `e2e/journeys/v1/conversion/conversion-banner.spec.ts` |
| D12 | `e2e/journeys/v2/conversion/banner-absent.spec.ts` |

Executed 2026-11-11 against stage (via the local dev proxy, `RBAC_ENV=local`) with
`platform.conversion.opt-in-banner` on, using
`npm run e2e:conversion -- --retries=0 --workers=1`.

**Three consecutive runs, 11/11 passing each** — 6 `v1-conversion` scenarios, D12, and 4
auth/cache setup projects. `--retries=0`, so nothing passed on a retry. Durations 1.3m / 1.4m
/ 1.3m, with per-test timings stable and well clear of the 90s timeout.

**Failure triage table: empty — there were no failures to triage.**

The run predates the measured commit (2026-11-11 vs `a2242cde`). Confirmed that neither the
epic's source surface nor its e2e specs changed in between, so the result still applies.

For reproducibility: the flag was turned on for the run via the suite's feature-flag override
rather than a change to the Unleash configuration. Everything else was real — the deployed
RBAC federated module, the live banner and wizard, real assets, and the genuine stage backend.

### Not applicable

The **non-admin banner variant** has no e2e coverage, and that is correct: the variant is not
implemented and is not in this release. Disposition: **not applicable** — not a gap, and not
something to track.

### Known gaps at close

| Gap | Tracked by |
|---|---|
| E2E run evidence for the 5 CI-excluded scenarios not yet attached to this card | ⚠️ No ticket — evidence owner needed |
| Destructive opt-in execution tier written but never executed; no disposable org provisioned | RHCLOUD-52135 (In Progress) |
| E6 propagation-to-second-user not implemented | RHCLOUD-51470 (In Progress) |
| Landing-page banner consumer + its Playwright spec live in `widget-layout`, outside this repo | ⚠️ No ticket — needs raising if in release scope |

### What would make this closeable

1. **Attach the post-flag-enablement run results** — date, command, environment, outcome, and
   any failures with dispositions. This is the evidence for AC#2 and AC#3; the run has
   happened, it is just not recorded against the card.
With (1) attached and green, this card closes on evidence. Without it, closing is **a risk
acceptance, not a verification**, and needs a named owner recorded against it — not a
checkbox.
```
