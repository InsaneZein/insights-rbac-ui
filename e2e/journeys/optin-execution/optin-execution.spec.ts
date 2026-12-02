/**
 * V2 Conversion Opt-In - EXECUTION (destructive, Tier B)
 *
 * RHCLOUD-52135. Cases E1, E2, E3, E5, E7, run as a serial describe — these are sequential
 * phases of one run, not independent tests.
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 * 🛑 THIS IS THE ONLY SPEC IN THE REPOSITORY THAT CONVERTS A TENANT
 * ═══════════════════════════════════════════════════════════════════════════════
 * **Every org is single-use.** Submitting the wizard converts the tenant permanently; no
 * follow-up action is needed to make it stick. A converted org can never run this suite
 * again, and a second attempt fails confusingly — the banner simply is not there, which
 * reads as a gating bug rather than a spent org.
 *
 * It is therefore excluded from `e2e:test` and inert unless BOTH `E2E_OPTIN_EXECUTE=true`
 * and `E2E_OPTIN_ORG_ID=<id>` are set. Neither alone arms it.
 *
 * Default is REHEARSAL: nothing reaches the backend, every locator and the submit click are
 * still exercised, and the run ends by reading the real opt-in status out-of-band to prove
 * it converted nothing. See ConversionExecution.ts for why rehearsal answers the PATCH
 * instead of aborting it.
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 * BEFORE AN ARMED RUN
 * ═══════════════════════════════════════════════════════════════════════════════
 * 1. A **fresh, disposable** stage org, never previously converted — not the Tier A standing
 *    org, which the non-destructive suite depends on.
 * 2. `platform.conversion.opt-in-banner` enabled for it, or the banner never appears.
 * 3. `E2E_OPTIN_ORG_ID` matching that org; E1 refuses to continue if it disagrees with the
 *    authenticated identity.
 * 4. The org absent from `e2e/consumed-orgs.json`; E1 refuses if it is listed.
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 * CAPABILITIES & PERSONAS
 * ═══════════════════════════════════════════════════════════════════════════════
 * @capability conversion-opt-in-execution
 *
 * @personas
 * - OptInTarget: org admin of the disposable org being converted
 *
 * @dependencies
 * - AUTH: AUTH_V1_OPTIN_TARGET
 * - ENV: E2E_OPTIN_EXECUTE, E2E_OPTIN_ORG_ID (armed runs only)
 * - UTILS: ConversionPage, ConversionExecution, consumedOrgs
 *
 * Not covered: E6 (propagation to a second org member) needs a second user in the same org,
 * blocked on RHCLOUD-51470. E4 (success screen) was cut in review — covered deterministically
 * by RHCLOUD-52133 and by PR #2453's own tests, and asserting it here would cost an org.
 */

import { type Page, expect, test } from '@playwright/test';
import { AUTH_V1_OPTIN_TARGET } from '../../utils';
import { getConsumedOrg, isOrgConsumed, recordConsumedOrg } from '../../utils/consumedOrgs';
import { E2E_TIMEOUTS } from '../../utils/timeouts';
import { ConversionPage, WIZARD_STEPS } from '../../pages/v1/ConversionPage';
import {
  ORG_ID_VAR,
  type RehearsalHandle,
  assertPatchWasIntercepted,
  assertTenantStillUnconverted,
  attemptInternalReset,
  describeMode,
  getExecutionMode,
  installRehearsalInterception,
  installV2WriteGuard,
  readIdentityOrgId,
  readRealOptInStatus,
} from '../../pages/v1/ConversionExecution';

const mode = getExecutionMode();

test.describe.serial('Conversion Opt-In Execution [OptInTarget]', () => {
  test.use({ storageState: AUTH_V1_OPTIN_TARGET });

  // One page for the whole run. These phases share state — the conversion performed in E2 is
  // what E3 and E5 observe — so a fresh context per test would make the sequence meaningless.
  let page: Page;
  let rehearsal: RehearsalHandle | undefined;
  let conversion: ConversionPage;
  let resolvedOrgId: string | undefined;

  test.beforeAll(async ({ browser }) => {
    console.error(`\n[OPT-IN EXECUTION] ${describeMode(mode)}\n`);

    page = await browser.newPage({ storageState: AUTH_V1_OPTIN_TARGET });

    // Order matters: the write guard and the rehearsal fakes must both be registered before
    // the first navigation, or Chrome's boot-time requests escape them.
    await installV2WriteGuard(page);
    if (!mode.armed) {
      rehearsal = await installRehearsalInterception(page);
    }

    conversion = new ConversionPage(page);
  });

  test.afterAll(async () => {
    await page?.close();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // E1 — Pre-flight
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * E1. Refuses to touch the UI against a dirty or unintended org.
   *
   * Reduced in review: it no longer captures the org's full pre-conversion state as an
   * artifact — nothing asserted against it, and carry-over verification belongs to a
   * separate epic. It records the org id and status response, and checks the register.
   */
  test('E1 — target org is eligible, unconsumed and the one we meant', async () => {
    await conversion.gotoOverview();

    const identityOrgId = await readIdentityOrgId(page);
    console.error(`[E1] Authenticated org: ${identityOrgId ?? 'unknown'}`);

    if (mode.armed) {
      expect(
        identityOrgId,
        `${ORG_ID_VAR} is ${mode.orgId} but the authenticated user belongs to org ${identityOrgId}. ` +
          'Refusing to convert an org other than the one named.',
      ).toBe(mode.orgId);

      const consumed = getConsumedOrg(mode.orgId!);
      expect(
        isOrgConsumed(mode.orgId!),
        `Org ${mode.orgId} was already consumed${consumed ? ` on ${consumed.consumedAt}` : ''}. ` +
          'It cannot be converted twice — provision a fresh org.',
      ).toBe(false);
    }

    resolvedOrgId = mode.orgId ?? identityOrgId ?? undefined;

    const { response, optedIn } = await readRealOptInStatus(page);
    console.error(`[E1] Real opt-in status: HTTP ${response.status()} → v2_opted_in=${String(optedIn)}`);

    expect(optedIn, `Pre-flight could not read the opt-in status (HTTP ${response.status()}). Aborting before touching the UI.`).not.toBeNull();
    expect(optedIn, `Org ${resolvedOrgId} already reports as opted in. Running against a dirty org produces a confusing failure.`).toBe(false);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // E2 — Complete the wizard and submit
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * E2. The submit. Asserts the eligibility check precedes the write — an ineligible tenant
   * must never receive a PATCH.
   */
  test('E2 — complete the wizard and submit the opt-in', async () => {
    const requestOrder: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (!url.includes('/api/rbac/v1/tenant/opt-in/')) return;
      if (request.method() === 'GET' && url.includes('/eligibility/')) requestOrder.push('eligibility');
      if (request.method() === 'PATCH') requestOrder.push('patch');
    });

    await conversion.gotoOverview();
    await conversion.verifyBannerVisible();
    await conversion.openWizard();

    await test.step('Walk all four steps', async () => {
      await expect(conversion.stepHeading(WIZARD_STEPS[0])).toBeVisible();
      await conversion.clickNext();

      await expect(conversion.stepHeading(WIZARD_STEPS[1])).toBeVisible();
      await conversion.clickNext();

      await expect(conversion.stepHeading(WIZARD_STEPS[2])).toBeVisible();
      await conversion.checkAllChecklistBoxes();
      await conversion.clickNext();

      await expect(conversion.stepHeading(WIZARD_STEPS[3])).toBeVisible();
    });

    await test.step('Confirm and submit', async () => {
      // The single confirmation checkbox on the final step.
      await conversion.wizard.getByRole('checkbox').check();
      await expect(conversion.submitButton).toBeEnabled({ timeout: E2E_TIMEOUTS.BUTTON_STATE });

      // The only click of this control anywhere in the repository.
      await conversion.submitButton.click();
    });

    await test.step('Eligibility was checked before the write', async () => {
      await expect.poll(() => requestOrder.includes('patch'), { timeout: E2E_TIMEOUTS.MUTATION_COMPLETE }).toBe(true);

      expect(requestOrder.indexOf('eligibility'), 'No eligibility request was observed before the opt-in PATCH.').toBeGreaterThanOrEqual(0);
      expect(
        requestOrder.indexOf('eligibility'),
        `Request order was [${requestOrder.join(', ')}] — the PATCH must never precede the eligibility check.`,
      ).toBeLessThan(requestOrder.indexOf('patch'));
    });

    await test.step('The conversion reported success', async () => {
      await expect(page.getByText('Conversion complete', { exact: false }).first()).toBeVisible({
        timeout: E2E_TIMEOUTS.MUTATION_COMPLETE,
      });

      // Guard 1 — in rehearsal, success is only legitimate if we answered the PATCH ourselves.
      if (rehearsal) {
        assertPatchWasIntercepted(rehearsal);
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // E3 — The decision is recorded
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * E3. The epic's definition of done, and the entire reason this tier exists — the one place
   * in the suite where asserting backend state is justified.
   *
   * Skipped in rehearsal: nothing was written, so there is nothing to read back. This
   * assertion has never executed and gets exactly one attempt.
   */
  test('E3 — the opt-in decision is recorded in the backend', async () => {
    test.skip(!mode.armed, 'Rehearsal writes nothing, so there is no backend state to assert.');

    const { response, optedIn } = await readRealOptInStatus(page);

    expect(optedIn, `Could not read opt-in status after conversion (HTTP ${response.status()}) for org ${resolvedOrgId}.`).not.toBeNull();
    expect(optedIn, `Org ${resolvedOrgId} does not report as opted in after a successful submission. The decision was not recorded.`).toBe(true);

    recordConsumedOrg(resolvedOrgId!, 'Converted by the opt-in execution tier (RHCLOUD-52135).');
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // E5 — The banner is gone
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * E5. The acting admin's own cache is invalidated immediately, so this must be true straight
   * away rather than after a wait.
   *
   * Runs in both modes. In rehearsal the status GET reports converted from the fake PATCH
   * onward, so the shell takes the same V2 branch it would after a real conversion — which is
   * what makes this path worth rehearsing at all.
   */
  test('E5 — the banner is no longer shown on either surface', async () => {
    await test.step('Overview', async () => {
      await conversion.gotoV2Overview();
      await conversion.verifyBannerAbsent();
    });

    await test.step('Console landing page', async () => {
      await conversion.gotoLandingPage();
      await conversion.verifyBannerAbsent();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // E7 — Teardown
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * E7. Attempts the internal reset, and ends a rehearsal by proving nothing was converted.
   *
   * A rejected reset is the **expected** outcome of a successful armed run — the org is spent,
   * there is nothing to roll back. Only an unexpected status fails this phase.
   */
  test('E7 — teardown', async () => {
    if (!mode.armed) {
      // Guard 2 — the only assertion here our own mocks cannot satisfy.
      await assertTenantStillUnconverted(page, resolvedOrgId);
      return;
    }

    const outcome = await attemptInternalReset(page, resolvedOrgId!);

    expect(
      outcome,
      `The internal reset for org ${resolvedOrgId} returned an unexpected status. ` +
        'Verify the org by hand: it is either half-converted or the endpoint has changed.',
    ).not.toBe('failed');

    if (outcome === 'recovered') {
      console.error(`[E7] Org ${resolvedOrgId} was recovered, so this run did not complete a conversion. Re-check E3.`);
    }
  });
});
