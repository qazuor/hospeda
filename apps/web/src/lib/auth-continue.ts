/**
 * @file auth-continue.ts
 * @description Shared helper that sends every web sign-in through
 * `/{lang}/auth/continuar/` (HOS-3226, section 6.4).
 *
 * Password, OAuth and the verification link create a session in three different
 * ways, but all of them hand somebody a URL to land on. That URL is always
 * built here, so the saved language and theme are applied in one place.
 * `test/static-guards/sign-in-through-continue.guard.test.ts` fails when a new
 * sign-in path skips it.
 *
 * The destination is attacker-controlled query input at BOTH ends: it is
 * validated before the URL is built and again by the page that reads it.
 */

import { validateCallbackUrl } from '@/lib/auth-callback';
import { resolveSafeReturnPath } from '@/lib/auth-redirect';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrlWithParams } from '@/lib/urls';

/** Where a sign-in ends, already validated. */
export type SignInDestination =
    | {
          /** A path on this site. */
          readonly kind: 'internal';
          readonly path: string;
      }
    | {
          /** An allowlisted absolute URL on another Hospeda app (the admin). */
          readonly kind: 'external';
          readonly url: string;
      };

/**
 * Builds the `/auth/continuar/` path for a destination.
 *
 * @param params.locale - Language of the page the sign-in starts on.
 * @param params.destination - The validated destination.
 * @returns A root-relative path. Anchor it on the site origin where an absolute
 *   URL is needed (the verification email).
 */
export function buildAuthContinuePath({
    locale,
    destination
}: {
    readonly locale: SupportedLocale;
    readonly destination: SignInDestination;
}): string {
    return buildUrlWithParams({
        locale,
        path: 'auth/continuar',
        params:
            destination.kind === 'external'
                ? { callbackUrl: destination.url }
                : { returnUrl: destination.path }
    });
}

/** Input of {@link resolveSignInDestination}. */
export interface ResolveSignInDestinationInput {
    /** Raw `returnUrl`. */
    readonly rawReturn: string;
    /** Raw `callbackUrl`. Wins over `rawReturn` when it is allowlisted. */
    readonly rawCallbackUrl: string;
    readonly locale: SupportedLocale;
    readonly siteUrl: string;
    readonly adminUrl: string | undefined;
    readonly isProduction: boolean;
}

/**
 * Validates the raw destination parameters. Anything unsafe falls back to the
 * account home. A `callbackUrl` on this very site becomes an internal path, so
 * it gets the account language like any other page.
 *
 * @param input - See {@link ResolveSignInDestinationInput}.
 * @returns The safe destination.
 */
export function resolveSignInDestination({
    rawReturn,
    rawCallbackUrl,
    locale,
    siteUrl,
    adminUrl,
    isProduction
}: ResolveSignInDestinationInput): SignInDestination {
    const callbackUrl = rawCallbackUrl
        ? validateCallbackUrl({ url: rawCallbackUrl, siteUrl, adminUrl, isProduction })
        : null;
    if (!callbackUrl) {
        return { kind: 'internal', path: resolveSafeReturnPath({ rawReturn, locale }) };
    }
    const parsed = new URL(callbackUrl);
    if (!URL.canParse(siteUrl) || parsed.origin !== new URL(siteUrl).origin) {
        return { kind: 'external', url: callbackUrl };
    }
    return {
        kind: 'internal',
        path: resolveSafeReturnPath({
            rawReturn: `${parsed.pathname}${parsed.search}${parsed.hash}`,
            locale
        })
    };
}
