/**
 * HOS-3056: referral code minting, link resolution and signup attribution
 * (HOS-3054 spec §7.2, AC-4..AC-7). Persistence is injected; the real
 * `ON CONFLICT` races are covered in `packages/db` integration tests.
 */
import { describe, expect, it, vi } from 'vitest';
import {
    attributeReferral,
    getOrCreateReferralCode,
    isReferralOwnerActive,
    normalizeReferralCode,
    REFERRAL_CODE_MINT_ATTEMPTS,
    type ReferralAttributionDeps,
    resolveReferralCookieDays,
    resolveReferralLink
} from '../../../../src/services/billing/referral/referral-attribution.service.js';
import {
    generateReferralCode,
    REFERRAL_CODE_ALPHABET,
    REFERRAL_CODE_LENGTH
} from '../../../../src/services/billing/referral/referral-code-generator.js';

const REFERRER = '11111111-1111-4111-8111-111111111111';
const REFEREE = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const PAST = new Date('2026-12-01T00:00:00.000Z');
const FUTURE = new Date('2027-01-01T00:00:00.000Z');

type Program = { enabled: boolean; cookieDays: number } | null;

/** Builds injectable deps with sane defaults: program on, code owned by REFERRER. */
function makeDeps(
    overrides: {
        program?: Program;
        codeOwner?: string | null;
        existingCodeForUser?: string | null;
        existingReferral?: boolean;
        insertedReferral?: boolean;
        codes?: string[];
        insertResults?: Array<string | null>;
        racedReads?: Array<string | null>;
        owner?: { deletedAt: Date | null; banned: boolean | null; banExpires: Date | null };
        agreementOnly?: boolean;
    } = {}
) {
    const program: Program =
        overrides.program === undefined ? { enabled: true, cookieDays: 30 } : overrides.program;
    const codes = [...(overrides.codes ?? ['AAAAAAAA'])];
    const insertResults = [...(overrides.insertResults ?? [])];
    const racedReads = [...(overrides.racedReads ?? [])];
    let firstRead = true;

    const findByUserId = vi.fn(async () => {
        if (firstRead) {
            firstRead = false;
            const existing = overrides.existingCodeForUser ?? null;
            return { referralCode: existing ? { code: existing } : null };
        }
        const raced = racedReads.length > 0 ? racedReads.shift() : null;
        return { referralCode: raced ? { code: raced } : null };
    });
    const insertIfAbsent = vi.fn(async ({ code }: { code: string }) => {
        const next = insertResults.length > 0 ? insertResults.shift() : code;
        return { referralCode: next ? { code: next } : null };
    });
    const findByCodeWithOwner = vi.fn(async ({ code }: { code: string }) => {
        const ownerId = overrides.codeOwner === undefined ? REFERRER : overrides.codeOwner;
        if (!ownerId) return { referralCode: null, owner: null };
        return {
            referralCode: { userId: ownerId, code },
            owner: overrides.owner ?? { deletedAt: null, banned: false, banExpires: null }
        };
    });
    const findByRefereeUserId = vi.fn(async () => ({
        referral: overrides.existingReferral ? { id: 'existing' } : null
    }));
    const insertSignedUpIfAbsent = vi.fn(async () => ({
        referral: overrides.insertedReferral === false ? null : { id: 'new-referral' }
    }));
    const getProgram = vi.fn(async () => ({ program }));
    const generateCode = vi.fn(() => ({ code: codes.shift() ?? 'ZZZZZZZZ' }));
    const readOwnerReferralFacts = vi.fn(async () =>
        overrides.agreementOnly
            ? {
                  hasAgreement: true,
                  hasPayingSubscription: false,
                  hasRunningTrial: false,
                  hasCourtesyPausedSubscription: false
              }
            : {
                  hasAgreement: false,
                  hasPayingSubscription: true,
                  hasRunningTrial: false,
                  hasCourtesyPausedSubscription: false
              }
    );

    const deps = {
        referralCodeModel: { findByUserId, insertIfAbsent, findByCodeWithOwner },
        referralModel: { findByRefereeUserId, insertSignedUpIfAbsent },
        referralProgramModel: { getProgram },
        generateCode,
        now: () => NOW,
        readOwnerReferralFacts
    } as unknown as ReferralAttributionDeps;

    return {
        deps,
        findByUserId,
        insertIfAbsent,
        findByCode: findByCodeWithOwner,
        findByRefereeUserId,
        insertSignedUpIfAbsent,
        getProgram,
        generateCode,
        readOwnerReferralFacts
    };
}

describe('generateReferralCode', () => {
    it('draws 8 symbols from the unambiguous alphabet only', () => {
        for (let i = 0; i < 200; i++) {
            const { code } = generateReferralCode();
            expect(code).toHaveLength(REFERRAL_CODE_LENGTH);
            expect(code).toMatch(/^[A-Z2-9]+$/);
            expect(code).not.toMatch(/[01OIL]/);
            for (const ch of code) expect(REFERRAL_CODE_ALPHABET).toContain(ch);
        }
    });

    it('validates against the stored code schema', () => {
        const { code } = generateReferralCode();
        expect(normalizeReferralCode({ code })).toEqual({ code });
    });
});

describe('normalizeReferralCode', () => {
    it('trims and uppercases', () => {
        expect(normalizeReferralCode({ code: '  ab3k9x2q ' })).toEqual({ code: 'AB3K9X2Q' });
    });

    it.each([[''], ['AB-12'], ['A'.repeat(17)], [42], [undefined]])('rejects %s', (code) => {
        expect(normalizeReferralCode({ code })).toEqual({ code: null });
    });
});

describe('getOrCreateReferralCode', () => {
    it('returns the existing code without drawing a new one', async () => {
        const t = makeDeps({ existingCodeForUser: 'EXIST234' });

        const result = await getOrCreateReferralCode({ userId: REFERRER, deps: t.deps });

        expect(result).toEqual({ code: 'EXIST234' });
        expect(t.generateCode).not.toHaveBeenCalled();
        expect(t.insertIfAbsent).not.toHaveBeenCalled();
    });

    it('mints and stores a code on first use', async () => {
        const t = makeDeps({ codes: ['NEWCODE2'] });

        const result = await getOrCreateReferralCode({ userId: REFERRER, deps: t.deps });

        expect(result).toEqual({ code: 'NEWCODE2' });
        expect(t.insertIfAbsent).toHaveBeenCalledWith({ userId: REFERRER, code: 'NEWCODE2' });
    });

    it('retries with a fresh code when the drawn one belongs to someone else', async () => {
        const t = makeDeps({
            codes: ['TAKEN234', 'FREE2345'],
            insertResults: [null, 'FREE2345'],
            racedReads: [null]
        });

        const result = await getOrCreateReferralCode({ userId: REFERRER, deps: t.deps });

        expect(result).toEqual({ code: 'FREE2345' });
        expect(t.generateCode).toHaveBeenCalledTimes(2);
    });

    it('returns the concurrent winner when the user got a code meanwhile', async () => {
        const t = makeDeps({
            codes: ['MINE2345'],
            insertResults: [null],
            racedReads: ['WINR2345']
        });

        const result = await getOrCreateReferralCode({ userId: REFERRER, deps: t.deps });

        expect(result).toEqual({ code: 'WINR2345' });
        expect(t.generateCode).toHaveBeenCalledTimes(1);
    });

    it('gives up after the bounded number of collisions', async () => {
        const t = makeDeps({
            insertResults: Array(REFERRAL_CODE_MINT_ATTEMPTS).fill(null),
            racedReads: Array(REFERRAL_CODE_MINT_ATTEMPTS).fill(null)
        });

        await expect(getOrCreateReferralCode({ userId: REFERRER, deps: t.deps })).rejects.toThrow(
            /after 5 attempts/
        );
        expect(t.generateCode).toHaveBeenCalledTimes(REFERRAL_CODE_MINT_ATTEMPTS);
    });

    it('rejects a malformed user id before touching the database', async () => {
        const t = makeDeps();

        await expect(getOrCreateReferralCode({ userId: 'nope', deps: t.deps })).rejects.toThrow(
            /Invalid user id/
        );
        expect(t.findByUserId).not.toHaveBeenCalled();
    });
});

describe('resolveReferralCookieDays', () => {
    it('reads the lifetime from the program row', async () => {
        const t = makeDeps({ program: { enabled: true, cookieDays: 45 } });
        expect(await resolveReferralCookieDays({ deps: t.deps })).toEqual({ cookieDays: 45 });
    });

    it.each([
        ['disabled', { enabled: false, cookieDays: 30 }],
        ['missing', null]
    ])('answers null when the program is %s', async (_label, program) => {
        const t = makeDeps({ program: program as Program });
        expect(await resolveReferralCookieDays({ deps: t.deps })).toEqual({ cookieDays: null });
    });
});

describe('resolveReferralLink', () => {
    it('is VALID with the normalised code and the DB lifetime', async () => {
        const t = makeDeps({ program: { enabled: true, cookieDays: 12 } });

        const result = await resolveReferralLink({ code: 'ab3k9x2q', deps: t.deps });

        expect(result).toEqual({ status: 'VALID', code: 'AB3K9X2Q', cookieDays: 12 });
        expect(t.findByCode).toHaveBeenCalledWith({ code: 'AB3K9X2Q' });
    });

    it('is INVALID for an unknown code', async () => {
        const t = makeDeps({ codeOwner: null });
        expect(await resolveReferralLink({ code: 'AB3K9X2Q', deps: t.deps })).toEqual({
            status: 'INVALID'
        });
    });

    it('is INVALID for a malformed code without querying', async () => {
        const t = makeDeps();
        expect(await resolveReferralLink({ code: '../etc', deps: t.deps })).toEqual({
            status: 'INVALID'
        });
        expect(t.getProgram).not.toHaveBeenCalled();
        expect(t.findByCode).not.toHaveBeenCalled();
    });

    it('is INVALID when the program is disabled', async () => {
        const t = makeDeps({ program: { enabled: false, cookieDays: 30 } });
        expect(await resolveReferralLink({ code: 'AB3K9X2Q', deps: t.deps })).toEqual({
            status: 'INVALID'
        });
        expect(t.findByCode).not.toHaveBeenCalled();
    });
});

describe('attributeReferral', () => {
    it('ATTRIBUTED: writes one SIGNED_UP referral with the normalised code', async () => {
        const t = makeDeps();

        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: ' ab3k9x2q',
            deps: t.deps
        });

        expect(result).toEqual({ outcome: 'ATTRIBUTED', referralId: 'new-referral' });
        expect(t.insertSignedUpIfAbsent).toHaveBeenCalledWith({
            referrerUserId: REFERRER,
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q'
        });
    });

    it('UNKNOWN_CODE: nobody owns the code', async () => {
        const t = makeDeps({ codeOwner: null });
        const result = await attributeReferral({ refereeUserId: REFEREE, code: 'X', deps: t.deps });
        expect(result).toEqual({ outcome: 'UNKNOWN_CODE' });
        expect(t.insertSignedUpIfAbsent).not.toHaveBeenCalled();
    });

    it('UNKNOWN_CODE: a malformed cookie value', async () => {
        const t = makeDeps();
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'bad code!',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'UNKNOWN_CODE' });
        expect(t.findByCode).not.toHaveBeenCalled();
    });

    it('SELF: the code belongs to the referee', async () => {
        const t = makeDeps({ codeOwner: REFEREE });
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'SELF' });
        expect(t.insertSignedUpIfAbsent).not.toHaveBeenCalled();
    });

    it('ALREADY_ATTRIBUTED: the referee already has a referral', async () => {
        const t = makeDeps({ existingReferral: true });
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'ALREADY_ATTRIBUTED' });
        expect(t.insertSignedUpIfAbsent).not.toHaveBeenCalled();
    });

    it('ALREADY_ATTRIBUTED: a concurrent signup won the unique race', async () => {
        const t = makeDeps({ insertedReferral: false });
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'ALREADY_ATTRIBUTED' });
    });

    it.each([
        ['disabled', { enabled: false, cookieDays: 30 }],
        ['missing', null]
    ])('DISABLED: the program is %s', async (_label, program) => {
        const t = makeDeps({ program: program as Program });
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'DISABLED' });
        expect(t.findByCode).not.toHaveBeenCalled();
        expect(t.insertSignedUpIfAbsent).not.toHaveBeenCalled();
    });

    it('rejects a malformed referee id', async () => {
        const t = makeDeps();
        await expect(
            attributeReferral({ refereeUserId: 'nope', code: 'AB3K9X2Q', deps: t.deps })
        ).rejects.toThrow(/Invalid referee user id/);
    });
});

describe('referrer eligibility at attribution time', () => {
    const inactiveOwners = [
        ['soft-deleted', { deletedAt: PAST, banned: false, banExpires: null }],
        ['banned for good', { deletedAt: null, banned: true, banExpires: null }],
        ['banned until later', { deletedAt: null, banned: true, banExpires: FUTURE }]
    ] as const;

    it.each(inactiveOwners)('a %s owner makes the link INVALID (no cookie)', async (_l, owner) => {
        const t = makeDeps({ owner: { ...owner } });
        expect(await resolveReferralLink({ code: 'AB3K9X2Q', deps: t.deps })).toEqual({
            status: 'INVALID'
        });
    });

    it.each(
        inactiveOwners
    )('a %s owner answers UNKNOWN_CODE and records nothing', async (_l, owner) => {
        const t = makeDeps({ owner: { ...owner } });
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'UNKNOWN_CODE' });
        expect(t.insertSignedUpIfAbsent).not.toHaveBeenCalled();
    });

    it('an expired ban no longer blocks the owner', async () => {
        const t = makeDeps({ owner: { deletedAt: null, banned: true, banExpires: PAST } });
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result.outcome).toBe('ATTRIBUTED');
    });

    it('isReferralOwnerActive treats a null banned flag as not banned', () => {
        expect(
            isReferralOwnerActive({
                owner: { deletedAt: null, banned: null, banExpires: null },
                now: NOW
            })
        ).toBe(true);
    });
});

describe('agreement-only referrer at attribution time (HOS-3434, AC-13.10)', () => {
    it('an agreement-only owner makes the link INVALID (no cookie)', async () => {
        const t = makeDeps({ agreementOnly: true });
        expect(await resolveReferralLink({ code: 'AB3K9X2Q', deps: t.deps })).toEqual({
            status: 'INVALID'
        });
        expect(t.readOwnerReferralFacts).toHaveBeenCalledWith({ userId: REFERRER, now: NOW });
    });

    it('an agreement-only owner answers UNKNOWN_CODE and records nothing', async () => {
        const t = makeDeps({ agreementOnly: true });
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'UNKNOWN_CODE' });
        expect(t.insertSignedUpIfAbsent).not.toHaveBeenCalled();
    });

    it('an owner with an agreement AND another paying subscription still attributes', async () => {
        const t = makeDeps();
        const result = await attributeReferral({
            refereeUserId: REFEREE,
            code: 'AB3K9X2Q',
            deps: t.deps
        });
        expect(result).toEqual({ outcome: 'ATTRIBUTED', referralId: 'new-referral' });
    });
});
