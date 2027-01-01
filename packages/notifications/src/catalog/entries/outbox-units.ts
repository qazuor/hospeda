/**
 * Catalog entries of the unit notices of complexes and hotels (`createUnitDowngradeRenderers`,
 * HOS-55). Ids are fake UUIDs; the preview's readers answer sample names for any id.
 *
 * @module catalog/entries/outbox-units
 */

import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

const LISTING = '00000000-0000-4000-8000-000000000501';
const OTHER_LISTING = '00000000-0000-4000-8000-000000000502';
const SCHEDULED_CHANGE = '00000000-0000-4000-8000-000000000511';

const units = (from: number, count: number): string[] =>
    Array.from(
        { length: count },
        (_, index) => `00000000-0000-4000-8000-${String(600 + from + index).padStart(12, '0')}`
    );

/** The unit notice mails. */
export const OUTBOX_UNIT_ENTRIES: readonly EmailCatalogEntry[] = [
    defineOutboxEntry({
        template: 'verticals.unit-downgrade-applied',
        name: 'Unidades que quedaron y se guardaron',
        domain: 'subscription',
        audience: 'user',
        scenarios: [
            {
                id: 'stored',
                label: 'Quedan 2 y se guardan 10, sin elección',
                input: {
                    payload: {
                        families: [
                            {
                                family: 'COMPLEX',
                                limit: 2,
                                keptBy: 'OLDEST',
                                listings: [
                                    {
                                        listingId: LISTING,
                                        publishedUnitIds: units(0, 2),
                                        storedUnitIds: units(2, 10),
                                        returnedUnitIds: []
                                    }
                                ]
                            }
                        ]
                    }
                }
            },
            {
                id: 'many-stored',
                label: 'Se guardan 54, con elección, en dos fichas',
                input: {
                    payload: {
                        families: [
                            {
                                family: 'COMPLEX',
                                limit: 2,
                                keptBy: 'CHOSEN',
                                listings: [
                                    {
                                        listingId: LISTING,
                                        publishedUnitIds: units(0, 2),
                                        storedUnitIds: units(2, 53),
                                        returnedUnitIds: []
                                    },
                                    {
                                        listingId: OTHER_LISTING,
                                        publishedUnitIds: [],
                                        storedUnitIds: units(60, 1),
                                        returnedUnitIds: []
                                    }
                                ]
                            }
                        ]
                    }
                }
            },
            {
                id: 'returned',
                label: 'Vuelven 3 al subir de plan',
                input: {
                    payload: {
                        families: [
                            {
                                family: 'COMPLEX',
                                limit: 5,
                                keptBy: null,
                                listings: [
                                    {
                                        listingId: LISTING,
                                        publishedUnitIds: units(0, 5),
                                        storedUnitIds: [],
                                        returnedUnitIds: units(2, 3)
                                    }
                                ]
                            }
                        ]
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'billing.unit-downgrade-reminder',
        name: 'Recordatorio para elegir qué unidades quedan',
        domain: 'subscription',
        audience: 'user',
        scenarios: [
            {
                id: 'pending-choice',
                label: 'Falta elegir antes del cambio',
                input: { payload: { scheduledChangeId: SCHEDULED_CHANGE } }
            }
        ]
    })
];
