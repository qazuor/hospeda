/**
 * @file AuthedPreferenceSync.client.tsx
 * @description Keeps a signed-in visitor's theme in step with their account.
 * Renders nothing.
 *
 * - On mount it WAITS for the session to be known (`resolveSession`), then
 *   applies the saved theme once per user and session. It used to look at the
 *   cache once and give up, so on a session-blind page it often ran before
 *   `/auth/me` had answered and the saved theme never arrived (HOS-2117).
 *   The same answer fills `accountLocale` for sessions opened before HOS-3226
 *   (see `auth-cache.ts`).
 * - On `preferences:change` it saves a theme change to the account. A language
 *   change is NOT saved here: `LanguageSwitcher` must await that save before
 *   it navigates, so it does it itself.
 *
 * A failed save shows a toast and keeps the local theme, which is already
 * applied. Guests are ignored; `GuestPreferenceNudge` handles them.
 */

import { useEffect } from 'react';
import { readAccountPreferences, saveAccountPreferences } from '@/lib/account-preferences-api';
import { resolveSession } from '@/lib/auth-cache';
import { createTranslations, DEFAULT_LOCALE, isValidLocale } from '@/lib/i18n';
import { isThemeChoice, isThemeSynced, markThemeSynced, syncSavedThemeChoice } from '@/lib/theme';
import { addToast } from '@/store/toast-store';

interface PreferenceChangeDetail {
    readonly kind: 'theme' | 'locale';
    readonly value: string;
}

function showSaveError(): void {
    const pageLocale = document.documentElement.getAttribute('data-locale') ?? '';
    const { t } = createTranslations(isValidLocale(pageLocale) ? pageLocale : DEFAULT_LOCALE);
    addToast({ type: 'error', message: t('ui.preferenceErrors.themeNotSaved') });
}

async function persistTheme({ value }: { readonly value: string }): Promise<void> {
    if (!isThemeChoice(value)) return;
    const session = await resolveSession();
    if (!session.isAuthenticated || !session.user) return;

    const userId = session.user.id;
    // A signed-in toggle wins over the saved value for the rest of the
    // session, even if the save is still in flight on the next page.
    markThemeSynced({ userId });
    if (!(await saveAccountPreferences({ userId, preferences: { themeWeb: value } }))) {
        showSaveError();
    }
}

/**
 * AuthedPreferenceSync — silent background sync for authenticated users.
 *
 * @example
 * ```astro
 * <AuthedPreferenceSync client:idle />
 * ```
 */
export function AuthedPreferenceSync(): null {
    useEffect(() => {
        // Set synchronously by a toggle, so a slow load can never undo it.
        let isThemeTouched = false;
        let isCancelled = false;

        const loadSavedTheme = async (): Promise<void> => {
            const session = await resolveSession();
            if (!session.isAuthenticated || !session.user) return;
            const userId = session.user.id;
            if (isThemeTouched || isThemeSynced({ userId })) return;

            const saved = await readAccountPreferences({ userId });
            // Unreadable: keep the local theme, the next page load retries.
            if (saved === null || isThemeTouched || isCancelled) return;
            syncSavedThemeChoice({ userId, savedChoice: saved.themeWeb });
        };

        const handle = (event: Event) => {
            const detail = (event as CustomEvent<PreferenceChangeDetail>).detail;
            if (detail?.kind !== 'theme') return;
            isThemeTouched = true;
            void persistTheme({ value: detail.value });
        };

        window.addEventListener('preferences:change', handle);
        void loadSavedTheme();
        return () => {
            isCancelled = true;
            window.removeEventListener('preferences:change', handle);
        };
    }, []);

    return null;
}
