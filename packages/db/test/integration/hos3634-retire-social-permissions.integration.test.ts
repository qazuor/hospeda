/**
 * @file hos3634-retire-social-permissions.integration.test.ts
 * @description HOS-3634 (AC-F3-1.8) — migration 0336, replayed from the committed
 * SQL over a database whose roles and users still hold the retired permissions.
 *
 * The test database is already migrated, so `permission_enum` is put back first
 * (inside the rolled-back transaction) exactly as snapshot 0335 recorded it.
 */
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const migration = readFileSync(
    new URL('../../src/migrations/0336_hos3634_retire_social_permissions.sql', import.meta.url),
    'utf8'
);

/** The 716 values `permission_enum` had right before 0336. */
const previous = (
    JSON.parse(
        readFileSync(
            new URL('../../src/migrations/meta/0335_snapshot.json', import.meta.url),
            'utf8'
        )
    ) as { enums: Record<string, { values: string[] }> }
).enums['public.permission_enum']?.values as string[];

/** The 24 retired values, spelled out: the enum in code no longer has them. */
const RETIRED = [
    'socialPost.view',
    'socialPost.create',
    'socialPost.update',
    'socialPost.approve',
    'socialPost.schedule',
    'socialPost.pause',
    'socialPost.archive',
    'socialPost.hardDelete',
    'socialPost.viewLogs',
    'socialHashtag.view',
    'socialHashtag.manage',
    'socialHashtagSet.manage',
    'socialFooter.manage',
    'socialCampaign.manage',
    'socialBatch.manage',
    'socialAudience.manage',
    'socialPlatform.manage',
    'socialPlatformFormat.view',
    'socialAsset.view',
    'socialAsset.manage',
    'socialSettings.manage',
    'socialPublishLog.view',
    'socialAuditLog.view',
    'socialDispatch.manage'
] as const;

/** Values that must survive, two of them close to the retired spellings. */
const KEPT = ['newsletter.campaign.view', 'campaign.view', 'user.update.self'] as const;

describe('migration 0336 — retire the social permissions', () => {
    it('deletes only the social grants and leaves the other values in place', async () => {
        await withTestTransaction(async (tx) => {
            const readEnum = async (): Promise<string[]> => {
                const result = await tx.execute(
                    sql`SELECT unnest(enum_range(NULL::permission_enum))::text AS value`
                );
                return result.rows.map((row) => String(row.value));
            };
            const readGrants = async (table: string): Promise<string[]> => {
                const result = await tx.execute(
                    sql.raw(`SELECT permission::text AS value FROM ${table} ORDER BY 1`)
                );
                return result.rows.map((row) => String(row.value));
            };

            // Arrange: the enum as it was before 0336, plus grants of every retired value.
            await tx.execute(
                sql.raw(`
                    DELETE FROM role_permission;
                    DELETE FROM user_permission;
                    ALTER TABLE role_permission ALTER COLUMN permission SET DATA TYPE text;
                    ALTER TABLE user_permission ALTER COLUMN permission SET DATA TYPE text;
                    DROP TYPE permission_enum;
                    CREATE TYPE permission_enum AS ENUM (${previous.map((v) => `'${v}'`).join(',')});
                    ALTER TABLE role_permission ALTER COLUMN permission
                        SET DATA TYPE permission_enum USING permission::permission_enum;
                    ALTER TABLE user_permission ALTER COLUMN permission
                        SET DATA TYPE permission_enum USING permission::permission_enum;
                `)
            );
            const user = testData.user();
            await tx.insert(users).values(user);
            for (const permission of [...RETIRED, ...KEPT]) {
                await tx.execute(
                    sql`INSERT INTO role_permission (role, permission)
                        VALUES ('ADMIN', ${permission}::permission_enum)`
                );
                await tx.execute(
                    sql`INSERT INTO user_permission (user_id, permission)
                        VALUES (${user.id}, ${permission}::permission_enum)`
                );
            }
            expect(await readGrants('role_permission')).toHaveLength(RETIRED.length + KEPT.length);

            // Act
            for (const statement of migration.split('--> statement-breakpoint')) {
                await tx.execute(sql.raw(statement));
            }

            // Assert
            const kept = [...KEPT].sort();
            expect((await readGrants('role_permission')).sort()).toEqual(kept);
            expect((await readGrants('user_permission')).sort()).toEqual(kept);
            const retired: ReadonlySet<string> = new Set(RETIRED);
            expect(retired.size).toBe(24);
            expect(await readEnum()).toEqual(previous.filter((value) => !retired.has(value)));
            expect(previous).toHaveLength(716);
        });
    });
});
