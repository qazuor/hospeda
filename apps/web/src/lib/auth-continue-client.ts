/**
 * @file auth-continue-client.ts
 * @description Browser half of `/{lang}/auth/continuar/` (HOS-3226): applies
 * the account's language and theme, then replaces itself with the destination.
 *
 * Everything it needs arrives in `data-*` attributes the server already
 * validated, so nothing here reads the URL.
 */

import { clearCachedAuthMe } from '@/lib/auth-cache';
import { hardNavigate } from '@/lib/hard-navigate';
import type { SupportedLocale } from '@/lib/i18n';
import { localizePath } from '@/lib/locale-exemptions';
import { isLocaleValue } from '@/lib/locale-preference';
import { resolvePostAuthRedirectUrl } from '@/lib/post-auth-redirect';
import { applySignInPreferences } from '@/lib/sign-in-preferences';

/** Attribute that marks the page's root element. */
export const AUTH_CONTINUE_SELECTOR = '[data-auth-continue]';

/**
 * Finishes a sign-in. Runs once per element, and always navigates: a failure
 * while applying preferences only means the visitor keeps the page language.
 *
 * @param params.root - The page's root element, or `null` on any other page.
 */
export async function runAuthContinue({
    root
}: {
    readonly root: HTMLElement | null;
}): Promise<void> {
    if (!root || root.dataset.started) return;
    root.dataset.started = 'true';

    const { userId, pageLocale, savedLocale, destination, external } = root.dataset;
    if (!destination) return;
    const isExternal = external === 'true';

    let locale: SupportedLocale = isLocaleValue(pageLocale) ? pageLocale : 'es';
    try {
        // The tab may still hold the guest snapshot from before the sign-in.
        clearCachedAuthMe();
        if (userId) {
            ({ locale } = await applySignInPreferences({
                userId,
                pageLocale: locale,
                knownLocale: isLocaleValue(savedLocale) ? savedLocale : null
            }));
        }
    } catch {
        // Entering matters more than the preferences.
    }

    hardNavigate({
        href: resolvePostAuthRedirectUrl({
            target: isExternal ? destination : localizePath({ path: destination, locale }),
            currentOrigin: window.location.origin,
            externalRedirect: isExternal
        }),
        replace: true
    });
}
