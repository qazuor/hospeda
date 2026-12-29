import { agreementModel, agreementVersions, and, type DrizzleClient, eq, getDb } from '@repo/db';
import {
    type AgreementAuthorizeBlockReason,
    AgreementVersionTermsSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../../types';
import {
    type PaidSignupsFreezePort,
    platformPaidSignupsFreeze
} from '../subscription/paid-signups-freeze';
import {
    agreementNotCard,
    agreementNotLive,
    agreementVersionNotOffered
} from './agreement-errors.ts';
import type { AgreementBlockingRow } from './find-agreement-blockers.ts';
import { readCustomerOpenAgreements } from './read-customer-open-agreements.ts';
import { validateAgreementTerms } from './validate-agreement-terms.ts';

/**
 * Whether the customer could authorize now. The refusal carries the protected-tier facts of its
 * reason; the public link never publishes any of them (AC-4.12, D21).
 */
export type AgreementAuthorizeVerdict =
    | { readonly allowed: true }
    | {
          readonly allowed: false;
          readonly reason: AgreementAuthorizeBlockReason;
          /** Only with `AGREEMENT_PREVIOUS_NOT_ENDED`. */
          readonly previousAgreementId?: string;
          /** Only with `AGREEMENT_PREVIOUS_NOT_ENDED`: when the old payer's service ends (ISO). */
          readonly availableAfter?: string;
          /** Only with the two `VERTICAL_HAS_*` reasons: the verticals of that kind of row. */
          readonly blockingVerticals?: readonly string[];
          /** Only with the two `VERTICAL_HAS_*` reasons: every blocking row. */
          readonly blocking?: readonly AgreementBlockingRow[];
      };

/** The offered terms an authorization acts on. */
type OfferedAgreementTerms = NonNullable<
    Awaited<ReturnType<typeof agreementModel.findVersionWithLines>>
>;

/** The version the customer can authorize today, named by the refusal of another (AC-3.4). */
async function readOfferedVersionId(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
}): Promise<string | null> {
    const [offered] = await input.tx
        .select({ id: agreementVersions.id })
        .from(agreementVersions)
        .where(
            and(
                eq(agreementVersions.agreementId, input.agreementId),
                eq(agreementVersions.status, 'OFFERED')
            )
        );
    return offered?.id ?? null;
}

/** Reads the version of that agreement and refuses anything but an open CARD offer (step 1). */
async function readOfferedCardTerms(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly versionId: string;
}): Promise<OfferedAgreementTerms> {
    const { tx, agreementId, versionId } = input;
    const terms = await agreementModel.findVersionWithLines({ tx, versionId });
    if (!terms || terms.agreement.id !== agreementId)
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Agreement version not found');
    if (terms.agreement.status !== 'OFFERED') throw agreementNotLive();
    // The database only lets an INITIAL version be OFFERED, so the status alone proves both.
    if (terms.version.status !== 'OFFERED') {
        const offered = await readOfferedVersionId({ tx, agreementId });
        throw agreementVersionNotOffered({ offeredVersionId: offered });
    }
    if (terms.version.paymentMethod !== 'CARD') throw agreementNotCard();
    return terms;
}

/** Step 3: the terms that may have stopped being valid since the offer, and what blocks a line. */
async function checkTermsAndBlockers(input: {
    readonly tx: DrizzleClient;
    readonly terms: OfferedAgreementTerms;
}): Promise<AgreementAuthorizeVerdict> {
    const { tx, terms } = input;
    const { version } = terms;
    const { problems, blocking } = await validateAgreementTerms({
        tx,
        customerUserId: terms.agreement.customerUserId,
        terms: AgreementVersionTermsSchema.parse({
            paymentMethod: version.paymentMethod,
            cycle: version.cycle,
            amountMinor: version.amountMinor,
            graceDays: version.graceDays,
            lines: terms.lines.map(({ vertical, planVersionId }) => ({ vertical, planVersionId })),
            items: terms.items.map(({ text }) => text)
        }),
        at: 'AUTHORIZE',
        versionId: version.id
    });
    const [problem] = problems;
    if (problem) {
        if (
            problem.code !== 'AGREEMENT_AMOUNT_OUT_OF_RANGE' &&
            problem.code !== 'AGREEMENT_TOURIST_VIP_REDUNDANT'
        )
            // The lines and the grace of a version are immutable: this offer was never valid.
            throw new Error(`Offered agreement version breaks an immutable rule: ${problem.code}`);
        return { allowed: false, reason: problem.code };
    }
    if (blocking.length === 0) return { allowed: true };
    const kind = blocking.some((row) => row.kind === 'SUBSCRIPTION')
        ? 'SUBSCRIPTION'
        : 'PERMANENT_GRANT';
    return {
        allowed: false,
        reason:
            kind === 'SUBSCRIPTION'
                ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
                : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
        blockingVerticals: [
            ...new Set(blocking.filter((row) => row.kind === kind).map((row) => row.vertical))
        ],
        blocking
    };
}

/**
 * Steps 1 to 3 of "Authorization flow", in order and without any lock, write or provider call:
 * another agreement of the customer still open, the paid-signups freeze, the amount and Tourist
 * VIP rules, and the rows that block a line. The dry run answers from it and the real authorize
 * runs it again under its own locks, so both always agree.
 *
 * It leaves out the re-read of declined attempts on purpose: a historical declined row is still
 * returned after its preapproval was cancelled, so without the provider's confirmation it would
 * refuse forever (AC-3.15). `PREVIOUS_ATTEMPT_CLOSING` belongs to the real authorize only.
 *
 * @param input.tx - The caller's transaction; the authorize must hold its locks already
 * @param input.agreementId - The agreement
 * @param input.versionId - Its offered version
 * @param input.freeze - The freeze port; the platform setting by default
 * @throws ServiceError 404 when the version is not of that agreement; 409 `AGREEMENT_NOT_LIVE`,
 *   `AGREEMENT_VERSION_NOT_OFFERED` or `AGREEMENT_NOT_CARD` when it is not an open CARD offer
 */
export async function checkAgreementAuthorizable(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly versionId: string;
    readonly freeze?: PaidSignupsFreezePort;
}): Promise<AgreementAuthorizeVerdict> {
    const { tx, agreementId, versionId, freeze = platformPaidSignupsFreeze } = input;
    const terms = await readOfferedCardTerms({ tx, agreementId, versionId });
    const preflight = await checkPreflight({ tx, terms, freeze });
    if (!preflight.allowed) return preflight;
    return checkTermsAndBlockers({ tx, terms });
}

/** Shared steps 1 and 2, before either declined-provider calls or step 3's blockers. */
async function checkPreflight(input: {
    readonly tx: DrizzleClient;
    readonly terms: OfferedAgreementTerms;
    readonly freeze: PaidSignupsFreezePort;
}): Promise<AgreementAuthorizeVerdict> {
    const { tx, terms, freeze } = input;
    const open = await readCustomerOpenAgreements({
        tx,
        customerUserId: terms.agreement.customerUserId
    });
    const previous = open.find((agreement) => agreement.agreementId !== terms.agreement.id);
    if (previous)
        return {
            allowed: false,
            reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
            previousAgreementId: previous.agreementId,
            ...(previous.payerServiceEndsAt
                ? { availableAfter: previous.payerServiceEndsAt.toISOString() }
                : {})
        };

    if (await freeze.isFrozen({ tx })) return { allowed: false, reason: 'NEW_PAID_SIGNUPS_FROZEN' };

    return { allowed: true };
}

/**
 * Unlocked authorization pre-pass (steps 1 and 2 only). Missing-email validation and provider
 * closing follow this; step 3 stays in the claim transaction. The full dry run keeps all checks.
 */
export async function evaluateAgreementAuthorizationPreflight(input: {
    readonly agreementId: string;
    readonly versionId: string;
}): Promise<AgreementAuthorizeVerdict> {
    const tx = getDb();
    const terms = await readOfferedCardTerms({ ...input, tx });
    return checkPreflight({ tx, terms, freeze: platformPaidSignupsFreeze });
}

/**
 * The authorize dry run (AC-3.15, AC-4.12): the single answer to "could this customer authorize
 * now?", used by the customer's agreement list and by the public link. It writes nothing and
 * never calls the provider. The public caller logs the reason and publishes only "blocked".
 *
 * @param input.tx - Optional caller transaction
 * @param input.agreementId - The agreement
 * @param input.versionId - Its offered version
 * @param input.freeze - The freeze port; the platform setting by default
 * @returns Allowed, or the first reason that refuses
 */
export async function evaluateAgreementAuthorize(input: {
    readonly tx?: DrizzleClient;
    readonly agreementId: string;
    readonly versionId: string;
    readonly freeze?: PaidSignupsFreezePort;
}): Promise<AgreementAuthorizeVerdict> {
    return checkAgreementAuthorizable({ ...input, tx: input.tx ?? getDb() });
}
