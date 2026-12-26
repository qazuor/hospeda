import { sql } from 'drizzle-orm';
import { char, check, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { agreementVersions } from './agreement.dbschema.ts';
import { quotedList } from './quoted-list.ts';
import { subscriptions } from './subscription.dbschema.ts';

/** Closed vocabulary for link revocation. */
export const AGREEMENT_LINK_REVOKE_REASONS = [
    'REGENERATED',
    'VERSION_CLOSED',
    'STAFF_REVOKED',
    'ACTIVATED'
] as const;

/** Hashed payment link; its plaintext token is never persisted. */
export const agreementLinks = pgTable(
    'agreement_link',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
        customerUserId: uuid('customer_user_id')
            .notNull()
            .references(() => users.id),
        agreementVersionId: uuid('agreement_version_id')
            .notNull()
            .references(() => agreementVersions.id),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        locale: varchar('locale', { length: 2 }).notNull(),
        consumedAt: timestamp('consumed_at', { withTimezone: true }),
        consumedSubscriptionId: uuid('consumed_subscription_id').references(() => subscriptions.id),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        revokeReason: varchar('revoke_reason', { length: 16 }),
        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        tokenHashCheck: check(
            'ck_agreement_link_token_hash',
            sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`
        ),
        localeCheck: check('ck_agreement_link_locale', sql`${t.locale} IN ('es','en','pt')`),
        reasonCheck: check(
            'ck_agreement_link_revoke_reason',
            sql`${t.revokeReason} IN (${quotedList(AGREEMENT_LINK_REVOKE_REASONS)})`
        ),
        consumedPair: check(
            'ck_agreement_link_consumed_pair',
            sql`(${t.consumedAt} IS NULL) = (${t.consumedSubscriptionId} IS NULL)`
        ),
        revokedPair: check(
            'ck_agreement_link_revoked_pair',
            sql`(${t.revokedAt} IS NULL) = (${t.revokeReason} IS NULL)`
        ),
        openVersion: uniqueIndex('uq_agreement_link_open_agreement_version')
            .on(t.agreementVersionId)
            .where(sql`${t.revokedAt} IS NULL AND ${t.consumedAt} IS NULL`)
    })
);
