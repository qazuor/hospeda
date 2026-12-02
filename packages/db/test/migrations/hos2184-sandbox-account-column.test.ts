/**
 * Migration + schema test: HOS-2184 `users.is_sandbox_account` (0262).
 *
 * The flag marks the demo account handed to AI-directory reviewers. The
 * column must be NOT NULL DEFAULT false so every existing and future account
 * is a regular one unless an operator flips it by hand, and the migration
 * must be purely additive (no data change, no other table touched).
 * The behaviour it drives (publication refused in SQL) is covered by
 * `test/integration/listing-publication-sandbox-owner.integration.test.ts`,
 * which builds a real database from the migrations.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { users } from '../../src/schemas/user/user.dbschema';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src/migrations');
const MIGRATION_FILE = '0262_hos2184_sandbox_account.sql';

/** Statements only: `--` comment lines and statement breakpoints are dropped. */
const statements = readFileSync(join(MIGRATIONS_DIR, MIGRATION_FILE), 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

describe('0262 users.is_sandbox_account migration (HOS-2184)', () => {
    it('is exactly one additive statement: the NOT NULL DEFAULT false column', () => {
        // Assert
        expect(statements).toEqual([
            'ALTER TABLE "users" ADD COLUMN "is_sandbox_account" boolean DEFAULT false NOT NULL'
        ]);
    });

    it('is registered in the drizzle journal', () => {
        // Arrange
        const journal = JSON.parse(
            readFileSync(join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8')
        ) as { entries: { tag: string }[] };

        // Assert
        expect(journal.entries.map((entry) => entry.tag)).toContain(
            MIGRATION_FILE.replace(/\.sql$/, '')
        );
    });
});

describe('users.isSandboxAccount column (HOS-2184)', () => {
    it('maps to is_sandbox_account, boolean, NOT NULL, default false', () => {
        // Act
        const column = getTableColumns(users).isSandboxAccount;

        // Assert
        expect(column.name).toBe('is_sandbox_account');
        expect(column.dataType).toBe('boolean');
        expect(column.notNull).toBe(true);
        expect(column.default).toBe(false);
    });
});
