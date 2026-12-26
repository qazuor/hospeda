/** HOS-3799 (AC-F7b-5.3): the role history of a person, against PostgreSQL. */
import { type DrizzleClient, eq, userRoleAudit, users } from '@repo/db';
import { RoleEnum, RoleGrantActionEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { listUserRoleHistory } from '../../../src/index.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';

afterAll(closeServiceTestPool);

const PAGE = { page: 1, pageSize: 20 };

async function seedPerson(tx: DrizzleClient, displayName: string): Promise<string> {
    const [row] = await tx
        .insert(users)
        .values({
            email: `role-history-${crypto.randomUUID()}@example.test`,
            displayName,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!row) throw new Error('person missing');
    return row.id;
}

describe('listUserRoleHistory', () => {
    it('returns grants and revokes newest first, with who, when and why', async () => {
        await withServiceTestTransaction(async (tx) => {
            const userId = await seedPerson(tx, 'Subject');
            const other = await seedPerson(tx, 'Other');
            const by = await seedPerson(tx, 'Ana Admin');
            const { GRANT, REVOKE } = RoleGrantActionEnum;
            const [signup, grant, revoke] = ['2026-01-01', '2026-02-01', '2026-03-01'].map(
                (day) => new Date(`${day}T12:00:00.000Z`)
            );
            await tx.insert(userRoleAudit).values([
                { userId, role: RoleEnum.HOST, action: GRANT, at: grant, by, reason: 'pidió' },
                { userId, role: RoleEnum.USER, action: GRANT, at: signup, reason: 'signup' },
                { userId, role: RoleEnum.HOST, action: REVOKE, at: revoke, by },
                { userId: other, role: RoleEnum.HOST, action: GRANT, by }
            ]);

            const { data } = await listUserRoleHistory({ userId, ...PAGE, ctx: { tx } });

            const author = { id: by, name: 'Ana Admin' };
            expect(data?.total).toBe(3);
            expect(data?.items.map(({ id: _id, ...entry }) => entry)).toEqual([
                { role: 'HOST', action: REVOKE, at: revoke, by: author, reason: null },
                { role: 'HOST', action: GRANT, at: grant, by: author, reason: 'pidió' },
                { role: 'USER', action: GRANT, at: signup, by: null, reason: 'signup' }
            ]);
        });
    });

    it('pages without repeating rows written at the same instant', async () => {
        await withServiceTestTransaction(async (tx) => {
            const userId = await seedPerson(tx, 'Subject');
            const at = new Date('2026-01-01T12:00:00.000Z');
            await tx.insert(userRoleAudit).values(
                [RoleEnum.USER, RoleEnum.HOST, RoleEnum.EDITOR].map((role) => ({
                    userId,
                    role,
                    action: RoleGrantActionEnum.GRANT,
                    at
                }))
            );

            const pages = [];
            for (const page of [1, 2, 3])
                pages.push(await listUserRoleHistory({ userId, page, pageSize: 2, ctx: { tx } }));

            expect(pages.map((page) => page.data?.items.length)).toEqual([2, 1, 0]);
            expect(pages.map((page) => page.data?.total)).toEqual([3, 3, 3]);
            const ids = pages.flatMap((page) => page.data?.items.map((item) => item.id));
            expect(new Set(ids).size).toBe(3);
        });
    });

    it('answers NOT_FOUND for an unknown id and keeps the history of a deleted person', async () => {
        await withServiceTestTransaction(async (tx) => {
            const userId = await seedPerson(tx, 'Subject');
            await tx.update(users).set({ deletedAt: new Date() }).where(eq(users.id, userId));

            const deleted = await listUserRoleHistory({ userId, ...PAGE, ctx: { tx } });
            const unknown = await listUserRoleHistory({
                userId: crypto.randomUUID(),
                ...PAGE,
                ctx: { tx }
            });

            expect(deleted.data).toEqual({ items: [], total: 0 });
            expect(unknown.error?.code).toBe('NOT_FOUND');
        });
    });
});
