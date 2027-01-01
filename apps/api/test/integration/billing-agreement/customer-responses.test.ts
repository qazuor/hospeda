import {
    agreementAdjustmentRequests,
    agreementResponseStates,
    emailOutbox,
    eq,
    getDb,
    idempotencyKeys,
    subscriptions,
    userPermission,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { offered } from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, readResponse } from '../listing-publication/publication-routes.helpers';

vi.mock('../../../src/routes/billing-agreement/response-ports', () => ({
    buildAgreementResponsePorts: () => ({
        now: () => new Date(),
        recipients: async ({ createdBy }: { createdBy: string }) => [
            { userId: createdBy, email: 'staff@example.test', locale: 'es' }
        ]
    })
}));
const app = initApp();
beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});
afterAll(async () => testDb.teardown());

describe('customer response HTTP contracts', () => {
    it('reaches the adjustment service, persists once, validates and hides foreign agreements', async () => {
        const f = await getDb().transaction((tx) => offered(tx));
        const url = `/api/v1/protected/billing/agreements/${f.agreementId}/adjustment-requests`;
        const request = {
            versionId: f.versionId,
            requestId: crypto.randomUUID(),
            message: 'Please adjust this'
        };
        const post = (body: unknown, userId = f.userId) =>
            app.request(url, {
                method: 'POST',
                headers: actorHeaders({ id: userId }),
                body: JSON.stringify(body)
            });
        expect(
            (
                await app.request(url, {
                    method: 'POST',
                    headers: { 'user-agent': 'vitest', 'content-type': 'application/json' },
                    body: '{}'
                })
            ).status
        ).toBe(401);
        expect((await post({ ...request, message: ' ' })).status).toBe(400);
        expect((await post(request, crypto.randomUUID())).status).toBe(404);
        expect((await post({ ...request, versionId: crypto.randomUUID() })).status).toBe(409);
        const first = await readResponse(await post(request));
        expect(first.status).toBe(201);
        const replay = await readResponse(await post(request));
        expect(replay.status).toBe(200);
        expect(replay.body.data).toEqual(first.body.data);
        expect(
            await getDb()
                .select()
                .from(agreementAdjustmentRequests)
                .where(eq(agreementAdjustmentRequests.versionId, f.versionId))
        ).toHaveLength(1);
        expect((await post({ ...request, message: 'Changed' })).status).toBe(409);
    });

    it('records interest with a real handler and no readiness notice', async () => {
        const f = await getDb().transaction((tx) => offered(tx));
        const url = `/api/v1/protected/billing/agreements/${f.agreementId}/interest`;
        for (let i = 0; i < 2; i++) {
            const response = await app.request(url, {
                method: 'POST',
                headers: actorHeaders({ id: f.userId }),
                body: JSON.stringify({ versionId: f.versionId, requestId: crypto.randomUUID() })
            });
            expect(response.status).toBe(200);
        }
        const [state] = await getDb()
            .select()
            .from(agreementResponseStates)
            .where(eq(agreementResponseStates.agreementVersionId, f.versionId));
        expect(state?.interestedAt).toBeInstanceOf(Date);
        const mails = await getDb()
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, f.userId));
        expect(
            mails.filter((row) => row.payload.versionId === f.versionId).map((row) => row.template)
        ).toEqual(['billing.agreement-interest-recorded']);
    });
});

describe('continue without an agreement HTTP contract', () => {
    it('needs the confirmation, hides foreign agreements, refuses impersonation and closes', async () => {
        const f = await getDb().transaction((tx) => offered(tx));
        const url = `/api/v1/protected/billing/agreements/${f.agreementId}/continue-without`;
        const request = { versionId: f.versionId, requestId: crypto.randomUUID(), confirmed: true };
        const post = (body: unknown, userId = f.userId) =>
            app.request(url, {
                method: 'POST',
                headers: actorHeaders({ id: userId }),
                body: JSON.stringify(body)
            });

        expect((await post({ ...request, confirmed: false })).status).toBe(400);
        expect((await post(request, crypto.randomUUID())).status).toBe(404);
        const closed = await readResponse(await post(request));
        expect(closed.status).toBe(200);
        expect(closed.body.data).toEqual({ status: 'WITHDRAWN' });
    });
});

describe('continue without an agreement while an attempt is unresolved', () => {
    it('answers 202: it is not closed until nothing can charge', async () => {
        const f = await getDb().transaction((tx) => offered(tx));
        const [payer] = await getDb()
            .insert(subscriptions)
            .values({
                userId: f.userId,
                class: 'ACUERDO',
                paymentMethod: 'CARD',
                status: 'ABANDONED',
                agreementVersionId: f.versionId
            })
            .returning();
        await getDb()
            .insert(idempotencyKeys)
            .values({
                key: crypto.randomUUID(),
                subjectId: payer?.id ?? crypto.randomUUID(),
                operation: 'PREAPPROVAL_CREATE'
            });

        const response = await readResponse(
            await app.request(
                `/api/v1/protected/billing/agreements/${f.agreementId}/continue-without`,
                {
                    method: 'POST',
                    headers: actorHeaders({ id: f.userId }),
                    body: JSON.stringify({
                        versionId: f.versionId,
                        requestId: crypto.randomUUID(),
                        confirmed: true
                    })
                }
            )
        );

        expect(response.status).toBe(202);
        expect(response.body.data).toEqual({ status: 'CLOSING' });
    });
});

describe('the own read and the public link while an offer waits', () => {
    it('projects the response only to its owner', async () => {
        const f = await getDb().transaction((tx) => offered(tx));
        const viewer = (id: string) =>
            actorHeaders({ id, permissions: [PermissionEnum.BILLING_VIEW_OWN] });
        const read = async (userId: string) =>
            readResponse(
                await app.request('/api/v1/protected/billing/agreements/mine', {
                    headers: viewer(userId)
                })
            );
        const own = await read(f.userId);
        expect(own.status).toBe(200);
        expect(own.body.data).toMatchObject({
            agreements: [{ responseState: 'READY', canRespond: true, existingTitles: [] }]
        });
        const stranger = await read(crypto.randomUUID());
        expect(stranger.body.data).toEqual({ agreements: [] });

        const preview = (userId: string, versionId: string) =>
            app.request(
                `/api/v1/protected/billing/agreements/${f.agreementId}/continuation-preview?versionId=${versionId}`,
                { headers: viewer(userId) }
            );
        const seen = await readResponse(await preview(f.userId, f.versionId));
        expect(seen.status).toBe(200);
        expect(seen.body.data).toMatchObject({ versionId: f.versionId, comparison: null });
        expect((await preview(crypto.randomUUID(), f.versionId)).status).toBe(404);
        expect((await preview(f.userId, crypto.randomUUID())).status).toBe(409);
    });
});

describe('the welcome acknowledgement route', () => {
    it('answers 409 before activation and 404 to another account', async () => {
        const f = await getDb().transaction((tx) => offered(tx));
        const post = (userId: string) =>
            app.request(`/api/v1/protected/billing/agreements/${f.agreementId}/welcome-seen`, {
                method: 'POST',
                headers: actorHeaders({ id: userId }),
                body: '{}'
            });

        expect((await post(f.userId)).status).toBe(409);
        expect((await post(crypto.randomUUID())).status).toBe(404);
    });
});

describe('who is told about a response', () => {
    async function account(effect?: 'grant' | 'deny') {
        const [row] = await getDb()
            .insert(users)
            .values({ email: `recipient-${crypto.randomUUID()}@example.test` })
            .returning();
        if (!row) throw new Error('Missing user fixture');
        if (effect)
            await getDb().insert(userPermission).values({
                userId: row.id,
                permission: PermissionEnum.BILLING_MANAGE_AGREEMENTS,
                effect
            });
        return row.id;
    }
    async function recipientsFor(createdBy: string) {
        const actual = await vi.importActual<
            typeof import('../../../src/routes/billing-agreement/response-ports')
        >('../../../src/routes/billing-agreement/response-ports');
        const rows = await getDb().transaction((tx) =>
            actual.buildAgreementResponsePorts().recipients({ tx, createdBy })
        );
        return rows.map((row) => row.userId);
    }

    it('only the creator while they hold the permission, otherwise every holder', async () => {
        const creator = await account('grant');
        const holder = await account('grant');
        const outsider = await account();
        const revoked = await account('deny');

        expect(await recipientsFor(creator)).toEqual([creator]);

        const fallback = await recipientsFor(revoked);
        expect(fallback).toEqual(expect.arrayContaining([creator, holder]));
        expect(fallback).not.toContain(outsider);
        expect(fallback).not.toContain(revoked);
    });
});
