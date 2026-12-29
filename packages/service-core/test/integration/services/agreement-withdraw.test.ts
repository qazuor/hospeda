/** HOS-3385 (A4.12: AC-8.5, AC-8.6, AC-6.13, AC-4.7): staff withdraws an offer nobody accepted. */
import * as db from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { resolveAgreementLink } from '../../../src/services/billing/agreement/resolve-agreement-link.service.js';
import { withdrawAgreement } from '../../../src/services/billing/agreement/withdraw-agreement.service.js';
import { driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    mailsOf,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementClock,
    agreementState,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    hoursFromNow,
    linkRow,
    seedCreateKey,
    seedLink
} from './support/agreement-link-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const PENDING = [...Array.from({ length: 3 }, () => 'PENDING_AUTHORIZATION'), 'OFFERED', 'OFFERED'];
const WITHDRAWN = [...Array.from({ length: 3 }, () => 'ABANDONED'), 'WITHDRAWN', 'WITHDRAWN'];
const APPLIED = {
    authorizationId: 'pre-x',
    applied: true,
    checkoutUrl: 'https://mp.example.test/'
};
const REFUSED = { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED', refusal: 'NOT_CREATED' };

/** An offer of two lines whose payer holds one creation key. */
async function offer(
    input: {
        readonly result?: unknown;
        readonly linked?: boolean;
        readonly approved?: boolean;
    } = {}
) {
    const { result = APPLIED, linked = true, approved = false } = input;
    const f = await linkedAgreement({
        state: 'PENDING',
        lines: [{ vertical: 'venue' }, { vertical: 'partner' }],
        approved
    });
    if (!linked)
        await getServiceTestDb()
            .delete(db.providerLinks)
            .where(db.eq(db.providerLinks.subscriptionId, f.payerId));
    await seedCreateKey({ payerId: f.payerId, result, createdAt: hoursFromNow(-1) });
    const actor = await staffActor();
    const recording = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    return {
        ...recording,
        f,
        actor,
        withdraw: (by = actor, agreementId = f.agreementId) =>
            withdrawAgreement({ actor: by, agreementId }, recording.ports),
        read: vi.spyOn(f.provider, 'readAuthorization'),
        cancel: vi.spyOn(f.provider, 'cancel')
    };
}
type Offer = Awaited<ReturnType<typeof offer>>;

/** The same offer before the customer ever pressed pay: no payer, no children. */
async function untouchedOffer(input: Parameters<typeof offer>[0] = {}) {
    const o = await offer(input);
    const ids = [...o.f.childIds, o.f.payerId];
    await getServiceTestDb()
        .delete(db.idempotencyKeys)
        .where(db.eq(db.idempotencyKeys.subjectId, o.f.payerId));
    await getServiceTestDb()
        .delete(db.providerLinks)
        .where(db.eq(db.providerLinks.subscriptionId, o.f.payerId));
    for (const id of ids)
        await getServiceTestDb().delete(db.subscriptions).where(db.eq(db.subscriptions.id, id));
    return o;
}

const link = (o: Offer, consumedBy?: string) =>
    seedLink({ versionId: o.f.versionId, customerUserId: o.f.userId, consumedBy });
const s40Of = (o: Offer) => decisionsOf({ payerId: o.f.payerId, reason: 'S40' });
const headOf = async (o: Offer) => {
    const [agreement] = await getServiceTestDb()
        .select()
        .from(db.agreements)
        .where(db.eq(db.agreements.id, o.f.agreementId));
    const [version] = await getServiceTestDb()
        .select()
        .from(db.agreementVersions)
        .where(db.eq(db.agreementVersions.id, o.f.versionId));
    return { agreement, version };
};
const allMails = (o: Offer) =>
    getServiceTestDb()
        .select()
        .from(db.emailOutbox)
        .where(db.eq(db.emailOutbox.recipientUserId, o.f.userId));
async function expectUntouched(o: Offer, linkId?: string) {
    expect(await statusesOf(o.f)).toEqual(PENDING);
    expect(await s40Of(o)).toEqual([]);
    expect(o.cancel).not.toHaveBeenCalled();
    if (linkId) expect((await linkRow(linkId)).revokedAt).toBeNull();
}

describe('AC-8.5 an offer with no payer', () => {
    it('withdraws the version and the agreement and revokes its links', async () => {
        const o = await untouchedOffer();
        const open = await link(o);

        const result = await o.withdraw();

        expect(result).toEqual({ agreementId: o.f.agreementId, versionId: o.f.versionId });
        const { agreement, version } = await headOf(o);
        expect(agreement).toMatchObject({
            status: 'WITHDRAWN',
            endReason: 'WITHDRAWN',
            endedAt: o.f.clock.now()
        });
        expect(version).toMatchObject({ status: 'WITHDRAWN', closedAt: o.f.clock.now() });
        expect(await linkRow(open.id)).toMatchObject({ revokeReason: 'VERSION_CLOSED' });
        // AC-4.7: the dead link answers 410 and says why.
        await expect(
            resolveAgreementLink({ token: open.token, now: o.f.clock.now() })
        ).rejects.toMatchObject({ code: 'GONE', details: { cause: 'VERSION_CLOSED' } });
        expect(o.read).not.toHaveBeenCalled();
        expect(await allMails(o)).toEqual([]);
    });

    it('refuses when a checkout starts between the read and the locks', async () => {
        const o = await untouchedOffer();
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        // The claim holds the agreement while it inserts the payer, as authorize does.
        const claim = getServiceTestDb().transaction(async (tx) => {
            await db.agreementModel.lockAgreement({ tx, agreementId: o.f.agreementId });
            await tx.insert(db.subscriptions).values({
                userId: o.f.userId,
                class: 'ACUERDO',
                paymentMethod: 'CARD',
                status: 'PENDING_AUTHORIZATION',
                agreementVersionId: o.f.versionId
            });
            await gate;
        });
        const act = o.withdraw();
        const outcome = expect(act).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        await waitForLockWaiters(1);
        release();
        await claim;
        await outcome;
        expect((await headOf(o)).agreement?.status).toBe('OFFERED');
        expect((await headOf(o)).version?.status).toBe('OFFERED');
    });
});

describe('AC-8.6 an offer with a pending payer', () => {
    it('branch 3: abandons it, revokes both links and cancels after the commit', async () => {
        const o = await offer();
        const open = await link(o);
        const consumed = await link(o, o.f.payerId);
        const seen: unknown[] = [];
        o.cancel.mockRestore();
        const original = o.f.provider.cancel.bind(o.f.provider);
        o.cancel = vi.spyOn(o.f.provider, 'cancel').mockImplementation(async (input) => {
            seen.push(await statusesOf(o.f));
            return original(input);
        });

        await o.withdraw();

        expect(await statusesOf(o.f)).toEqual(WITHDRAWN);
        // Committed before the provider heard of it.
        expect(seen).toEqual([WITHDRAWN]);
        expect(await s40Of(o)).toHaveLength(1);
        for (const id of [open.id, consumed.id])
            expect(await linkRow(id)).toMatchObject({ revokeReason: 'VERSION_CLOSED' });
        expect((await allMails(o)).map((mail) => mail.template)).toEqual([
            'billing.attempt-cancelled-cancel'
        ]);
    });

    it('branch 2: a definitive refusal closes with no provider call', async () => {
        const o = await offer({ result: REFUSED, linked: false });
        await o.withdraw();
        expect(await statusesOf(o.f)).toEqual(WITHDRAWN);
        expect(await s40Of(o)).toEqual([]);
        expect(o.read).not.toHaveBeenCalled();
        expect(o.cancel).not.toHaveBeenCalled();
    });

    it.each([
        ['branch 1: the creation is in flight', null, true, 'PREVIOUS_ATTEMPT_IN_PROGRESS'],
        [
            'branch 4: a bare rejection',
            { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' },
            false,
            'PREVIOUS_ATTEMPT_IN_PROGRESS'
        ]
    ] as const)('%s writes nothing', async (_name, result, linked, reason) => {
        const o = await offer({ result, linked });
        const open = await link(o);
        await expect(o.withdraw()).rejects.toMatchObject({ code: 'ALREADY_EXISTS', reason });
        await expectUntouched(o, open.id);
    });

    it('the customer already authorized: nothing is withdrawn', async () => {
        const o = await offer({ approved: true });
        const open = await link(o);
        await expect(o.withdraw()).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        await expectUntouched(o, open.id);
    });

    it('AC-6.13 a drifted child is forced to CANCELLED, the others abandoned', async () => {
        const o = await offer();
        const childId = o.f.childIds[0] ?? '';
        await getServiceTestDb().transaction((tx) => driftChild({ tx, childId, status: 'ACTIVE' }));

        await o.withdraw();

        const { payer, children } = await agreementState(o.f);
        expect(payer.status).toBe('ABANDONED');
        expect(children.map((c) => [c.id === childId, c.status]).sort()).toEqual([
            [false, 'ABANDONED'],
            [true, 'CANCELLED']
        ]);
        expect((await headOf(o)).agreement?.status).toBe('WITHDRAWN');
        expect(o.coverage.map((event) => event.vertical)).toEqual(['venue']);
    });

    it('a link revocation that fails rolls the whole withdrawal back', async () => {
        const o = await offer();
        vi.spyOn(db.agreementLinkModel, 'revokeByVersion').mockRejectedValueOnce(
            new Error('link write failed')
        );
        await expect(o.withdraw()).rejects.toThrow('link write failed');
        await expectUntouched(o);
    });

    it.each([
        'version',
        'agreement'
    ] as const)('a %s write of zero rows rolls everything back', async (what) => {
        const o = await offer();
        vi.spyOn(
            db.agreementModel,
            what === 'version' ? 'transitionVersion' : 'transitionAgreement'
        ).mockResolvedValueOnce(false);
        await expect(o.withdraw()).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        await expectUntouched(o);
    });
});

describe('what a withdrawal never touches', () => {
    it('an agreement that is already active', async () => {
        const f = await linkedAgreement({ lines: [{ vertical: 'venue' }] });
        const { ports } = recordingPorts(f);
        const read = vi.spyOn(f.provider, 'readAuthorization');
        await expect(
            withdrawAgreement({ actor: await staffActor(), agreementId: f.agreementId }, ports)
        ).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });
        expect((await agreementState(f)).agreement).toBe('ACTIVE');
        expect(read).not.toHaveBeenCalled();
    });

    it('a MANUAL offer with a payer, which is refused until A4b.22', async () => {
        const manual = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING' })
        );
        const { ports } = recordingPorts({
            provider: manual.provider,
            clock: agreementClock()
        });
        await expect(
            withdrawAgreement({ actor: await staffActor(), agreementId: manual.agreementId }, ports)
        ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
        expect(await statusesOf(manual)).toEqual([
            'PENDING_AUTHORIZATION',
            'PENDING_AUTHORIZATION',
            'OFFERED',
            'OFFERED'
        ]);
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'CANCELLED' })
            .where(db.eq(db.subscriptions.userId, manual.userId));
    });

    it('their own offer for a staff member, payer or not', async () => {
        const o = await untouchedOffer();
        await expect(o.withdraw({ ...o.actor, id: o.f.userId })).rejects.toMatchObject({
            code: 'FORBIDDEN',
            reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
        });
        expect((await headOf(o)).agreement?.status).toBe('OFFERED');
        expect((await headOf(o)).version?.status).toBe('OFFERED');
    });

    it('an agreement already closed whose version still reads offered', async () => {
        const o = await untouchedOffer();
        await getServiceTestDb()
            .update(db.agreements)
            .set({ status: 'WITHDRAWN', endedAt: o.f.clock.now(), endReason: 'WITHDRAWN' })
            .where(db.eq(db.agreements.id, o.f.agreementId));
        await expect(o.withdraw()).rejects.toMatchObject({
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });
        expect((await headOf(o)).version?.status).toBe('OFFERED');
    });

    it('anything for an actor without the permission, or on their own agreement', async () => {
        const o = await offer();
        const forbidden = { code: 'FORBIDDEN', reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' };
        const nobody = { ...o.actor, permissions: [PermissionEnum.ACCOMMODATION_CREATE] };
        await expect(o.withdraw(nobody)).rejects.toMatchObject(forbidden);
        await expect(o.withdraw(nobody, crypto.randomUUID())).rejects.toMatchObject(forbidden);
        await expect(o.withdraw({ ...o.actor, id: o.f.userId })).rejects.toMatchObject(forbidden);
        await expect(o.withdraw(o.actor, crypto.randomUUID())).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        expect(o.read).not.toHaveBeenCalled();
        await expectUntouched(o);
    });
});

describe('two acts at once', () => {
    /** Holds the agreement so that both acts finish their reads before either writes. */
    async function behindTheLock<T>(o: Offer, start: readonly (() => Promise<T>)[]) {
        let release: () => void = () => undefined;
        let locked: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const ready = new Promise<void>((resolve) => {
            locked = resolve;
        });
        const holder = getServiceTestDb().transaction(async (tx) => {
            await db.agreementModel.lockAgreement({ tx, agreementId: o.f.agreementId });
            locked();
            await gate;
        });
        await ready;
        const acts: Promise<T>[] = [];
        for (const [index, act] of start.entries()) {
            acts.push(act());
            await waitForLockWaiters(index + 1);
        }
        const settled = Promise.allSettled(acts);
        release();
        await holder;
        return settled;
    }

    it('two withdrawals: one wins, one decision, one mail', async () => {
        const o = await offer();
        const results = await behindTheLock(o, [() => o.withdraw(), () => o.withdraw()]);
        expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(await statusesOf(o.f)).toEqual(WITHDRAWN);
        expect(await s40Of(o)).toHaveLength(1);
        expect(o.cancel).toHaveBeenCalledTimes(1);
        expect(
            await mailsOf({ userId: o.f.userId, template: 'billing.attempt-cancelled-cancel' })
        ).toHaveLength(1);
    });

    it('an activation that arrives first wins whole: the agreement stays active', async () => {
        const o = await offer();
        const consumed = await link(o, o.f.payerId);
        const activate = () =>
            activateAgreementPayer({ subscriptionId: o.f.payerId, now: o.f.clock.now() }, o.ports);
        // The provider still says pending at the read, so the withdrawal reaches its locks.
        const results = await behindTheLock<unknown>(o, [activate, () => o.withdraw()]);
        expect(results[0]?.status).toBe('fulfilled');
        expect(results[1]).toMatchObject({
            status: 'rejected',
            reason: { reason: 'AGREEMENT_PAYER_AUTHORIZING' }
        });
        const state = await agreementState(o.f);
        expect([state.agreement, state.version, state.payer.status]).toEqual([
            'ACTIVE',
            'ACTIVE',
            'ACTIVE'
        ]);
        expect(await s40Of(o)).toEqual([]);
        expect(o.cancel).not.toHaveBeenCalled();
        expect((await linkRow(consumed.id)).revokeReason).toBe('ACTIVATED');
    });

    it('a withdrawal that arrives first wins whole: the activation does nothing', async () => {
        const o = await offer();
        const activate = () =>
            activateAgreementPayer({ subscriptionId: o.f.payerId, now: o.f.clock.now() }, o.ports);
        const results = await behindTheLock<unknown>(o, [() => o.withdraw(), activate]);
        expect(results).toMatchObject([{ status: 'fulfilled' }, { status: 'fulfilled' }]);
        expect(results[1]).toMatchObject({ value: { activated: false } });
        expect(await statusesOf(o.f)).toEqual(WITHDRAWN);
    });
});
