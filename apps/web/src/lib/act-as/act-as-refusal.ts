/**
 * @file act-as-refusal.ts
 * @description What the web does when the API stops an operation inside a customer's
 * account (HOS-354 §6.4): asks before a `CONFIRM` one and explains a `DENY` one.
 *
 * One place instead of one dialog per screen: `apiClient` calls it for its own requests
 * and {@link fetchActAs} covers the islands that call `fetch` themselves. The API decides;
 * this only reads its answer. Loaded on demand from `apiClient`.
 */

import {
    createTranslations,
    DEFAULT_LOCALE,
    isValidLocale,
    type SupportedLocale
} from '@/lib/i18n';
import { addToast } from '@/store/toast-store';

/** Header that carries the confirmation. */
export const ACT_AS_CONFIRM_HEADERS = { 'X-Act-As-Confirm': 'true' } as const;

const HANDLED_REASONS: readonly string[] = [
    'ACT_AS_FORBIDDEN',
    'ACT_AS_CONFIRMATION_REQUIRED',
    // The customer has not claimed the account: it can only be prepared (§6.7).
    'ACCOUNT_UNCLAIMED'
];

function currentLocale(): SupportedLocale {
    const segment = window.location?.pathname?.split('/')[1] ?? '';
    return isValidLocale(segment) ? segment : DEFAULT_LOCALE;
}

/** A write the person did not ask for (sent on load) is refused silently. */
function wasAskedFor(): boolean {
    return navigator.userActivation?.isActive ?? true;
}

/**
 * Handles a refusal.
 *
 * @param input.reason - `error.reason` of the answer.
 * @param input.path - Path of the operation; publishing says that it may start the trial.
 * @returns `true` when the operator confirmed and the request must be sent again with
 *   {@link ACT_AS_CONFIRM_HEADERS}.
 */
export async function resolveActAsRefusal({
    reason,
    path
}: {
    readonly reason: string | undefined;
    readonly path: string;
}): Promise<boolean> {
    if (!reason || !HANDLED_REASONS.includes(reason)) return false;
    const locale = currentLocale();
    const { t } = createTranslations(locale);
    if (reason === 'ACT_AS_FORBIDDEN') {
        if (wasAskedFor()) addToast({ type: 'warning', message: t('account.actAs.refused') });
        return false;
    }
    if (reason === 'ACCOUNT_UNCLAIMED') {
        if (wasAskedFor()) addToast({ type: 'warning', message: t('account.actAs.unclaimed') });
        return false;
    }
    const publishes = /\/(publish|reactivate)\/?$/.test(path);
    const { showConfirmationDialog } = await import('@/lib/forms/show-confirmation-dialog');
    return showConfirmationDialog({
        title: t('account.actAs.confirm.title'),
        message: t(publishes ? 'account.actAs.confirm.publish' : 'account.actAs.confirm.message'),
        confirmLabel: t('account.actAs.confirm.accept'),
        cancelLabel: t('account.ui.cancel'),
        locale
    });
}

/** `fetch` for an island that calls the API directly and may hit a `CONFIRM` operation. */
export async function fetchActAs(url: string, init: RequestInit): Promise<Response> {
    const response = await fetch(url, init);
    if (response.status !== 403 && response.status !== 409) return response;
    const body = (await response
        .clone()
        .json()
        .catch(() => null)) as { readonly error?: { readonly reason?: string } } | null;
    const confirmed = await resolveActAsRefusal({
        reason: body?.error?.reason,
        path: new URL(url, window.location.href).pathname
    });
    if (!confirmed) return response;
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(ACT_AS_CONFIRM_HEADERS)) headers.set(name, value);
    return fetch(url, { ...init, headers });
}
