import type { TranslationKey } from '@repo/i18n';
import { ApiError } from '@/lib/errors';

/** The text for a settings request the API refused: 403 and 400 are told apart. */
export function settingsErrorKey({ error }: { readonly error: unknown }): TranslationKey {
    const status = error instanceof ApiError ? error.status : undefined;
    if (status === 403) return 'admin-billing.agreements.settings.errors.forbidden';
    if (status === 400) return 'admin-billing.agreements.settings.errors.invalid';
    return 'admin-billing.agreements.settings.errors.generic';
}
