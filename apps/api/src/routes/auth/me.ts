import { UserModel } from '@repo/db';
import {
    AuthMeResponseSchema,
    type LanguageEnum,
    LanguageEnumSchema,
    PermissionEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { hasOperatorCookie } from '../../services/account-access/account-access';
import { createGuestActor, isGuestActor } from '../../utils/actor';
import { probeBusinessOwnership } from '../../utils/business-ownership';
import { apiLogger } from '../../utils/logger';
import { createSimpleRoute } from '../../utils/route-factory';

/** The per-account values `/auth/me` reads from the stored user row. */
interface AccountRowFlags {
    readonly passwordChangeRequired: boolean;
    readonly languageWeb: LanguageEnum | null;
}

/**
 * Reads the stored user row once for the two values that come from it.
 *
 * The row is read directly, never from the session: `session.cookieCache` can
 * serve `settings` up to five minutes old, so a language saved a moment ago
 * would be reported stale and the web would bounce back to the old one
 * (HOS-3226). It is also the RAW value, so an account that never chose a
 * language answers `null` instead of an invented default.
 *
 * An account must change its password when the `mustChangePassword` column says
 * so (HOS-4431). The old `adminInfo.passwordChangeRequired` copy still counts
 * during this release, so an account flagged before the migration is asked too.
 *
 * Non-blocking: an unreadable row answers as "nothing required, nothing saved".
 *
 * @param input - `{ userId, checkPasswordChange }`.
 * @returns The password-change flag and the saved web language.
 */
async function readAccountRowFlags({
    userId,
    checkPasswordChange
}: {
    readonly userId: string;
    readonly checkPasswordChange: boolean;
}): Promise<AccountRowFlags> {
    try {
        const dbUser = await new UserModel().findById(userId);
        // The column is on the row but not in the `User` type.
        const mustChangePassword =
            (dbUser as { readonly mustChangePassword?: unknown } | null)?.mustChangePassword ===
            true;
        const language = LanguageEnumSchema.safeParse(dbUser?.settings?.languageWeb);
        return {
            passwordChangeRequired:
                checkPasswordChange &&
                (mustChangePassword || Boolean(dbUser?.adminInfo?.passwordChangeRequired)),
            languageWeb: language.success ? language.data : null
        };
    } catch {
        return { passwordChangeRequired: false, languageWeb: null };
    }
}

/**
 * Builds the `/auth/me` payload from the actor the middleware resolved.
 *
 * Exported standalone so it is unit-testable against a mocked `Context`
 * without booting Hono, following the same precedent as the host-trade
 * protected routes.
 *
 * @param c - The request context carrying the resolved actor.
 * @returns The actor, its auth status, and the derived account flags.
 */
export async function handleAuthMe(c: Context) {
    try {
        // Get actor from context (set by actor middleware)
        const actor = c.get('actor');
        const actAs = c.get('actAs');

        // Check if user is authenticated by checking if actor is not a guest
        const isAuthenticated = !isGuestActor(actor);

        // Return all permissions for authenticated users.
        // Permissions are public knowledge to the user themselves and needed
        // for client-side feature gating (e.g. admin panel access checks).
        const filteredActor = actor;

        // `passwordChangeRequired` only applies to admin panel users; the saved
        // web language (HOS-3226) applies to every signed-in account.
        const hasAdminAccess = actor.permissions.includes(PermissionEnum.ACCESS_PANEL_ADMIN);
        const { passwordChangeRequired, languageWeb } = isAuthenticated
            ? await readAccountRowFlags({
                  userId: actor.id,
                  checkPasswordChange: hasAdminAccess
              })
            : { passwordChangeRequired: false, languageWeb: null };

        // Whether this account owns a directory listing (H-158).
        //
        // Resolved HERE and not in `actorMiddleware`, deliberately: that
        // middleware runs on EVERY authenticated API request, so a lookup
        // added there would be paid by the whole platform. `/auth/me` is
        // read once per protected page render by the web middleware, which
        // is exactly — and only — where the answer is needed. Same
        // placement, and same reasoning, as the account row read above.
        //
        // Non-blocking: an account whose listing cannot be read is treated
        // as owning none. The consequence is a missing nav entry, never a
        // broken account page, and the entry reappears on the next render.
        //
        // Same placement and reasoning for whether it owns a LIVE partner
        // listing (HOS-2551). A revoked or soft-deleted partner does not count
        // (`ownsActivePartner`, a one-row indexed existence check).
        //
        // Both probes live in `probeBusinessOwnership` (HOS-2562), shared with
        // the MCP «real client» gate so the web and the API read one answer.
        const { ownsHostTradeListing, ownsPartner } = isAuthenticated
            ? await probeBusinessOwnership({ actor })
            : { ownsHostTradeListing: false, ownsPartner: false };

        const result = {
            actor: filteredActor,
            isAuthenticated,
            passwordChangeRequired,
            ownsHostTradeListing,
            ownsPartner,
            languageWeb,
            actingAs: actAs
                ? {
                      name: actor.name ?? null,
                      email: actor.email ?? '',
                      expiresAt: actAs.expiresAt
                  }
                : null,
            canReturnToOwnAccount: !isAuthenticated && hasOperatorCookie(c)
        };
        apiLogger.debug({ message: 'AuthMe: Returning result', result });
        return result;
    } catch (error) {
        apiLogger.error({ message: 'Error in /auth/me', error });
        // Degrade to a guest, and to the SAME shape as the happy path.
        // Returning a narrower object here made the handler's return type a
        // union, so every consumer had to narrow before reading a flag that is
        // always present in practice — and any consumer that skipped the
        // narrowing would read `undefined` where it expects a boolean.
        return {
            actor: createGuestActor(),
            isAuthenticated: false,
            passwordChangeRequired: false,
            ownsHostTradeListing: false,
            ownsPartner: false,
            languageWeb: null,
            actingAs: null,
            canReturnToOwnAccount: false
        };
    }
}

export const authMeRoute = createSimpleRoute({
    method: 'get',
    path: '/me',
    summary: 'Current authenticated actor',
    description: 'Returns current actor resolved by middleware and auth status.',
    tags: ['Auth'],
    options: { skipAuth: true }, // Skip auth middleware to check auth status
    responseSchema: AuthMeResponseSchema,
    handler: async (c) => handleAuthMe(c)
});
