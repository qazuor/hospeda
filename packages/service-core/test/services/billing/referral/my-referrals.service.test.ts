/**
 * HOS-3058: the referrer's own view (HOS-3054 spec §7.5, AC-18, AC-19).
 * Persistence is injected; the eligibility SQL is covered by the db
 * integration test of `ReferralEligibilityReader`.
 */
import { MyReferralsResponseSchema } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    MASKED_FIRST_NAME_MAX_LENGTH,
    maskFirstName
} from '../../../../src/services/billing/referral/mask-first-name.js';
import {
    buildReferralLink,
    getMyReferrals,
    type MyReferralsDeps,
    summarizeReferralRewards
} from '../../../../src/services/billing/referral/my-referrals.service.js';

const USER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const SITE = 'https://hospeda.com.ar';
const DAY_MS = 86_400_000;

type Program = { enabled: boolean; rewardMonths: number; annualCapMonths: number } | null;

interface Row {
    id: string;
    status: string;
    createdAt: Date;
    qualifiedAt: Date | null;
    firstChargeAt: Date | null;
    rewardedAt: Date | null;
    refereeFirstName: string | null;
    rewardKind: string | null;
    rewardStatus: string | null;
    rewardMonths: number | null;
    rewardCreatedAt: Date | null;
    rewardAppliedAt: Date | null;
}

function makeDeps(
    overrides: {
        program?: Program;
        paying?: boolean;
        trial?: boolean;
        courtesyPaused?: boolean;
        agreement?: boolean;
        rows?: Row[];
        seenAt?: Date | null;
    } = {}
) {
    const program: Program =
        overrides.program === undefined
            ? { enabled: true, rewardMonths: 1, annualCapMonths: 6 }
            : overrides.program;
    const getOrCreateCode = vi.fn(async () => ({ code: 'AB3K9X2Q' }));
    const listForReferrer = vi.fn(async () => ({ rows: overrides.rows ?? [] }));
    const readFacts = vi.fn(async () => ({
        hasPayingSubscription: overrides.paying ?? false,
        hasRunningTrial: overrides.trial ?? false,
        hasAgreement: overrides.agreement ?? false
    }));
    const readCourtesyPauseFact = vi.fn(async () => ({
        hasCourtesyPausedSubscription: overrides.courtesyPaused ?? false
    }));
    const readSeenAt = vi.fn(async () => ({ seenAt: overrides.seenAt ?? null }));
    const writeSeenAt = vi.fn();
    const deps = {
        referralProgramModel: { getProgram: vi.fn(async () => ({ program })) },
        referralModel: { listForReferrer },
        eligibilityReader: { readFacts, readCourtesyPauseFact },
        getOrCreateCode,
        seenStore: { readSeenAt, writeSeenAt }
    } as unknown as MyReferralsDeps;
    return {
        deps,
        getOrCreateCode,
        listForReferrer,
        readFacts,
        readCourtesyPauseFact,
        readSeenAt,
        writeSeenAt
    };
}

function row(overrides: Partial<Row> = {}): Row {
    return {
        id: '33333333-3333-4333-8333-333333333333',
        status: 'SIGNED_UP',
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        qualifiedAt: null,
        firstChargeAt: null,
        rewardedAt: null,
        refereeFirstName: 'Lucía',
        rewardKind: null,
        rewardStatus: null,
        rewardMonths: null,
        rewardCreatedAt: null,
        rewardAppliedAt: null,
        ...overrides
    };
}

describe('getMyReferrals — eligibility (D2, AC-19)', () => {
    it.each([
        { paying: true, trial: false, label: 'a paying subscription' },
        { paying: false, trial: true, label: 'a running trial' },
        { paying: true, trial: true, label: 'both' }
    ])('is eligible with $label', async ({ paying, trial }) => {
        // Arrange
        const { deps, getOrCreateCode, readFacts } = makeDeps({ paying, trial });

        // Act
        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // Assert
        expect(result.eligible).toBe(true);
        expect(getOrCreateCode).toHaveBeenCalledWith({ userId: USER });
        expect(readFacts).toHaveBeenCalledWith({ userId: USER, now: NOW });
    });

    it('is not eligible with neither a paying title nor a running trial, and mints no code', async () => {
        const { deps, getOrCreateCode, listForReferrer } = makeDeps();

        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // `enabled: true`: the program is on, this user just is not a payer (HOS-3101).
        expect(result).toEqual({ eligible: false, enabled: true });
        expect(getOrCreateCode).not.toHaveBeenCalled();
        expect(listForReferrer).not.toHaveBeenCalled();
    });

    it('is eligible while the PRINCIPAL is PAUSED by an open courtesy (the reward month)', async () => {
        // Arrange: the referral reward paused the referrer's subscription, so the
        // shared D2 facts see neither a paying title nor a trial.
        const { deps, getOrCreateCode, readCourtesyPauseFact } = makeDeps({
            courtesyPaused: true
        });

        // Act
        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // Assert
        expect(result.eligible).toBe(true);
        expect(readCourtesyPauseFact).toHaveBeenCalledWith({ userId: USER });
        expect(getOrCreateCode).toHaveBeenCalledWith({ userId: USER });
    });

    it('stays not eligible without a courtesy pause (a customer pause reads as false)', async () => {
        // Arrange: the reader answers false for a CUSTOMER_REQUEST pause.
        const { deps, getOrCreateCode, readCourtesyPauseFact } = makeDeps({
            courtesyPaused: false
        });

        // Act
        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // Assert
        expect(result).toEqual({ eligible: false, enabled: true });
        expect(readCourtesyPauseFact).toHaveBeenCalledWith({ userId: USER });
        expect(getOrCreateCode).not.toHaveBeenCalled();
    });

    it('does not read the courtesy pause when the D2 facts already make the user eligible', async () => {
        const { deps, readCourtesyPauseFact } = makeDeps({ paying: true });

        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        expect(result.eligible).toBe(true);
        expect(readCourtesyPauseFact).not.toHaveBeenCalled();
    });

    it.each([
        { program: null, label: 'missing' },
        { program: { enabled: false, rewardMonths: 1, annualCapMonths: 6 }, label: 'disabled' }
    ])('is not eligible when the program is $label, even for a payer', async ({ program }) => {
        const { deps, getOrCreateCode, readFacts } = makeDeps({ program, paying: true });

        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // `enabled: false` is what tells a client to show nothing at all (HOS-3101).
        expect(result).toEqual({ eligible: false, enabled: false });
        expect(readFacts).not.toHaveBeenCalled();
        expect(getOrCreateCode).not.toHaveBeenCalled();
    });

    it('rejects a malformed user id before any read', async () => {
        const { deps, readFacts } = makeDeps({ paying: true });

        await expect(
            getMyReferrals({ userId: 'nope', siteUrl: SITE, now: NOW, deps })
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        expect(readFacts).not.toHaveBeenCalled();
    });
});

describe('getMyReferrals — payload (AC-18)', () => {
    it('returns the code, the /r/ link, the program values and each referral masked', async () => {
        const qualifiedAt = new Date('2026-12-10T00:00:00.000Z');
        const { deps } = makeDeps({
            paying: true,
            program: { enabled: true, rewardMonths: 2, annualCapMonths: 8 },
            // Between the second referral's signup (12-01) and the first one's qualification (12-10).
            seenAt: new Date('2026-12-05T00:00:00.000Z'),
            rows: [
                row({
                    status: 'REWARDED',
                    qualifiedAt,
                    refereeFirstName: 'María José',
                    rewardKind: 'COURTESY_MONTH',
                    rewardStatus: 'APPLIED',
                    rewardMonths: 2,
                    rewardCreatedAt: new Date('2026-12-11T00:00:00.000Z')
                }),
                row({ id: '44444444-4444-4444-8444-444444444444', refereeFirstName: null })
            ]
        });

        const result = await getMyReferrals({ userId: USER, siteUrl: `${SITE}/`, now: NOW, deps });

        expect(result).toEqual({
            eligible: true,
            enabled: true,
            code: 'AB3K9X2Q',
            link: 'https://hospeda.com.ar/r/AB3K9X2Q/',
            program: { rewardMonths: 2, annualCapMonths: 8 },
            readAt: NOW.toISOString(),
            referrals: [
                {
                    id: '33333333-3333-4333-8333-333333333333',
                    status: 'REWARDED',
                    createdAt: '2026-12-01T10:00:00.000Z',
                    qualifiedAt: '2026-12-10T00:00:00.000Z',
                    rewardKind: 'COURTESY_MONTH',
                    rewardStatus: 'APPLIED',
                    refereeDisplayName: 'María',
                    isNew: true
                },
                {
                    id: '44444444-4444-4444-8444-444444444444',
                    status: 'SIGNED_UP',
                    createdAt: '2026-12-01T10:00:00.000Z',
                    qualifiedAt: null,
                    rewardKind: null,
                    rewardStatus: null,
                    refereeDisplayName: null,
                    isNew: false
                }
            ],
            summary: { monthsApplied: 2, monthsBanked: 0, capRemainingMonths: 6 }
        });
    });

    it('flags every referral as new before the first visit, and only reads the marker (HOS-3144)', async () => {
        // Arrange
        const { deps, readSeenAt, writeSeenAt } = makeDeps({
            paying: true,
            seenAt: null,
            rows: [row(), row({ id: '44444444-4444-4444-8444-444444444444', status: 'VOIDED' })]
        });

        // Act
        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // Assert
        expect(result.eligible && result.referrals.map((item) => item.isNew)).toEqual([
            true,
            false
        ]);
        expect(readSeenAt).toHaveBeenCalledWith({ userId: USER });
        expect(writeSeenAt).not.toHaveBeenCalled();
    });

    it('never puts an email-looking first name in the payload', async () => {
        const { deps } = makeDeps({
            trial: true,
            rows: [row({ refereeFirstName: 'ana@example.com' })]
        });

        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        expect(JSON.stringify(result)).not.toContain('@');
    });
});

describe('getMyReferrals — agreement customers (HOS-3437, AC-13.9, AC-13.12)', () => {
    const history = {
        program: { enabled: true, rewardMonths: 2, annualCapMonths: 8 },
        seenAt: new Date('2026-12-05T00:00:00.000Z'),
        rows: [
            row({
                status: 'REWARDED',
                qualifiedAt: new Date('2026-12-10T00:00:00.000Z'),
                rewardKind: 'BANKED_MONTH',
                rewardStatus: 'PENDING_APPLICATION',
                rewardMonths: 2,
                rewardCreatedAt: new Date('2026-12-11T00:00:00.000Z')
            })
        ]
    };

    it('answers only the history, and mints no code, when the agreement is the only title', async () => {
        // Arrange
        const { deps, getOrCreateCode, listForReferrer } = makeDeps({
            ...history,
            agreement: true
        });

        // Act
        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // Assert: the whole answer, so a leaked `code` or `link` fails here.
        expect(result).toEqual({
            eligible: false,
            enabled: true,
            reason: 'AGREEMENT_ONLY',
            program: { rewardMonths: 2, annualCapMonths: 8 },
            readAt: NOW.toISOString(),
            referrals: [
                {
                    id: '33333333-3333-4333-8333-333333333333',
                    status: 'REWARDED',
                    createdAt: '2026-12-01T10:00:00.000Z',
                    qualifiedAt: '2026-12-10T00:00:00.000Z',
                    rewardKind: 'BANKED_MONTH',
                    rewardStatus: 'PENDING_APPLICATION',
                    refereeDisplayName: 'Lucía',
                    isNew: true
                }
            ],
            summary: { monthsApplied: 0, monthsBanked: 2, capRemainingMonths: 6 }
        });
        expect(MyReferralsResponseSchema.safeParse(result).success).toBe(true);
        expect(getOrCreateCode).not.toHaveBeenCalled();
        expect(listForReferrer).toHaveBeenCalledWith({ referrerUserId: USER });
    });

    it.each([
        { label: 'an ordinary paying subscription', title: { paying: true } },
        { label: 'a running trial', title: { trial: true } },
        { label: 'a subscription paused by a courtesy', title: { courtesyPaused: true } }
    ])('answers exactly the ordinary view with $label, agreement or not', async ({ title }) => {
        // Arrange
        const ordinary = makeDeps({ ...history, ...title });
        const withAgreement = makeDeps({ ...history, ...title, agreement: true });
        const read = (deps: MyReferralsDeps) =>
            getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        // Act
        const before = await read(ordinary.deps);
        const after = await read(withAgreement.deps);

        // Assert
        expect(after).toEqual(before);
        expect(after).toMatchObject({
            eligible: true,
            code: 'AB3K9X2Q',
            link: 'https://hospeda.com.ar/r/AB3K9X2Q/'
        });
        expect(after).not.toHaveProperty('reason');
        expect(withAgreement.getOrCreateCode).toHaveBeenCalledWith({ userId: USER });
    });

    it('answers a disabled program the same way for an agreement customer', async () => {
        const { deps, listForReferrer } = makeDeps({
            ...history,
            agreement: true,
            program: { enabled: false, rewardMonths: 1, annualCapMonths: 6 }
        });

        const result = await getMyReferrals({ userId: USER, siteUrl: SITE, now: NOW, deps });

        expect(result).toEqual({ eligible: false, enabled: false });
        expect(listForReferrer).not.toHaveBeenCalled();
    });
});

describe('summarizeReferralRewards — cap math', () => {
    const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY_MS);

    it('sums applied and banked months, and subtracts in-window rewards from the cap', () => {
        const summary = summarizeReferralRewards({
            annualCapMonths: 6,
            now: NOW,
            rewards: [
                { status: 'APPLIED', months: 1, createdAt: at(10) },
                { status: 'APPLIED', months: 1, createdAt: at(100) },
                { status: 'PENDING_APPLICATION', months: 1, createdAt: at(5) }
            ]
        });

        expect(summary).toEqual({ monthsApplied: 2, monthsBanked: 1, capRemainingMonths: 3 });
    });

    it('does not count VOIDED or OVER_CAP rewards toward the cap', () => {
        const summary = summarizeReferralRewards({
            annualCapMonths: 6,
            now: NOW,
            rewards: [
                { status: 'VOIDED', months: 1, createdAt: at(1) },
                { status: 'OVER_CAP', months: 1, createdAt: at(1) },
                { status: 'APPLIED', months: 1, createdAt: at(1) }
            ]
        });

        expect(summary).toEqual({ monthsApplied: 1, monthsBanked: 0, capRemainingMonths: 5 });
    });

    it('drops rewards older than 365 days from the window, but still counts them as applied', () => {
        const summary = summarizeReferralRewards({
            annualCapMonths: 6,
            now: NOW,
            rewards: [
                { status: 'APPLIED', months: 1, createdAt: at(365) },
                { status: 'APPLIED', months: 1, createdAt: at(364) }
            ]
        });

        expect(summary).toEqual({ monthsApplied: 2, monthsBanked: 0, capRemainingMonths: 5 });
    });

    it('never goes below zero', () => {
        const summary = summarizeReferralRewards({
            annualCapMonths: 2,
            now: NOW,
            rewards: [
                { status: 'APPLIED', months: 2, createdAt: at(1) },
                { status: 'PENDING_APPLICATION', months: 2, createdAt: at(1) }
            ]
        });

        expect(summary.capRemainingMonths).toBe(0);
    });
});

describe('maskFirstName', () => {
    it.each([
        ['Lucía', 'Lucía'],
        ['  Lucía  ', 'Lucía'],
        ['María José', 'María'],
        ['Juan Pérez', 'Juan'],
        ['Ana\tMaría', 'Ana'],
        ['ana@example.com', null],
        ['', null],
        ['   ', null],
        [null, null],
        [undefined, null]
    ])('masks %j as %j', (firstName, expected) => {
        expect(maskFirstName({ firstName })).toEqual({ displayName: expected });
    });

    it('treats a value made only of zero-width characters as empty', () => {
        expect(maskFirstName({ firstName: '\u200B\u200C\u200D\uFEFF' })).toEqual({
            displayName: null
        });
    });

    it('strips invisible characters inside the name and splits on unicode spaces', () => {
        expect(maskFirstName({ firstName: 'Lu\u200Bcía\u00A0Gómez' })).toEqual({
            displayName: 'Lucía'
        });
    });

    it('cuts a long token at the maximum length', () => {
        const long = 'A'.repeat(MASKED_FIRST_NAME_MAX_LENGTH + 20);
        const { displayName } = maskFirstName({ firstName: long });
        expect(displayName).toBe('A'.repeat(MASKED_FIRST_NAME_MAX_LENGTH));
    });

    it('returns null when ANY word holds an @, not only the first', () => {
        expect(maskFirstName({ firstName: 'foo.bar baz@x.com' })).toEqual({ displayName: null });
    });

    it('keeps accents, and composes a decomposed accent', () => {
        expect(maskFirstName({ firstName: 'Ñandú Pérez' })).toEqual({ displayName: 'Ñandú' });
        expect(maskFirstName({ firstName: 'Luci\u0301a' })).toEqual({ displayName: 'Lucía' });
    });
});

describe('buildReferralLink', () => {
    it('joins the origin and the code with a single slash and a trailing slash', () => {
        expect(buildReferralLink({ siteUrl: 'https://x.test//', code: 'ABC' })).toEqual({
            link: 'https://x.test/r/ABC/'
        });
    });
});
