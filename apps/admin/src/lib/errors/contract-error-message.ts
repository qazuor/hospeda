import type { TranslationKey } from '@repo/i18n';
import type { ApiContractError } from './api-contract-error';

/** Explains whether a failed response leaves the result of a write uncertain. */
export function contractErrorMessage({
    error,
    t
}: {
    readonly error: ApiContractError;
    readonly t: (key: TranslationKey) => string;
}): string {
    const method = error.method.toUpperCase();
    return method === 'GET' || method === 'HEAD'
        ? t('admin-common.toastErrors.api.contractRead')
        : t('admin-common.toastErrors.api.contractWrite');
}
