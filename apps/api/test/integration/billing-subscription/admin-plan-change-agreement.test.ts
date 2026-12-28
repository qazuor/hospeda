import {
    agreements,
    agreementVersions,
    billingOptions,
    getDb,
    plans,
    planVersions,
    subscriptions
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { AuditEventType } from '../../../src/utils/audit-logger';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, seedUser } from './revocation-route-fixtures';

const audit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/audit-logger', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    auditLog: audit
}));
const adminId = '00000000-0000-4000-8000-000000000092';
let app: ReturnType<typeof initApp>;
let ownerId: string;
let ordinarySubscriptionId: string;
let accommodationChildId: string;
let partnerChildId: string;
let payerId: string;
let destinationOptionId: string;
const NEXT_CHARGE_AT = new Date('2026-12-01T03:00:00.000Z');
const optionsPath = (id: string) => `/api/v1/admin/billing-subscription/${id}/plan-change-options`;
const changePath = (id: string) => `/api/v1/admin/billing-subscription/${id}/plan-change`;
const headers = (id: string, permissions: PermissionEnum[]) =>
    actorHeaders({
        id,
        role: 'SUPER_ADMIN',
        permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, ...permissions]
    });
const admin = () =>
    headers(adminId, [
        PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ]);

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    app = initApp();
    ownerId = await seedUser('admin-plan-agreement');
    const seedPlan = async (
        vertical: 'accommodation' | 'partner',
        name: string,
        amount: number
    ) => {
        const [plan] = await getDb()
            .insert(plans)
            .values({ vertical, slug: `agreement-plan-${crypto.randomUUID()}`, name })
            .returning({ id: plans.id });
        if (!plan) throw new Error('plan missing');
        const [version] = await getDb()
            .insert(planVersions)
            .values({
                planId: plan.id,
                vertical,
                rank: Math.floor(Math.random() * 1000000000) + 10000,
                sellable: true,
                current: true,
                trialDays: 0,
                allowsPause: true
            })
            .returning({ id: planVersions.id });
        if (!version) throw new Error('version missing');
        const [option] = await getDb()
            .insert(billingOptions)
            .values({ planVersionId: version.id, cycle: 'monthly', amount, currency: 'ARS' })
            .returning({ id: billingOptions.id });
        if (!option) throw new Error('option missing');
        return { versionId: version.id, optionId: option.id };
    };
    const current = await seedPlan('accommodation', 'Plan acuerdo actual', 10000);
    const destination = await seedPlan('accommodation', 'Plan acuerdo destino', 20000);
    destinationOptionId = destination.optionId;

    const [ordinary] = await getDb()
        .insert(subscriptions)
        .values({
            userId: ownerId,
            vertical: 'accommodation',
            planVersionId: current.versionId,
            billingOptionId: current.optionId,
            paymentMethod: 'CARD',
            status: 'ACTIVE',
            class: 'PRINCIPAL',
            nextChargeAt: NEXT_CHARGE_AT
        })
        .returning({ id: subscriptions.id });
    if (!ordinary) throw new Error('ordinary subscription missing');
    ordinarySubscriptionId = ordinary.id;

    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const payer = crypto.randomUUID();
    const agreementOwnerId = await seedUser('admin-plan-agreement-owner');
    await getDb().insert(agreements).values({
        id: agreementId,
        customerUserId: agreementOwnerId,
        tradeName: 'Admin plan change agreement',
        createdBy: agreementOwnerId,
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
            createdBy: agreementOwnerId
        });
    await getDb().insert(subscriptions).values({
        id: payer,
        userId: agreementOwnerId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod: 'CARD',
        status: 'ACTIVE'
    });
    payerId = payer;

    const seedChild = async (vertical: 'accommodation' | 'partner') => {
        const originPlanId = crypto.randomUUID();
        const privatePlanId = crypto.randomUUID();
        const privateVersionId = crypto.randomUUID();
        await getDb()
            .insert(plans)
            .values({
                id: originPlanId,
                vertical,
                slug: originPlanId,
                name: `Child origin ${vertical}`
            });
        await getDb()
            .insert(plans)
            .values({
                id: privatePlanId,
                vertical,
                slug: privatePlanId,
                name: `Child private ${vertical}`,
                visibility: 'PRIVATE',
                originPlanId
            });
        await getDb().insert(planVersions).values({
            id: privateVersionId,
            planId: privatePlanId,
            vertical,
            visibility: 'PRIVATE',
            rank: 0,
            current: false,
            sellable: false,
            trialDays: 0,
            allowsPause: false
        });
        const childId = crypto.randomUUID();
        await getDb().insert(subscriptions).values({
            id: childId,
            userId: agreementOwnerId,
            class: 'PRINCIPAL',
            vertical,
            planVersionId: privateVersionId,
            payerSubscriptionId: payer,
            paymentMethod: 'AGREEMENT',
            status: 'ACTIVE'
        });
        return childId;
    };
    accommodationChildId = await seedChild('accommodation');
    partnerChildId = await seedChild('partner');
});
afterAll(async () => testDb.teardown());

describe('ACC_10 agreement refusals', () => {
    it('GET options refuses an accommodation child with AGREEMENT_MANAGED', async () => {
        const response = await app.request(optionsPath(accommodationChildId), { headers: admin() });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: 'ALREADY_EXISTS', reason: 'AGREEMENT_MANAGED' }
        });
    });
    it('GET options refuses a partner child with AGREEMENT_MANAGED before the partner 422', async () => {
        const response = await app.request(optionsPath(partnerChildId), { headers: admin() });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: 'ALREADY_EXISTS', reason: 'AGREEMENT_MANAGED' }
        });
    });
    it('GET options refuses the payer without a raw ZodError', async () => {
        const response = await app.request(optionsPath(payerId), { headers: admin() });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: 'ALREADY_EXISTS', reason: 'AGREEMENT_MANAGED' }
        });
    });
    it('POST refuses an accommodation child with AGREEMENT_MANAGED', async () => {
        const response = await app.request(changePath(accommodationChildId), {
            method: 'POST',
            headers: { ...admin(), 'content-type': 'application/json' },
            body: JSON.stringify({
                billingOptionId: destinationOptionId,
                expectedStatus: 'ACTIVE',
                confirmed: true
            })
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: 'ALREADY_EXISTS', reason: 'AGREEMENT_MANAGED' }
        });
        expect(audit).not.toHaveBeenCalledWith(
            expect.objectContaining({ auditEvent: AuditEventType.BILLING_MUTATION })
        );
    });
    it('POST refuses a partner child with AGREEMENT_MANAGED before the partner 422', async () => {
        const response = await app.request(changePath(partnerChildId), {
            method: 'POST',
            headers: { ...admin(), 'content-type': 'application/json' },
            body: JSON.stringify({
                billingOptionId: destinationOptionId,
                expectedStatus: 'ACTIVE',
                confirmed: true
            })
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: 'ALREADY_EXISTS', reason: 'AGREEMENT_MANAGED' }
        });
    });
    it('POST refuses the payer without a raw ZodError', async () => {
        const response = await app.request(changePath(payerId), {
            method: 'POST',
            headers: { ...admin(), 'content-type': 'application/json' },
            body: JSON.stringify({
                billingOptionId: destinationOptionId,
                expectedStatus: 'ACTIVE',
                confirmed: true
            })
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: 'ALREADY_EXISTS', reason: 'AGREEMENT_MANAGED' }
        });
    });
    it('keeps an ordinary subscription on GET and POST unchanged', async () => {
        const options = await app.request(optionsPath(ordinarySubscriptionId), {
            headers: admin()
        });
        expect(options.status).toBe(200);
        expect((await options.json()).data.options).toContainEqual(
            expect.objectContaining({ billingOptionId: destinationOptionId })
        );
        const change = await app.request(changePath(ordinarySubscriptionId), {
            method: 'POST',
            headers: { ...admin(), 'content-type': 'application/json' },
            body: JSON.stringify({
                billingOptionId: destinationOptionId,
                expectedStatus: 'ACTIVE',
                confirmed: true
            })
        });
        expect(change.status).not.toBe(409);
        expect((await change.json()).error?.reason).not.toBe('AGREEMENT_MANAGED');
    });
});
