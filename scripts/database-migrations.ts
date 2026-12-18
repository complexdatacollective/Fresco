export const BASELINE_MIGRATION = '0_init';

const MIGRATIONS_TABLE = '_prisma_migrations';

export type MigrationDatabase = {
  listTables: () => Promise<string[]>;
  resolveBaseline: () => void;
  schemaDiffers: () => boolean;
  appliedMigrations: () => Promise<string[]>;
  failedMigrations: () => Promise<string[]>;
  localMigrations: () => string[];
  deploy: () => void;
  log: (message: string) => void;
};

export function findPendingMigrations(
  local: readonly string[],
  applied: readonly string[],
): string[] {
  const appliedNames = new Set(applied);
  return local.filter((name) => !appliedNames.has(name)).toSorted();
}

export class FailedMigrationError extends Error {
  readonly migrations: readonly string[];

  constructor(migrations: readonly string[], options?: ErrorOptions) {
    super(describeFailedMigrations(migrations), options);
    this.name = 'FailedMigrationError';
    this.migrations = migrations;
  }
}

function describeFailedMigrations(migrations: readonly string[]): string {
  const commands = migrations.map(
    (name) => `  npx prisma migrate resolve --rolled-back ${name}`,
  );
  return [
    `A database migration failed and has not been resolved: ${migrations.join(', ')}.`,
    'Prisma applies no further migrations until it is, so Fresco cannot start.',
    "Prisma's own error may only say the transaction was aborted. The PostgreSQL server log names the statement that failed and why.",
    'Fix that, then mark the migration rolled back so it runs again:',
    ...commands,
    'If you finished it by hand instead, use --applied in place of --rolled-back.',
  ].join('\n');
}

export async function applyMigrations(db: MigrationDatabase): Promise<void> {
  const tables = await db.listTables();
  const historyExists = tables.includes(MIGRATIONS_TABLE);

  // A database created by `prisma db push` (Fresco's early betas) has the
  // baseline's tables but no migration history, so the baseline is recorded
  // as applied rather than run against tables that already exist.
  const applyWorkaround = !historyExists && tables.length > 0;
  db.log(`Should apply workaround: ${applyWorkaround}`);

  if (applyWorkaround) {
    db.log(
      `Workaround needed! Running: prisma migrate resolve --applied ${BASELINE_MIGRATION}`,
    );
    db.resolveBaseline();
  }

  // A failed migration makes `prisma migrate deploy` refuse with P3009, which
  // names no remedy. Stop first with one that does.
  if (historyExists) {
    const failed = await db.failedMigrations();
    if (failed.length > 0) {
      throw new FailedMigrationError(failed);
    }
  }

  const schemaDiffers = db.schemaDiffers();

  // The structural diff cannot see a migration that only changes data or adds
  // a constraint Prisma does not model, so pending migrations are checked too.
  const applied =
    historyExists || applyWorkaround ? await db.appliedMigrations() : [];
  const pending = findPendingMigrations(db.localMigrations(), applied);

  if (pending.length > 0) {
    db.log(`Pending migrations: ${pending.join(', ')}`);
  }

  if (!schemaDiffers && pending.length === 0) {
    db.log('No migrations needed.');
    return;
  }

  const reasons = [
    schemaDiffers ? 'the database schema differs from schema.prisma' : null,
    pending.length > 0 ? `${pending.length} migration(s) are pending` : null,
  ].filter((reason) => reason !== null);

  db.log(`Running: prisma migrate deploy (${reasons.join('; ')})`);
  try {
    db.deploy();
  } catch (error) {
    const failed = await db.failedMigrations().catch(() => []);
    if (failed.length > 0) {
      throw new FailedMigrationError(failed, { cause: error });
    }
    throw error;
  }
  db.log('Migrations applied successfully.');
}
