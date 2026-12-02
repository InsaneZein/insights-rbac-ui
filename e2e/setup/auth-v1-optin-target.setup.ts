/**
 * Auth setup for the destructive opt-in execution tier (RHCLOUD-52135).
 *
 * Org admin of a **disposable, single-use** stage org. An armed run converts this org
 * permanently; the credentials must then be repointed at a freshly provisioned one.
 *
 * Preview mode is forced OFF: the conversion banner lives on the V1 Overview page, so an org
 * already pushed into the V2 experience would never see it.
 */
import { test as setup } from '@playwright/test';
import { authenticatePersona } from '../utils/auth';
import { setPreviewModeInSetup } from '../utils/preview';

setup('authenticate v1 opt-in target', async () => {
  const authFile = authenticatePersona('v1-optin-target');
  await setPreviewModeInSetup(authFile, 'v1');
});
