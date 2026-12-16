/**
 * @file auth-user-hooks.ts
 * @description Better Auth `databaseHooks.user.create` hooks, extracted
 * verbatim from `auth.ts` (HOS-2766) so they are shared by every Better Auth
 * instance and can be imported instead of living inside the `betterAuth()` call.
 */

import { and, conversations, eq, getDb, isNull } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { GenericEndpointContext, User } from 'better-auth';
import { isPartnerSignup, readSignupNewsletter, syncSignupNewsletter } from './auth-newsletter';
import { captureSignupCompleted } from './auth-signup-analytics';
import { grantBaselineUserRole } from './auth-signup-baseline-role';
import { attributeSignupReferral } from './auth-signup-referral';

const logger = createLogger('auth');

/** Default user settings for new signups */
const DEFAULT_USER_SETTINGS = {
    notifications: {
        enabled: true,
        allowEmails: true,
        allowSms: false,
        allowPush: false
    }
} as const;

/**
 * `user.create.before` hook: builds the pre-insert payload (slug, settings,
 * visibility, lifecycle state, newsletter consent snapshot) and keeps the
 * admin plugin's injected `role` out of the row.
 *
 * @param user - The user about to be created.
 * @param context - The Better Auth endpoint context of the hook.
 * @returns The data merged over the user before insertion.
 */
export async function userCreateBefore(
    user: User & Record<string, unknown>,
    context: GenericEndpointContext | null
) {
    // Generate a unique slug from the user's display name or email
    const baseName = (user.name || user.email?.split('@')[0] || 'user')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    const slug = `${baseName}-${crypto.randomUUID().slice(0, 8)}`;

    // HOS-296: no real role here. This hook mutates the
    // PRE-insert payload, so it has no `user.id` yet and
    // cannot write a `user_role` row. The baseline USER hat
    // is granted from `userCreateAfter` below, which does
    // have the real id.
    //
    // The explicit `role: undefined` is LOAD-BEARING: the
    // admin plugin injects `{ role: defaultRole }` into every
    // user insert from its own `create.before` hook. Since
    // HOS-1932 the `users.role` column exists again, but only
    // to satisfy better-auth's schema validation; letting the
    // injected value through would store a "role" that looks
    // authoritative and can drift from `user_role`. User hooks
    // run after plugin hooks and their result is spread on
    // top, so `undefined` wins and `transformInput` drops it
    // (the field declares no `defaultValue`), keeping the
    // column NULL. See the `admin()` plugin block in `auth.ts`.
    return {
        data: {
            ...user,
            role: undefined,
            newsletterSignupConsent: await readSignupNewsletter({
                context,
                email: user.email
            }),
            slug,
            settings: DEFAULT_USER_SETTINGS,
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE'
        }
    };
}

/**
 * `user.create.after` hook: grants the baseline USER role (not swallowed),
 * captures the signup analytics event, attributes a referral, links anonymous conversations and syncs
 * the newsletter consent. Everything after the role grant is non-blocking.
 *
 * @param user - The user that was just created.
 * @param context - The Better Auth endpoint context of the hook.
 */
export async function userCreateAfter(
    user: User & Record<string, unknown>,
    context: GenericEndpointContext | null
): Promise<void> {
    logger.info({ userId: user.id, email: user.email }, 'New user created via Better Auth');

    // HOS-296: grant the baseline USER hat. This is the
    // first thing the hook does and the ONE step here that
    // is deliberately NOT swallowed, unlike every
    // non-blocking side effect below it.
    //
    // An account with zero hats resolves to zero permissions
    // — it can sign in and then do nothing, with no error
    // anywhere but a log line. It also makes `revokeRole`'s
    // "never strand an account with zero roles" guard (AC-5)
    // vacuous, because the invariant it protects was never
    // established. A failed signup the user can see beats a
    // successful signup that produced an unusable account.
    //
    // The grant COMPENSATES on failure by deleting the
    // just-committed `users` row — this hook runs after the
    // insert, so throwing alone would leave the email taken
    // on an unusable account. See
    // `lib/auth-signup-baseline-role.ts`, which owns that
    // logic (and its tests) because hooks declared inside
    // this `betterAuth()` call cannot be imported.
    //
    // Self-serve users are granted HOST later, when they
    // create or resume the host-onboarding draft; the owner
    // trial still starts on first publish. Granting HOST
    // here would skip the onboarding funnel state transition.
    await grantBaselineUserRole({ userId: user.id, email: user.email });

    // Product analytics: signup_completed (Umami). Fired
    // server-side so it covers BOTH email and OAuth signups
    // uniformly (the OAuth flow is a full redirect that
    // unmounts the web form) and exactly once per new user.
    // Non-blocking — see captureSignupCompleted.
    captureSignupCompleted({ userId: user.id, context });

    // HOS-3056: referral attribution from the `hospeda_ref` cookie. Covers
    // email and OAuth signups (both create the user through this hook).
    // Non-blocking — attributeSignupReferral never throws.
    await attributeSignupReferral({ userId: user.id, context });

    // Anonymous conversation linking (non-blocking)
    // Links all verified anonymous conversations where anonymousEmail matches
    // the newly registered user's email, setting userId on each unlinked row.
    try {
        const db = getDb();
        const pendingConversations = await db
            .select({ id: conversations.id })
            .from(conversations)
            .where(
                and(
                    eq(conversations.anonymousEmail, user.email),
                    eq(conversations.anonymousEmailVerified, true),
                    isNull(conversations.userId),
                    isNull(conversations.deletedAt)
                )
            );

        for (const conv of pendingConversations) {
            // Race guard: only update when userId is still null
            await db
                .update(conversations)
                .set({ userId: user.id })
                .where(and(eq(conversations.id, conv.id), isNull(conversations.userId)));
        }

        if (pendingConversations.length > 0) {
            logger.info(
                {
                    userId: user.id,
                    linkedCount: pendingConversations.length
                },
                'Linked anonymous conversations to new user'
            );
        }
    } catch (err) {
        // Registration MUST NOT fail because of this. Log and continue.
        logger.error(
            {
                err,
                userId: user.id
            },
            'Failed to link anonymous conversations on user registration'
        );
    }

    if (!isPartnerSignup()) await syncSignupNewsletter({ user, linkGuest: true });
}
