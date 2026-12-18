import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type SettingRow = { key: string; value: string };

const { settings, mockCreateMany, mockFindUnique, mockSafeUpdateTag } =
  vi.hoisted(() => {
    const store = new Map<string, string>();
    return {
      settings: store,
      mockCreateMany: vi.fn(
        async ({
          data,
          skipDuplicates,
        }: {
          data: SettingRow[];
          skipDuplicates?: boolean;
        }) => {
          let count = 0;
          for (const row of data) {
            if (store.has(row.key)) {
              if (!skipDuplicates) throw new Error('Unique constraint failed');
              continue;
            }
            store.set(row.key, row.value);
            count++;
          }
          return { count };
        },
      ),
      mockFindUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        const value = store.get(where.key);
        return value === undefined ? null : { key: where.key, value };
      }),
      mockSafeUpdateTag: vi.fn(),
    };
  });

vi.mock('~/lib/db', () => ({
  prisma: {
    appSettings: {
      createMany: mockCreateMany,
      findUnique: mockFindUnique,
    },
  },
}));

vi.mock('~/lib/cache', () => ({
  safeUpdateTag: mockSafeUpdateTag,
}));

// Reads the store at call time, as the cached query does once invalidated.
vi.mock('~/queries/appSettings', () => ({
  getInstallationId: vi.fn(() =>
    Promise.resolve(settings.get('installationId')),
  ),
}));

import { ensureInstallationId } from '~/lib/installationId';

beforeEach(() => {
  settings.clear();
  vi.clearAllMocks();
});

describe('ensureInstallationId', () => {
  it('returns a configured installation ID without writing', async () => {
    settings.set('installationId', 'existing-id');

    await expect(ensureInstallationId()).resolves.toBe('existing-id');

    expect(mockCreateMany).not.toHaveBeenCalled();
    expect(mockSafeUpdateTag).not.toHaveBeenCalled();
  });

  it('creates and stores an installation ID when there is none', async () => {
    const id = await ensureInstallationId();

    expect(id).toEqual(expect.any(String));
    expect(id.length).toBeGreaterThan(0);
    expect(settings.get('installationId')).toBe(id);
    expect(mockSafeUpdateTag).toHaveBeenCalledWith(
      'appSettings-installationId',
    );

    await expect(ensureInstallationId()).resolves.toBe(id);
    expect(mockCreateMany).toHaveBeenCalledTimes(1);
  });

  it('gives racing first calls the same installation ID', async () => {
    const [first, second] = await Promise.all([
      ensureInstallationId(),
      ensureInstallationId(),
    ]);

    // Both calls found no ID and tried to create one.
    expect(mockCreateMany).toHaveBeenCalledTimes(2);
    expect(first).toBe(second);
    expect(settings.get('installationId')).toBe(first);
  });
});
