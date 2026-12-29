import type { agreementVersions } from '@repo/db';

/** Persisted timestamps needed to reconstruct effective and uncertain intervals. */
export type AgreementAmountVersion = Pick<
    typeof agreementVersions.$inferSelect,
    | 'id'
    | 'status'
    | 'changeKind'
    | 'amountMinor'
    | 'currency'
    | 'createdAt'
    | 'activatedAt'
    | 'closedAt'
>;

/** Card charges have a creation bound; installment snapshots deliberately do not. */
export type AgreementAmountPurpose =
    | { readonly kind: 'AUTHORIZATION' }
    | { readonly kind: 'PERIOD'; readonly chargeCreatedAt: Date }
    | { readonly kind: 'INSTALLMENT' };

/** Explicit ambiguity prevents a retry from reverting an in-flight decrease. */
export type AgreementAmountResult =
    | {
          readonly kind: 'COMPARABLE';
          readonly amountMinor: number;
          readonly currency: string;
          readonly source: 'AGREEMENT_VERSION';
      }
    | { readonly kind: 'NOT_COMPARABLE'; readonly reason: 'VERSION_APPLYING' | 'NO_VERSION' };

/** What selects one version of an agreement: whose it is, when, and for what. */
export interface AgreementAmountQuery {
    readonly versions: readonly AgreementAmountVersion[];
    readonly payer: {
        readonly paymentMethod: 'CARD' | 'MANUAL';
        readonly createdAt: Date;
        /** The payer version associated with the charge or installment being compared. */
        readonly agreementVersionId: string;
    };
    readonly at: Date;
    readonly purpose: AgreementAmountPurpose;
}

/** The version whose amount governs a query, or why there is no single one. */
export type AgreementVersionResult =
    | { readonly kind: 'VERSION'; readonly version: AgreementAmountVersion }
    | Extract<AgreementAmountResult, { readonly kind: 'NOT_COMPARABLE' }>;

/** Pure half-open interval selection for authorization, charges and installment snapshots. */
export function agreementVersionAt({
    versions,
    payer,
    at,
    purpose
}: AgreementAmountQuery): AgreementVersionResult {
    if (purpose.kind === 'AUTHORIZATION') {
        const version =
            versions.find((v) => v.status === 'APPLYING') ??
            versions.find((v) => v.status === 'ACTIVE');
        return version
            ? { kind: 'VERSION', version }
            : { kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' };
    }
    const t = (purpose.kind === 'PERIOD' ? purpose.chargeCreatedAt : at).getTime();
    // A manual decrease is atomic (AV9); only CARD has an APPLYING interval.
    if (
        payer.paymentMethod === 'CARD' &&
        versions.some((v) => {
            if (v.changeKind !== 'DECREASE') return false;
            const end = v.activatedAt ?? v.closedAt;
            return v.createdAt.getTime() <= t && (end === null || t < end.getTime());
        })
    )
        return { kind: 'NOT_COMPARABLE', reason: 'VERSION_APPLYING' };
    // The INITIAL candidate is the payer's own version when it is INITIAL; after a DECREASE
    // moves agreement_version_id to the decrease, it is the agreement's activated INITIAL (the
    // one that opened the chain the payer descends from). A replaced offer never activates.
    const payerVersion = versions.find((v) => v.id === payer.agreementVersionId);
    const initialCandidateId =
        payerVersion?.changeKind === 'INITIAL'
            ? payerVersion.id
            : versions.find((v) => v.changeKind === 'INITIAL' && v.activatedAt !== null)?.id;
    const matches = versions.filter((v) => {
        // Every INITIAL except the single candidate belongs to another payer or a replaced offer.
        if (v.changeKind === 'INITIAL' && v.id !== initialCandidateId) return false;
        if (
            v.status === 'APPLYING' ||
            v.status === 'FAILED' ||
            (v.status === 'WITHDRAWN' && v.changeKind !== 'INITIAL')
        )
            return false;
        const start =
            v.changeKind === 'INITIAL'
                ? purpose.kind === 'PERIOD' && payer.paymentMethod === 'CARD'
                    ? payer.createdAt
                    : null
                : v.activatedAt;
        if (v.changeKind === 'DECREASE' && start === null) return false;
        return (
            (start === null || start.getTime() <= t) &&
            (v.closedAt === null || t < v.closedAt.getTime())
        );
    });
    const version = matches.length === 1 ? matches[0] : undefined;
    return version
        ? { kind: 'VERSION', version }
        : { kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' };
}

/** The amount of the version {@link agreementVersionAt} selects. */
export function agreementAmountAt(query: AgreementAmountQuery): AgreementAmountResult {
    const found = agreementVersionAt(query);
    if (found.kind === 'NOT_COMPARABLE') return found;
    return {
        kind: 'COMPARABLE',
        amountMinor: found.version.amountMinor,
        currency: found.version.currency,
        source: 'AGREEMENT_VERSION'
    };
}
