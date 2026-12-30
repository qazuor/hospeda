/**
 * The price alerts of the origins of a merge (HOS-55, U13.11). A person has one per listing.
 *
 * It runs after the recompute: the alerts are the last rows of the program that are locked, and the
 * new "From" price has to exist. The recompute moves the base of the alerts of the listing only
 * when that price changed, so the ones that arrive take theirs here: with the base of their old
 * listing, joining them would look like a drop.
 *
 * @module services/accommodation-conversion/steps/move-alerts
 */
import {
    accommodations,
    and,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    touristPriceAlertModel,
    touristPriceAlerts
} from '@repo/db';
import { toPriceCentavos } from '../../alert/price-centavos';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';
import type { ConversionSource } from '../conversion-source-reader';

/** One alert of an origin. */
export interface MovedAlert {
    readonly id: string;
    readonly listingId: string;
    /** The base it had, in centavos. */
    readonly basePriceSnapshot: number;
}

/** What {@link moveAlerts} does with the alerts of the origins. */
export interface MovedAlerts {
    readonly alerts: readonly MovedAlert[];
    /** One more of a person who already has one. It is removed. */
    readonly repeatedAlerts: readonly MovedAlert[];
}

/**
 * Decides which alert each person keeps: the one of the listing that stays, or else the oldest. It
 * only reads.
 *
 * @param input.tx - The transaction, with the listings locked
 * @param input.source - The listings
 * @param input.isLocking - Takes the alerts, so one its owner is cancelling is read as it ends
 */
export async function readMovedAlerts({
    tx,
    source: { targetId, listings },
    isLocking = false
}: {
    readonly tx: DrizzleClient;
    readonly source: ConversionSource;
    readonly isLocking?: boolean;
}): Promise<MovedAlerts> {
    const live = tx
        .select({
            id: touristPriceAlerts.id,
            listingId: touristPriceAlerts.accommodationId,
            userId: touristPriceAlerts.userId,
            basePriceSnapshot: touristPriceAlerts.basePriceSnapshot
        })
        .from(touristPriceAlerts)
        .where(
            and(
                inArray(
                    touristPriceAlerts.accommodationId,
                    listings.map(({ id }) => id)
                ),
                isNull(touristPriceAlerts.deletedAt)
            )
        )
        .orderBy(asc(touristPriceAlerts.createdAt), asc(touristPriceAlerts.id));
    const rows = await (isLocking ? live.for('update') : live);
    const people = new Set(
        rows.filter(({ listingId }) => listingId === targetId).map(({ userId }) => userId)
    );
    const alerts: MovedAlert[] = [];
    const repeatedAlerts: MovedAlert[] = [];
    for (const { userId, listingId, ...row } of rows) {
        if (listingId === null || listingId === targetId) continue;
        (people.has(userId) ? repeatedAlerts : alerts).push({ ...row, listingId });
        people.add(userId);
    }
    return { alerts, repeatedAlerts };
}

/**
 * Passes the alerts of the origins to the listing that stays, one per person, with its price of now
 * as base. A listing without a price leaves each one the base it had.
 *
 * @param ctx - The context of the application
 */
export async function moveAlerts(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion, actor, clock, counts } = ctx;
    if (conversion.kind !== 'MERGE') return;
    const { source } = checkedConversion(ctx);
    const { alerts, repeatedAlerts } = await readMovedAlerts({
        tx,
        source,
        isLocking: true
    });
    const [listing] = await tx
        .select({ price: accommodations.price })
        .from(accommodations)
        .where(eq(accommodations.id, source.targetId));
    const price = listing?.price?.price;
    for (const { id } of repeatedAlerts) {
        await touristPriceAlertModel.softDelete({ id }, actor.id, tx);
    }
    await tx
        .update(touristPriceAlerts)
        .set({
            accommodationId: source.targetId,
            updatedAt: clock.now(),
            ...(typeof price === 'number' ? { basePriceSnapshot: toPriceCentavos(price) } : {})
        })
        .where(
            inArray(
                touristPriceAlerts.id,
                alerts.map(({ id }) => id)
            )
        );
    counts.alerts = alerts.length;
    counts.repeatedAlerts = repeatedAlerts.length;
}
