import type {
    AdminInfoType,
    ContactInfo,
    SocialNetwork,
    UserLocationType,
    UserProfile,
    UserSettings
} from '@repo/schemas';
import { AuthProviderEnum } from '@repo/schemas';
import { relations } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { accommodations } from '../accommodation/accommodation.dbschema.ts';
import { destinations } from '../destination/destination.dbschema.ts';
import {
    LifecycleStatusPgEnum,
    ModerationStatusPgEnum,
    VisibilityPgEnum
} from '../enums.dbschema.ts';
import { events } from '../event/event.dbschema.ts';
import { eventLocations } from '../event/event_location.dbschema.ts';
import { eventOrganizers } from '../event/event_organizer.dbschema.ts';
import { posts } from '../post/post.dbschema.ts';
import { postSponsors } from '../post/post_sponsor.dbschema.ts';
import { postSponsorships } from '../post/post_sponsorship.dbschema.ts';
import { tags } from '../tag/tag.dbschema.ts';
import { accounts } from './account.dbschema.ts';
import { userPermission } from './r_user_permission.dbschema.ts';
import { sessions } from './session.dbschema.ts';
import { userBookmarks } from './user_bookmark.dbschema.ts';
import { userBookmarkCollections } from './user_bookmark_collection.dbschema.ts';
import { userAuthIdentities } from './user_identity.dbschema.ts';
import { userPushTokens } from './user_push_tokens.dbschema.ts';

export const users = pgTable(
    'users',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        slug: text('slug')
            .notNull()
            .unique()
            .$defaultFn(() => `user-${crypto.randomUUID().slice(0, 8)}`),
        /** Better Auth required: user email address */
        email: text('email').notNull().unique(),
        /** Better Auth required: email verification status */
        emailVerified: boolean('email_verified').notNull().default(false),
        /** Server-owned signup choice and audit fingerprint; null for pre-existing accounts. */
        newsletterSignupConsent: jsonb('newsletter_signup_consent'),
        /** Internal durable refusal, saved atomically with profile completion. */
        newsletterProfileRefused: boolean('newsletter_profile_refused').notNull().default(false),
        /** Better Auth required: avatar/profile image URL */
        image: text('image'),
        /**
         * Cloudinary public ID for the user avatar.
         * Satellite column: mirrors the Cloudinary public_id so that
         * _afterHardDelete can delete the asset directly without URL parsing.
         * Null for users without an uploaded avatar or with legacy rows.
         */
        imagePublicId: text('image_public_id'),
        /**
         * Moderation state of the user avatar image.
         * Satellite column: mirrors moderationState from Cloudinary image metadata.
         * Typed as moderation_status_enum for index-friendly dashboard queries.
         */
        imageModerationState: ModerationStatusPgEnum('image_moderation_state'),
        /**
         * Optional human-readable caption for the user avatar.
         * Satellite column: stored alongside the image URL for display purposes.
         */
        imageCaption: text('image_caption'),
        /** Better Auth Admin plugin: whether user is banned */
        banned: boolean('banned').default(false),
        /** Better Auth Admin plugin: reason for ban */
        banReason: text('ban_reason'),
        /** Better Auth Admin plugin: ban expiration date */
        banExpires: timestamp('ban_expires', { withTimezone: true }),
        /**
         * @deprecated Legacy field from Clerk migration. New users get BETTER_AUTH.
         * Provider identity is now tracked in the `account` table (Better Auth).
         */
        authProvider: text('auth_provider')
            .$type<AuthProviderEnum>()
            .default(AuthProviderEnum.BETTER_AUTH),
        authProviderUserId: text('auth_provider_user_id'),
        /**
         * HOS-2616: the payer email DECLARED on the last approved charge of a subscription or
         * complement of this account, copied from `subscription.declared_payer_email`. It only
         * prefills the checkout. It is NEVER a confirmed email (the provider returns
         * `payer_email` empty on a read), and no code may read it as the payer's identity.
         * An authorized signup without an approved charge never writes it; the next approved
         * charge replaces it.
         */
        lastSuccessfulPayerEmail: varchar('last_successful_payer_email', { length: 255 }),
        displayName: text('display_name'),
        firstName: text('first_name'),
        lastName: text('last_name'),
        birthDate: timestamp('birth_date', { withTimezone: true }),
        contactInfo: jsonb('contact_info').$type<ContactInfo>(),
        location: jsonb('location').$type<UserLocationType>(),
        socialNetworks: jsonb('social_networks').$type<SocialNetwork>(),
        /**
         * Better Auth admin-plugin schema placeholder (HOS-1932). NOT a role.
         *
         * HOS-296 dropped the real `role` scalar: a user's hats live in the
         * `user_role` table (many-to-many) — see r_user_role.dbschema.ts. This
         * column was re-added ONLY because better-auth >= 1.7 validates the
         * Drizzle schema at runtime against the fields its plugins declare, and
         * the `admin()` plugin declares `user.role`. Without it every auth
         * request fails with `Drizzle schema mismatch: Missing columns user.role`.
         *
         * Contract:
         * - nullable, no default, and ALWAYS NULL: `user.create.before` in
         *   `apps/api/src/lib/auth.ts` strips the value the plugin injects;
         * - NEVER a source of truth for authorization and NEVER read for a
         *   permission check. Authorization is `PermissionEnum` resolved from
         *   `user_role`. Granting or revoking a hat does not touch this column;
         * - even a non-null value grants no admin-plugin power, because the
         *   plugin's roles map grants no action (`auth-admin-access.ts`).
         */
        role: text('role'),
        profile: jsonb('profile').$type<UserProfile>(),
        settings: jsonb('settings')
            .$type<UserSettings>()
            .notNull()
            .default({
                notifications: {
                    enabled: true,
                    allowEmails: true,
                    allowSms: false,
                    allowPush: false
                }
            }),
        visibility: VisibilityPgEnum('visibility').notNull().default('PUBLIC'),
        lifecycleState: LifecycleStatusPgEnum('lifecycle_state').notNull().default('ACTIVE'),
        adminInfo: jsonb('admin_info').$type<AdminInfoType>(),
        /**
         * SPEC-113: Whether the user has completed the post-signup profile
         * completion form. New users default to FALSE and are funneled into
         * `/[lang]/mi-cuenta/completar-perfil/` by middleware until they
         * submit. Admin/SuperAdmin roles bypass the check (see spec §3.5).
         */
        profileCompleted: boolean('profile_completed').notNull().default(false),
        /**
         * SPEC-113 §3.6: One-shot flag tracking whether an OAuth-only user
         * has been prompted to set a password. Flips TRUE when the user
         * either submits the set-password form OR skips it. Backfilled to
         * TRUE for any user that already has a `credential` account row.
         */
        setPasswordPrompted: boolean('set_password_prompted').notNull().default(false),
        /**
         * SPEC-239: Flag indicating the user must change their password on next
         * login. Set to true by admins after a manual password reset or when a
         * venue or experience owner account is provisioned. Cleared to false once the user
         * successfully changes their password.
         */
        mustChangePassword: boolean('must_change_password').notNull().default(false),
        /**
         * HOS-375: Marks an account that represents the platform itself
         * (service/system account) rather than a person — the required-seed
         * `superadmin@hospeda.com` and `admin@hospeda.com` today. System
         * accounts are excluded from the public author surface: their author
         * page still renders, so bylines never 404, but it stays `noindex` and
         * out of the sitemap.
         *
         * This is deliberately a stored column and NOT derived from the user's
         * role. The role is mutable and this property is not: evaluating it
         * live would mean promoting a real editor to ADMIN silently
         * unpublishes their author page and drops an indexed URL from the
         * sitemap as a side effect of a permissions change. Role is consulted
         * exactly once, at backfill time, to decide the initial value.
         *
         * It is also NOT an authorization check — there is no permission that
         * means "deserves a public author profile" — so the project's
         * "use PermissionEnum, never check roles" convention does not apply
         * here. Do not "fix" this into a permission check.
         *
         * Any code path that creates a service account (importer, bot,
         * integration user) MUST set this to true: the default is `false`.
         */
        isSystemAccount: boolean('is_system_account').notNull().default(false),
        /**
         * HOS-2184: Marks a sandbox (demo) account, such as the one whose
         * credentials go to the AI-directory reviewers. Such an account may sign
         * in, connect an assistant and read, but nothing it does may become
         * public or reach a third party:
         *
         * - every state-changing HTTP request outside a minimal auth allowlist
         *   answers 403 `SANDBOX_ACCOUNT_READ_ONLY`
         *   (`apps/api/src/middlewares/sandbox-account-guard.ts`);
         * - the MCP write tools with an outside effect are refused
         *   (`apps/api/src/lib/mcp/sandbox-tool-gate.ts`), and a reply to an
         *   inquiry is stored without notifying the guest;
         * - a listing it owns can never reach `PUBLISHED`
         *   (`listingPublicationModel.setPublicationStatus`).
         *
         * Read fresh from the database on every authenticated request (never
         * from the cookie-cached session user), so setting it takes effect on
         * the next request. Written only by hand on the server (an operator
         * statement); no endpoint, schema or seed fixture can set it.
         */
        isSandboxAccount: boolean('is_sandbox_account').notNull().default(false),
        /**
         * HOS-3026: Marks an internal test account (the accounts the team uses
         * for smokes in production, with real payments). It is ALWAYS explicit:
         * never inferred from the email or from any other column.
         *
         * - The outbound integration capture (`integration_capture` trigger,
         *   extras 061) and the historical backfill skip every fact owned by a
         *   marked account: the user itself, its listings, trials,
         *   subscriptions, payments and refunds.
         * - Marking an account that already published events sends nothing
         *   new (not even `account.closed`): the column is not a watched capture
         *   column.
         * - Unmarking reactivates capture from then on and does NOT resend what
         *   was skipped while marked, so later facts may reach the CRM as updates
         *   of entities it never saw created. Recovery is an explicit, idempotent
         *   historical backfill; restricting it to one account is service-level
         *   only (`restrictTo` takes row ids per table, not an owner). See the
         *   header of extras 061.
         * - Admin aggregate metrics exclude marked accounts. Accounting records
         *   are never hidden or deleted.
         *
         * Written only by `PUT /api/v1/admin/users/{id}/internal-account`
         * (`MANAGE_USERS`), which also records who marked it and when.
         */
        isInternalAccount: boolean('is_internal_account').notNull().default(false),
        /** HOS-3026: when the internal-account flag was last set or cleared. */
        internalAccountMarkedAt: timestamp('internal_account_marked_at', { withTimezone: true }),
        /** HOS-3026: who last set or cleared the internal-account flag. */
        internalAccountMarkedById: uuid('internal_account_marked_by_id').references(
            (): AnyPgColumn => users.id,
            { onDelete: 'set null' }
        ),
        /**
         * HOS-354: when an operator created this account for a customer. Together with a
         * null `claimed_at` it means the account is UNCLAIMED: the customer has not proved
         * the email yet. Null for every account its own person created.
         */
        provisionedAt: timestamp('provisioned_at', { withTimezone: true }),
        /** HOS-354: the operator who created it. Null does NOT mean unprovisioned: see `provisioned_at`. */
        provisionedById: uuid('provisioned_by_id').references((): AnyPgColumn => users.id, {
            onDelete: 'set null'
        }),
        /** HOS-354: when the customer claimed the provisioned account. */
        claimedAt: timestamp('claimed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references((): AnyPgColumn => users.id, {
            onDelete: 'set null'
        }),
        updatedById: uuid('updated_by_id').references((): AnyPgColumn => users.id, {
            onDelete: 'set null'
        }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references((): AnyPgColumn => users.id, {
            onDelete: 'set null'
        })
    },
    (table) => ({
        uniqueSlug: uniqueIndex('users_slug_key').on(table.slug),
        uniqueAuthProvider: uniqueIndex('users_auth_provider_user_id_key').on(
            table.authProvider,
            table.authProviderUserId
        ),
        // HOS-296: `users_role_idx` and `users_role_deletedAt_idx` were dropped
        // alongside the `role` column. The equivalent lookup is now
        // `user_role_role_idx` joined to `users` to exclude soft-deleted rows.
        /** Index on lifecycleState for filtering users by state */
        users_lifecycleState_idx: index('users_lifecycleState_idx').on(table.lifecycleState),
        /** Index on visibility for filtering users by visibility */
        users_visibility_idx: index('users_visibility_idx').on(table.visibility),
        /** Index on deletedAt for soft delete filtering (very common) */
        users_deletedAt_idx: index('users_deletedAt_idx').on(table.deletedAt),
        /** Index on createdAt for sorting by creation date */
        users_createdAt_idx: index('users_createdAt_idx').on(table.createdAt),
        /** Composite index for listing active users by lifecycle state */
        users_lifecycleState_deletedAt_idx: index('users_lifecycleState_deletedAt_idx').on(
            table.lifecycleState,
            table.deletedAt
        ),
        /** Index on imageModerationState for moderation dashboard queries */
        users_image_moderation_state_idx: index('users_image_moderation_state_idx').on(
            table.imageModerationState
        )
    })
);

export const usersRelations = relations(users, ({ many }) => ({
    sessions: many(sessions),
    accounts: many(accounts),
    permissions: many(userPermission),
    bookmarks: many(userBookmarks),
    collections: many(userBookmarkCollections),
    authIdentities: many(userAuthIdentities),
    pushTokens: many(userPushTokens),
    updatedAccommodations: many(accommodations),
    deletedAccommodations: many(accommodations),
    updatedDestinations: many(destinations),
    deletedDestinations: many(destinations),
    updatedPosts: many(posts),
    deletedPosts: many(posts),
    updatedEvents: many(events),
    deletedEvents: many(events),
    updatedTags: many(tags),
    deletedTags: many(tags),
    updatedPostSponsors: many(postSponsors),
    deletedPostSponsors: many(postSponsors),
    updatedPostSponsorships: many(postSponsorships),
    deletedPostSponsorships: many(postSponsorships),
    updatedEventLocations: many(eventLocations),
    deletedEventLocations: many(eventLocations),
    updatedEventOrganizers: many(eventOrganizers),
    deletedEventOrganizers: many(eventOrganizers)
}));
