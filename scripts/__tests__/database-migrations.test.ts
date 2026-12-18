import { describe, expect, it } from 'vitest';

import {
  applyMigrations,
  FailedMigrationError,
  findPendingMigrations,
} from '~/scripts/database-migrations';

const LOCAL = [
  '0_init',
  '20241016134934_app_settings_kv',
  '20261215120000_repair_null_interview_networks',
];

type FakeDatabase = {
  tables: string[];
  schemaDiffers: boolean;
  applied: string[];
  failed?: string[];
};

async function run(database: FakeDatabase) {
  const calls: string[] = [];
  await applyMigrations({
    listTables: () => {
      calls.push('listTables');
      return Promise.resolve(database.tables);
    },
    resolveBaseline: () => {
      calls.push('resolveBaseline');
      database.tables = [...database.tables, '_prisma_migrations'];
      database.applied = ['0_init'];
    },
    schemaDiffers: () => {
      calls.push('schemaDiffers');
      return database.schemaDiffers;
    },
    appliedMigrations: () => {
      calls.push('appliedMigrations');
      if (!database.tables.includes('_prisma_migrations')) {
        return Promise.reject(new Error('_prisma_migrations does not exist'));
      }
      return Promise.resolve(database.applied);
    },
    failedMigrations: () => {
      calls.push('failedMigrations');
      if (!database.tables.includes('_prisma_migrations')) {
        return Promise.reject(new Error('_prisma_migrations does not exist'));
      }
      return Promise.resolve(database.failed ?? []);
    },
    localMigrations: () => LOCAL,
    deploy: () => {
      calls.push('deploy');
    },
    log: () => undefined,
  });
  return calls;
}

describe('applyMigrations', () => {
  it('stops before deploy, naming the remedy, when an earlier migration failed', async () => {
    const database = {
      tables: ['Interview', '_prisma_migrations'],
      schemaDiffers: false,
      applied: LOCAL.slice(0, 2),
      failed: ['20261215120000_repair_null_interview_networks'],
    };

    const error = await run(database).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(FailedMigrationError);
    expect(error).toMatchObject({
      message: expect.stringContaining(
        'npx prisma migrate resolve --rolled-back 20261215120000_repair_null_interview_networks',
      ),
    });
  });

  it('explains a migration that fails during this deploy', async () => {
    const failed: string[] = [];
    const error = await applyMigrations({
      listTables: () => Promise.resolve(['Interview', '_prisma_migrations']),
      resolveBaseline: () => undefined,
      schemaDiffers: () => false,
      appliedMigrations: () => Promise.resolve(LOCAL.slice(0, 2)),
      failedMigrations: () => Promise.resolve([...failed]),
      localMigrations: () => LOCAL,
      deploy: () => {
        failed.push(LOCAL[2] ?? '');
        throw new Error('Command failed: npx prisma migrate deploy');
      },
      log: () => undefined,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(FailedMigrationError);
    expect(error).toMatchObject({
      message: expect.stringContaining('PostgreSQL server log'),
    });
  });

  it('never deploys over a failed migration', async () => {
    const calls: string[] = [];
    await applyMigrations({
      listTables: () => Promise.resolve(['Interview', '_prisma_migrations']),
      resolveBaseline: () => calls.push('resolveBaseline'),
      schemaDiffers: () => true,
      appliedMigrations: () => Promise.resolve(LOCAL.slice(0, 2)),
      failedMigrations: () => Promise.resolve([LOCAL[2] ?? '']),
      localMigrations: () => LOCAL,
      deploy: () => calls.push('deploy'),
      log: () => undefined,
    }).catch(() => undefined);

    expect(calls).not.toContain('deploy');
  });

  it('skips deploy when the schema matches and every migration is applied', async () => {
    const calls = await run({
      tables: ['Interview', '_prisma_migrations'],
      schemaDiffers: false,
      applied: LOCAL,
    });

    expect(calls).not.toContain('deploy');
    expect(calls).not.toContain('resolveBaseline');
  });

  it('deploys when the schema differs', async () => {
    const calls = await run({
      tables: ['Interview', '_prisma_migrations'],
      schemaDiffers: true,
      applied: LOCAL,
    });

    expect(calls).toContain('deploy');
  });

  it('deploys a pending migration the schema diff cannot see', async () => {
    const calls = await run({
      tables: ['Interview', '_prisma_migrations'],
      schemaDiffers: false,
      applied: LOCAL.slice(0, 2),
    });

    expect(calls).toContain('deploy');
  });

  it('records the baseline of a db-push database before deciding, then deploys', async () => {
    const calls = await run({
      tables: ['Interview'],
      schemaDiffers: true,
      applied: [],
    });

    expect(calls).toEqual([
      'listTables',
      'resolveBaseline',
      'schemaDiffers',
      'appliedMigrations',
      'deploy',
    ]);
  });

  it('deploys every migration to an empty database without reading a history it does not have', async () => {
    const calls = await run({ tables: [], schemaDiffers: true, applied: [] });

    expect(calls).toEqual(['listTables', 'schemaDiffers', 'deploy']);
  });
});

describe('findPendingMigrations', () => {
  it('lists local migrations with no applied record, in order', () => {
    expect(
      findPendingMigrations(
        ['20261215120000_b', '0_init', '20241016134934_a'],
        ['0_init', 'removed_upstream'],
      ),
    ).toEqual(['20241016134934_a', '20261215120000_b']);
  });
});
