/**
 * Pure decision logic for the `/_authed` route guard.
 *
 * Extracted from the TanStack Router `beforeLoad` callback so it can be unit
 * tested without mocking TanStack Router internals or the `redirect()` API.
 *
 * HOS-2766: the admin keeps its own Better Auth session, its own login page
 * (`/auth/signin`, D-1) and its own access-denied page (`/auth/forbidden`,
 * D-8). Every decision is an in-admin, relative target; nothing points at the
 * web app any more (before HOS-2766 a guest went to the web signin and a user
 * without panel access to the web's `/{lang}/acceso-denegado/`).
 *
 * HOS-609 still holds: an authenticated user who lacks `ACCESS_PANEL_ADMIN`
 * gets ONE outcome regardless of which roles they hold. The decision never
 * reads the role set, only whether panel access is granted.
 *
 * Authenticated users with full access continue normally, with the existing
 * `passwordChangeRequired` short-circuit honored before allow.
 *
 * @module _authed.guard
 */

import { PermissionEnum } from '@repo/schemas';
import type { AuthState } from '@/lib/auth-session';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

/**
 * Arguments for {@link decideAuthedGuard}. RO-RO.
 */
export interface DecideAuthedGuardArgs {
    readonly authState: AuthState;
    /** The admin path the visitor requested (relative, e.g. `/catalogo/alojamientos`). */
    readonly pathname: string;
}

/**
 * Outcome of the guard decision. The route's `beforeLoad` translates this
 * descriptor into the appropriate `redirect()` call (or simply returns the
 * auth state for the `allow` case).
 */
export type GuardDecision =
    | { readonly kind: 'allow'; readonly authState: AuthState }
    /** The session could not be read (HOS-4465): neither let in nor sent to the login. */
    | { readonly kind: 'session-unreadable' }
    | {
          readonly kind: 'redirect-signin';
          /** The admin's own login page (HOS-2766 D-1). */
          readonly to: typeof ADMIN_ROUTES.signin.list;
          /**
           * The requested admin path, so the login returns there. Relative on
           * purpose: the signin page accepts only paths starting with `/` (and
           * not `//`), so an absolute URL could never be honoured anyway.
           */
          readonly search: { readonly redirect: string };
      }
    | {
          readonly kind: 'redirect-change-password';
      }
    | {
          /**
           * The admin's own `/auth/forbidden` page (HOS-2766 D-8): it shows the
           * email of the ADMIN session and lets the user sign out of it without
           * touching the web session.
           */
          readonly kind: 'redirect-forbidden';
      };

/**
 * Decide what the `/_authed` guard should do based on the resolved auth state
 * and request context.
 *
 * Pure function — no side effects, no `redirect()` calls. The caller is
 * responsible for translating the returned descriptor into a TanStack Router
 * redirect (or for letting the request proceed when the decision is `allow`).
 *
 * @param args - {@link DecideAuthedGuardArgs}
 * @returns Guard decision descriptor.
 */
export const decideAuthedGuard = ({
    authState,
    pathname
}: DecideAuthedGuardArgs): GuardDecision => {
    if (authState.isUnreadable) {
        return { kind: 'session-unreadable' };
    }

    if (!authState.isAuthenticated) {
        return {
            kind: 'redirect-signin',
            to: ADMIN_ROUTES.signin.list,
            search: { redirect: pathname }
        };
    }

    const hasPanelAccess = authState.permissions.includes(PermissionEnum.ACCESS_PANEL_ADMIN);

    if (!hasPanelAccess) {
        // HOS-609: one outcome regardless of role — see this module's JSDoc.
        return { kind: 'redirect-forbidden' };
    }

    if (authState.passwordChangeRequired) {
        return { kind: 'redirect-change-password' };
    }

    return { kind: 'allow', authState };
};
