import 'server-only';
import { createId } from '@paralleldrive/cuid2';

import { safeUpdateTag } from '~/lib/cache';
import { prisma } from '~/lib/db';
import { getInstallationId } from '~/queries/appSettings';

/**
 * The installation ID, created on first use if the deployment has none yet.
 *
 * Setup's first step (creating the admin account with a passkey) signs a
 * WebAuthn challenge before setup has finished, so it cannot wait for
 * `completeSetup` to store the ID.
 *
 * The insert skips an existing row, so concurrent first calls cannot replace
 * each other's ID: all of them read back whichever was stored first.
 *
 * Call only from a Server Action: invalidating the cached setting uses
 * `updateTag`.
 */
export async function ensureInstallationId(): Promise<string> {
  const existing = await getInstallationId();
  if (existing) return existing;

  await prisma.appSettings.createMany({
    data: [{ key: 'installationId', value: createId() }],
    skipDuplicates: true,
  });
  safeUpdateTag('appSettings-installationId');

  const stored = await prisma.appSettings.findUnique({
    where: { key: 'installationId' },
  });
  if (!stored) {
    throw new Error('Installation ID could not be stored');
  }
  return stored.value;
}
