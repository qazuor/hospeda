import { isApiContractError, translateRefusalReason } from '@/lib/errors';

/**
 * For `onSaveError` of a screen with its own failure text: the API's reason, else that
 * text. Answers `undefined` for an unreadable answer, which the form names itself.
 */
export function refusalOr({
    error,
    t,
    fallback
}: {
    readonly error: unknown;
    readonly t: Parameters<typeof translateRefusalReason>[0]['t'];
    readonly fallback: string;
}): string | undefined {
    return isApiContractError(error) ? undefined : translateRefusalReason({ error, t, fallback });
}
