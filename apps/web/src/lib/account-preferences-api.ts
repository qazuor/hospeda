/**
 * @file account-preferences-api.ts
 * @description Reads and saves the web language and theme of the signed-in
 * account (HOS-3226). Neither function throws: a preference must never block
 * the visitor, so the caller decides what a failure means.
 */

import { getApiUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { isLocaleValue } from '@/lib/locale-preference';
import { isThemeChoice, type ThemeChoice } from '@/lib/theme';

/** How long a preference request may hold the visitor. */
const REQUEST_TIMEOUT_MS = 5_000;

/** The web preferences of an account. `null` means "never chosen". */
export interface AccountWebPreferences {
    readonly languageWeb: SupportedLocale | null;
    readonly themeWeb: ThemeChoice | null;
}

function userUrl({ userId }: { readonly userId: string }): string {
    return `${getApiUrl().replace(/\/$/, '')}/api/v1/protected/users/${userId}`;
}

/**
 * Reads the raw saved preferences.
 *
 * @param params.userId - The signed-in user.
 * @returns The preferences, or `null` when they could not be read.
 */
export async function readAccountPreferences({
    userId
}: {
    readonly userId: string;
}): Promise<AccountWebPreferences | null> {
    try {
        const response = await fetch(userUrl({ userId }), {
            credentials: 'include',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!response.ok) return null;
        const body = (await response.json()) as {
            readonly data?: {
                readonly settings?: {
                    readonly languageWeb?: unknown;
                    readonly themeWeb?: unknown;
                } | null;
            } | null;
        };
        if (!body.data) return null;
        const { languageWeb, themeWeb } = body.data.settings ?? {};
        return {
            languageWeb: isLocaleValue(languageWeb) ? languageWeb : null,
            themeWeb: isThemeChoice(themeWeb) ? themeWeb : null
        };
    } catch {
        return null;
    }
}

/**
 * Saves the given preferences, leaving every other setting alone.
 *
 * @param params.userId - The signed-in user.
 * @param params.preferences - Only the values to change.
 * @returns `true` when the API accepted them.
 */
export async function saveAccountPreferences({
    userId,
    preferences
}: {
    readonly userId: string;
    readonly preferences: {
        readonly languageWeb?: SupportedLocale;
        readonly themeWeb?: ThemeChoice;
    };
}): Promise<boolean> {
    try {
        const response = await fetch(userUrl({ userId }), {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ settings: preferences }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        return response.ok;
    } catch {
        return false;
    }
}
