import { randomUUID } from 'node:crypto';
import { WEB_AUTH_BASE_PATH } from '@repo/config';
import { oauthClients, oauthConsents, users, verifications } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    grantRole,
    Jar,
    originOf,
    rebuildAuthInstances,
    sessionRowsOf
} from './dual-instance.helpers';

vi.mock('../../../src/utils/email-sender', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/email-sender')>()),
    sendAppEmail: vi.fn()
}));

let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_DISABLE_AUTH', 'false');
    validateApiEnv();
    app = initApp();
    await testDb.setup();
    rebuildAuthInstances({ useSecureCookies: false });
});

afterAll(async () => {
    await testDb.teardown();
    vi.unstubAllEnvs();
});

it('revokes both surfaces after an email reset and records the AI assistant review', async () => {
    const harness = createDualInstanceHarness({ app });
    const { email, userId } = await harness.createVerifiedUser({ label: 'password-reset' });
    await grantRole({ userId, role: RoleEnum.ADMIN });
    const db = testDb.getDb();
    const clientId = randomUUID();
    await db.insert(oauthClients).values({
        id: randomUUID(),
        clientId,
        redirectUris: ['https://assistant.example.test/callback']
    });
    await db
        .insert(oauthConsents)
        .values({ id: randomUUID(), clientId, userId, scopes: ['openid'] });

    for (const surface of ['web', 'admin'] as const) {
        expect((await harness.signIn({ jar: new Jar(), surface, email })).status).toBe(200);
        expect(await sessionRowsOf({ userId, surface })).toHaveLength(1);
    }

    const post = (path: string, body: object) =>
        app.request(`${WEB_AUTH_BASE_PATH}${path}`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'user-agent': 'vitest',
                origin: originOf({ surface: 'web' })
            },
            body: JSON.stringify(body)
        });
    expect((await post('/request-password-reset', { email })).status).toBe(200);
    // Read the ephemeral test verification instead of calling an email provider.
    const [verification] = await db
        .select({ identifier: verifications.identifier })
        .from(verifications)
        .where(
            and(eq(verifications.value, userId), like(verifications.identifier, 'reset-password:%'))
        );
    if (!verification) throw new Error('Missing reset verification');
    const token = verification.identifier.slice('reset-password:'.length);
    expect(
        (await post('/reset-password', { token, newPassword: `Pw-${randomUUID()}-Aa1!` })).status
    ).toBe(200);

    expect(await sessionRowsOf({ userId })).toHaveLength(0);
    const [user] = await db
        .select({ settings: users.settings })
        .from(users)
        .where(eq(users.id, userId));
    expect(user?.settings).toMatchObject({ aiConnectionsPasswordResetAt: expect.any(String) });
    expect(
        await db.select().from(oauthConsents).where(eq(oauthConsents.userId, userId))
    ).toHaveLength(1);
});
