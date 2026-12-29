import { auditLogEntries, eq, sessions } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    grantRole,
    Jar,
    rebuildAuthInstances,
    sessionRowsOf
} from './dual-instance.helpers';

const path = '/api/v1/admin/auth/sessions/revoke-others';
let harness: ReturnType<typeof createDualInstanceHarness>;

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_DISABLE_AUTH', 'false');
    validateApiEnv();
    harness = createDualInstanceHarness({ app: initApp() });
    await testDb.setup();
    rebuildAuthInstances({ useSecureCookies: false });
});

afterAll(async () => {
    await testDb.teardown();
    vi.unstubAllEnvs();
});

it('revokes own web and panel sessions, preserves another account and records the count', async () => {
    const operator = await harness.createVerifiedUser({ label: 'revoke-sessions' });
    await grantRole({ userId: operator.userId, role: RoleEnum.SUPER_ADMIN });
    await testDb.getDb().delete(sessions).where(eq(sessions.userId, operator.userId));
    const caller = new Jar();
    const otherAdmin = new Jar();
    const web = new Jar();
    for (const [jar, surface] of [
        [caller, 'admin'],
        [otherAdmin, 'admin'],
        [web, 'web']
    ] as const) {
        expect((await harness.signIn({ jar, surface, email: operator.email })).status).toBe(200);
    }
    const bystander = await harness.createVerifiedUser({ label: 'bystander' });
    const otherAccount = new Jar();
    expect(
        (await harness.signIn({ jar: otherAccount, surface: 'web', email: bystander.email })).status
    ).toBe(200);
    const before = await sessionRowsOf({ userId: operator.userId });
    const otherBefore = await sessionRowsOf({ userId: bystander.userId });
    expect(before).toHaveLength(3);

    const request = (jar: Jar) => harness.adminApi({ jar, path, method: 'POST' });
    expect((await request(new Jar())).status).toBe(401);
    expect((await request(web)).status).toBe(401);
    const response = await request(caller);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { revokedCount: 2 } });
    expect((await request(otherAdmin)).status).toBe(401);
    expect((await harness.me({ jar: caller, surface: 'admin' })).isAuthenticated).toBe(true);
    expect(await sessionRowsOf({ userId: operator.userId })).toHaveLength(1);
    expect(await sessionRowsOf({ userId: bystander.userId })).toEqual(otherBefore);

    const entries = await testDb
        .getDb()
        .select()
        .from(auditLogEntries)
        .where(eq(auditLogEntries.actorId, operator.userId));
    const results = entries.filter(
        (entry: typeof auditLogEntries.$inferSelect) =>
            entry.entity === 'session' && entry.statusCode === 200
    );
    expect(results).toMatchObject([
        {
            eventType: 'auth.other_sessions.revoked',
            action: 'revoke-others',
            changedFields: [],
            targetId: null,
            data: { revokedCount: 2 }
        }
    ]);
    for (const session of before) expect(JSON.stringify(results)).not.toContain(session.id);
});
