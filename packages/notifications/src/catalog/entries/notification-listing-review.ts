/**
 * Catalog entry of the listing review notice (HOS-3050), split out of
 * `notification-community.ts` to keep that file under the size limit. It is spread
 * into `NOTIFICATION_COMMUNITY_ENTRIES`.
 *
 * @module catalog/entries/notification-listing-review
 */

import {
    type ListingReviewReceivedPayload,
    NotificationType
} from '../../types/notification.types.js';
import { defineNotificationEntry } from '../define-entry.js';
import { SAMPLE_RECIPIENT, SAMPLE_SITE_URL } from '../sample-data.js';
import type { EmailCatalogEntry } from '../types.js';

/** The review-received notice of a venue or an experience, one scenario per locale. */
export const NOTIFICATION_LISTING_REVIEW_ENTRIES: readonly EmailCatalogEntry[] = [
    defineNotificationEntry<ListingReviewReceivedPayload>({
        type: NotificationType.LISTING_REVIEW_RECEIVED,
        name: 'Reseña recibida en un local o experiencia',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Español',
                input: {
                    ...SAMPLE_RECIPIENT,
                    type: NotificationType.LISTING_REVIEW_RECEIVED,
                    locale: 'es',
                    reviewSubject: 'Recibiste una reseña en Parrilla Don José (ejemplo)',
                    listingName: 'Parrilla Don José (ejemplo)',
                    averageRating: 4.5,
                    panelUrl: `${SAMPLE_SITE_URL}/es/mi-cuenta/comercio/venue/ejemplo/resenas/`
                }
            },
            {
                id: 'en',
                locale: 'en',
                label: 'Inglés',
                input: {
                    ...SAMPLE_RECIPIENT,
                    type: NotificationType.LISTING_REVIEW_RECEIVED,
                    locale: 'en',
                    reviewSubject: 'You received a review on Parrilla Don José (example)',
                    listingName: 'Parrilla Don José (ejemplo)',
                    averageRating: 4.5,
                    panelUrl: `${SAMPLE_SITE_URL}/en/mi-cuenta/comercio/venue/ejemplo/resenas/`
                }
            },
            {
                id: 'pt',
                locale: 'pt',
                label: 'Portugués',
                input: {
                    ...SAMPLE_RECIPIENT,
                    type: NotificationType.LISTING_REVIEW_RECEIVED,
                    locale: 'pt',
                    reviewSubject: 'Você recebeu uma avaliação em Parrilla Don José (exemplo)',
                    listingName: 'Parrilla Don José (ejemplo)',
                    averageRating: 4.5,
                    panelUrl: `${SAMPLE_SITE_URL}/pt/mi-cuenta/comercio/venue/ejemplo/resenas/`
                }
            }
        ]
    })
];
