import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(() => ({
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  })),
  headers: vi.fn(() => new Map([['origin', 'https://fresco.example.com']])),
}));

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));

vi.mock('~/queries/appSettings', () => ({
  getInstallationId: vi.fn(() => Promise.resolve(store.get('installationId'))),
}));

vi.mock('~/lib/db', () => ({
  prisma: {
    appSettings: {
      createMany: vi.fn(
        async ({ data }: { data: { key: string; value: string }[] }) => {
          for (const row of data) {
            if (!store.has(row.key)) store.set(row.key, row.value);
          }
        },
      ),
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        const value = store.get(where.key);
        return value === undefined ? null : { key: where.key, value };
      }),
    },
  },
}));

vi.mock('~/lib/cache', () => ({ safeUpdateTag: vi.fn() }));

beforeEach(() => {
  store.clear();
  store.set('installationId', 'test-installation-id');
});

describe('getWebAuthnConfig', () => {
  it('derives rpID and origin from the origin header', async () => {
    const { getWebAuthnConfig } = await import('../webauthn');
    const config = await getWebAuthnConfig();
    expect(config.rpID).toBe('fresco.example.com');
    expect(config.rpName).toBe('Fresco');
    expect(config.origin).toBe('https://fresco.example.com');
  });

  it('requires discoverable credentials, because sign-in is usernameless', async () => {
    const { getWebAuthnConfig } = await import('../webauthn');
    const config = await getWebAuthnConfig();
    expect(config.authenticatorSelection.residentKey).toBe('required');
  });
});

describe('challenge cookie', () => {
  it('creates and verifies a valid challenge cookie', async () => {
    const { createChallengeCookie, verifyChallengeCookie } =
      await import('../webauthn');
    const challenge = 'test-challenge-base64url';

    const cookieValue = await createChallengeCookie(challenge);
    expect(typeof cookieValue).toBe('string');

    const result = await verifyChallengeCookie(cookieValue);
    expect(result).toBe(challenge);
  });

  it('signs a challenge before setup has stored an installation ID', async () => {
    store.clear();
    const { createChallengeCookie, verifyChallengeCookie } =
      await import('../webauthn');

    const cookieValue = await createChallengeCookie('first-challenge');

    expect(store.get('installationId')).toEqual(expect.any(String));
    await expect(verifyChallengeCookie(cookieValue)).resolves.toBe(
      'first-challenge',
    );
  });

  it('rejects a tampered challenge cookie', async () => {
    const { createChallengeCookie, verifyChallengeCookie } =
      await import('../webauthn');
    const challenge = 'test-challenge';

    const cookieValue = await createChallengeCookie(challenge);
    const tampered = 'tampered' + cookieValue;

    const result = await verifyChallengeCookie(tampered);
    expect(result).toBeNull();
  });

  it('rejects an expired challenge cookie', async () => {
    const { createChallengeCookie, verifyChallengeCookie } =
      await import('../webauthn');
    const challenge = 'test-challenge';

    const cookieValue = await createChallengeCookie(challenge);

    // Fast-forward time past the 5 minute TTL
    vi.useFakeTimers();
    vi.advanceTimersByTime(6 * 60 * 1000);

    const result = await verifyChallengeCookie(cookieValue);
    expect(result).toBeNull();

    vi.useRealTimers();
  });
});
