import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    planVersions,
    subscriptions
} from '@repo/db';
import type { AgreementVersionTerms } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { readAgreementDefaults } from '../../platformSettings/agreement-settings.reader';
import {
    type AgreementLineResolution,
    type AgreementProblem,
    checkAgreementTerms
} from './agreement-terms-rules';
import {
    type AgreementOfferWarning,
    classifyAgreementOfferBlockers
} from './classify-agreement-offer-warnings';
import { type AgreementBlockingRow, findAgreementBlockers } from './find-agreement-blockers';

/** What the shared offer/replace validation answers. */
export interface AgreementValidationResult {
    readonly problems: readonly AgreementProblem[];
    readonly blocking: readonly AgreementBlockingRow[];
    /** Titles to settle before activation; only an `OFFER` has them (D52). */
    readonly warnings: readonly AgreementOfferWarning[];
}

/** Resolves the plan-version facts of every line, one query for the whole set. */
async function resolveLines(input: {
    readonly db: DrizzleClient;
    readonly terms: AgreementVersionTerms;
}): Promise<readonly AgreementLineResolution[]> {
    const { db, terms } = input;
    if (terms.lines.length === 0) return [];
    const versionIds = terms.lines.map((line) => line.planVersionId);
    const rows = await db
        .select({
            id: planVersions.id,
            vertical: planVersions.vertical,
            visibility: planVersions.visibility,
            current: planVersions.current,
            inheritsTouristVip: planVersions.inheritsTouristVip
        })
        .from(planVersions)
        .where(inArray(planVersions.id, [...versionIds]));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return terms.lines.map((line) => {
        const version = byId.get(line.planVersionId);
        return {
            vertical: line.vertical,
            planVersionId: line.planVersionId,
            isPrivate:
                version !== undefined &&
                version.visibility === 'PRIVATE' &&
                version.vertical === line.vertical,
            isCurrent: version?.current ?? false,
            inheritsTouristVip: version?.inheritsTouristVip ?? false
        };
    });
}

/**
 * The live PRINCIPAL outside the agreement whose plan version inherits Tourist
 * VIP (D18). An agreement child also holds a private plan version, but it is
 * identified by `payment_method = 'AGREEMENT'`, never by its class.
 */
async function findOutsideVipPrincipal(input: {
    readonly db: DrizzleClient;
    readonly userId: string;
}): Promise<{ readonly subscriptionId: string } | null> {
    const [row] = await input.db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(planVersions.inheritsTouristVip, true),
                inArray(subscriptions.paymentMethod, ['CARD', 'MANUAL']),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        )
        .limit(1);
    return row === undefined ? null : { subscriptionId: row.id };
}

/**
 * The single terms validator shared by `POST /`, `POST /preview`,
 * `POST /:id/versions/preview`, the offer replacement (M4, AC-8.15) and the
 * authorize checks (AC-3.12): reads
 * the agreement defaults, resolves each line's plan-version facts, finds the
 * outside VIP principal, runs {@link checkAgreementTerms} and then
 * {@link findAgreementBlockers}. It writes nothing.
 *
 * @param input.tx - Optional caller transaction
 * @param input.customerUserId - `null` for a NEW customer (D47): nothing to block
 * @param input.terms - The terms being offered
 * @param input.at - `AUTHORIZE` keeps a plan version that stopped being current valid, and skips the
 *   children of the version's own live payer (AC-3.10)
 * @param input.versionId - The version being authorized, required with `AUTHORIZE`
 * @param input.replacingVersionId - The version being replaced, when any
 */
export async function validateAgreementTerms(input: {
    readonly tx?: DrizzleClient;
    readonly customerUserId: string | null;
    readonly terms: AgreementVersionTerms;
    readonly at: 'OFFER' | 'AUTHORIZE';
    readonly versionId?: string;
    readonly replacingVersionId?: string;
}): Promise<AgreementValidationResult> {
    const db = input.tx ?? getDb();
    const defaults = await readAgreementDefaults({ tx: db });
    const lines = await resolveLines({ db, terms: input.terms });

    const hasTouristLine = lines.some((line) => line.vertical === 'tourist');
    const outsideVipPrincipal =
        input.customerUserId !== null && hasTouristLine
            ? await findOutsideVipPrincipal({ db, userId: input.customerUserId })
            : null;

    const problems = checkAgreementTerms({
        terms: input.terms,
        lines,
        maxChargeMinor: defaults.maxChargeMinor,
        outsideVipPrincipal,
        at: input.at
    });

    const blocking =
        input.customerUserId === null
            ? []
            : await findAgreementBlockers({
                  tx: db,
                  userId: input.customerUserId,
                  verticals: input.terms.lines.map((line) => line.vertical),
                  includeTouristIfVip: lines.some((line) => line.inheritsTouristVip),
                  at: input.at,
                  paymentMethod: input.terms.paymentMethod,
                  versionId: input.versionId,
                  replacingVersionId: input.replacingVersionId
              });

    if (input.at !== 'OFFER') return { problems, blocking, warnings: [] };
    return {
        problems,
        ...(await classifyAgreementOfferBlockers({
            db,
            rows: blocking,
            lineVerticals: input.terms.lines.map((line) => line.vertical)
        }))
    };
}

/**
 * Throws the first refusal of a validated offer (AC-1.3, AC-1.5, AC-1.8,
 * AC-1.9): the 422 term problems before the 409 blockers, in the fixed order.
 */
export function assertAgreementTermsValid(
    result: Pick<AgreementValidationResult, 'problems' | 'blocking'>
): void {
    const firstProblem = result.problems[0];
    if (firstProblem) {
        const { code } = firstProblem;
        const details =
            code === 'AGREEMENT_TOURIST_VIP_REDUNDANT' &&
            firstProblem.params?.inheritingSubscriptionId !== undefined
                ? { inheritingSubscriptionId: firstProblem.params.inheritingSubscriptionId }
                : undefined;
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, code, details, code);
    }
    if (result.blocking.length > 0) {
        const reason = result.blocking.some((row) => row.kind === 'SUBSCRIPTION')
            ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
            : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT';
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            reason,
            { blocking: result.blocking },
            reason
        );
    }
}
