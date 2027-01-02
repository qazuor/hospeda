/**
 * @file change-listing-kind-errors.ts
 * @description What an owner is told when `PUT /family` does not answer with the
 * change (HOS-55). Pure: the API's own message is never shown.
 */

import type { ApiError } from '@/lib/api/types';
import type { TranslationFn } from '@/lib/i18n';

const ROOT = 'accommodation-units.create.change.error';

/** What the screen does with a refusal. */
export type ChangeKindFailure =
    /** The listing was published before: the button gives way to a text. */
    | { readonly kind: 'locked' }
    /** Units would be deleted: the owner confirms first. */
    | { readonly kind: 'discard'; readonly unitCount: number }
    | {
          readonly kind: 'message';
          readonly message: string;
          /** Reloading shows how the listing ended up. */
          readonly canReload: boolean;
      };

const readString = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * Reads a refusal of the change.
 *
 * @param input.error - What the API client answered
 * @param input.t - Translations of the page
 * @returns What to show
 */
export function readChangeKindFailure({
    error,
    t
}: {
    readonly error: ApiError;
    readonly t: TranslationFn;
}): ChangeKindFailure {
    const { status } = error;
    const code = error.reason ?? error.code;
    const details = (error.details ?? {}) as Readonly<Record<string, unknown>>;
    const say = (
        key: string,
        params?: Record<string, unknown>,
        canReload = false
    ): ChangeKindFailure => ({
        kind: 'message',
        message: t(`${ROOT}.${key}`, undefined, params),
        canReload
    });

    if (code === 'FAMILY_LOCKED') return { kind: 'locked' };
    if (code === 'UNITS_WOULD_BE_DISCARDED' && typeof details.unitCount === 'number') {
        return { kind: 'discard', unitCount: details.unitCount };
    }
    if (code === 'FAMILY_INCOMPATIBLE_GROUPS' && Array.isArray(details.groupNames)) {
        return say('incompatibleGroups', { names: details.groupNames.map(readString).join(', ') });
    }
    if (code === 'CALENDAR_ALREADY_CONNECTED') {
        return say('calendar', { listingName: readString(details.listingName) });
    }
    if (code === 'FAMILY_NOT_AVAILABLE') return say('notAvailable');
    if (code === 'TYPE_NOT_ALLOWED_FOR_FAMILY') return say('typeNotAllowed');
    // The only values the API itself refuses are the ones a first unit cannot store.
    if (code === 'VALIDATION_ERROR') return say('doesNotFit');
    if (code === 'ALREADY_EXISTS' || code === 'STALE_VERSION') return say('changed', {}, true);
    if (status === 401) return say('session');
    if (status === 403) return say('forbidden');
    if (status === 404) return say('gone');
    if (status === 429) return say('tooMany');
    // No answer, or a server failure: the change may or may not have been made.
    if (status === 0 || status === 408 || status >= 500) return say('unconfirmed', {}, true);
    return say('generic');
}
