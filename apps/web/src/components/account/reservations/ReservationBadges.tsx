/**
 * @file ReservationBadges.tsx
 * @description The group line and the birthday badge of one reservation row in the venue's
 * panel (HOS-2277 / HOS-2278), extracted from `VenueReservationsPanel`.
 *
 * A named group is ONE row: "<name>, 7 de 12 confirmados". The venue gets the count only:
 * never a member's name, id or email (privacy: the people behind the group are the
 * organizer's business). A birthday request carries a badge with the benefit promised AT
 * THE TIME of the request (a snapshot) and, when the benefit needs it, "Pedir DNI". The
 * venue's own words are rendered as text.
 *
 * @module components/account/reservations/ReservationBadges
 */

import { ConfettiIcon } from '@repo/icons';
import { StatusPill } from '@/components/account/ui';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { resolveI18nText } from '@/lib/resolve-i18n-text';
import type { OwnerReservation } from '@/lib/venue-reservations/reservation-view';

/** Props of {@link ReservationBadges}. */
export interface ReservationBadgesProps {
    readonly locale: SupportedLocale;
    readonly reservation: Pick<OwnerReservation, 'group' | 'isBirthday' | 'birthday'>;
}

/**
 * Renders the group line and the birthday badge of a reservation, or nothing when it has none.
 *
 * @param props - See {@link ReservationBadgesProps}.
 */
export function ReservationBadges({ locale, reservation }: ReservationBadgesProps) {
    const { t } = createTranslations(locale);
    const { group, isBirthday, birthday } = reservation;
    if (!group && !isBirthday) return null;
    const benefitTitle = birthday ? resolveI18nText(birthday.titleI18n, locale) : '';
    return (
        <div data-testid="reservation-badges">
            {group && (
                <p data-testid="reservation-group">
                    <strong>
                        {t('venue.group.panel.confirmed', undefined, {
                            name: group.name,
                            confirmed: group.confirmed,
                            size: group.size
                        })}
                    </strong>
                </p>
            )}
            {isBirthday && (
                <p data-testid="reservation-birthday">
                    <StatusPill tone="info">
                        <ConfettiIcon
                            size={14}
                            aria-hidden="true"
                        />{' '}
                        {t('venue.birthday.panel.badge')}
                    </StatusPill>
                    {benefitTitle && (
                        <>
                            {' '}
                            {t('venue.birthday.panel.benefit', undefined, { title: benefitTitle })}
                        </>
                    )}
                    {birthday?.requiresId && (
                        <>
                            {' '}
                            <StatusPill tone="warning">
                                {t('venue.birthday.panel.requiresId')}
                            </StatusPill>
                        </>
                    )}
                </p>
            )}
        </div>
    );
}
