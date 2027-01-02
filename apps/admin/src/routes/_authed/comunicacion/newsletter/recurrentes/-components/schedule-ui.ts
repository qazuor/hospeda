import type { useTranslations } from '@/hooks/use-translations';
import { ApiError, translateAdminApiError } from '@/lib/errors';

/** Translation namespace for recurring newsletter pages. */
export const scheduleKey = 'admin-pages.marketing.newsletter.schedules';

/** Argentina time zone shared by schedule inputs and outputs. */
export const scheduleZone = 'America/Argentina/Buenos_Aires';

/** Display a schedule instant in Argentina local time. */
export function slotLabel({
    instant,
    locale
}: Readonly<{ instant: string | Date | null; locale: string }>) {
    return instant
        ? new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium',
              timeStyle: 'short',
              hourCycle: 'h23',
              timeZone: scheduleZone
          }).format(new Date(instant))
        : '—';
}

/** Format an existing boundary for the local date/time input. */
export function boundaryInput({ instant }: Readonly<{ instant?: string | Date | null }>) {
    return instant
        ? new Intl.DateTimeFormat('sv-SE', {
              timeZone: scheduleZone,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              hourCycle: 'h23',
              minute: '2-digit'
          })
              .format(new Date(instant))
              .replace(' ', 'T')
        : '';
}

/** Serialize an Argentina wall-clock boundary without using the browser time zone. */
export function boundaryValue({ value }: Readonly<{ value: string }>) {
    return value ? `${value}:00-03:00` : null;
}

/** Translate API reason codes instead of showing backend conflict messages. */
export function scheduleErrorMessage({
    error,
    t
}: Readonly<{ error: unknown; t: ReturnType<typeof useTranslations>['t'] }>) {
    const body = error instanceof ApiError ? error.body : undefined;
    const nested = body && typeof body === 'object' && 'error' in body ? body.error : undefined;
    const reason =
        nested &&
        typeof nested === 'object' &&
        'reason' in nested &&
        typeof nested.reason === 'string'
            ? nested.reason
            : undefined;
    return translateAdminApiError({
        error:
            error instanceof ApiError
                ? { code: error.code, status: error.status, reason }
                : undefined,
        t,
        fallback: t(`${scheduleKey}.error`)
    });
}
