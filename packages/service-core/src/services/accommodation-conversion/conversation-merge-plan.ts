/**
 * Which inquiries of the origins of a merge become one, and with what values (HOS-55, U13.10). It
 * reads and decides; `steps/move-conversations` writes.
 *
 * @module services/accommodation-conversion/conversation-merge-plan
 */
import {
    and,
    asc,
    conversations,
    type DrizzleClient,
    inArray,
    isNull,
    type SelectConversation
} from '@repo/db';
import { type ConversationRequestedUnit, ConversationStatusEnum } from '@repo/schemas';
import { joinRequestedUnits } from '../conversation/requested-units';
import type { CheckedConversion } from './apply-conversion-types';
import { existingTargetOf } from './conversion-source-reader';

const { PENDING_VERIFICATION, PENDING_OWNER, OPEN, PENDING_GUEST, BLOCKED, CLOSED } =
    ConversationStatusEnum;

/** The inquiries of one person: the one that stays, and the ones whose messages pass to it. */
export interface ConversationGroup {
    readonly survivor: SelectConversation;
    readonly merged: readonly SelectConversation[];
}

/** What a merge does with the inquiries. */
export interface ConversationMergePlan {
    /** Not verified yet: they only change listing, and nothing else of them is touched. */
    readonly unverified: readonly SelectConversation[];
    readonly groups: readonly ConversationGroup[];
}

/** The keys the database admits once per listing. An unverified email is not one of them. */
const keysOf = (row: SelectConversation): readonly string[] => [
    ...(row.userId ? [`user:${row.userId}`] : []),
    ...(row.anonymousEmail && row.anonymousEmailVerified ? [`email:${row.anonymousEmail}`] : [])
];

/** Joins the rows that share a user or a verified email, also through a third one. */
function groupByPerson(rows: readonly SelectConversation[]): readonly SelectConversation[][] {
    let groups: { keys: Set<string>; rows: SelectConversation[] }[] = [];
    for (const row of rows) {
        const keys = keysOf(row);
        const same = groups.filter((group) => keys.some((key) => group.keys.has(key)));
        groups = [
            ...groups.filter((group) => !same.includes(group)),
            {
                keys: new Set([...same.flatMap((group) => [...group.keys]), ...keys]),
                rows: [...same.flatMap((group) => group.rows), row]
            }
        ];
    }
    return groups.map((group) => group.rows);
}

const byAge = (one: SelectConversation, other: SelectConversation): number =>
    one.createdAt.getTime() - other.createdAt.getTime() || (one.id < other.id ? -1 : 1);

/**
 * Decides which inquiries become one. The one of the listing that stays survives; without one, the
 * oldest. A deleted inquiry stays where it is.
 *
 * @param input.tx - The transaction, with the inquiries locked
 * @param input.checked - The listings and the plan
 */
export async function planConversationMerge({
    tx,
    checked: {
        source: { targetId, listings }
    }
}: {
    readonly tx: DrizzleClient;
    readonly checked: CheckedConversion;
}): Promise<ConversationMergePlan> {
    const rows = await tx
        .select()
        .from(conversations)
        .where(
            and(
                inArray(
                    conversations.accommodationId,
                    listings.map(({ id }) => id)
                ),
                isNull(conversations.deletedAt)
            )
        )
        .orderBy(asc(conversations.createdAt), asc(conversations.id));
    const isOfOrigin = ({ accommodationId }: SelectConversation) => accommodationId !== targetId;
    return {
        unverified: rows.filter((row) => row.status === PENDING_VERIFICATION && isOfOrigin(row)),
        groups: groupByPerson(rows.filter(({ status }) => status !== PENDING_VERIFICATION))
            // What the listing that stays had alone does not change.
            .filter((group) => group.some(isOfOrigin))
            .map((group) => {
                const [survivor, ...merged] = [...group].sort(
                    (one, other) =>
                        Number(isOfOrigin(one)) - Number(isOfOrigin(other)) || byAge(one, other)
                ) as [SelectConversation, ...SelectConversation[]];
                return { survivor, merged };
            })
    };
}

/** Open if one of them was. Otherwise, closed by the owner's block before than by its end. */
function statusOf(statuses: readonly string[]): SelectConversation['status'] {
    const order = [PENDING_OWNER, OPEN, PENDING_GUEST, BLOCKED, CLOSED];
    return order.find((status) => statuses.includes(status)) ?? OPEN;
}

/** The oldest reading. A side that never read one of them has not read the result. */
const oldestRead = (dates: readonly (Date | null)[]): Date | null =>
    dates.reduce((oldest, date) => (oldest && date ? (date < oldest ? date : oldest) : null));

/** The unit an inquiry was about before the merge: the listing it was written to. */
function unitOf(
    { accommodationId }: SelectConversation,
    { plan, source }: CheckedConversion
): ConversationRequestedUnit[] | null {
    if (accommodationId === source.targetId) return null;
    const unit = plan.units.find(({ sourceListingId }) => sourceListingId === accommodationId);
    const groups = [...plan.groups, ...(existingTargetOf(source)?.groups ?? [])];
    const group = groups.find(({ id }) => id === unit?.groupId);
    return group ? [{ unitGroupId: group.id, name: group.name, count: 1 }] : null;
}

/**
 * The values of the inquiry that stays, except what is counted from its messages.
 *
 * @param input.group - The inquiries of one person
 * @param input.checked - The listings and the plan
 */
export function joinedConversationValues({
    group: { survivor, merged },
    checked
}: {
    readonly group: ConversationGroup;
    readonly checked: CheckedConversion;
}): Partial<SelectConversation> {
    const all = [survivor, ...merged];
    const values: Partial<SelectConversation> = {
        accommodationId: checked.source.targetId,
        // What the person asked goes first: it is the last thing a cap may leave out.
        requestedUnits: joinRequestedUnits({
            lists: [
                ...all.map(({ requestedUnits }) => requestedUnits),
                ...all.map((row) => unitOf(row, checked))
            ]
        })
    };
    if (merged.length === 0) return values;

    const status = statusOf(all.map((row) => row.status));
    const latest = (date: 'blockedAt' | 'closedAt') =>
        all
            .filter((row) => row.status === status)
            .sort((one, other) => (other[date]?.getTime() ?? 0) - (one[date]?.getTime() ?? 0))[0];
    const booked = [survivor, ...[...merged].sort((one, other) => byAge(other, one))].find(
        ({ checkIn, checkOut, guests }) => checkIn || checkOut || guests
    );
    // Without it the email that verified one of them could no longer ask for a new link.
    const contact =
        survivor.anonymousEmail && survivor.anonymousEmailVerified
            ? survivor
            : (merged.find((row) => row.anonymousEmail && row.anonymousEmailVerified) ?? survivor);
    return {
        ...values,
        status,
        ...(status === BLOCKED && {
            blockedAt: latest('blockedAt')?.blockedAt ?? null,
            blockReason: latest('blockedAt')?.blockReason ?? null
        }),
        ...(status === CLOSED && { closedAt: latest('closedAt')?.closedAt ?? null }),
        userId: all.find(({ userId }) => userId)?.userId ?? null,
        anonymousEmail: contact.anonymousEmail,
        anonymousEmailVerified: contact.anonymousEmailVerified,
        anonymousName: contact.anonymousName ?? survivor.anonymousName,
        anonymousPhone: contact.anonymousPhone ?? survivor.anonymousPhone,
        checkIn: booked?.checkIn ?? null,
        checkOut: booked?.checkOut ?? null,
        guests: booked?.guests ?? null,
        // Hidden for a side only if it had hidden all of them.
        archivedByGuest: all.every(({ archivedByGuest }) => archivedByGuest),
        archivedByOwner: all.every(({ archivedByOwner }) => archivedByOwner),
        lastReadAtByGuest: oldestRead(all.map((row) => row.lastReadAtByGuest)),
        lastReadAtByOwner: oldestRead(all.map((row) => row.lastReadAtByOwner))
    };
}
