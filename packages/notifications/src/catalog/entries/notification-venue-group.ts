/**
 * Catalog entries of the three venue group notices (HOS-2277). Spread into
 * `NOTIFICATION_COMMUNITY_ENTRIES`. Every entry has a Spanish scenario;
 * `venue_group_joined` also has English and Portuguese ones so the previewer
 * shows the three languages.
 *
 * @module catalog/entries/notification-venue-group
 */

import {
    buildVenueGroupNoticeSubject,
    type VenueGroupNoticeKind
} from '../../templates/venue-reservation/venue-group-notice.js';
import { NotificationType, type VenueGroupNoticePayload } from '../../types/notification.types.js';
import { defineNotificationEntry } from '../define-entry.js';
import { SAMPLE_RECIPIENT, SAMPLE_SITE_URL } from '../sample-data.js';
import type { EmailCatalogEntry } from '../types.js';

const SAMPLE_VENUE = 'Parrilla Don José (ejemplo)';
const SAMPLE_GROUP = 'Despedida de Sofi (ejemplo)';
const SAMPLE_MEMBER = 'Martina Gómez (ejemplo)';
/** The link follows the scenario's locale, like the mail's layout does (HOS-3196). */
const actionUrl = (locale: string): string => `${SAMPLE_SITE_URL}/${locale}/mi-cuenta/reservas/`;

/** Builds the sample input of one group notice in one locale. */
function sample(args: {
    readonly type: VenueGroupNoticePayload['type'];
    readonly kind: VenueGroupNoticeKind;
    readonly locale: 'es' | 'en' | 'pt';
    readonly memberName?: string;
    readonly cancelledBy?: 'VENUE' | 'ORGANIZER';
}): VenueGroupNoticePayload {
    return {
        ...SAMPLE_RECIPIENT,
        type: args.type,
        locale: args.locale,
        noticeSubject: buildVenueGroupNoticeSubject({
            locale: args.locale,
            kind: args.kind,
            groupName: SAMPLE_GROUP,
            venueName: SAMPLE_VENUE,
            memberName: args.memberName,
            cancelledBy: args.cancelledBy
        }).subject,
        groupName: SAMPLE_GROUP,
        venueName: SAMPLE_VENUE,
        serviceDate: '2026-12-26',
        arrivalTime: '21:30',
        actionUrl: actionUrl(args.locale),
        ...(args.memberName ? { memberName: args.memberName } : {}),
        ...(args.cancelledBy ? { cancelledBy: args.cancelledBy } : {})
    };
}

/** One localised scenario of the organizer's "joined" notice. */
function joinedScenario(args: { readonly locale: 'es' | 'en' | 'pt'; readonly label: string }) {
    return {
        id: args.locale,
        label: args.label,
        locale: args.locale,
        input: sample({
            type: NotificationType.VENUE_GROUP_JOINED,
            kind: 'joined',
            locale: args.locale,
            memberName: SAMPLE_MEMBER
        })
    };
}

/** The three group notices. */
export const NOTIFICATION_VENUE_GROUP_ENTRIES: readonly EmailCatalogEntry[] = [
    defineNotificationEntry<VenueGroupNoticePayload>({
        type: NotificationType.VENUE_GROUP_JOINED,
        name: 'Alguien se sumó al grupo (al organizador)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            joinedScenario({ locale: 'es', label: 'Español' }),
            joinedScenario({ locale: 'en', label: 'English' }),
            joinedScenario({ locale: 'pt', label: 'Português' })
        ]
    }),
    defineNotificationEntry<VenueGroupNoticePayload>({
        type: NotificationType.VENUE_GROUP_MEMBER_CONFIRMED,
        name: 'Confirmaste que vas al grupo (al integrante)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Español',
                input: sample({
                    type: NotificationType.VENUE_GROUP_MEMBER_CONFIRMED,
                    kind: 'memberConfirmed',
                    locale: 'es'
                })
            }
        ]
    }),
    defineNotificationEntry<VenueGroupNoticePayload>({
        type: NotificationType.VENUE_GROUP_CANCELLED,
        name: 'Reserva del grupo cancelada (a cada integrante)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-by-venue',
                label: 'Español, canceló el local',
                input: sample({
                    type: NotificationType.VENUE_GROUP_CANCELLED,
                    kind: 'cancelled',
                    locale: 'es',
                    cancelledBy: 'VENUE'
                })
            },
            {
                id: 'es-by-organizer',
                label: 'Español, canceló el organizador',
                input: sample({
                    type: NotificationType.VENUE_GROUP_CANCELLED,
                    kind: 'cancelled',
                    locale: 'es',
                    cancelledBy: 'ORGANIZER'
                })
            }
        ]
    })
];
