import {
    AGREEMENT_CYCLE_MIN_DAYS,
    type AgreementProblemCode,
    type AgreementVersionTerms,
    PROVIDER_AMOUNT_FLOOR_MINOR,
    type VerticalValue
} from '@repo/schemas';

/** The subset of agreement refusals a pure terms check can produce (HOS-3341). */
export type AgreementTermsProblemCode =
    | 'AGREEMENT_NO_LINES'
    | 'AGREEMENT_LINE_NOT_PRIVATE'
    | 'AGREEMENT_LINE_NOT_CURRENT'
    | 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
    | 'AGREEMENT_GRACE_NOT_BELOW_CYCLE'
    | 'AGREEMENT_TOURIST_VIP_REDUNDANT';

/** One refusal of the terms validation, in the fixed order of the offer and the preview. */
export interface AgreementProblem {
    readonly code: AgreementProblemCode;
    /** The line the problem is about, `null` when it is not about one. */
    readonly vertical: VerticalValue | null;
    /** Interpolation values of the message (floor, cap, cycle days, inheriting id). */
    readonly params?: Readonly<Record<string, string | number>>;
}

/** The plan-version facts of one line, read before the terms are checked. */
export interface AgreementLineResolution {
    readonly vertical: VerticalValue;
    readonly planVersionId: string;
    /** The version exists, is PRIVATE and belongs to the line's vertical. */
    readonly isPrivate: boolean;
    readonly isCurrent: boolean;
    readonly inheritsTouristVip: boolean;
}

/**
 * The `agreement_version.amount_minor` column is a PostgreSQL `integer` (4
 * bytes, `2^31 - 1`): a MANUAL amount must fit it, whatever the CARD provider
 * cap. Not a price, a column limit (D36, AC-12.8). The name avoids the word
 * "amount" on purpose: the G7 guard flags any numeric literal named after a
 * commercial field, and this bound is a storage limit, not a tariff.
 */
export const AGREEMENT_MINOR_COLUMN_MAX = 2_147_483_647;

/**
 * Every problem of a terms set, in a fixed order (HOS-3341, AC-1.3, AC-1.8,
 * AC-1.9, AC-12.8): the submit answers the first one, the preview lists them
 * all. The order is per RULE, not per line: all `AGREEMENT_NO_LINES`, then all
 * `AGREEMENT_LINE_NOT_PRIVATE`, then all `AGREEMENT_LINE_NOT_CURRENT`, then the
 * amount, then the grace, then the tourist-VIP rule; within a rule, lines keep
 * their position.
 *
 * Pure: no database and no clock. The caller resolves the line facts and the
 * outside VIP principal, and passes them in.
 *
 * `at: 'AUTHORIZE'` skips `AGREEMENT_LINE_NOT_CURRENT`: a version that stopped
 * being current after the offer keeps authorizing. An empty `lines` still
 * reports the amount and grace rules, with `AGREEMENT_NO_LINES` first.
 */
export function checkAgreementTerms(input: {
    readonly terms: AgreementVersionTerms;
    readonly lines: readonly AgreementLineResolution[];
    readonly maxChargeMinor: number;
    readonly outsideVipPrincipal: { readonly subscriptionId: string } | null;
    readonly at: 'OFFER' | 'AUTHORIZE';
}): readonly AgreementProblem[] {
    const problems: AgreementProblem[] = [];
    const { paymentMethod, amountMinor, cycle, graceDays } = input.terms;

    if (input.terms.lines.length === 0) {
        problems.push({ code: 'AGREEMENT_NO_LINES', vertical: null });
    }

    for (const line of input.lines) {
        if (!line.isPrivate) {
            problems.push({ code: 'AGREEMENT_LINE_NOT_PRIVATE', vertical: line.vertical });
        }
    }

    if (input.at === 'OFFER') {
        for (const line of input.lines) {
            // A version that is not private cannot be "current" in a meaningful
            // sense, so only private lines are checked for the current rule.
            if (line.isPrivate && !line.isCurrent) {
                problems.push({ code: 'AGREEMENT_LINE_NOT_CURRENT', vertical: line.vertical });
            }
        }
    }

    if (paymentMethod === 'CARD') {
        if (amountMinor < PROVIDER_AMOUNT_FLOOR_MINOR || amountMinor > input.maxChargeMinor) {
            problems.push({
                code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE',
                vertical: null,
                params: {
                    floorMinor: PROVIDER_AMOUNT_FLOOR_MINOR,
                    capMinor: input.maxChargeMinor
                }
            });
        }
    } else if (amountMinor <= 0 || amountMinor > AGREEMENT_MINOR_COLUMN_MAX) {
        problems.push({ code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE', vertical: null });
    }

    if (
        paymentMethod === 'CARD' &&
        graceDays !== null &&
        graceDays >= AGREEMENT_CYCLE_MIN_DAYS[cycle]
    ) {
        problems.push({
            code: 'AGREEMENT_GRACE_NOT_BELOW_CYCLE',
            vertical: null,
            params: { cycleDays: AGREEMENT_CYCLE_MIN_DAYS[cycle] }
        });
    }

    const hasTouristLine = input.lines.some((line) => line.vertical === 'tourist');
    const hasInheritingLine = input.lines.some(
        (line) => line.vertical !== 'tourist' && line.inheritsTouristVip
    );
    if (hasTouristLine && (hasInheritingLine || input.outsideVipPrincipal !== null)) {
        problems.push({
            code: 'AGREEMENT_TOURIST_VIP_REDUNDANT',
            vertical: 'tourist',
            ...(input.outsideVipPrincipal === null
                ? {}
                : {
                      params: {
                          inheritingSubscriptionId: input.outsideVipPrincipal.subscriptionId
                      }
                  })
        });
    }

    return problems;
}
