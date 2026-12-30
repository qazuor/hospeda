/**
 * The row lock an edit of a listing takes before it reads what it compares against (HOS-55).
 *
 * @module accommodation.edit-lock
 */
import { type DrizzleClient, sql } from '@repo/db';

/**
 * Locks the row of a listing until the transaction ends.
 *
 * Without it, an edit can read a common listing, wait while a conversion or a change of family
 * commits, and then store the price or the class of the common listing over a complex.
 *
 * `FOR UPDATE` and not a weaker mode: the edit itself takes that mode later, and going up from a
 * weaker one can deadlock with who holds the row `FOR KEY SHARE`. It is the only lock of the
 * program an edit takes, so there is no order to respect.
 *
 * @param input.id - The listing
 * @param input.tx - The transaction of the edit
 * @returns Whether the listing was deleted while this waited. One that was deleted already is not
 *   refused here: that is up to who edits
 */
export async function lockListingForEdit({
    id,
    tx
}: {
    readonly id: string;
    readonly tx: DrizzleClient;
}): Promise<boolean> {
    const before = await tx.execute(sql`
        SELECT deleted_at IS NOT NULL AS gone FROM accommodations WHERE id = ${id}`);
    const locked = await tx.execute(sql`
        SELECT deleted_at IS NOT NULL AS gone FROM accommodations WHERE id = ${id} FOR UPDATE`);
    return before.rows[0]?.gone === false && locked.rows[0]?.gone === true;
}
