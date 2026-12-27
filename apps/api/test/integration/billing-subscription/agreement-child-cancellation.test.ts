import { agreements, agreementVersions, getDb, plans, planVersions, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, seedUser } from './revocation-route-fixtures';

const audit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/audit-logger', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    auditLog: audit
}));
const adminId = '00000000-0000-4000-8000-000000000093';
let app: ReturnType<typeof initApp>;
const ownerCancelPath = (id: string) => `/api/v1/protected/billing-subscription/${id}/cancellation`;
const ownerPreviewPath = (id: string) =>
    `/api/v1/protected/billing-subscription/${id}/cancellation-preview`;
const adminCancelPath = (id: string) => `/api/v1/admin/billing-subscription/${id}/cancellation`;
const ownerHeaders = (id: string) => actorHeaders({ id, role: 'USER', permissions: [] });
const ownerReadHeaders = (id: string) =>
    actorHeaders({ id, role: 'USER', permissions: [PermissionEnum.BILLING_VIEW_OWN] });
const adminHeaders = () =>
    actorHeaders({
        id: adminId,
        role: 'SUPER_ADMIN',
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
            PermissionEnum.BILLING_MANAGE_AGREEMENTS
        ]
    });

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
afterAll(async () => testDb.teardown());

/** Seed an agreement payer plus a child in the given state, returning their ids. */
async function seedAgreementChild(
    status: 'PENDING_AUTHORIZATION' | 'ABANDONED' | 'CHARGE_DECLINED'
) {
    const ownerId = await seedUser(`agreement-cancel-${status.toLowerCase()}`);
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const payerId = crypto.randomUUID();
    const childId = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const originPlanId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await getDb().insert(agreements).values({
        id: agreementId,
        customerUserId: ownerId,
        tradeName: 'Agreement child cancellation',
        createdBy: ownerId,
        status: 'ACTIVE'
    });
    await getDb()
        .insert(agreementVersions)
        .values({
            id: versionId,
            agreementId,
            versionNumber: 1,
            paymentMethod: 'CARD',
            amountMinor: 1500,
            cycle: 'monthly',
            graceDays: 7,
            changeKind: 'INITIAL',
            status: 'ACTIVE',
            activatedAt: new Date('2026-12-26T12:00:00Z'),
            createdBy: ownerId
        });
    await getDb().insert(plans).values({
        id: originPlanId,
        vertical: 'venue',
        slug: originPlanId,
        name: 'Agreement child origin plan'
    });
    await getDb().insert(plans).values({
        id: planId,
        vertical: 'venue',
        slug: planId,
        name: 'Agreement child plan',
        visibility: 'PRIVATE',
        originPlanId
    });
    await getDb().insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: 'venue',
        visibility: 'PRIVATE',
        rank: 0,
        current: false,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    await getDb().insert(subscriptions).values({
        id: payerId,
        userId: ownerId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod: 'CARD',
        status: 'ACTIVE'
    });
    await getDb().insert(subscriptions).values({
        id: childId,
        userId: ownerId,
        class: 'PRINCIPAL',
        vertical: 'venue',
        planVersionId,
        payerSubscriptionId: payerId,
        paymentMethod: 'AGREEMENT',
        status
    });
    return { ownerId, payerId, childId };
}

describe('agreement child cancellation in refused states matches its preview (AC-7.2)', () => {
    for (const status of ['PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED'] as const) {
        it(`owner cancel of a ${status} child answers AGREEMENT_CHILD_ACT_ON_PAYER like its preview`, async () => {
            const { ownerId, payerId, childId } = await seedAgreementChild(status);
            const preview = await app.request(ownerPreviewPath(childId), {
                headers: ownerReadHeaders(ownerId)
            });
            expect(preview.status).toBe(409);
            const act = await app.request(ownerCancelPath(childId), {
                method: 'POST',
                headers: ownerHeaders(ownerId)
            });
            expect(act.status).toBe(409);
            expect(await act.json()).toMatchObject({
                error: {
                    code: 'ALREADY_EXISTS',
                    reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
                    details: { payerSubscriptionId: payerId }
                }
            });
        });
    }

    it('admin cancel of a child in a refused state answers AGREEMENT_CHILD_ACT_ON_PAYER', async () => {
        const { payerId, childId } = await seedAgreementChild('ABANDONED');
        const response = await app.request(adminCancelPath(childId), {
            method: 'POST',
            headers: adminHeaders(),
            body: JSON.stringify({ expectedOrigin: 'ACTIVE' })
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: {
                code: 'ALREADY_EXISTS',
                reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
                details: { payerSubscriptionId: payerId }
            }
        });
    });
});
