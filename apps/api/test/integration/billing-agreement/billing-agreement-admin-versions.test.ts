import { agreementVersions, emailOutbox, eq, getDb, subscriptions } from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as audit from '../../../src/utils/audit-logger';
import { adminAgreementHarness, adminTerms, adminVersions } from './admin-acts-fixtures';

const h = adminAgreementHarness();
beforeAll(h.setup);
afterAll(h.teardown);
afterEach(() => vi.restoreAllMocks());

describe('admin agreement versions', () => {
    it.each([
        'versions',
        'withdraw'
    ])('%s refuses an unknown creation and an authorizing payer', async (act) => {
        const f = await h.pending();
        const other = await h.offer();
        const body = act === 'versions' ? await adminTerms(other.versionId) : undefined;
        const pending = await h.post(`${f.agreementId}/${act}`, body);
        expect(pending.status).toBe(409);
        expect(pending.json.error.reason).toBe('PREVIOUS_ATTEMPT_IN_PROGRESS');
        await getDb()
            .update(subscriptions)
            .set({ status: 'ACTIVE' })
            .where(eq(subscriptions.id, f.payerId));
        const authorizing = await h.post(`${f.agreementId}/${act}`, body);
        expect(authorizing.status).toBe(409);
        expect(authorizing.json.error.reason).toBe('AGREEMENT_PAYER_AUTHORIZING');
        expect(await adminVersions(f.agreementId)).toHaveLength(1);
    });
    it('AC-8.4 replaces an offer with 201 INITIAL OFFERED', async () => {
        const f = await h.offer();
        const log = vi.spyOn(audit, 'auditLog');
        const r = await h.post(`${f.agreementId}/versions`, await adminTerms(f.versionId));
        expect(r.status).toBe(201);
        expect(log).toHaveBeenCalledWith(
            expect.objectContaining({
                auditEvent: audit.AuditEventType.BILLING_MUTATION,
                actorId: h.staffId,
                resourceId: f.agreementId,
                metadata: { administrativeAction: 'ACC_28', versionId: r.json.data.versionId }
            })
        );
        expect(r.json.data).toEqual({
            versionId: expect.any(String),
            changeKind: 'INITIAL',
            applied: true,
            status: 'OFFERED'
        });
        expect((await adminVersions(f.agreementId)).map((v) => v.status)).toEqual([
            'WITHDRAWN',
            'OFFERED'
        ]);
        expect(r.cache).toContain('no-store');
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('AC-8.16 decreases %s with 201 despite retired lines', async (method) => {
        const f = await h.active(method);
        const r = await h.post(
            `${f.agreementId}/versions`,
            await adminTerms(f.versionId, { amountMinor: 600000 })
        );
        expect(r.status).toBe(201);
        expect(r.json.data).toEqual({
            versionId: expect.any(String),
            changeKind: 'DECREASE',
            applied: true,
            status: 'ACTIVE'
        });
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('never turns a replacement of a %s offer activated meanwhile into a decrease', async (method) => {
        const f = await h.active(method);
        const mails = () =>
            getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, f.userId));
        const before = (await mails()).length;
        const calls = (['changeAmount', 'readAuthorization', 'cancel'] as const).map((name) =>
            vi.spyOn(h.provider, name)
        );

        const r = await h.post(`${f.agreementId}/versions`, {
            ...(await adminTerms(f.versionId, { amountMinor: 600000 })),
            replacingVersionId: f.versionId
        });

        expect(r.status).toBe(409);
        expect(r.json.error.reason).toBe('AGREEMENT_VERSION_NOT_OFFERED');
        expect(await adminVersions(f.agreementId)).toHaveLength(1);
        expect(await mails()).toHaveLength(before);
        for (const call of calls) expect(call).not.toHaveBeenCalled();
    });
    it('replaces the named offer, and refuses it once another took its place', async () => {
        const f = await h.offer();
        const body = { ...(await adminTerms(f.versionId)), replacingVersionId: f.versionId };

        const first = await h.post(`${f.agreementId}/versions`, body);
        const stale = await h.post(`${f.agreementId}/versions`, body);

        expect(first.status).toBe(201);
        expect(first.json.data.changeKind).toBe('INITIAL');
        expect(stale.status).toBe(409);
        expect(stale.json.error.reason).toBe('AGREEMENT_VERSION_NOT_OFFERED');
        expect(await adminVersions(f.agreementId)).toHaveLength(2);
    });
    it.each([
        'UNAVAILABLE',
        'REJECTED'
    ] as const)('AC-8.13/14 maps provider %s without 503', async (code) => {
        const f = await h.active();
        vi.spyOn(h.provider, 'changeAmount').mockRejectedValue(
            new PaymentProviderError({ code, capability: 'changeAmount', message: 'injected' })
        );
        const r = await h.post(
            `${f.agreementId}/versions`,
            await adminTerms(f.versionId, { amountMinor: 600000 })
        );
        const versions = await adminVersions(f.agreementId);
        if (code === 'REJECTED') {
            expect(r.status).toBe(422);
            expect(r.json.error).toMatchObject({
                code: 'VALIDATION_ERROR',
                reason: 'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
                details: { versionId: versions[1]?.id }
            });
            expect(versions[1]?.status).toBe('FAILED');
        } else {
            expect(r.status).toBe(202);
            expect(r.json.data).toEqual({
                versionId: versions[1]?.id,
                changeKind: 'DECREASE',
                applied: false,
                status: 'APPLYING'
            });
        }
    });
    it.each([
        [{ amountMinor: 1000000 }, 409, 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'],
        [{ graceDays: 8 }, 422, 'AGREEMENT_VERSION_NO_CHANGE'],
        [{ amountMinor: 1 }, 422, 'AGREEMENT_AMOUNT_OUT_OF_RANGE'],
        [{ amountMinor: 600000, graceDays: 31 }, 422, 'AGREEMENT_GRACE_NOT_BELOW_CYCLE']
    ] as const)('AC-8.3/10/16 rejects %j before writing', async (changes, status, reason) => {
        const f = await h.active();
        const send = vi.spyOn(h.provider, 'changeAmount');
        const r = await h.post(`${f.agreementId}/versions`, await adminTerms(f.versionId, changes));
        expect(r.status).toBe(status);
        expect(r.json.error.reason).toBe(reason);
        expect(r.json.error.code).not.toBe('INTERNAL_ERROR');
        expect(await adminVersions(f.agreementId)).toHaveLength(1);
        expect(send).not.toHaveBeenCalled();
    });
    it('refuses a non-active payer and an already applying version', async () => {
        const f = await h.active();
        const terms = await adminTerms(f.versionId, { amountMinor: 600000 });
        await getDb()
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(eq(subscriptions.id, f.payerId));
        expect((await h.post(`${f.agreementId}/versions`, terms)).json.error.reason).toBe(
            'AGREEMENT_PAYER_NOT_ACTIVE'
        );
        await getDb()
            .update(subscriptions)
            .set({ status: 'ACTIVE' })
            .where(eq(subscriptions.id, f.payerId));
        vi.spyOn(h.provider, 'changeAmount').mockRejectedValue(new Error('timeout'));
        expect((await h.post(`${f.agreementId}/versions`, terms)).status).toBe(202);
        const r = await h.post(`${f.agreementId}/versions`, terms);
        expect(r.status).toBe(409);
        expect(r.json.error.reason).toBe('AGREEMENT_VERSION_CHANGE_IN_PROGRESS');
    });
    it('AC-8.15 previews replacement validation, but refuses a missing offer first', async () => {
        const f = await h.offer();
        const terms = await adminTerms(f.versionId);
        const r = await h.post(`${f.agreementId}/versions/preview`, { ...terms, amountMinor: 1 });
        expect(r.status).toBe(200);
        expect(r.json.data.valid).toBe(false);
        expect(r.json.data.problems).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE' })
            ])
        );
        expect(await adminVersions(f.agreementId)).toHaveLength(1);
        await getDb()
            .update(agreementVersions)
            .set({ status: 'WITHDRAWN', closedAt: h.now })
            .where(eq(agreementVersions.id, f.versionId));
        for (const suffix of ['versions', 'versions/preview']) {
            const missing = await h.post(`${f.agreementId}/${suffix}`, terms);
            expect(missing.status).toBe(409);
            expect(missing.json.error.reason).toBe('AGREEMENT_VERSION_NOT_OFFERED');
        }
    });
    it.each([
        'versions',
        'versions/preview'
    ])('enforces permissions, closed body, existence and self-act on %s', async (suffix) => {
        const f = await h.offer();
        const terms = await adminTerms(f.versionId);
        expect((await h.post(`${f.agreementId}/${suffix}`, terms, h.staffId, false)).status).toBe(
            403
        );
        expect(
            (await h.post(`${f.agreementId}/${suffix}`, { ...terms, internalNotes: 'forbidden' }))
                .status
        ).toBe(400);
        expect((await h.post(`${crypto.randomUUID()}/${suffix}`, terms)).status).toBe(404);
        const own = await h.post(`${f.agreementId}/${suffix}`, terms, f.userId);
        expect(own.status).toBe(403);
        expect(own.json.error.reason).toBe('ADMINISTRATIVE_ACTION_FORBIDDEN');
    });
});
