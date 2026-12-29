import {
    agreementLinkModel,
    agreementLinks,
    agreements,
    agreementVersions,
    eq,
    providerLinks,
    subscriptionModel,
    subscriptions,
    users
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer';
import { revokeAgreementLinks } from '../../../src/services/billing/agreement/agreement-link.service';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service';
import { platformPaidSignupsFreeze } from '../../../src/services/billing/subscription/paid-signups-freeze';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool } from './helpers';
import { ordinary } from './support/agreement-dry-run-fixtures';
import { waitForLockWaiters } from './support/agreement-lifecycle-fixtures';
import {
    EMAIL,
    type LinkAuthorizeFixture,
    linkAuthorizeFixture
} from './support/agreement-link-authorize-fixtures';
import { HOUR_MS, hoursFromNow, insertPayer, linkRow } from './support/agreement-link-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

/** The AC-5.6 fixture: a declined attempt of the customer whose preapproval is still live. */
async function declinedAttempt(f: LinkAuthorizeFixture) {
    const declined = await ordinary(f.db, {
        userId: f.userId,
        vertical: 'venue',
        status: 'CHARGE_DECLINED'
    });
    const old = await f.create({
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
    return {
        read: vi.spyOn(f.provider, 'readAuthorization'),
        cancel: vi.spyOn(f.provider, 'cancel')
    };
}

const withdraw = (f: LinkAuthorizeFixture) =>
    f.db
        .update(agreementVersions)
        .set({ status: 'WITHDRAWN', closedAt: agreementFixtureNow })
        .where(eq(agreementVersions.id, f.versionId));

const revoke = (f: LinkAuthorizeFixture) =>
    f.db
        .update(agreementLinks)
        .set({ revokedAt: agreementFixtureNow, revokeReason: 'STAFF_REVOKED' })
        .where(eq(agreementLinks.id, f.link.id));

/** A consumed link whose payer is pending, then moved to `status` (children left alone). */
async function consumedWithPayer(f: LinkAuthorizeFixture, status: 'ACTIVE' | 'ABANDONED') {
    const payerId = await insertPayer(f);
    await f.db
        .update(agreementLinks)
        .set({ consumedAt: hoursFromNow(-1), consumedSubscriptionId: payerId })
        .where(eq(agreementLinks.id, f.link.id));
    await f.db.update(subscriptions).set({ status }).where(eq(subscriptions.id, payerId));
}

const gone = (cause: string) => ({
    code: 'GONE',
    reason: 'AGREEMENT_LINK_NO_LONGER_VALID',
    details: { cause }
});

type Dead = {
    readonly row: string;
    readonly arrange: (f: LinkAuthorizeFixture) => Promise<unknown>;
    readonly expected: object;
    readonly token?: string;
};

const deadRows: readonly Dead[] = [
    {
        row: '1 unknown token',
        arrange: async () => undefined,
        expected: { code: 'NOT_FOUND' },
        token: 'A'.repeat(43)
    },
    { row: '2 revoked', arrange: revoke, expected: gone('REVOKED') },
    {
        row: '3 expired',
        arrange: async (f) => f.clock.advance({ ms: 24 * HOUR_MS }),
        expected: gone('EXPIRED')
    },
    {
        row: '4 consumed, payer past pending',
        arrange: (f) => consumedWithPayer(f, 'ACTIVE'),
        expected: gone('USED')
    },
    { row: '5 version closed', arrange: withdraw, expected: gone('VERSION_CLOSED') },
    {
        row: '5 agreement closed',
        arrange: (f) =>
            f.db
                .update(agreements)
                .set({
                    status: 'WITHDRAWN',
                    endedAt: agreementFixtureNow,
                    endReason: 'WITHDRAWN'
                })
                .where(eq(agreements.id, f.agreementId)),
        expected: gone('VERSION_CLOSED')
    },
    {
        row: '6 consumed, no live payer (AC-4.5)',
        arrange: (f) => consumedWithPayer(f, 'ABANDONED'),
        expected: gone('USED')
    }
];

describe('AC-4.14 and AC-4.17: a dead link never reaches the provider', () => {
    it.each(deadRows)('row $row', async ({ arrange, expected, token }) => {
        // Arrange
        const f = await linkAuthorizeFixture();
        const provider = await declinedAttempt(f);
        await arrange(f);
        const before = { rows: await f.rows(), link: await linkRow(f.link.id) };

        // Act
        const error = await f.viaLink(EMAIL, token).catch((e: unknown) => e);

        // Assert
        expect(error).toMatchObject(expected);
        expect(provider.read).not.toHaveBeenCalled();
        expect(provider.cancel).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
        expect(f.beforeCancel).not.toHaveBeenCalled();
        expect(await f.rows()).toEqual(before.rows);
        expect(await linkRow(f.link.id)).toEqual(before.link);
        expect(JSON.stringify(error)).not.toContain(token ?? f.link.token);
    });

    it('AC-5.6 a live link does reach the declined attempt, and its refusal consumes nothing', async () => {
        const f = await linkAuthorizeFixture();
        const provider = await declinedAttempt(f);
        await expect(f.viaLink()).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_CLOSING' });
        expect(provider.cancel).toHaveBeenCalledOnce();
        expect(f.authorize).not.toHaveBeenCalled();
        expect((await linkRow(f.link.id)).consumedAt).toBeNull();
        await f.viaLink();
        expect(f.authorize).toHaveBeenCalledOnce();
        expect((await linkRow(f.link.id)).consumedAt).toEqual(agreementFixtureNow);
    });

    it('AC-4.14 a MANUAL link answers AGREEMENT_NOT_CARD and writes nothing', async () => {
        const f = await linkAuthorizeFixture({ paymentMethod: 'MANUAL' });
        await expect(f.viaLink()).rejects.toMatchObject({ reason: 'AGREEMENT_NOT_CARD' });
        expect(await f.rows()).toEqual([]);
        expect((await linkRow(f.link.id)).consumedAt).toBeNull();
        expect(f.authorize).not.toHaveBeenCalled();
    });
});

describe('the rows are read again under the locks', () => {
    const dies = [
        ['revoked', revoke, 'REVOKED'],
        [
            'expired',
            async (f: LinkAuthorizeFixture) => f.clock.advance({ ms: 24 * HOUR_MS }),
            'EXPIRED'
        ],
        ['consumed', (f: LinkAuthorizeFixture) => consumedWithPayer(f, 'ABANDONED'), 'USED'],
        ['closed', withdraw, 'VERSION_CLOSED']
    ] as const;

    it.each(dies)('a link %s after the pre-read answers 410 and writes nothing', async (...row) => {
        const [, kill, cause] = row;
        const f = await linkAuthorizeFixture();
        const read = subscriptionModel.findDeclinedWithProviderLinks.bind(subscriptionModel);
        let children = 0;
        vi.spyOn(subscriptionModel, 'findDeclinedWithProviderLinks').mockImplementationOnce(
            async (input) => {
                await kill(f);
                children = (await f.rows()).length;
                return read(input);
            }
        );
        await expect(f.viaLink()).rejects.toMatchObject(gone(cause));
        expect(await f.rows()).toHaveLength(children);
        expect(f.authorize).not.toHaveBeenCalled();
    });

    it('a version closed between the pre-read and step 1 never answers as a session would', async () => {
        const f = await linkAuthorizeFixture();
        const find = agreementLinkModel.findByTokenHash.bind(agreementLinkModel);
        vi.spyOn(agreementLinkModel, 'findByTokenHash').mockImplementationOnce(async (input) => {
            const row = await find(input);
            await withdraw(f);
            return row;
        });
        await expect(f.viaLink()).rejects.toMatchObject(gone('VERSION_CLOSED'));
        expect(await f.rows()).toEqual([]);
    });
});

describe('authorizing with a live link', () => {
    it('AC-4.8, AC-3.13, AC-4.18, AC-18.4: an unclaimed customer pays without signing in', async () => {
        const f = await linkAuthorizeFixture({ verticals: ['venue', 'partner'] });
        await f.db
            .update(users)
            .set({ emailVerified: false, settings: { languageWeb: 'en' } as never })
            .where(eq(users.id, f.userId));

        const result = await f.viaLink(`  ${EMAIL}  `);

        const [payer] = await f.payers();
        if (!payer) throw new Error('Missing payer');
        expect(Object.keys(result).sort()).toEqual(['checkoutUrl', 'reused']);
        // @ts-expect-error A link result carries nothing about the payer's email, by type.
        expect(result.declaredPayerEmailMasked).toBeUndefined();
        // @ts-expect-error Nor any id of the customer's rows.
        expect(result.payerSubscriptionId).toBeUndefined();
        expect(result.reused).toBe(false);
        expect(payer.declaredPayerEmail).toBe(EMAIL);
        expect(f.authorize.mock.calls[0]?.[0]).toMatchObject({
            reference: payer.id,
            payerEmail: EMAIL,
            returnUrl: 'https://example.test/pt/acuerdo/resultado/'
        });
        expect(await f.rows()).toHaveLength(3);
        expect(await linkRow(f.link.id)).toMatchObject({
            consumedSubscriptionId: payer.id,
            consumedAt: agreementFixtureNow,
            revokedAt: null
        });

        const [providerLink] = await f.db
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, payer.id));
        await f.provider.approve({ authorizationId: providerLink?.providerId ?? '' });
        expect(
            await activateAgreementPayer({ subscriptionId: payer.id, now: f.clock.now() }, f.ports)
        ).toMatchObject({ activated: true });
        expect((await f.rows()).every(({ status }) => status === 'ACTIVE')).toBe(true);
    });

    it('AC-4.5 returns the same checkout while pending, with no email and no new creation', async () => {
        const f = await linkAuthorizeFixture();
        const first = await f.viaLink();
        f.clock.advance({ ms: HOUR_MS });
        expect(await f.viaLink(null)).toEqual({ ...first, reused: true });
        expect(f.authorize).toHaveBeenCalledOnce();
        expect((await linkRow(f.link.id)).consumedAt).toEqual(agreementFixtureNow);
    });

    it('records on an open link the payer My account created (step 4 reuse)', async () => {
        const f = await linkAuthorizeFixture();
        const session = await f.viaSession();
        expect((await linkRow(f.link.id)).consumedAt).toBeNull();
        expect(await f.viaLink(null)).toEqual({
            checkoutUrl: session.checkoutUrl,
            reused: true
        });
        expect(await linkRow(f.link.id)).toMatchObject({
            consumedSubscriptionId: session.payerSubscriptionId,
            consumedAt: agreementFixtureNow
        });
    });

    it('AC-3.17 replaces on another email and records the new payer, keeping the first date', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        const [old] = await f.payers();
        f.clock.advance({ ms: HOUR_MS });
        const cancel = vi.spyOn(f.provider, 'cancel');
        await f.viaLink('Second@example.test');
        const live = (await f.payers()).filter(({ status }) => status === 'PENDING_AUTHORIZATION');
        expect(live).toHaveLength(1);
        expect(live[0]?.id).not.toBe(old?.id);
        expect(cancel).toHaveBeenCalledOnce();
        expect(await linkRow(f.link.id)).toMatchObject({
            consumedSubscriptionId: live[0]?.id,
            consumedAt: agreementFixtureNow
        });
    });

    it('AC-4.8 a My account replacement leaves the link on the old payer until it is used', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        const [first] = await f.payers();
        const second = await f.viaSession('Second@example.test');
        expect((await linkRow(f.link.id)).consumedSubscriptionId).toBe(first?.id);
        await f.viaLink(null);
        expect((await linkRow(f.link.id)).consumedSubscriptionId).toBe(second.payerSubscriptionId);
    });

    it('a refused replacement leaves the link on its payer', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        const [payer] = await f.payers();
        const [providerLink] = await f.db
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, payer?.id ?? ''));
        await f.provider.approve({ authorizationId: providerLink?.providerId ?? '' });
        await expect(f.viaLink('Second@example.test')).rejects.toMatchObject({
            reason: 'COMMITMENT_TAKEN'
        });
        expect((await linkRow(f.link.id)).consumedSubscriptionId).toBe(payer?.id);
        expect(await f.payers()).toHaveLength(1);
    });

    it('re-mints on the same payer after the provider rejected the creation', async () => {
        const f = await linkAuthorizeFixture();
        f.authorize.mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'REJECTED',
                capability: 'authorize',
                message: 'refused'
            })
        );
        await expect(f.viaLink()).rejects.toBeInstanceOf(PaymentProviderError);
        const [payer] = await f.payers();
        await f.viaLink('Other@example.test');
        expect(await f.payers()).toMatchObject([
            { id: payer?.id, declaredPayerEmail: 'Other@example.test' }
        ]);
        expect((await linkRow(f.link.id)).consumedSubscriptionId).toBe(payer?.id);
    });

    it('AC-4.18 refuses a missing email with nothing written or consumed', async () => {
        const f = await linkAuthorizeFixture();
        await expect(
            authorizeAgreement({ via: { kind: 'LINK', token: f.link.token } }, f.ports)
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', reason: 'PAYER_EMAIL_REQUIRED' });
        expect(await f.rows()).toEqual([]);
        expect((await linkRow(f.link.id)).consumedAt).toBeNull();
    });

    it.each([
        ['frozen', 'NEW_PAID_SIGNUPS_FROZEN'],
        ['blocked', 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'],
        ['previous', 'AGREEMENT_PREVIOUS_NOT_ENDED']
    ] as const)('a %s refusal keeps its reason, loses its details and consumes nothing', async (...row) => {
        const [kind, reason] = row;
        const f = await linkAuthorizeFixture();
        if (kind === 'frozen')
            vi.spyOn(platformPaidSignupsFreeze, 'isFrozen').mockResolvedValue(true);
        if (kind === 'blocked') await ordinary(f.db, { userId: f.userId, vertical: 'venue' });
        if (kind === 'previous')
            await f.db.transaction((tx) =>
                seedAgreement({ tx, userId: f.userId, lines: [{ vertical: 'partner' }] })
            );
        const error = await f.viaLink().catch((e: unknown) => e);
        expect(error).toMatchObject({ reason });
        expect((error as { details?: unknown }).details).toBeUndefined();
        expect((await linkRow(f.link.id)).consumedAt).toBeNull();
        expect(f.authorize).not.toHaveBeenCalled();
    });
});

/** Runs both acts into the same locks, holding the provider until one of them is refused. */
async function race(
    f: LinkAuthorizeFixture,
    acts: readonly [() => Promise<unknown>, () => Promise<unknown>]
) {
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
        release = resolve;
    });
    f.authorize.mockImplementation(async (sent) => {
        await barrier;
        return f.create(sent);
    });
    let running: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await f.db.transaction(async (tx) => {
        await lockAgreementScope({ tx, agreementId: f.agreementId });
        running = Promise.allSettled(
            acts.map(async (act) => {
                try {
                    return await act();
                } catch (error) {
                    release();
                    throw error;
                }
            })
        );
        await waitForLockWaiters(2);
    });
    return (await running) ?? [];
}

describe('concurrency over real connections', () => {
    it.each([
        'link',
        'session'
    ] as const)('a link against a %s authorization leaves one payer and one creation', async (other) => {
        const f = await linkAuthorizeFixture();
        const results = await race(f, [
            () => f.viaLink(),
            () => (other === 'link' ? f.viaLink() : f.viaSession())
        ]);
        expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
            reason: { reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' }
        });
        expect(f.authorize).toHaveBeenCalledOnce();
        const payers = await f.payers();
        expect(payers).toHaveLength(1);
        const linkWon = other === 'link' || results[0]?.status === 'fulfilled';
        expect((await linkRow(f.link.id)).consumedSubscriptionId).toBe(
            linkWon ? payers[0]?.id : null
        );
    });

    it.each([
        ['STAFF_REVOKED', 'REVOKED'],
        ['REGENERATED', 'REPLACED']
    ] as const)('a %s link while the authorize waits for the locks answers 410 %s', async (...row) => {
        const [revokeReason, cause] = row;
        const f = await linkAuthorizeFixture();
        let running: Promise<unknown> | undefined;
        await f.db.transaction(async (tx) => {
            await lockAgreementScope({ tx, agreementId: f.agreementId });
            running = f.viaLink().catch((error: unknown) => error);
            await waitForLockWaiters(1);
            await revokeAgreementLinks({
                tx,
                versionId: f.versionId,
                reason: revokeReason,
                now: agreementFixtureNow
            });
        });
        // The offer is still on: only the re-read after the locks can refuse this link.
        expect(await running).toMatchObject(gone(cause));
        expect(await f.rows()).toEqual([]);
        expect(f.authorize).not.toHaveBeenCalled();
        expect((await linkRow(f.link.id)).consumedSubscriptionId).toBeNull();
    });

    it('a withdrawal that holds the locks first wins: 410, no payer, no creation', async () => {
        const f = await linkAuthorizeFixture();
        let running: Promise<unknown> | undefined;
        await f.db.transaction(async (tx) => {
            await lockAgreementScope({ tx, agreementId: f.agreementId });
            running = f.viaLink().catch((error: unknown) => error);
            await waitForLockWaiters(1);
            await revokeAgreementLinks({
                tx,
                versionId: f.versionId,
                reason: 'VERSION_CLOSED',
                now: agreementFixtureNow
            });
            await tx
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: agreementFixtureNow })
                .where(eq(agreementVersions.id, f.versionId));
        });
        expect(await running).toMatchObject(gone('VERSION_CLOSED'));
        expect(await f.rows()).toEqual([]);
        expect(f.authorize).not.toHaveBeenCalled();
    });
});
