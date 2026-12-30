import { sql } from 'drizzle-orm';
import {
    boolean,
    check,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { agreements, agreementVersions } from './agreement.dbschema.ts';
import { subscriptions } from './subscription.dbschema.ts';

/** Mutable customer response state, separate from immutable INITIAL terms and bearer links. */
export const agreementResponseStates = pgTable(
    'agreement_response_state',
    {
        agreementVersionId: uuid('agreement_version_id')
            .primaryKey()
            .references(() => agreementVersions.id),
        responseExpiresAt: timestamp('response_expires_at', { withTimezone: true }),
        waitingForTitles: boolean('waiting_for_titles').notNull(),
        readyAt: timestamp('ready_at', { withTimezone: true }),
        interestedAt: timestamp('interested_at', { withTimezone: true }),
        interestActorId: uuid('interest_actor_id').references(() => users.id),
        exitRequestId: uuid('exit_request_id'),
        exitRequestedAt: timestamp('exit_requested_at', { withTimezone: true }),
        exitPayerId: uuid('exit_payer_id').references(() => subscriptions.id),
        exitKind: varchar('exit_kind', { length: 16 }),
        exitCompletedAt: timestamp('exit_completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        waitingClock: check(
            'ck_agreement_response_waiting_clock',
            sql`NOT ${t.waitingForTitles} OR ${t.responseExpiresAt} IS NULL`
        ),
        interestPair: check(
            'ck_agreement_response_interest_pair',
            sql`(${t.interestedAt} IS NULL) = (${t.interestActorId} IS NULL)`
        ),
        exitPair: check(
            'ck_agreement_response_exit_pair',
            sql`(${t.exitRequestId} IS NULL) = (${t.exitRequestedAt} IS NULL) AND (${t.exitRequestId} IS NULL) = (${t.exitKind} IS NULL) AND (${t.exitRequestId} IS NOT NULL OR (${t.exitPayerId} IS NULL AND ${t.exitCompletedAt} IS NULL))`
        ),
        exitKind: check(
            'ck_agreement_response_exit_kind',
            sql`${t.exitKind} IN ('CUSTOMER', 'EXPIRY')`
        ),
        exitTime: check(
            'ck_agreement_response_exit_time',
            sql`${t.exitCompletedAt} >= ${t.exitRequestedAt}`
        )
    })
);

/** Version-scoped, idempotent adjustment history; customer text never changes commercial terms. */
export const agreementAdjustmentRequests = pgTable(
    'agreement_adjustment_request',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        versionId: uuid('version_id')
            .notNull()
            .references(() => agreementVersions.id),
        customerUserId: uuid('customer_user_id')
            .notNull()
            .references(() => users.id),
        message: text('message').notNull(),
        requestId: uuid('request_id').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        identity: uniqueIndex('uq_agreement_adjustment_request_identity').on(
            t.versionId,
            t.customerUserId,
            t.requestId
        ),
        message: check(
            'ck_agreement_adjustment_message',
            sql`char_length(${t.message}) BETWEEN 1 AND 2000 AND ${t.message} = btrim(${t.message})`
        )
    })
);

/** Explicit acknowledgement of the first welcome, once per agreement across sessions. */
export const agreementWelcomeSeen = pgTable('agreement_welcome_seen', {
    agreementId: uuid('agreement_id')
        .primaryKey()
        .references(() => agreements.id),
    customerUserId: uuid('customer_user_id')
        .notNull()
        .references(() => users.id),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull()
});
