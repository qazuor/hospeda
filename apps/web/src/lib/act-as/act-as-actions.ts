/**
 * @file act-as-actions.ts
 * @description Enters and leaves a customer's account (HOS-354 §6.3) and drops what the
 * browser keeps of the account that is left. Loaded on demand, never with every page.
 */

import type { AccountAccessEnterInput } from '@repo/schemas';
import { resetUser } from '@/lib/analytics/umami-client';
import { accountAccessApi } from '@/lib/api/endpoints-account-access';
import type { ApiError } from '@/lib/api/types';
import { clearCachedAuthMe } from '@/lib/auth-cache';
import type { SupportedLocale } from '@/lib/i18n';
import { clearAccountLocale } from '@/lib/locale-preference';
import { clearCachedPendingItems } from '@/lib/pending-items-cache';
import { clearThemeSyncMarker } from '@/lib/theme';
import { buildUrl } from '@/lib/urls';
import { announceAccountChange } from './act-as-state';

/** `null` when the browser is already navigating away. */
type ActAsFailure = ApiError | null;

function dropAccountState(): void {
    try {
        clearCachedAuthMe();
        clearCachedPendingItems();
        resetUser();
        clearThemeSyncMarker();
        clearAccountLocale();
    } catch {
        // Best effort: the full page load that follows starts from the new session.
    }
    announceAccountChange();
}

/** Enters an account and opens its Mi cuenta. */
export async function enterAccount({
    input,
    locale
}: {
    readonly input: AccountAccessEnterInput;
    readonly locale: SupportedLocale;
}): Promise<ActAsFailure> {
    const result = await accountAccessApi.enter(input);
    if (!result.ok) return result.error;
    dropAccountState();
    window.location.assign(buildUrl({ locale, path: 'mi-cuenta' }));
    return null;
}

/** Leaves the account. Back to the accounts page, or to sign in when their session ended. */
export async function leaveAccount({
    locale
}: {
    readonly locale: SupportedLocale;
}): Promise<ActAsFailure> {
    const result = await accountAccessApi.exit();
    if (!result.ok) return result.error;
    dropAccountState();
    const path = result.data.restored ? 'mi-cuenta/cuentas' : 'auth/signin';
    window.location.assign(buildUrl({ locale, path }));
    return null;
}
