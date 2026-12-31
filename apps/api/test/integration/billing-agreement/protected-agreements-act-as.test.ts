/**
 * HOS-3363: a staff member acting as the customer cannot authorize their agreement. Real
 * Better Auth sessions, because the refusal depends on how the session was opened.
 */
import { eq, getDb, subscriptions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { offered } from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    type DualInstanceHarness,
    grantRole,
    Jar,
    originOf,
    rebuildAuthInstances
} from '../auth/dual-instance.helpers';

let app: ReturnType<typeof initApp>;
let harness: DualInstanceHarness;

// The test env turns auth off; this suite needs the real Better Auth.
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    app = initApp();
    harness = createDualInstanceHarness({ app });
    await testDb.setup();
    // A working provider, so a route that let the stay through would really create a payer.
    injectPaymentProvider({
        provider: new FakePaymentProvider({
            clock: { now: () => new Date() },
            idNamespace: crypto.randomUUID()
        })
    });
});
afterAll(async () => {
    rebuildAuthInstances({ useSecureCookies: false });
    await testDb.teardown();
    process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
});

async function post(jar: Jar, path: string, body: unknown) {
    const response = await app.request(path, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            origin: originOf({ surface: 'web' }),
            cookie: jar.header()
        },
        body: JSON.stringify(body)
    });
    jar.absorb({ response });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

describe('authorize while acting as the customer', () => {
    it('is refused and writes nothing', async () => {
        const boss = await harness.createVerifiedUser({ label: 'boss' });
        await grantRole({ userId: boss.userId, role: RoleEnum.SUPER_ADMIN });
        const client = await harness.createVerifiedUser({ label: 'client' });
        const offer = await getDb().transaction((tx) => offered(tx, { userId: client.userId }));
        const jar = new Jar();
        expect((await harness.signIn({ jar, surface: 'web', email: boss.email })).status).toBe(200);
        const entered = await post(jar, '/api/v1/protected/account-access/sessions', {
            email: client.email,
            reason: 'Asked for help with the agreement'
        });
        expect(entered.status).toBe(201);

        const refused = await post(
            jar,
            `/api/v1/protected/billing/agreements/${offer.agreementId}/authorize`,
            { versionId: offer.versionId, payerEmail: 'staff@example.test' }
        );

        expect(refused.status).toBe(403);
        expect(refused.body.error.reason).toBe('ACT_AS_FORBIDDEN');
        for (const action of ['adjustment-requests', 'interest']) {
            const response = await post(
                jar,
                `/api/v1/protected/billing/agreements/${offer.agreementId}/${action}`,
                {
                    versionId: offer.versionId,
                    requestId: crypto.randomUUID(),
                    ...(action === 'adjustment-requests'
                        ? { message: 'Change requested by staff' }
                        : {})
                }
            );
            expect(response.status).toBe(403);
            expect(response.body.error.reason).toBe('ACT_AS_FORBIDDEN');
        }
        expect(
            await getDb()
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.userId, client.userId))
        ).toEqual([]);
    });
});
