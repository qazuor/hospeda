/**
 * @file referral-attribution.service.ts
 *
 * Referral link and signup attribution (HOS-3056, HOS-3054 spec §7.2).
 *
 * - {@link getOrCreateReferralCode} mints a referrer's opaque code lazily.
 * - {@link resolveReferralLink} decides whether a visited `/r/<code>` link
 *   earns the attribution cookie, and for how long.
 * - {@link attributeReferral} records the `SIGNED_UP` referral at signup.
 *
 * Every program value (the cookie lifetime, the switch) is read from the
 * `referral_program` row, never from code (G7, owner decision D4).
 */
import {
    type ReferralCodeModel,
    type ReferralCodeOwnerStatus,
    type ReferralModel,
    type ReferralProgramModel,
    referralCodeModel,
    referralEligibilityReader,
    referralModel,
    referralProgramModel
} from '@repo/db';
import { ReferralCodeValueSchema, ServiceErrorCode } from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import {
    type AgreementOnlyReferrerFacts,
    isAgreementOnlyReferrer
} from './agreement-only-referrer';
import { generateReferralCode } from './referral-code-generator';
import { enqueueReferralProgressMailIsolated } from './referral-progress-mail';

/** How many fresh codes are drawn before {@link getOrCreateReferralCode} gives up. */
export const REFERRAL_CODE_MINT_ATTEMPTS = 5 as const;

/** Persistence and randomness the referral functions use; injectable for tests. */
export interface ReferralAttributionDeps {
    readonly referralCodeModel: Pick<
        ReferralCodeModel,
        'findByUserId' | 'findByCodeWithOwner' | 'insertIfAbsent'
    >;
    readonly referralModel: Pick<ReferralModel, 'findByRefereeUserId' | 'insertSignedUpIfAbsent'>;
    readonly referralProgramModel: Pick<ReferralProgramModel, 'getProgram'>;
    readonly generateCode: () => { readonly code: string };
    /** The current instant, for ban expiry. */
    readonly now: () => Date;
    /**
     * Enqueues the referrer's `SIGNED_UP` progress mail (HOS-3103). Must never
     * throw: the production one runs isolated and only logs a failure. Absent,
     * no mail is sent (unit tests that do not care about it).
     */
    readonly notifySignedUp?: (input: {
        readonly referralId: string;
        readonly referrerUserId: string;
        readonly refereeUserId: string;
    }) => Promise<unknown>;
    /**
     * Reads the agreement-only facts of a code's owner (HOS-3434). Absent, the
     * agreement-only check is skipped (unit tests that do not care about it).
     */
    readonly readOwnerReferralFacts?: (input: {
        readonly userId: string;
        readonly now: Date;
    }) => Promise<AgreementOnlyReferrerFacts>;
}

/**
 * The production wiring: the shared model instances and the CSPRNG generator.
 *
 * Built per call, not at module load: reading the `@repo/db` instances at
 * import time would make every module that merely imports `@repo/service-core`
 * depend on them existing, which breaks consumers whose tests mock `@repo/db`
 * partially.
 */
function defaultDeps(): ReferralAttributionDeps {
    return {
        referralCodeModel,
        referralModel,
        referralProgramModel,
        generateCode: generateReferralCode,
        now: () => new Date(),
        notifySignedUp: (mail) =>
            enqueueReferralProgressMailIsolated({ ...mail, kind: 'SIGNED_UP' }),
        readOwnerReferralFacts: async ({ userId, now }) => {
            const facts = await referralEligibilityReader.readFacts({ userId, now });
            const pause = await referralEligibilityReader.readCourtesyPauseFact({ userId });
            return { ...facts, ...pause };
        }
    };
}

const UserIdSchema = z.string().uuid();

/**
 * Whether a code's owner may still bring referrals: not soft-deleted and not
 * under a live ban (`banned` with no `banExpires`, or one in the future — an
 * expired ban is lifted by Better Auth on the next sign-in). The full D2
 * eligibility (paying or in trial) is checked at reward time (HOS-3060).
 *
 * @param input.owner - The owner's account status
 * @param input.now - The current instant
 * @returns Whether the owner's code may attribute
 */
export function isReferralOwnerActive(input: {
    readonly owner: ReferralCodeOwnerStatus;
    readonly now: Date;
}): boolean {
    if (input.owner.deletedAt) {
        return false;
    }
    if (input.owner.banned) {
        const expires = input.owner.banExpires;
        return expires !== null && expires.getTime() <= input.now.getTime();
    }
    return true;
}

/**
 * Looks up a code and keeps it only when its owner is active. A code of a
 * deleted or banned owner reads like an unknown code.
 */
async function findActiveReferralCode(input: {
    readonly code: string;
    readonly deps: ReferralAttributionDeps;
}): Promise<{ readonly ownerUserId: string | null }> {
    const { referralCode, owner } = await input.deps.referralCodeModel.findByCodeWithOwner({
        code: input.code
    });
    if (!referralCode || !owner || !isReferralOwnerActive({ owner, now: input.deps.now() })) {
        return { ownerUserId: null };
    }
    // HOS-3434: a code whose owner has only an agreement attributes nobody. The
    // full D2 eligibility (paying or in trial) is still checked at reward time.
    const facts = await input.deps.readOwnerReferralFacts?.({
        userId: referralCode.userId,
        now: input.deps.now()
    });
    if (facts && isAgreementOnlyReferrer(facts)) {
        return { ownerUserId: null };
    }
    return { ownerUserId: referralCode.userId };
}

/**
 * Normalises a code typed in a link or read from a cookie: trimmed and
 * uppercased, then checked against `ReferralCodeValueSchema`.
 *
 * @param input.code - The raw value
 * @returns The stored form of the code, or `null` when it can name no code
 */
export function normalizeReferralCode(input: { readonly code: unknown }): {
    readonly code: string | null;
} {
    const parsed = ReferralCodeValueSchema.safeParse(input.code);
    return { code: parsed.success ? parsed.data : null };
}

/**
 * Returns the user's referral code, creating it on first use.
 *
 * Race-safe: the insert is `ON CONFLICT DO NOTHING`. When it writes nothing,
 * the user's row is re-read — a concurrent call that already created it wins
 * and its code is returned. When the user still has no code, the drawn code
 * belonged to someone else, and a fresh one is drawn.
 *
 * Does not look at `referral_program.enabled`: whether a disabled program
 * still shows the code is the caller's decision (HOS-3058).
 *
 * @param input.userId - The referrer
 * @param input.deps - Optional injected dependencies (tests)
 * @returns The user's `code`
 * @throws {ServiceError} `VALIDATION_ERROR` for a malformed user id;
 *   `INTERNAL_ERROR` when every drawn code collided
 */
export async function getOrCreateReferralCode(input: {
    readonly userId: string;
    readonly deps?: ReferralAttributionDeps;
}): Promise<{ readonly code: string }> {
    const deps = input.deps ?? defaultDeps();
    const parsedUserId = UserIdSchema.safeParse(input.userId);
    if (!parsedUserId.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid user id');
    }
    const userId = parsedUserId.data;

    const existing = await deps.referralCodeModel.findByUserId({ userId });
    if (existing.referralCode) {
        return { code: existing.referralCode.code };
    }

    for (let attempt = 0; attempt < REFERRAL_CODE_MINT_ATTEMPTS; attempt++) {
        const { code } = deps.generateCode();
        const inserted = await deps.referralCodeModel.insertIfAbsent({ userId, code });
        if (inserted.referralCode) {
            return { code: inserted.referralCode.code };
        }
        const raced = await deps.referralCodeModel.findByUserId({ userId });
        if (raced.referralCode) {
            return { code: raced.referralCode.code };
        }
    }

    throw new ServiceError(
        ServiceErrorCode.INTERNAL_ERROR,
        `Could not mint a free referral code after ${REFERRAL_CODE_MINT_ATTEMPTS} attempts`
    );
}

/**
 * Reads the attribution cookie lifetime from the program row.
 *
 * @param input.deps - Optional injected dependencies (tests)
 * @returns `cookieDays`, or `null` when the program is missing or disabled
 *   (no cookie may be set then)
 */
export async function resolveReferralCookieDays(
    input: { readonly deps?: ReferralAttributionDeps } = {}
): Promise<{ readonly cookieDays: number | null }> {
    const deps = input.deps ?? defaultDeps();
    const { program } = await deps.referralProgramModel.getProgram();
    if (!program?.enabled) {
        return { cookieDays: null };
    }
    return { cookieDays: program.cookieDays };
}

/** What a visited referral link resolves to. */
export type ReferralLinkResolution =
    | { readonly status: 'VALID'; readonly code: string; readonly cookieDays: number }
    | { readonly status: 'INVALID' };

/**
 * Decides whether a visited referral link earns the attribution cookie.
 *
 * `INVALID` covers a malformed code, an unknown code, a code whose owner is
 * deleted or banned, and a missing or disabled program alike: in every case the visitor is sent on without a cookie.
 *
 * @param input.code - The raw code from the link
 * @param input.deps - Optional injected dependencies (tests)
 * @returns `VALID` with the normalised code and the cookie lifetime, or `INVALID`
 */
export async function resolveReferralLink(input: {
    readonly code: unknown;
    readonly deps?: ReferralAttributionDeps;
}): Promise<ReferralLinkResolution> {
    const deps = input.deps ?? defaultDeps();
    const { code } = normalizeReferralCode({ code: input.code });
    if (!code) {
        return { status: 'INVALID' };
    }
    const { cookieDays } = await resolveReferralCookieDays({ deps });
    if (cookieDays === null) {
        return { status: 'INVALID' };
    }
    const { ownerUserId } = await findActiveReferralCode({ code, deps });
    if (!ownerUserId) {
        return { status: 'INVALID' };
    }
    return { status: 'VALID', code, cookieDays };
}

/** Every outcome of {@link attributeReferral}. Only `ATTRIBUTED` wrote a row. */
export const REFERRAL_ATTRIBUTION_OUTCOMES = [
    'ATTRIBUTED',
    'UNKNOWN_CODE',
    'SELF',
    'ALREADY_ATTRIBUTED',
    'DISABLED'
] as const;

/** One outcome of {@link attributeReferral}. */
export type ReferralAttributionOutcome = (typeof REFERRAL_ATTRIBUTION_OUTCOMES)[number];

/**
 * Records that a new user signed up through a referrer's code (spec §7.2).
 *
 * Writes nothing, and says why, when the program is missing or disabled
 * (`DISABLED`), the code is malformed, nobody owns it, or its owner is deleted
 * or banned (`UNKNOWN_CODE`), the
 * code is the referee's own (`SELF`), or the referee already has a referral
 * (`ALREADY_ATTRIBUTED`, also the answer when a concurrent signup won the
 * `uq_referral_referee_user_id` race).
 *
 * After `ATTRIBUTED` the referrer's `SIGNED_UP` progress mail is enqueued
 * (HOS-3103), isolated so a failed enqueue never fails the signup. Only the
 * call that wrote the row sends it, and its dedup key makes it once per referral.
 *
 * @param input.refereeUserId - The user who just signed up
 * @param input.code - The raw code read from the `hospeda_ref` cookie
 * @param input.deps - Optional injected dependencies (tests)
 * @returns The `outcome`, and the new `referralId` when `ATTRIBUTED`
 * @throws {ServiceError} `VALIDATION_ERROR` for a malformed referee id
 */
export async function attributeReferral(input: {
    readonly refereeUserId: string;
    readonly code: unknown;
    readonly deps?: ReferralAttributionDeps;
}): Promise<{ readonly outcome: ReferralAttributionOutcome; readonly referralId?: string }> {
    const deps = input.deps ?? defaultDeps();
    const parsedReferee = UserIdSchema.safeParse(input.refereeUserId);
    if (!parsedReferee.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid referee user id');
    }
    const refereeUserId = parsedReferee.data;

    const { code } = normalizeReferralCode({ code: input.code });
    if (!code) {
        return { outcome: 'UNKNOWN_CODE' };
    }

    const { program } = await deps.referralProgramModel.getProgram();
    if (!program?.enabled) {
        return { outcome: 'DISABLED' };
    }

    const { ownerUserId } = await findActiveReferralCode({ code, deps });
    if (!ownerUserId) {
        return { outcome: 'UNKNOWN_CODE' };
    }
    if (ownerUserId === refereeUserId) {
        return { outcome: 'SELF' };
    }

    const existing = await deps.referralModel.findByRefereeUserId({ refereeUserId });
    if (existing.referral) {
        return { outcome: 'ALREADY_ATTRIBUTED' };
    }

    const { referral } = await deps.referralModel.insertSignedUpIfAbsent({
        referrerUserId: ownerUserId,
        refereeUserId,
        code
    });
    if (!referral) {
        return { outcome: 'ALREADY_ATTRIBUTED' };
    }
    await deps.notifySignedUp?.({
        referralId: referral.id,
        referrerUserId: ownerUserId,
        refereeUserId
    });
    return { outcome: 'ATTRIBUTED', referralId: referral.id };
}
