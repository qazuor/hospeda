import { agreements, coveredPeriods, eq, getDb, payments, subscriptions } from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAdminAgreement } from '../../../src/services/billing-agreement/read-admin-agreements';
import * as audit from '../../../src/utils/audit-logger';
import { adminAgreementHarness, adminTerms, adminVersions } from './admin-acts-fixtures';

const h = adminAgreementHarness();
beforeAll(h.setup);
afterAll(h.teardown);
afterEach(() => vi.restoreAllMocks());

async function applying() {
    const f = await h.active();
    const send = vi.spyOn(h.provider, 'changeAmount').mockRejectedValueOnce(new Error('timeout'));
    const r = await h.post(
        `${f.agreementId}/versions`,
        await adminTerms(f.versionId, { amountMinor: 600000 })
    );
    expect(r.status).toBe(202);
    send.mockRestore();
    return { ...f, applyingId: r.json.data.versionId as string };
}

describe('admin agreement acts', () => {
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('AC-8.8 accepts a scheduled end for %s', async (method) => {
        const f = await h.active(method);
        const result = await h.post(`${f.agreementId}/end`, { mode: 'SCHEDULED' });
        expect(result.status).toBe(200);
        // No covered period was seeded: S11 ends at the act's instant.
        expect(result.json.data).toEqual({ serviceEndsAt: h.now.toISOString() });
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('the detail says beforehand when a scheduled end cuts the service for %s', async (method) => {
        const f = await h.active(method);
        const [payment] = await getDb()
            .insert(payments)
            .values({
                subscriptionId: f.payerId,
                amount: 900000,
                currency: 'ARS',
                status: 'PENDING',
                provider: 'MERCADO_PAGO',
                providerFactId: crypto.randomUUID(),
                factAt: h.now
            })
            .returning();
        await getDb().insert(coveredPeriods).values({
            subscriptionId: f.payerId,
            paymentId: payment?.id,
            periodStart: h.now,
            creditedAt: h.now
        });
        const read = () => readAdminAgreement({ agreementId: f.agreementId, now: h.now });
        const before = (await read()).payer;
        expect(before?.serviceEndsAt).toBeNull();
        expect(Date.parse(before?.endsIfScheduledAt ?? '')).toBeGreaterThan(h.now.getTime());
        const result = await h.post(`${f.agreementId}/end`, { mode: 'SCHEDULED' });
        expect(result.json.data).toEqual({ serviceEndsAt: before?.endsIfScheduledAt });
        expect((await read()).payer).toMatchObject({
            serviceEndsAt: before?.endsIfScheduledAt,
            endsIfScheduledAt: null
        });
    });
    it('apply accepts an absent body and rejects unknown confirmation fields', async () => {
        const f = await applying();
        const path = `${f.agreementId}/versions/${f.applyingId}/apply`;
        expect((await h.post(path, { confirm: true })).status).toBe(400);
        expect((await h.post(path)).status).toBe(200);
    });
    it('AC-8.5 withdraws an offer', async () => {
        const f = await h.offer();
        const r = await h.post(`${f.agreementId}/withdraw`);
        expect(r.status).toBe(200);
        expect(r.json.data).toEqual({ agreementId: f.agreementId, versionId: f.versionId });
        expect((await adminVersions(f.agreementId))[0]?.status).toBe('WITHDRAWN');
        expect(r.cache).toContain('no-store');
    });
    it('AC-8.17 applies an uncertain decrease', async () => {
        const f = await applying();
        const r = await h.post(`${f.agreementId}/versions/${f.applyingId}/apply`, {});
        expect(r.status).toBe(200);
        expect(r.json.data).toEqual({ versionId: f.applyingId, status: 'ACTIVE' });
    });
    it('AC-8.12 abandons when the provider still holds the old amount', async () => {
        const f = await applying();
        const r = await h.post(`${f.agreementId}/versions/${f.applyingId}/abandon`);
        expect(r.status).toBe(200);
        expect(r.json.data).toEqual({ versionId: f.applyingId, status: 'FAILED' });
    });
    it('AC-8.12 promotes instead of abandoning an already applied amount', async () => {
        const f = await applying();
        const read = h.provider.readAuthorization.bind(h.provider);
        vi.spyOn(h.provider, 'readAuthorization').mockImplementation(async (input) => {
            const result = await read(input);
            return {
                ...result,
                snapshot: { ...result.snapshot, amount: { amountMinor: 600000, currency: 'ARS' } }
            };
        });
        const r = await h.post(`${f.agreementId}/versions/${f.applyingId}/abandon`);
        expect(r.status).toBe(409);
        expect(r.json.error.reason).toBe('AGREEMENT_VERSION_ALREADY_APPLIED');
        expect((await adminVersions(f.agreementId))[1]?.status).toBe('ACTIVE');
    });
    it('AC-8.17 rejects a third amount with public details', async () => {
        const f = await applying();
        const read = h.provider.readAuthorization.bind(h.provider);
        vi.spyOn(h.provider, 'readAuthorization').mockImplementation(async (input) => {
            const result = await read(input);
            return {
                ...result,
                snapshot: { ...result.snapshot, amount: { amountMinor: 750000, currency: 'ARS' } }
            };
        });
        const r = await h.post(`${f.agreementId}/versions/${f.applyingId}/apply`, {});
        expect(r.status).toBe(409);
        expect(r.json.error).toMatchObject({
            reason: 'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
            details: { providerAmountMinor: 750000 }
        });
    });
    it('AC-8.17 resends over the third amount only when staff confirms that amount', async () => {
        const f = await applying();
        const read = h.provider.readAuthorization.bind(h.provider);
        const send = vi.spyOn(h.provider, 'changeAmount');
        // The provider holds a third amount until the decrease is sent again.
        vi.spyOn(h.provider, 'readAuthorization').mockImplementation(async (input) => {
            const result = await read(input);
            if (send.mock.calls.length > 0) return result;
            return {
                ...result,
                snapshot: { ...result.snapshot, amount: { amountMinor: 750000, currency: 'ARS' } }
            };
        });
        const path = `${f.agreementId}/versions/${f.applyingId}/apply`;
        const other = await h.post(path, { confirmResendOverAmountMinor: 740000 });
        expect(other.status).toBe(409);
        expect(send).not.toHaveBeenCalled();

        const r = await h.post(path, { confirmResendOverAmountMinor: 750000 });

        expect(r.status).toBe(200);
        expect(r.json.data).toEqual({ versionId: f.applyingId, status: 'ACTIVE' });
        expect(send).toHaveBeenCalledTimes(1);
    });
    it.each([
        { act: 'withdraw', seed: h.offer, path: () => 'withdraw' },
        { act: 'end', seed: h.active, path: () => 'end', body: { mode: 'IMMEDIATE' } },
        { act: 'realign', seed: h.active, path: () => 'realign-children' },
        { act: 'apply', seed: applying, path: (id: string) => `versions/${id}/apply` },
        { act: 'abandon', seed: applying, path: (id: string) => `versions/${id}/abandon` }
    ])('audits $act as ACC_28 with its author', async ({ act, seed, path, body }) => {
        const f: { agreementId: string; applyingId?: string } = await seed();
        const suffix = path(f.applyingId ?? '');
        const log = vi.spyOn(audit, 'auditLog');

        expect((await h.post(`${f.agreementId}/${suffix}`, body)).status).toBe(200);

        expect(log).toHaveBeenCalledWith(
            expect.objectContaining({
                auditEvent: audit.AuditEventType.BILLING_MUTATION,
                actorId: h.staffId,
                resourceType: 'agreement',
                resourceId: f.agreementId,
                metadata: { administrativeAction: 'ACC_28', act }
            })
        );
    });
    it('AC-8.17 returns 422 and failed version details after a definitive resend refusal', async () => {
        const f = await applying();
        vi.spyOn(h.provider, 'changeAmount').mockRejectedValue(
            new PaymentProviderError({
                code: 'REJECTED',
                capability: 'changeAmount',
                message: 'injected'
            })
        );
        const r = await h.post(`${f.agreementId}/versions/${f.applyingId}/apply`, {});
        expect(r.status).toBe(422);
        expect(r.json.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
            details: { versionId: f.applyingId }
        });
        expect((await adminVersions(f.agreementId))[1]?.status).toBe('FAILED');
    });
    it('AC-8.17 rejects a non-active payer before a provider read', async () => {
        const f = await applying();
        await getDb()
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(eq(subscriptions.id, f.payerId));
        const read = vi.spyOn(h.provider, 'readAuthorization');
        const r = await h.post(`${f.agreementId}/versions/${f.applyingId}/apply`, {});
        expect(r.status).toBe(409);
        expect(r.json.error.reason).toBe('AGREEMENT_PAYER_NOT_ACTIVE');
        expect(read).not.toHaveBeenCalled();
    });
    it.each(['apply', 'abandon'])('%s returns 503 on an unreadable provider', async (act) => {
        const f = await applying();
        vi.spyOn(h.provider, 'readAuthorization').mockRejectedValue(new Error('timeout'));
        const r = await h.post(
            `${f.agreementId}/versions/${f.applyingId}/${act}`,
            act === 'apply' ? {} : undefined
        );
        expect(r.status).toBe(503);
        expect(r.json.error.reason).toBe('AGREEMENT_PROVIDER_READ_FAILED');
        expect((await adminVersions(f.agreementId))[1]?.status).toBe('APPLYING');
    });
    it.each([
        'apply',
        'abandon'
    ])('%s checks version ownership before business state', async (act) => {
        const f = await h.active();
        const other = await h.active();
        const r = await h.post(
            `${f.agreementId}/versions/${other.versionId}/${act}`,
            act === 'apply' ? {} : undefined
        );
        expect(r.status).toBe(404);
        const own = await h.post(
            `${f.agreementId}/versions/${f.versionId}/${act}`,
            act === 'apply' ? {} : undefined
        );
        expect(own.status).toBe(409);
        expect(own.json.error.reason).toBe('AGREEMENT_VERSION_NOT_APPLYING');
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('AC-8.8/6.13 ends %s immediately despite child drift', async (method) => {
        const f = await h.active(method);
        await getDb()
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(eq(subscriptions.id, f.childIds[0]!));
        const r = await h.post(`${f.agreementId}/end`, { mode: 'IMMEDIATE' });
        expect(r.status).toBe(200);
        expect(r.json.data).toEqual({ serviceEndsAt: h.now.toISOString() });
        const rows = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, f.userId));
        expect(rows.map((row) => row.status)).toEqual(['CANCELLED', 'CANCELLED']);
    });
    it('AC-8.8 returns allowedModes for an offered agreement and not-live for an ended one', async () => {
        const f = await h.offer();
        const r = await h.post(`${f.agreementId}/end`, { mode: 'SCHEDULED' });
        expect(r.status).toBe(409);
        expect(r.json.error).toMatchObject({
            reason: 'AGREEMENT_END_MODE_NOT_AVAILABLE',
            details: { allowedModes: [] }
        });
        await h.post(`${f.agreementId}/withdraw`);
        const ended = await h.post(`${f.agreementId}/end`, { mode: 'IMMEDIATE' });
        expect(ended.status).toBe(409);
        expect(ended.json.error.reason).toBe('AGREEMENT_NOT_LIVE');
    });
    it('AC-6.12 realigns only drifted children and then returns no changes', async () => {
        const f = await h.active();
        await getDb()
            .update(subscriptions)
            .set({
                status: 'GRACE_PERIOD',
                graceStartedAt: h.now,
                graceEndsAt: new Date(h.now.getTime() + 86400000)
            })
            .where(eq(subscriptions.id, f.childIds[0]!));
        const r = await h.post(`${f.agreementId}/realign-children`);
        expect(r.status).toBe(200);
        expect(r.json.data).toEqual({
            realigned: [{ childId: f.childIds[0], from: 'GRACE_PERIOD', to: 'ACTIVE' }]
        });
        expect((await h.post(`${f.agreementId}/realign-children`)).json.data).toEqual({
            realigned: []
        });
    });
    it('AC-6.12 rejects an offer without a payer and an unsupported payer state', async () => {
        const f = await h.offer();
        const absent = await h.post(`${f.agreementId}/realign-children`);
        expect(absent.status).toBe(409);
        expect(absent.json.error.reason).toBe('AGREEMENT_NO_PAYER');
        const active = await h.active();
        await getDb()
            .update(subscriptions)
            .set({ status: 'PAUSED' })
            .where(eq(subscriptions.id, active.payerId));
        const unsupported = await h.post(`${active.agreementId}/realign-children`);
        expect(unsupported.status).toBe(409);
        expect(unsupported.json.error.reason).toBe('AGREEMENT_PAYER_STATE_UNSUPPORTED');
    });
    it.each([
        'withdraw',
        'end',
        'realign-children',
        'apply',
        'abandon'
    ])('%s enforces permission, existence and self-act', async (act) => {
        const f = await h.active();
        const suffix =
            act === 'apply' || act === 'abandon' ? `versions/${f.versionId}/${act}` : act;
        const body = act === 'end' ? { mode: 'IMMEDIATE' } : act === 'apply' ? {} : undefined;
        expect((await h.post(`${f.agreementId}/${suffix}`, body, h.staffId, false)).status).toBe(
            403
        );
        expect((await h.post(`${crypto.randomUUID()}/${suffix}`, body)).status).toBe(404);
        const own = await h.post(`${f.agreementId}/${suffix}`, body, f.userId);
        expect(own.status).toBe(403);
        expect(own.json.error.reason).toBe('ADMINISTRATIVE_ACTION_FORBIDDEN');
    });
    it('withdraw rejects an active agreement', async () => {
        const f = await h.active();
        const r = await h.post(`${f.agreementId}/withdraw`);
        expect(r.status).toBe(409);
        expect(r.json.error.reason).toBe('AGREEMENT_VERSION_NOT_OFFERED');
        expect(
            (await getDb().select().from(agreements).where(eq(agreements.id, f.agreementId)))[0]
                ?.status
        ).toBe('ACTIVE');
    });
});
