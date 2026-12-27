import { agreementBlockersReads, type DrizzleClient, getDb } from '@repo/db';

/** The one blocking-row shape of every agreement 409 and preview (AC-1.5, AC-1.7). */
export interface AgreementBlockingRow {
    readonly kind: 'SUBSCRIPTION' | 'PERMANENT_GRANT';
    readonly id: string;
    readonly vertical: string;
    readonly status: string;
    readonly paymentMethod: string | null;
}

/**
 * Every live subscription and permanent grant that blocks an agreement over the
 * requested verticals (HOS-3397). The single place that decides what blocks, used
 * by eligibility, preview, offer, replacement, authorization trial and authorize.
 *
 * Exclusion rules (and only these):
 * - `at: 'OFFER'` with CARD: children whose payer is the customer's own
 *   `CANCEL_SCHEDULED` payer (D14). MANUAL excludes nothing at offer.
 * - `at: 'AUTHORIZE'` (requires `versionId`): children of the live payer of that
 *   version (an earlier press of the same authorization).
 * - `replacingVersionId`: children of the live payer of the version being replaced.
 *
 * A `COMPLEMENTO` is blocked by its addon SCOPE, never by `subscription.vertical`.
 */
export async function findAgreementBlockers(input: {
    readonly tx?: DrizzleClient;
    readonly userId: string;
    readonly verticals: readonly string[];
    readonly includeTouristIfVip: boolean;
    readonly at: 'OFFER' | 'AUTHORIZE';
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly versionId?: string;
    readonly replacingVersionId?: string;
}): Promise<readonly AgreementBlockingRow[]> {
    const db = input.tx ?? getDb();
    if (input.verticals.length === 0) return [];

    // Only a live tourist PRINCIPAL joins the requested verticals when a line
    // inherits VIP (D18): a tourist permanent grant or a tourist addon never
    // blocks an agreement that has no tourist line (AC-1.5, AC-1.7).
    const subscriptionVerticals = [
        ...new Set(input.includeTouristIfVip ? [...input.verticals, 'tourist'] : input.verticals)
    ];

    const excludedPayerIds = new Set<string>();
    if (input.at === 'OFFER' && input.paymentMethod === 'CARD') {
        for (const id of await agreementBlockersReads.findCancelScheduledPayerIds({
            userId: input.userId,
            tx: db
        }))
            excludedPayerIds.add(id);
    }
    if (input.at === 'AUTHORIZE') {
        if (!input.versionId) throw new Error('AUTHORIZE requires versionId');
        const payerId = await agreementBlockersReads.findLivePayerIdForVersion({
            versionId: input.versionId,
            tx: db
        });
        if (payerId) excludedPayerIds.add(payerId);
    }
    if (input.replacingVersionId) {
        const payerId = await agreementBlockersReads.findLivePayerIdForVersion({
            versionId: input.replacingVersionId,
            tx: db
        });
        if (payerId) excludedPayerIds.add(payerId);
    }

    const rows: AgreementBlockingRow[] = [];

    const liveSubscriptions = await agreementBlockersReads.findLiveSubscriptions({
        userId: input.userId,
        verticals: subscriptionVerticals,
        tx: db
    });
    for (const row of liveSubscriptions) {
        if (
            row.paymentMethod === 'AGREEMENT' &&
            row.payerSubscriptionId !== null &&
            excludedPayerIds.has(row.payerSubscriptionId)
        )
            continue;
        if (row.vertical === null) continue;
        rows.push({
            kind: 'SUBSCRIPTION',
            id: row.id,
            vertical: row.vertical,
            status: row.status,
            paymentMethod: row.paymentMethod
        });
    }

    const liveGrants = await agreementBlockersReads.findLiveGrants({
        userId: input.userId,
        verticals: input.verticals,
        tx: db
    });
    for (const grant of liveGrants) {
        rows.push({
            kind: 'PERMANENT_GRANT',
            id: grant.grantId,
            vertical: grant.vertical,
            status: 'ACTIVE',
            paymentMethod: null
        });
    }

    const addons = await agreementBlockersReads.findLiveComplementAddons({
        userId: input.userId,
        tx: db
    });
    const verticalTargetIds = addons
        .filter((addon) => addon.scopeType === 'VERTICAL_SUBSCRIPTION' && addon.targetId !== null)
        .map((addon) => addon.targetId as string);
    const listingTargetIds = addons
        .filter((addon) => addon.scopeType === 'LISTING' && addon.targetId !== null)
        .map((addon) => addon.targetId as string);
    const [targetVerticals, listingVerticals] = await Promise.all([
        agreementBlockersReads.findSubscriptionVerticals({ ids: verticalTargetIds, tx: db }),
        agreementBlockersReads.findListingVerticals({ ids: listingTargetIds, tx: db })
    ]);
    for (const addon of addons) {
        if (addon.scopeType === 'USER' || addon.targetId === null) continue;
        const vertical =
            addon.scopeType === 'VERTICAL_SUBSCRIPTION'
                ? targetVerticals.get(addon.targetId)
                : listingVerticals.get(addon.targetId);
        if (vertical === undefined || !input.verticals.includes(vertical)) continue;
        rows.push({
            kind: 'SUBSCRIPTION',
            id: addon.complementSubscriptionId,
            vertical,
            status: addon.status,
            paymentMethod: addon.paymentMethod
        });
    }

    return rows.sort((a, b) => a.vertical.localeCompare(b.vertical) || a.id.localeCompare(b.id));
}
