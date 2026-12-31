/** HOS-3379 (A4.6: AC-8.1, AC-8.2, AC-8.13, AC-8.14, AC-8.16, AC-8.18): a CARD price decrease. */
import * as db from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import type { AgreementVersionTerms } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { failAgreementVersionInTx } from '../../../src/services/billing/agreement/fail-agreement-version.js';
import { publishAgreementDecrease } from '../../../src/services/billing/agreement/publish-agreement-decrease.service.js';
import { createRecordedAmountMutationDecisions } from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-mutation-decision.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { decisionsOf, mailsOf, staffActor } from './support/agreement-cancel-fixtures.js';
import { linkedAgreement, retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { markReasons, termsOf, versionsOf } from './support/agreement-publish-fixtures.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const OLD = 900_000;
const NEW = 600_000;
const TEMPLATE = 'billing.agreement-price-decreased';

async function fixture() {
    const f = await linkedAgreement({ amountMinor: OLD });
    // Setup needed them off; the act runs against every measured lie.
    f.provider.restoreLie({ lie: 'M1' });
    f.provider.restoreLie({ lie: 'M8' });
    const actor = await staffActor();
    const terms = await termsOf(f.versionId, { amountMinor: NEW });
    const publish = (changes: Partial<AgreementVersionTerms> = {}, by = actor) =>
        publishAgreementDecrease(
            { actor: by, agreementId: f.agreementId, terms: { ...terms, ...changes } },
            { provider: f.provider, clock: f.clock }
        );
    const send = f.provider.changeAmount.bind(f.provider);
    return { f, actor, terms, publish, send, change: vi.spyOn(f.provider, 'changeAmount') };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const payerVersion = async (x: Fixture) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(db.eq(db.subscriptions.id, x.f.payerId));
    return row?.agreementVersionId;
};
const statuses = async (x: Fixture) => (await versionsOf(x.f.agreementId)).map((v) => v.status);
const mails = (x: Fixture) => mailsOf({ userId: x.f.userId, template: TEMPLATE });
const providerAmount = async (x: Fixture) =>
    (await x.f.provider.readAuthorization({ authorizationId: x.f.authorizationId })).snapshot.amount
        .amountMinor;

/** Runs `during` after the provider applied the change and before the publish reads it. */
function whileInFlight(x: Fixture, during: () => Promise<void>, fail?: PaymentProviderError) {
    x.change.mockImplementation(async (input) => {
        const acknowledgement = fail ? null : await x.send(input);
        await during();
        if (!acknowledgement) throw fail;
        return acknowledgement;
    });
}

/** What `abandon` commits when its read shows the old amount. */
const abandon = (x: Fixture) => async () => {
    const applying = (await versionsOf(x.f.agreementId)).find((v) => v.status === 'APPLYING');
    await getServiceTestDb().transaction(async (tx) => {
        const scopeLock = await lockAgreementScope({ tx, agreementId: x.f.agreementId });
        await failAgreementVersionInTx({
            tx,
            scopeLock,
            payerId: x.f.payerId,
            versionId: applying?.id ?? '',
            actor: { type: 'admin', id: x.actor.id },
            now: x.f.clock.now()
        });
    });
};

/** What AG4 commits: the payer cancelled, the version failed, the agreement ended. */
const endedByAg4 = (x: Fixture) => async () => {
    await abandon(x)();
    await getServiceTestDb().transaction(async (tx) => {
        const now = x.f.clock.now();
        await db.agreementModel.transitionVersion({
            tx,
            versionId: x.f.versionId,
            from: 'ACTIVE',
            to: 'ENDED',
            now
        });
        await db.agreementModel.transitionAgreement({
            tx,
            agreementId: x.f.agreementId,
            from: 'ACTIVE',
            to: 'ENDED',
            endReason: 'STAFF_CANCELLED',
            now
        });
        await tx
            .update(db.subscriptions)
            .set({ status: 'CANCELLED' })
            .where(db.eq(db.subscriptions.id, x.f.payerId));
    });
};

const failure = (
    code: 'UNAVAILABLE' | 'NOT_FOUND' | 'REJECTED',
    transient?: 'RATE_LIMITED' | 'UNAVAILABLE'
) =>
    new PaymentProviderError({
        code,
        capability: 'changeAmount',
        message: 'injected',
        ...(transient ? { transient: { kind: transient } } : {})
    });

describe('AC-8.1 a confirmed decrease', () => {
    it('supersedes the old version, moves the payer and tells the customer', async () => {
        const x = await fixture();

        const result = await x.publish({ graceDays: 3 });

        expect(result).toMatchObject({
            httpStatus: 201,
            changeKind: 'DECREASE',
            applied: true,
            status: 'ACTIVE'
        });
        const versions = await versionsOf(x.f.agreementId);
        expect(versions.map((v) => v.status)).toEqual(['SUPERSEDED', 'ACTIVE']);
        expect(versions[1]).toMatchObject({
            id: result.versionId,
            changeKind: 'DECREASE',
            amountMinor: NEW,
            graceDays: 3
        });
        expect(await termsOf(result.versionId)).toEqual({ ...x.terms, graceDays: 3 });
        expect(x.terms.items).toEqual(['Integration benefit']);
        expect(await payerVersion(x)).toBe(result.versionId);
        expect(await providerAmount(x)).toBe(NEW);
        expect(await mails(x)).toHaveLength(1);
        expect(await markReasons(x.f.payerId)).toEqual([]);
        expect(await decisionsOf({ payerId: x.f.payerId, reason: 'S53' })).toHaveLength(1);
        expect(
            await createRecordedAmountMutationDecisions().findLatest({
                subscriptionId: x.f.payerId
            })
        ).toMatchObject({ transition: 'S53', agreementVersionId: result.versionId });
    });
});

describe('AC-8.14 an unknown outcome', () => {
    const cases: readonly (readonly [string, (x: Fixture) => void])[] = [
        ['a timeout', (x) => void x.change.mockRejectedValue(new Error('ETIMEDOUT'))],
        ['a 5xx', (x) => void x.change.mockRejectedValue(failure('UNAVAILABLE', 'UNAVAILABLE'))],
        ['a 429', (x) => void x.change.mockRejectedValue(failure('UNAVAILABLE', 'RATE_LIMITED'))],
        ['a 401', (x) => void x.change.mockRejectedValue(failure('UNAVAILABLE'))],
        ['a 403', (x) => void x.change.mockRejectedValue(failure('UNAVAILABLE'))],
        ['a 404', (x) => void x.change.mockRejectedValue(failure('NOT_FOUND'))],
        [
            'a transient rejection',
            (x) => void x.change.mockRejectedValue(failure('REJECTED', 'RATE_LIMITED'))
        ],
        [
            'a refused read',
            (x) =>
                void vi
                    .spyOn(x.f.provider, 'readAuthorization')
                    .mockRejectedValue(failure('REJECTED'))
        ],
        [
            'a stale read',
            (x) =>
                void x.change.mockResolvedValue({
                    accepted: true,
                    resourceId: x.f.authorizationId
                })
        ]
    ];

    it.each(cases)('stays APPLYING with its mark after %s', async (_name, arrange) => {
        const x = await fixture();
        arrange(x);

        const result = await x.publish();

        expect(result).toEqual({
            httpStatus: 202,
            versionId: expect.any(String),
            changeKind: 'DECREASE',
            applied: false,
            status: 'APPLYING'
        });
        expect(await statuses(x)).toEqual(['ACTIVE', 'APPLYING']);
        expect(await payerVersion(x)).toBe(x.f.versionId);
        expect(await markReasons(x.f.payerId)).toEqual(['VERSION_DE_ACUERDO_SIN_APLICAR']);
        expect(await mails(x)).toEqual([]);
    });
});

describe('AC-8.13 a definitive refusal', () => {
    it('fails the version, keeps the old one and answers 422', async () => {
        const x = await fixture();
        x.change.mockRejectedValue(failure('REJECTED'));

        await expect(x.publish()).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
            details: { versionId: expect.any(String) }
        });

        expect(await statuses(x)).toEqual(['ACTIVE', 'FAILED']);
        expect(await payerVersion(x)).toBe(x.f.versionId);
        expect(await markReasons(x.f.payerId)).toEqual([]);
        expect(await mails(x)).toEqual([]);
    });
});

describe('AC-8.18 the version closed while the provider answered', () => {
    const NOT_APPLYING = { reason: 'AGREEMENT_VERSION_NOT_APPLYING' };

    it('marks the divergence when the provider shows the new amount after an abandon', async () => {
        const x = await fixture();
        whileInFlight(x, abandon(x));

        await expect(x.publish()).rejects.toMatchObject(NOT_APPLYING);

        expect(await statuses(x)).toEqual(['ACTIVE', 'FAILED']);
        expect(await payerVersion(x)).toBe(x.f.versionId);
        expect(await markReasons(x.f.payerId)).toEqual(['DIVERGENCIA_DE_MONTO']);
        expect(await mails(x)).toEqual([]);
    });

    it.each([
        ['refusal', failure('REJECTED')],
        ['unknown outcome', failure('UNAVAILABLE')]
    ])('writes nothing on a %s after an abandon', async (_name, error) => {
        const x = await fixture();
        whileInFlight(x, abandon(x), error);

        await expect(x.publish()).rejects.toMatchObject(NOT_APPLYING);

        expect(await statuses(x)).toEqual(['ACTIVE', 'FAILED']);
        expect(await markReasons(x.f.payerId)).toEqual([]);
    });

    it('writes nothing and marks nothing once AG4 ended the agreement', async () => {
        const x = await fixture();
        whileInFlight(x, endedByAg4(x));

        await expect(x.publish()).rejects.toMatchObject(NOT_APPLYING);

        expect(await statuses(x)).toEqual(['ENDED', 'FAILED']);
        expect(await markReasons(x.f.payerId)).toEqual([]);
        expect(await mails(x)).toEqual([]);
    });
});

describe('AC-8.2 refusals that write nothing', () => {
    async function expectNothing(x: Fixture, count = 1) {
        expect(await versionsOf(x.f.agreementId)).toHaveLength(count);
        expect(await decisionsOf({ payerId: x.f.payerId, reason: 'S53' })).toHaveLength(count - 1);
        expect(x.change).toHaveBeenCalledTimes(count - 1);
    }

    it('refuses a payer that is not ACTIVE', async () => {
        const x = await fixture();
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({
                status: 'GRACE_PERIOD',
                graceStartedAt: x.f.clock.now(),
                graceEndsAt: x.f.clock.now()
            })
            .where(db.eq(db.subscriptions.id, x.f.payerId));

        await expect(x.publish()).rejects.toMatchObject({ reason: 'AGREEMENT_PAYER_NOT_ACTIVE' });
        await expectNothing(x);
    });

    it('refuses a second decrease while the first is in flight', async () => {
        const x = await fixture();
        let second: Promise<unknown> = Promise.resolve();
        whileInFlight(x, async () => {
            second = x.publish({ amountMinor: NEW - 100 });
            await expect(second).rejects.toMatchObject({
                reason: 'AGREEMENT_VERSION_CHANGE_IN_PROGRESS'
            });
        });

        await expect(x.publish()).resolves.toMatchObject({ httpStatus: 201 });
        await expectNothing(x, 2);
    });

    it('lets one of two simultaneous publications through', async () => {
        const x = await fixture();
        x.change.mockRejectedValue(failure('UNAVAILABLE'));

        const results = await Promise.allSettled([
            x.publish(),
            x.publish({ amountMinor: NEW - 100 })
        ]);

        expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
            reason: { reason: 'AGREEMENT_VERSION_CHANGE_IN_PROGRESS' }
        });
        await expectNothing(x, 2);
    });
});

describe('AC-8.16 the validations of a decrease', () => {
    it.each([
        ['an amount under the floor', { amountMinor: 1_499 }, 'AGREEMENT_AMOUNT_OUT_OF_RANGE'],
        ['grace as long as the cycle', { graceDays: 40 }, 'AGREEMENT_GRACE_NOT_BELOW_CYCLE'],
        ['a higher amount', { amountMinor: OLD + 1 }, 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'],
        ['other free items', { items: ['Other'] }, 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'],
        ['the same amount', { amountMinor: OLD, graceDays: 2 }, 'AGREEMENT_VERSION_NO_CHANGE']
    ])('refuses %s before any write or call', async (_name, changes, reason) => {
        const x = await fixture();

        await expect(x.publish(changes)).rejects.toMatchObject({ reason });

        expect(await versionsOf(x.f.agreementId)).toHaveLength(1);
        expect(x.change).not.toHaveBeenCalled();
    });

    it('is refused on the own agreement and without the permission', async () => {
        const x = await fixture();
        const own = { ...x.actor, id: x.f.userId };

        await expect(x.publish({}, own)).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(x.publish({}, { ...x.actor, permissions: [] })).rejects.toMatchObject({
            code: 'FORBIDDEN'
        });
        expect(x.change).not.toHaveBeenCalled();
    });
});

describe('a database error while publishing', () => {
    it('carries neither the query nor the free text of the items', async () => {
        const x = await fixture();
        const [item = ''] = x.terms.items;
        vi.spyOn(db.agreementModel, 'insertVersion').mockRejectedValue(
            Object.assign(new Error(`insert failed, params: ${item}`), {
                params: [item],
                cause: { code: '23514' }
            })
        );

        const error = await x.publish().catch((raw: unknown) => raw);

        expect(error).toMatchObject({
            code: 'INTERNAL_ERROR',
            reason: 'AGREEMENT_ACCOUNT_WRITE_FAILED'
        });
        expect((error as Error).message).not.toContain(item);
        expect(error).not.toHaveProperty('params');
        expect((error as Error).cause).toBeUndefined();
        expect(x.change).not.toHaveBeenCalled();
    });
});
