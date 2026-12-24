/**
 * @file sign-in-preferences.ts
 * @description The one place that decides which language and theme a sign-in
 * ends with (HOS-3226, sections 6.2 and 6.4). `/auth/continuar/` runs it for
 * every flow that leaves the page; the partner claim forms, which sign in
 * without leaving it, call {@link applySessionPreferences}. An operator inside a
 * customer's account (HOS-354) goes through neither.
 *
 * - Saved on the account: that value wins.
 * - Nothing saved, language: what a guest picked, then the browser, then the
 *   page. The `preferred_locale` cookie does not count: it may hold the language
 *   of the previous account. A visitor who arrived through a link in a language that is not
 *   theirs therefore gets their own (owner decision D-2).
 * - Nothing saved, theme: what the visitor is seeing, light by default.
 *
 * Whatever was missing is saved. A failed read or save never blocks entry.
 */

import { readAccountPreferences, saveAccountPreferences } from '@/lib/account-preferences-api';
import {
    clearCachedAuthMe,
    preferenceOwnerId,
    resolveSession,
    updateCachedAccountLocale
} from '@/lib/auth-cache';
import type { SupportedLocale } from '@/lib/i18n';
import { readGuestLocaleChoice, rememberAccountLocale } from '@/lib/locale-preference';
import { applySignInThemeChoice, readStoredThemeChoice } from '@/lib/theme';
import { detectBrowserLocale } from '@/lib/visitor-locale';

/** Input of {@link applySignInPreferences}. */
export interface ApplySignInPreferencesInput {
    /** The user who just signed in. */
    readonly userId: string;
    /** Language of the page the sign-in happened on. */
    readonly pageLocale: SupportedLocale;
    /** Saved language already known from `/auth/me`, used if the read fails. */
    readonly knownLocale?: SupportedLocale | null;
}

/**
 * Resolves, applies and (when missing) saves the language and theme of the
 * account that just signed in.
 *
 * @param input - See {@link ApplySignInPreferencesInput}.
 * @returns The language the visitor must continue in.
 */
export async function applySignInPreferences({
    userId,
    pageLocale,
    knownLocale = null
}: ApplySignInPreferencesInput): Promise<{ readonly locale: SupportedLocale }> {
    const saved = await readAccountPreferences({ userId });

    // Unreadable is not "nothing saved": saving now could overwrite a real
    // choice, so only what is certain is applied.
    if (saved === null) {
        if (knownLocale) rememberAccountLocale({ locale: knownLocale });
        return { locale: knownLocale ?? pageLocale };
    }

    const locale =
        saved.languageWeb ?? readGuestLocaleChoice() ?? detectBrowserLocale() ?? pageLocale;
    const theme = saved.themeWeb ?? readStoredThemeChoice();

    applySignInThemeChoice({ userId, choice: theme });
    rememberAccountLocale({ locale });

    if (saved.languageWeb === null || saved.themeWeb === null) {
        await saveAccountPreferences({
            userId,
            preferences: {
                ...(saved.languageWeb === null ? { languageWeb: locale } : {}),
                ...(saved.themeWeb === null ? { themeWeb: theme } : {})
            }
        });
    }
    updateCachedAccountLocale({ locale });
    return { locale };
}

/**
 * Same resolution for a form that signs in without leaving its page. Finds the
 * new session itself and never throws, so the form can always continue. The
 * page is not reloaded: the language applies from the next navigation.
 *
 * @param params.pageLocale - Language of the current page.
 */
export async function applySessionPreferences({
    pageLocale
}: {
    readonly pageLocale: SupportedLocale;
}): Promise<void> {
    try {
        clearCachedAuthMe();
        const session = await resolveSession();
        const userId = preferenceOwnerId(session);
        if (!userId) return;
        await applySignInPreferences({
            userId,
            pageLocale,
            knownLocale: session.languageWeb
        });
    } catch {
        // Preferences are secondary to the sign-in that already succeeded.
    }
}
