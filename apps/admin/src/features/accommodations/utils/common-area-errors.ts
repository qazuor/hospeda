/**
 * What the team reads when a change to the common areas of a listing is refused or nobody knows how
 * it ended (HOS-55, U13.4).
 */
import type { TranslationKey } from '@repo/i18n';
import {
    isApiError,
    parseApiValidationErrors,
    readApiRefusal,
    translateAdminApiError
} from '@/lib/errors';
import type { AdminTranslate, UnitFailure } from './unit-errors';
import { mayHaveHappened, UnitWriteError, type UnitWriteErrorKind } from './unit-write-error';

const ROOT = 'admin-pages.accommodations.commonAreas.errors';

/** The text of each thing the panel found out by itself. */
const WRITE_ERRORS: Readonly<Record<UnitWriteErrorKind, TranslationKey>> = {
    offline: 'admin-pages.accommodations.units.errors.offline',
    listUnread: 'admin-pages.accommodations.units.errors.listUnread',
    notAdded: `${ROOT}.notSaved`,
    unconfirmedAddition: 'admin-pages.accommodations.units.errors.unconfirmedAddition',
    groupAlreadyCreated: 'admin-pages.accommodations.units.errors.groupAlreadyCreated',
    unitsAlreadyAdded: 'admin-pages.accommodations.units.errors.unitsAlreadyAdded',
    areaAlreadyCreated: `${ROOT}.areaAlreadyCreated`
};

/** A refused change to an area. */
export interface CommonAreaFailure extends UnitFailure {
    /** The area is not there any more: nothing can be saved on it. */
    readonly isGone: boolean;
}

/**
 * Explains a refused change, and what to do about it.
 *
 * @param input.error - What the call threw
 * @param input.t - Translations of the panel
 */
export function describeCommonAreaError({
    error,
    t
}: {
    readonly error: unknown;
    readonly t: AdminTranslate;
}): CommonAreaFailure {
    const tell = (
        message: string,
        extra: Partial<Omit<CommonAreaFailure, 'message'>> = {}
    ): CommonAreaFailure => ({
        message,
        fieldErrors: {},
        isStale: false,
        isGone: false,
        ...extra
    });

    if (error instanceof UnitWriteError) return tell(t(WRITE_ERRORS[error.kind], error.params));
    if (mayHaveHappened(error)) return tell(t(`${ROOT}.unconfirmed`));

    const refusal = readApiRefusal(error);
    if (refusal?.code === 'STALE_VERSION') return tell(t(`${ROOT}.stale`), { isStale: true });
    if (refusal?.status === 404) return tell(t(`${ROOT}.gone`), { isGone: true });
    if (refusal?.code === 'FORBIDDEN' && !refusal.reason) return tell(t(`${ROOT}.forbidden`));

    const fieldErrors = parseApiValidationErrors({
        error: isApiError(error) ? error.body : null,
        t: (key, params) => t(key as TranslationKey, params)
    });
    if (Object.keys(fieldErrors).length > 0) return tell(t(`${ROOT}.fields`), { fieldErrors });
    return tell(
        translateAdminApiError({
            error: refusal && { code: refusal.code, reason: refusal.reason ?? undefined },
            t
        })
    );
}
