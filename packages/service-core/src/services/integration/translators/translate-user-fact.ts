import { isPseudonymizedEmail } from '@repo/db';
import type { UserCreatedData } from '@repo/schemas';
import type { IntegrationEventDraft, IntegrationTranslator } from '../integration-translator.types';
import {
    type FactRow,
    factDate,
    factRecord,
    factString,
    recordString,
    sameJson
} from './fact-values';
import type { IntegrationReadPort } from './integration-read-port';

/**
 * The contract's user fields read from one side of a `users` fact (contract v1,
 * event 1). `contact_info` phones map key by key; `location` gives `city` and
 * `region`. Returns null when the row has no mailbox (never the case for a real
 * account: `users.email` is NOT NULL).
 */
function userData(input: {
    readonly row: FactRow;
    readonly userId: string;
}): UserCreatedData | null {
    const { row, userId } = input;
    const email = factString({ row, column: 'email' });
    if (email === null) return null;
    const contact = factRecord({ row, column: 'contact_info' });
    const location = factRecord({ row, column: 'location' });
    const createdAt = factDate({ row, column: 'created_at' });
    return {
        userId,
        email,
        displayName: factString({ row, column: 'display_name' }),
        firstName: factString({ row, column: 'first_name' }),
        lastName: factString({ row, column: 'last_name' }),
        phones: {
            mobile: recordString({ record: contact, key: 'mobilePhone' }),
            whatsapp: recordString({ record: contact, key: 'whatsapp' }),
            work: recordString({ record: contact, key: 'workPhone' }),
            home: recordString({ record: contact, key: 'homePhone' })
        },
        city: recordString({ record: location, key: 'city' }),
        region: recordString({ record: location, key: 'region' }),
        // An unparseable created_at is left empty on purpose: the draft fails its
        // schema and is quarantined instead of carrying an invented date.
        createdAt: createdAt?.toISOString() ?? ''
    };
}

/**
 * Whether a `users` UPDATE is the account closure of administrative action 24:
 * `deleted_at` goes from null to a value AND the mailbox is the closure pseudonym
 * (`accountClosureModel.closeAccount` writes both in one statement). A plain soft
 * delete keeps the real mailbox and is not a closure.
 */
function isAccountClosure(input: { readonly old: FactRow; readonly next: FactRow }): boolean {
    const email = factString({ row: input.next, column: 'email' });
    return (
        factDate({ row: input.old, column: 'deleted_at' }) === null &&
        factDate({ row: input.next, column: 'deleted_at' }) !== null &&
        email !== null &&
        isPseudonymizedEmail({ email })
    );
}

/**
 * Translates a `users` fact (HOS-2780 spec 7.3, 7.4, 7.12).
 *
 * - The closure UPDATE (see {@link isAccountClosure}) → `account.closed` only, at
 *   `deleted_at`. The pseudonymised values it writes never travel as `user.updated`.
 * - Any other fact of a user that is closed NOW → nothing: every user field is
 *   personal (AC-22). That covers facts captured before the closure and translated
 *   after it.
 * - INSERT → `user.created`, at `created_at`.
 * - UPDATE → `user.updated` when one of the contract's fields changed (an edit of a
 *   watched column that the contract does not carry, such as a `contact_info.website`
 *   or `lifecycle_state`, emits nothing). At the capture instant.
 */
export const translateUserFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    const userId = fact.rowId;
    const subject = { userId, vertical: null } as const;

    if (fact.op === 'UPDATE' && isAccountClosure({ old: fact.old, next: fact.new })) {
        const closedAt = factDate({ row: fact.new, column: 'deleted_at' }) ?? fact.capturedAt;
        const draft: IntegrationEventDraft = {
            type: 'account.closed',
            occurredAt: closedAt,
            subject,
            naturalKey: `account.closed:${userId}`,
            data: { userId }
        };
        return [draft];
    }

    if (await read.isUserClosed({ userId })) return [];

    const next = userData({ row: fact.new, userId });
    if (next === null) return [];

    if (fact.op === 'INSERT') {
        const draft: IntegrationEventDraft = {
            type: 'user.created',
            occurredAt: factDate({ row: fact.new, column: 'created_at' }) ?? fact.capturedAt,
            subject,
            naturalKey: `user.created:${userId}`,
            data: next
        };
        return [draft];
    }

    const previous = userData({ row: fact.old, userId });
    if (previous !== null && sameJson({ a: previous, b: next })) return [];
    const draft: IntegrationEventDraft = {
        type: 'user.updated',
        occurredAt: fact.capturedAt,
        subject,
        naturalKey: `user.updated:${userId}:${fact.txid}:${fact.id}`,
        data: next
    };
    return [draft];
};
