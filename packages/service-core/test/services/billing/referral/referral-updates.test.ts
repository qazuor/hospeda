/**
 * HOS-3144: in-app referral updates for the referrer. Persistence is injected;
 * the marker's SQL is covered by the db integration test of `ReferralSeenStore`.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    countReferralUpdates,
    isReferralUpdatedSince,
    markReferralsSeen,
    type ReferralChangeFacts,
    type ReferralUpdatesDeps,
    referralLastChangeAt
} from '../../../../src/services/billing/referral/referral-updates.js';
import { ServiceError } from '../../../../src/types';

const USER = '11111111-1111-4111-8111-111111111111';
const SEEN = new Date('2026-12-10T00:00:00.000Z');
const BEFORE = new Date('2026-12-05T00:00:00.000Z');
const AFTER = new Date('2026-12-12T00:00:00.000Z');
const LATER = new Date('2026-12-14T00:00:00.000Z');

function facts(overrides: Partial<ReferralChangeFacts> = {}): ReferralChangeFacts {
    return {
        status: 'SIGNED_UP',
        createdAt: BEFORE,
        firstChargeAt: null,
        qualifiedAt: null,
        rewardedAt: null,
        rewardStatus: null,
        rewardCreatedAt: null,
        rewardAppliedAt: null,
        ...overrides
    };
}

const NOW = new Date('2026-12-18T12:00:00.000Z');

type Access = 'ELIGIBLE' | 'DISABLED' | 'INELIGIBLE' | 'COURTESY_PAUSED' | 'AGREEMENT_ONLY';

function makeDeps(input: {
    rows?: ReferralChangeFacts[];
    seenAt?: Date | null;
    updated?: boolean;
    storedAfterWrite?: Date | null;
    access?: Access;
}) {
    const access = input.access ?? 'ELIGIBLE';
    const listForReferrer = vi.fn(async () => ({ rows: input.rows ?? [] }));
    const readSeenAt = vi.fn(async () => ({ seenAt: input.seenAt ?? null }));
    const writeSeenAt = vi.fn(async ({ seenAt }: { seenAt: Date }) => ({
        updated: input.updated ?? true,
        seenAt: input.updated === false ? null : (input.storedAfterWrite ?? seenAt)
    }));
    const getProgram = vi.fn(async () => ({
        program: { enabled: access !== 'DISABLED', rewardMonths: 1, annualCapMonths: 6 }
    }));
    const readFacts = vi.fn(async () => ({
        hasPayingSubscription: access === 'ELIGIBLE',
        hasRunningTrial: false,
        hasAgreement: access === 'AGREEMENT_ONLY'
    }));
    const readCourtesyPauseFact = vi.fn(async () => ({
        hasCourtesyPausedSubscription: access === 'COURTESY_PAUSED'
    }));
    const deps = {
        referralModel: { listForReferrer },
        seenStore: { readSeenAt, writeSeenAt },
        referralProgramModel: { getProgram },
        eligibilityReader: { readFacts, readCourtesyPauseFact }
    } as unknown as ReferralUpdatesDeps;
    return { deps, listForReferrer, readSeenAt, writeSeenAt, readFacts };
}

describe('referralLastChangeAt', () => {
    it('is the signup instant for a fresh SIGNED_UP referral', () => {
        expect(referralLastChangeAt({ referral: facts() }).lastChangeAt).toBe(BEFORE);
    });

    it('takes the latest state timestamp, whatever its column', () => {
        // Arrange
        const referral = facts({
            status: 'REWARDED',
            firstChargeAt: SEEN,
            qualifiedAt: AFTER,
            rewardedAt: AFTER,
            rewardStatus: 'APPLIED',
            rewardCreatedAt: AFTER,
            rewardAppliedAt: LATER
        });

        // Act
        const { lastChangeAt } = referralLastChangeAt({ referral });

        // Assert
        expect(lastChangeAt).toBe(LATER);
    });

    it('counts a banked reward (PENDING_APPLICATION) by its creation', () => {
        const referral = facts({
            status: 'REWARDED',
            rewardedAt: SEEN,
            rewardStatus: 'PENDING_APPLICATION',
            rewardCreatedAt: LATER
        });

        expect(referralLastChangeAt({ referral }).lastChangeAt).toBe(LATER);
    });

    it.each(['OVER_CAP', 'VOIDED'])('ignores the timestamps of a %s reward', (rewardStatus) => {
        const referral = facts({
            status: 'REWARDED',
            rewardedAt: SEEN,
            rewardStatus,
            rewardCreatedAt: LATER,
            rewardAppliedAt: LATER
        });

        expect(referralLastChangeAt({ referral }).lastChangeAt).toBe(SEEN);
    });

    it('has no change for a VOIDED referral', () => {
        const referral = facts({ status: 'VOIDED', createdAt: LATER });

        expect(referralLastChangeAt({ referral }).lastChangeAt).toBeNull();
    });
});

describe('isReferralUpdatedSince', () => {
    it('flags every live referral when the page was never opened (no marker)', () => {
        expect(isReferralUpdatedSince({ referral: facts(), seenAt: null }).isNew).toBe(true);
    });

    it('does not flag a referral whose last change is before the marker', () => {
        expect(
            isReferralUpdatedSince({ referral: facts({ firstChargeAt: BEFORE }), seenAt: SEEN })
                .isNew
        ).toBe(false);
    });

    it('does not flag a change exactly at the marker', () => {
        expect(
            isReferralUpdatedSince({ referral: facts({ createdAt: SEEN }), seenAt: SEEN }).isNew
        ).toBe(false);
    });

    it('flags an old referral that moved after the marker (first payment)', () => {
        const referral = facts({ status: 'QUALIFYING', firstChargeAt: AFTER });

        expect(isReferralUpdatedSince({ referral, seenAt: SEEN }).isNew).toBe(true);
    });

    it('never flags a VOIDED referral, even without a marker', () => {
        expect(
            isReferralUpdatedSince({ referral: facts({ status: 'VOIDED' }), seenAt: null }).isNew
        ).toBe(false);
    });
});

describe('countReferralUpdates', () => {
    it.each([
        ['the program is disabled', 'DISABLED'],
        ['the user may not refer (e.g. cancelled their plan)', 'INELIGIBLE']
    ] as const)('answers 0 when %s, so an item the page cannot clear never appears', async (_label, access) => {
        // Arrange: referrals that changed after the marker exist.
        const { deps, listForReferrer } = makeDeps({
            access,
            rows: [facts({ createdAt: AFTER })],
            seenAt: SEEN
        });

        // Act
        const result = await countReferralUpdates({ userId: USER, now: NOW, deps });

        // Assert
        expect(result).toEqual({ count: 0 });
        expect(listForReferrer).not.toHaveBeenCalled();
    });

    it('counts for a referrer paused by the reward courtesy, like the page shows them', async () => {
        const { deps, readFacts } = makeDeps({
            access: 'COURTESY_PAUSED',
            rows: [facts({ createdAt: AFTER })],
            seenAt: SEEN
        });

        const result = await countReferralUpdates({ userId: USER, now: NOW, deps });

        expect(result).toEqual({ count: 1 });
        expect(readFacts).toHaveBeenCalledWith({ userId: USER, now: NOW });
    });

    it('counts for a customer whose only title is an agreement: the page shows them the list (HOS-3437)', async () => {
        const { deps } = makeDeps({
            access: 'AGREEMENT_ONLY',
            rows: [facts({ createdAt: AFTER }), facts({ createdAt: BEFORE })],
            seenAt: SEEN
        });

        const result = await countReferralUpdates({ userId: USER, now: NOW, deps });

        expect(result).toEqual({ count: 1 });
    });

    it('answers 0 for a user who referred nobody, without reading the marker', async () => {
        // Arrange
        const { deps, listForReferrer, readSeenAt } = makeDeps({});

        // Act
        const result = await countReferralUpdates({ userId: USER, now: NOW, deps });

        // Assert
        expect(result).toEqual({ count: 0 });
        expect(listForReferrer).toHaveBeenCalledWith({ referrerUserId: USER });
        expect(readSeenAt).not.toHaveBeenCalled();
    });

    it('counts every live referral on a first visit (no marker yet)', async () => {
        const { deps, readSeenAt } = makeDeps({
            rows: [
                facts(),
                facts({ status: 'QUALIFYING', firstChargeAt: AFTER }),
                facts({ status: 'VOIDED' })
            ],
            seenAt: null
        });

        const result = await countReferralUpdates({ userId: USER, now: NOW, deps });

        expect(result).toEqual({ count: 2 });
        expect(readSeenAt).toHaveBeenCalledWith({ userId: USER });
    });

    it('counts only the referrals that changed after the marker', async () => {
        const { deps } = makeDeps({
            rows: [
                facts({ createdAt: BEFORE }),
                facts({ createdAt: AFTER }),
                facts({
                    status: 'REWARDED',
                    createdAt: BEFORE,
                    rewardedAt: LATER,
                    rewardStatus: 'APPLIED',
                    rewardCreatedAt: LATER,
                    rewardAppliedAt: LATER
                })
            ],
            seenAt: SEEN
        });

        const result = await countReferralUpdates({ userId: USER, now: NOW, deps });

        expect(result).toEqual({ count: 2 });
    });

    it('answers 0 when every change is before the marker', async () => {
        const { deps } = makeDeps({
            rows: [facts(), facts({ firstChargeAt: BEFORE })],
            seenAt: SEEN
        });

        expect(await countReferralUpdates({ userId: USER, now: NOW, deps })).toEqual({ count: 0 });
    });

    it('rejects a malformed user id without reading anything', async () => {
        const { deps, listForReferrer } = makeDeps({});

        await expect(
            countReferralUpdates({ userId: 'nope', now: NOW, deps })
        ).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR
        });
        expect(listForReferrer).not.toHaveBeenCalled();
    });
});

describe('markReferralsSeen', () => {
    it('stores the readAt of the rendered read, not the POST instant', async () => {
        // Arrange: the GET read at AFTER, the POST arrives at LATER.
        const { deps, writeSeenAt } = makeDeps({});

        // Act
        const result = await markReferralsSeen({ userId: USER, readAt: AFTER, now: LATER, deps });

        // Assert: a change between AFTER and LATER stays unseen.
        expect(writeSeenAt).toHaveBeenCalledWith({ userId: USER, seenAt: AFTER });
        expect(result).toEqual({ seenAt: AFTER });
    });

    it('clamps a readAt in the future to the server clock', async () => {
        const future = new Date(NOW.getTime() + 86_400_000);
        const { deps, writeSeenAt } = makeDeps({});

        await markReferralsSeen({ userId: USER, readAt: future, now: NOW, deps });

        expect(writeSeenAt).toHaveBeenCalledWith({ userId: USER, seenAt: NOW });
    });

    it('returns the marker the store kept when it was already later', async () => {
        const { deps } = makeDeps({ storedAfterWrite: LATER });

        const result = await markReferralsSeen({ userId: USER, readAt: AFTER, now: NOW, deps });

        expect(result).toEqual({ seenAt: LATER });
    });

    it('answers NOT_FOUND when no live user row was written', async () => {
        const { deps } = makeDeps({ updated: false });

        const error = await markReferralsSeen({
            userId: USER,
            readAt: AFTER,
            now: NOW,
            deps
        }).catch((e) => e);

        expect(error).toBeInstanceOf(ServiceError);
        expect(error.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it.each([
        ['a malformed user id', '', AFTER],
        ['an invalid readAt', USER, new Date('nope')]
    ])('rejects %s without writing', async (_label, userId, readAt) => {
        const { deps, writeSeenAt } = makeDeps({});

        await expect(markReferralsSeen({ userId, readAt, now: NOW, deps })).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR
        });
        expect(writeSeenAt).not.toHaveBeenCalled();
    });
});
