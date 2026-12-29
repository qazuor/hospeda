import {
    eq,
    idempotencyKeys,
    providerLinks,
    subscriptionModel,
    subscriptions,
    users
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service';
import { platformPaidSignupsFreeze } from '../../../src/services/billing/subscription/paid-signups-freeze';
import { agreementFixtureNow as now } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { offered, ordinary } from './support/agreement-dry-run-fixtures';
import { seedPermanentGrant } from './support/permanent-grant-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());
const email = 'Declared@example.test';
const clock = { now: () => new Date(now) };

async function fixture(
    options: Parameters<typeof offered>[1] = {},
    providerOptions: Pick<ConstructorParameters<typeof FakePaymentProvider>[0], 'honestAbout'> = {}
) {
    const db = getServiceTestDb();
    const offer = await db.transaction((tx) => offered(tx, options));
    const provider = new FakePaymentProvider({
        clock,
        idNamespace: crypto.randomUUID(),
        ...providerOptions
    });
    const beforeCancel = vi.fn(async () => 'SENT' as const);
    const ports = {
        provider,
        clock,
        siteUrl: 'https://example.test',
        beforeCancelNotice: { beforeCancel }
    };
    const input = {
        agreementId: offer.agreementId,
        versionId: offer.versionId,
        via: { kind: 'SESSION' as const, actorUserId: offer.userId },
        payerEmail: email
    };
    const create = provider.authorize.bind(provider);
    const authorize = vi.spyOn(provider, 'authorize');
    const rows = () =>
        db.select().from(subscriptions).where(eq(subscriptions.userId, offer.userId));
    return { ...offer, db, provider, beforeCancel, ports, input, authorize, rows, create };
}

describe('session agreement authorization', () => {
    it('AC-3.3 serializes two simultaneous authorizations into one provider creation', async () => {
        const f = await fixture();
        let release!: () => void;
        const barrier = new Promise<void>((resolve) => {
            release = resolve;
        });
        f.authorize.mockImplementation(async (sent) => {
            await barrier;
            return f.create(sent);
        });
        const calls = [authorizeAgreement(f.input, f.ports), authorizeAgreement(f.input, f.ports)];
        const outcomes = calls.map(async (call) => {
            try {
                return await call;
            } catch (error) {
                release();
                throw error;
            }
        });
        const results = await Promise.allSettled(outcomes);
        expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
            reason: { reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' }
        });
        expect(f.authorize).toHaveBeenCalledOnce();
        expect(await f.rows()).toHaveLength(2);
    });

    it.each([
        'monthly',
        'annual'
    ] as const)('AC-3.2 creates exact version terms for %s and commits before calling the provider', async (cycle) => {
        const f = await fixture({ verticals: ['venue', 'partner'], cycle });
        f.authorize.mockImplementation(async (sent) => {
            const rows = await f.rows();
            expect(rows).toHaveLength(3);
            expect(rows.find(({ class: kind }) => kind === 'ACUERDO')).toMatchObject({
                id: sent.reference,
                status: 'PENDING_AUTHORIZATION',
                declaredPayerEmail: email
            });
            expect(rows.filter(({ paymentMethod }) => paymentMethod === 'AGREEMENT')).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        succeedsId: null,
                        authorizationWindowEndsAt: null,
                        status: 'PENDING_AUTHORIZATION'
                    })
                ])
            );
            return f.create(sent);
        });
        const call = authorizeAgreement({ ...f.input, payerEmail: `  ${email}  ` }, f.ports);
        if (cycle === 'annual') {
            // M1 drops cadence on creation: keep the lie enabled and prove detection.
            await expect(call).rejects.toMatchObject({ reason: 'CREATION_NOT_APPLIED' });
        } else {
            expect(await call).toMatchObject({
                reused: false,
                declaredPayerEmailMasked: 'D***@e***.test'
            });
        }
        const payer = (await f.rows()).find(({ class: kind }) => kind === 'ACUERDO');
        expect(f.authorize).toHaveBeenCalledOnce();
        expect(f.authorize.mock.calls[0]?.[0]).toMatchObject({
            reference: payer?.id,
            amount: { amountMinor: 50_000, currency: 'ARS' },
            cadence: { everyMonths: cycle === 'annual' ? 12 : 1 },
            reason: 'Hospeda · Costa Group',
            returnUrl: 'https://example.test/es/acuerdo/resultado/',
            payerEmail: email
        });
        expect(f.authorize.mock.calls[0]?.[0].firstChargeAt).toBeUndefined();
        const [user] = await f.db.select().from(users).where(eq(users.id, f.userId));
        expect(user?.lastSuccessfulPayerEmail).toBeNull();
    });

    it('AC-3.2 reaches the annual checkout when the provider applies the cadence', async () => {
        const f = await fixture(
            { cycle: 'annual' },
            {
                honestAbout: [
                    { lie: 'M1', why: 'verify the annual agreement checkout when creation applies' }
                ]
            }
        );
        const result = await authorizeAgreement(f.input, f.ports);
        expect(result).toMatchObject({ reused: false, declaredPayerEmailMasked: 'D***@e***.test' });
        expect(result.checkoutUrl).toMatch(/^https:\/\//);
        expect(f.authorize.mock.calls[0]?.[0]).toMatchObject({
            reference: result.payerSubscriptionId,
            amount: { amountMinor: 50_000, currency: 'ARS' },
            cadence: { everyMonths: 12 },
            reason: 'Hospeda · Costa Group',
            returnUrl: 'https://example.test/es/acuerdo/resultado/',
            payerEmail: email
        });
        expect(f.authorize.mock.calls[0]?.[0].firstChargeAt).toBeUndefined();
        expect(await authorizeAgreement({ ...f.input, payerEmail: undefined }, f.ports)).toEqual({
            ...result,
            reused: true
        });
        expect(f.authorize).toHaveBeenCalledOnce();
    });

    it('AC-3.10 refuses another click after CREATION_NOT_APPLIED without a second live preapproval', async () => {
        const f = await fixture({ cycle: 'annual' });
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'CREATION_NOT_APPLIED'
        });
        const before = await f.rows();
        const payer = before.find(({ class: kind }) => kind === 'ACUERDO');
        if (!payer) throw new Error('Missing agreement payer');
        const links = await f.db
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, payer.id));
        expect(links).toHaveLength(1);
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
        });
        expect(await f.rows()).toEqual(before);
        expect(f.authorize).toHaveBeenCalledOnce();
        for (const link of links) {
            expect(
                (await f.provider.readAuthorization({ authorizationId: link.providerId })).snapshot
                    .status
            ).not.toBe('cancelled');
        }
    });

    it('AC-3.3/3.10 refuses a concurrent press then reuses the checkout without an email', async () => {
        const f = await fixture();
        f.authorize.mockImplementation(async (sent) => {
            await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
                reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
            });
            return f.create(sent);
        });
        const first = await authorizeAgreement(f.input, f.ports);
        expect(await authorizeAgreement({ ...f.input, payerEmail: undefined }, f.ports)).toEqual({
            ...first,
            reused: true
        });
        await expect(
            authorizeAgreement({ ...f.input, payerEmail: 'other@example.test' }, f.ports)
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(f.authorize).toHaveBeenCalledOnce();
        expect(await f.rows()).toHaveLength(2);
    });

    it.each([
        'en',
        'pt',
        'unsupported',
        null
    ])('AC-3.13 uses account locale %s without identifiers', async (languageWeb) => {
        const f = await fixture();
        await f.db
            .update(users)
            .set({
                settings:
                    languageWeb === 'en' || languageWeb === 'pt'
                        ? { languageWeb }
                        : { language: languageWeb ?? undefined }
            })
            .where(eq(users.id, f.userId));
        await authorizeAgreement(f.input, f.ports);
        expect(f.authorize.mock.calls[0]?.[0].returnUrl).toBe(
            `https://example.test/${languageWeb === 'en' || languageWeb === 'pt' ? languageWeb : 'es'}/acuerdo/resultado/`
        );
    });

    it('AC-3.10 reports only a new tourist blocker, never the pending payer children', async () => {
        const f = await fixture({ inheritsTouristVip: true });
        await authorizeAgreement(f.input, f.ports);
        const tourist = await ordinary(f.db, { userId: f.userId, vertical: 'tourist' });
        const before = await f.rows();
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            details: {
                blocking: [
                    {
                        id: tourist.subscriptionId,
                        vertical: 'tourist',
                        kind: 'SUBSCRIPTION',
                        status: 'ACTIVE',
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        expect(await f.rows()).toEqual(before);
        expect(f.authorize).toHaveBeenCalledOnce();
    });

    it('AC-3.18 requires email before closing or writing; MANUAL and ownership refuse first', async () => {
        const f = await fixture();
        const close = vi.spyOn(subscriptionModel, 'findDeclinedWithProviderLinks');
        await expect(
            authorizeAgreement({ ...f.input, payerEmail: undefined }, f.ports)
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', reason: 'PAYER_EMAIL_REQUIRED' });
        expect(close).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
        expect(await f.rows()).toEqual([]);
        const manual = await fixture({ paymentMethod: 'MANUAL' });
        await expect(
            authorizeAgreement({ ...manual.input, payerEmail: undefined }, manual.ports)
        ).rejects.toMatchObject({ reason: 'AGREEMENT_NOT_CARD' });
        await expect(
            authorizeAgreement(
                { ...manual.input, via: { kind: 'SESSION', actorUserId: f.userId } },
                manual.ports
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it.each([
        'not-an-email',
        '',
        'person@'
    ])('AC-3.18 translates invalid email %s to the service contract before any side effect', async (payerEmail) => {
        const f = await fixture();
        const close = vi.spyOn(subscriptionModel, 'findDeclinedWithProviderLinks');
        await expect(authorizeAgreement({ ...f.input, payerEmail }, f.ports)).rejects.toMatchObject(
            {
                name: 'ServiceError',
                code: 'VALIDATION_ERROR',
                message: 'Invalid payer email'
            }
        );
        expect(close).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
        expect(await f.rows()).toEqual([]);
    });

    it('AC-3.5 freeze keeps the offer valid and never reaches the provider', async () => {
        const f = await fixture();
        const freeze = vi.spyOn(platformPaidSignupsFreeze, 'isFrozen').mockResolvedValue(true);
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'NEW_PAID_SIGNUPS_FROZEN'
        });
        expect(await f.rows()).toEqual([]);
        expect(f.authorize).not.toHaveBeenCalled();
        freeze.mockRestore();
        await authorizeAgreement(f.input, f.ports);
    });

    it('AC-3.18 preflight requires an email before the step 3 blocker check', async () => {
        const f = await fixture();
        await ordinary(f.db, { userId: f.userId, vertical: 'venue' });
        const before = await f.rows();
        await expect(
            authorizeAgreement({ ...f.input, payerEmail: undefined }, f.ports)
        ).rejects.toMatchObject({ reason: 'PAYER_EMAIL_REQUIRED' });
        expect(await f.rows()).toEqual(before);
        expect(f.authorize).not.toHaveBeenCalled();
    });

    it.each([
        'subscription',
        'grant'
    ] as const)('AC-3.7 refuses a new %s without writing or calling', async (kind) => {
        const f = await fixture();
        if (kind === 'subscription') await ordinary(f.db, { userId: f.userId, vertical: 'venue' });
        else
            await seedPermanentGrant(f.db, {
                beneficiaryUserId: f.userId,
                grantedBy: f.userId,
                anchors: [{ vertical: 'venue' }]
            });
        const before = await f.rows();
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason:
                kind === 'subscription'
                    ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
                    : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
        });
        expect(await f.rows()).toEqual(before);
        expect(f.authorize).not.toHaveBeenCalled();
    });

    it.each([
        'REJECTED',
        'RATE_LIMITED'
    ] as const)('re-mints after %s with the same payer', async (failure) => {
        const f = await fixture();
        f.authorize.mockRejectedValueOnce(
            new PaymentProviderError({
                code: failure === 'REJECTED' ? 'REJECTED' : 'UNAVAILABLE',
                capability: 'authorize',
                message: 'Fixture refusal',
                ...(failure === 'RATE_LIMITED'
                    ? { transient: { kind: 'RATE_LIMITED' as const } }
                    : {})
            })
        );
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toBeInstanceOf(
            PaymentProviderError
        );
        const payer = (await f.rows()).find(({ class: kind }) => kind === 'ACUERDO');
        const result = await authorizeAgreement(f.input, f.ports);
        expect(result.payerSubscriptionId).toBe(payer?.id);
        const keys = await f.db
            .select()
            .from(idempotencyKeys)
            .where(eq(idempotencyKeys.subjectId, result.payerSubscriptionId));
        expect(keys).toHaveLength(2);
        expect(new Set(keys.map(({ key }) => key)).size).toBe(2);
        expect(f.authorize).toHaveBeenCalledTimes(2);
    });

    it.each([
        'outage',
        'transport'
    ] as const)('leaves %s outcomes open for the sweep', async (failure) => {
        const f = await fixture();
        f.authorize.mockRejectedValueOnce(
            failure === 'outage'
                ? new PaymentProviderError({
                      code: 'UNAVAILABLE',
                      capability: 'authorize',
                      message: 'Fixture outage'
                  })
                : new Error('Connection lost')
        );
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toThrow();
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
        });
        const payer = (await f.rows()).find(({ class: kind }) => kind === 'ACUERDO');
        const keys = await f.db
            .select()
            .from(idempotencyKeys)
            .where(eq(idempotencyKeys.subjectId, payer?.id ?? ''));
        expect(keys).toMatchObject([{ completedAt: null }]);
        expect(f.authorize).toHaveBeenCalledOnce();
    });

    it('AC-5.6 closes a declined standalone attempt before creating the agreement payer', async () => {
        const f = await fixture();
        const declined = await ordinary(f.db, {
            userId: f.userId,
            vertical: 'venue',
            status: 'CHARGE_DECLINED'
        });
        const old = await f.provider.authorize({
            reference: declined.subscriptionId,
            amount: { amountMinor: 50_000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'Previous attempt',
            returnUrl: f.ports.siteUrl
        });
        await f.db.insert(providerLinks).values({
            subscriptionId: declined.subscriptionId,
            provider: 'MERCADO_PAGO',
            providerId: old.authorizationId
        });
        f.authorize.mockClear();
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_CLOSING'
        });
        expect(f.beforeCancel).toHaveBeenCalledOnce();
        expect(f.authorize).not.toHaveBeenCalled();
        expect(await f.rows()).toHaveLength(1);
        await authorizeAgreement(f.input, f.ports);
        expect(f.authorize).toHaveBeenCalledOnce();
        expect(
            (await f.provider.readAuthorization({ authorizationId: old.authorizationId })).snapshot
                .status
        ).toBe('cancelled');
    });

    it('AC-5.6 keeps the declined payer alone at the provider until cancellation is confirmed', async () => {
        const f = await fixture();
        const first = await authorizeAgreement(f.input, f.ports);
        await f.db
            .update(subscriptions)
            .set({ status: 'CHARGE_DECLINED' })
            .where(eq(subscriptions.userId, f.userId));
        const [link] = await f.db
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, first.payerSubscriptionId));
        if (!link) throw new Error('Missing first provider link');
        f.authorize.mockClear();
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_CLOSING'
        });
        expect(f.authorize).not.toHaveBeenCalled();
        expect(await f.rows()).toHaveLength(2);
        const second = await authorizeAgreement(f.input, f.ports);
        expect(second.payerSubscriptionId).not.toBe(first.payerSubscriptionId);
        expect(
            (await f.provider.readAuthorization({ authorizationId: link.providerId })).snapshot
                .status
        ).toBe('cancelled');
        expect(f.authorize).toHaveBeenCalledOnce();
    });

    it('AC-5.6 re-reads declined rows created after the unlocked closing pass', async () => {
        const f = await fixture();
        const read = subscriptionModel.findDeclinedWithProviderLinks.bind(subscriptionModel);
        let calls = 0;
        vi.spyOn(subscriptionModel, 'findDeclinedWithProviderLinks').mockImplementation(
            async (input) => {
                const result = await read(input);
                if (calls++ === 0)
                    await ordinary(f.db, {
                        userId: f.userId,
                        vertical: 'venue',
                        status: 'CHARGE_DECLINED'
                    });
                return result;
            }
        );
        await expect(authorizeAgreement(f.input, f.ports)).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_CLOSING'
        });
        expect(await f.rows()).toHaveLength(1);
        expect(f.authorize).not.toHaveBeenCalled();
    });
});
