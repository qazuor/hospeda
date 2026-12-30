/** Two connections at once while listings are merged (HOS-55 U13.10). */
import { arrange } from './apply-conversion.helpers';
import { at, seedConversation, seedGuest, track } from './conversion-guests.helpers';

/** A door that somebody waits at, inside a transaction that is not over. */
export function newGate() {
    let open = () => {};
    let arrive = () => {};
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
    });
    return {
        open,
        arrived,
        pass: async () => {
            arrive();
            await opened;
        }
    };
}

/** One person who wrote to the two listings that become one. */
export async function twoInquiries() {
    const guest = await seedGuest();
    const ids = { own: '', other: '' };
    const merge = await arrange({
        kind: 'MERGE',
        prepare: async ([target, origin]) => {
            track([target as string, origin as string]);
            ids.own = await seedConversation({ accommodationId: target as string, userId: guest }, [
                { from: 'GUEST', at: at(1), body: 'uno' }
            ]);
            ids.other = await seedConversation(
                { accommodationId: origin as string, userId: guest },
                [{ from: 'GUEST', at: at(2), body: 'dos' }]
            );
        }
    });
    return { ...merge, ...ids, guest };
}
