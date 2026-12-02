/**
 * Register of orgs that have been through the destructive opt-in execution tier.
 *
 * Every org is single-use: once converted it can never run that suite again, and a second run
 * against one fails confusingly — the banner simply is not there, which reads as a gating bug
 * rather than a spent org. The register turns that into an explicit up-front refusal.
 *
 * It is a committed file rather than runtime state because the knowledge has to outlive the
 * machine that ran the test. That does mean an armed run produces a diff someone must commit;
 * {@link recordConsumedOrg} says so loudly rather than leaving it to be noticed.
 */

import * as fs from 'fs';
import * as path from 'path';
import { E2E_ROOT } from './paths';

const REGISTER_PATH = path.join(E2E_ROOT, 'consumed-orgs.json');

interface ConsumedOrg {
  orgId: string;
  consumedAt: string;
  note?: string;
}

interface ConsumedOrgRegister {
  description: string;
  orgs: ConsumedOrg[];
}

function readRegister(): ConsumedOrgRegister {
  if (!fs.existsSync(REGISTER_PATH)) {
    return { description: '', orgs: [] };
  }

  try {
    return JSON.parse(fs.readFileSync(REGISTER_PATH, 'utf8')) as ConsumedOrgRegister;
  } catch (error) {
    throw new Error(`Could not parse ${REGISTER_PATH}: ${String(error)}. Refusing to run without a readable register.`);
  }
}

/** True when this org has already been converted by a previous run. */
export function isOrgConsumed(orgId: string): boolean {
  return readRegister().orgs.some((entry) => entry.orgId === orgId);
}

/** The entry for an org, for error messages that need to say when it was spent. */
export function getConsumedOrg(orgId: string): ConsumedOrg | undefined {
  return readRegister().orgs.find((entry) => entry.orgId === orgId);
}

/**
 * Append an org to the register after a real conversion.
 *
 * Writes the file and prints what has to happen next. If this throws, the conversion still
 * happened — the message matters more than the write, so the org id goes to the log first.
 */
export function recordConsumedOrg(orgId: string, note?: string): void {
  console.error(`[CONSUMED ORG] ${orgId} has been converted and can never run this suite again.`);

  const register = readRegister();
  if (register.orgs.some((entry) => entry.orgId === orgId)) {
    return;
  }

  register.orgs.push({ orgId, consumedAt: new Date().toISOString(), ...(note ? { note } : {}) });
  fs.writeFileSync(REGISTER_PATH, `${JSON.stringify(register, null, 2)}\n`, 'utf8');

  console.error(`[CONSUMED ORG] Added to ${REGISTER_PATH}. COMMIT THIS FILE — the next operator needs it.`);
}
