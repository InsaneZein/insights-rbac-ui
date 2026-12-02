/**
 * Machinery for the destructive opt-in execution tier (RHCLOUD-52135).
 *
 * ─── READ THIS BEFORE TOUCHING ANYTHING HERE ────────────────────────────────────
 * Submitting the conversion wizard converts the tenant, and **every org is single-use**.
 * No follow-up action is needed to make it permanent. A converted org can never run this
 * suite again, and a run against an already-converted org fails confusingly — the banner
 * simply is not there, and it looks like a gating bug.
 *
 * The spec therefore has two modes:
 *
 *   REHEARSAL (default)  Nothing reaches the backend. The opt-in PATCH is intercepted and
 *                        answered with a fake 200, the status GET flips to "opted in" after
 *                        it, and the banner flag is forced on. Every locator, every step and
 *                        the submit click itself are exercised — against no real tenant.
 *
 *   ARMED                The real thing. Requires BOTH `E2E_OPTIN_EXECUTE=true` and
 *                        `E2E_OPTIN_ORG_ID=<id>`, so neither variable alone can arm it.
 *
 * Rehearsal answers the PATCH rather than aborting it because the wizard's `onSubmit` routes
 * every failure to the same screen: an aborted request produces the failure state, `onSuccess`
 * never fires, and the reload-and-check-the-banner path (E5) is never reached. Answering it
 * is the only way to rehearse that path. The cost is that a silently broken interception would
 * look exactly like a correct armed run, which is what {@link assertPatchWasIntercepted} and
 * {@link assertTenantStillUnconverted} exist to catch.
 */

import { type APIResponse, type Page, expect } from '@playwright/test';
import { CONVERSION_FLAG } from './ConversionPage';

/** Both must be set. Neither alone arms the run. */
export const ARM_FLAG_VAR = 'E2E_OPTIN_EXECUTE';
export const ORG_ID_VAR = 'E2E_OPTIN_ORG_ID';

const OPT_IN_PATH = '/api/rbac/v1/tenant/opt-in/';
const OPT_IN_GLOB = '**/api/rbac/v1/tenant/opt-in/**';

/**
 * V2 write verbs the plan requires blocking for the duration of a run.
 *
 * Conversion alone burns an org, so this no longer decides the outcome of a *successful* run.
 * It still matters for runs that abort before conversion completes — those are the only ones
 * the internal reset can recover, and a stray V2 write is what would make them unrecoverable.
 */
const V2_WRITE_GLOBS = ['**/api/rbac/v2/**', '**/api/rbac/v1/roles/**', '**/api/rbac/v1/groups/**'];
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface ExecutionMode {
  armed: boolean;
  /** Target org id. Required when armed; informational in rehearsal. */
  orgId?: string;
}

/**
 * Read the mode from the environment.
 *
 * Fails rather than silently falling back when the arming flag is set without an org id: that
 * combination means someone intended a real run and mistyped something, and the safe response
 * is to stop rather than quietly rehearse.
 */
export function getExecutionMode(): ExecutionMode {
  const armFlag = process.env[ARM_FLAG_VAR] === 'true';
  const orgId = process.env[ORG_ID_VAR]?.trim() || undefined;

  if (armFlag && !orgId) {
    throw new Error(`${ARM_FLAG_VAR}=true was set without ${ORG_ID_VAR}. Refusing to run: set both, or neither.`);
  }

  return { armed: armFlag && Boolean(orgId), orgId };
}

/** Human-readable banner for the run log, so an armed run is never a surprise in CI output. */
export function describeMode(mode: ExecutionMode): string {
  return mode.armed
    ? `ARMED — this run WILL convert org ${mode.orgId} permanently. The org is single-use.`
    : `REHEARSAL — nothing reaches the backend. Set ${ARM_FLAG_VAR}=true and ${ORG_ID_VAR}=<id> to arm.`;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Rehearsal interception
// ═══════════════════════════════════════════════════════════════════════════════

export interface RehearsalHandle {
  /** How many opt-in PATCHes this interception answered. Zero after a submit means it escaped. */
  patchCount: () => number;
}

/**
 * Install the rehearsal fakes. Must be called before the first navigation — Chrome fetches
 * feature flags during boot, and a handler registered later would miss them.
 *
 * Three interceptions, all scoped to this page:
 *   1. the banner flag, forced on so the wizard is reachable at all
 *   2. the opt-in PATCH, answered 200 without touching the backend
 *   3. the opt-in status GET, which flips to `v2_opted_in: true` once the PATCH has been seen,
 *      so the post-conversion reload renders V2 and E5 can assert the banner is gone
 */
export async function installRehearsalInterception(page: Page): Promise<RehearsalHandle> {
  let patchCount = 0;

  await page.route('**/api/featureflags/v0**', async (route, request) => {
    if (request.method() !== 'GET') return route.fallback();

    try {
      const response = await route.fetch();
      const body = ((await response.json().catch(() => null)) ?? {}) as { toggles?: Array<Record<string, unknown>> };
      const toggles = (body.toggles ?? []).filter((toggle) => toggle.name !== CONVERSION_FLAG);

      toggles.push({ name: CONVERSION_FLAG, enabled: true, variant: { name: 'disabled', enabled: false } });
      await route.fulfill({ response, json: { ...body, toggles } });
    } catch {
      // The page can close mid-flight as a test ends; nothing left to serve.
    }
  });

  await page.route(OPT_IN_GLOB, async (route, request) => {
    // `/eligibility/` sits beneath this path and must answer truthfully — the wizard asks it
    // before writing, and E2 asserts that ordering.
    if (request.url().includes('/eligibility/')) {
      return route.fallback();
    }

    if (request.method() === 'PATCH') {
      patchCount += 1;
      return route.fulfill({ status: 200, json: { v2_opted_in: true } });
    }

    if (request.method() === 'GET') {
      // Before the fake PATCH the tenant is honestly not converted; after it, pretend it is.
      return route.fulfill({ status: 200, json: { v2_opted_in: patchCount > 0 } });
    }

    return route.fallback();
  });

  return { patchCount: () => patchCount };
}

/**
 * Guard 1 — prove the PATCH was intercepted rather than sent.
 *
 * Without this, a rehearsal whose interception failed to register would convert the tenant for
 * real and then pass, because a real success and a faked one look identical from the UI.
 */
export function assertPatchWasIntercepted(rehearsal: RehearsalHandle): void {
  expect(
    rehearsal.patchCount(),
    'The wizard reported success but no opt-in PATCH was intercepted — the real request escaped and the org may now be converted. ' +
      'Check the opt-in status for this org immediately.',
  ).toBeGreaterThan(0);
}

// ═══════════════════════════════════════════════════════════════════════════════
// V2 write guard
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Abort V2 write verbs for the duration of the run. Reads pass through untouched.
 *
 * Workspace CRUD was never confirmed with the backend as non-burning, so it is treated as
 * burning and blocked with the rest.
 */
export async function installV2WriteGuard(page: Page): Promise<void> {
  for (const glob of V2_WRITE_GLOBS) {
    await page.route(glob, async (route, request) => {
      if (WRITE_METHODS.has(request.method())) {
        console.error(`[SAFETY RAIL] Blocked ${request.method()} ${request.url()} — a V2 write would make this org unrecoverable.`);
        return route.abort();
      }
      return route.fallback();
    });
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Out-of-band backend reads
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Read the tenant's real opt-in status, bypassing every page route.
 *
 * `page.request` is a separate context: it shares cookies but is not subject to `page.route`,
 * so this cannot be fooled by the rehearsal fakes. It does need the bearer token the shell
 * normally attaches, which is why the token is lifted out of the page first.
 */
export async function readRealOptInStatus(page: Page): Promise<{ response: APIResponse; optedIn: boolean | null }> {
  const token = await page.evaluate(async () => {
    const chrome = (window as unknown as { insights?: { chrome?: { auth?: { getToken?: () => Promise<string> } } } }).insights?.chrome;
    return (await chrome?.auth?.getToken?.()) ?? null;
  });

  const response = await page.request.get(OPT_IN_PATH, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!response.ok()) {
    return { response, optedIn: null };
  }

  const body = (await response.json()) as { v2_opted_in?: boolean };
  return { response, optedIn: body.v2_opted_in ?? null };
}

/**
 * Guard 2 — every rehearsal ends by proving it did not convert anything.
 *
 * This is the only assertion in the rehearsal path that our own mocks cannot satisfy, which is
 * exactly why it is worth the round trip.
 */
export async function assertTenantStillUnconverted(page: Page, orgId?: string): Promise<void> {
  const { response, optedIn } = await readRealOptInStatus(page);

  expect(
    optedIn,
    `Could not read the real opt-in status (HTTP ${response.status()}), so this rehearsal cannot prove it converted nothing.`,
  ).not.toBeNull();

  expect(
    optedIn,
    `REHEARSAL CONVERTED A TENANT${orgId ? ` (org ${orgId})` : ''}. The interception did not hold. This org is now burned — record it in the consumed-org register.`,
  ).toBe(false);
}

// ═══════════════════════════════════════════════════════════════════════════════
// Teardown
// ═══════════════════════════════════════════════════════════════════════════════

export type ResetOutcome = 'recovered' | 'already-converted' | 'failed';

/**
 * Attempt the internal reset. Shipped in insights-rbac PR 3358 under RHCLOUD-49755.
 *
 * **A rejection is the expected outcome after a successful run, not a test failure.** This is
 * recovery for runs that aborted before the conversion completed; once a tenant has genuinely
 * converted there is nothing to roll back. Only an unexpected status is treated as a problem.
 */
export async function attemptInternalReset(page: Page, orgId: string): Promise<ResetOutcome> {
  const token = await page.evaluate(async () => {
    const chrome = (window as unknown as { insights?: { chrome?: { auth?: { getToken?: () => Promise<string> } } } }).insights?.chrome;
    return (await chrome?.auth?.getToken?.()) ?? null;
  });

  const response = await page.request.patch(`/_private/api/utils/tenant_v2_opt_in/${orgId}/`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data: { v2_opted_in: false },
  });

  if (response.ok()) {
    console.error(`[TEARDOWN] Org ${orgId} was reset to not-opted-in — this run did not complete a conversion.`);
    return 'recovered';
  }

  if (response.status() === 422) {
    console.error(`[TEARDOWN] Org ${orgId} could not be reset (422). Expected after a real conversion: the org is spent.`);
    return 'already-converted';
  }

  console.error(`[TEARDOWN] Reset of org ${orgId} returned an unexpected HTTP ${response.status()}. Verify the org's state by hand.`);
  return 'failed';
}

/** Read the authenticated user's org id out of the page, to confirm we armed against the right one. */
export async function readIdentityOrgId(page: Page): Promise<string | null> {
  const user = await page.evaluate(async () => {
    const chrome = (window as unknown as { insights?: { chrome?: { auth?: { getUser?: () => Promise<unknown> } } } }).insights?.chrome;
    return (await chrome?.auth?.getUser?.()) ?? null;
  });

  return (user as { identity?: { org_id?: string } } | null)?.identity?.org_id ?? null;
}
