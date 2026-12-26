/**
 * Catalog entries of the outbox mails about access to a customer's account (HOS-354).
 *
 * @module catalog/entries/outbox-account
 */

import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

/** The account access outbox mails. */
export const OUTBOX_ACCOUNT_ENTRIES: readonly EmailCatalogEntry[] = [
    defineOutboxEntry({
        template: 'account.access-requested',
        name: 'Pedido de acceso a la cuenta de un cliente',
        domain: 'auth',
        audience: 'staff',
        scenarios: [
            {
                id: 'es',
                label: 'Un operador pidió acceso',
                input: {
                    payload: {
                        locale: 'es',
                        operatorName: 'Lucía Pérez',
                        operatorEmail: 'lucia@example.com',
                        accountEmail: 'cliente@example.com',
                        reason: 'El cliente pidió ayuda para cargar las fotos.'
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'account.access-decided',
        name: 'Respuesta a un pedido de acceso',
        domain: 'auth',
        audience: 'user',
        scenarios: [
            {
                id: 'es-approved',
                label: 'Acceso habilitado con vencimiento',
                input: {
                    payload: {
                        locale: 'es',
                        decision: 'APPROVED',
                        accountEmail: 'cliente@example.com',
                        expiresAt: '2027-01-31T12:00:00.000Z'
                    }
                }
            },
            {
                id: 'en-rejected',
                locale: 'en',
                label: 'Pedido rechazado (inglés)',
                input: {
                    payload: {
                        locale: 'en',
                        decision: 'REJECTED',
                        accountEmail: 'customer@example.com',
                        expiresAt: null
                    }
                }
            },
            {
                id: 'pt-approved',
                locale: 'pt',
                label: 'Acceso habilitado sin vencimiento (portugués)',
                input: {
                    payload: {
                        locale: 'pt',
                        decision: 'APPROVED',
                        accountEmail: 'cliente@example.com',
                        expiresAt: null
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'account.claim-invite',
        name: 'Link para reclamar una cuenta creada por el equipo',
        domain: 'auth',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Con una ficha para publicar',
                input: {
                    payload: {
                        locale: 'es',
                        inviteId: 'aaaaaaaa-0354-4000-8000-000000000001',
                        name: 'Marta Gómez',
                        expiresAt: '2027-01-14T12:00:00.000Z',
                        listingNames: ['Cabañas del Río'],
                        reminder: false
                    }
                }
            },
            {
                id: 'en-reminder',
                locale: 'en',
                label: 'Recordatorio, sin fichas (inglés)',
                input: {
                    payload: {
                        locale: 'en',
                        inviteId: 'aaaaaaaa-0354-4000-8000-000000000002',
                        name: 'John Smith',
                        expiresAt: '2027-01-14T12:00:00.000Z',
                        listingNames: [],
                        reminder: true
                    }
                }
            },
            {
                id: 'pt',
                locale: 'pt',
                label: 'Con dos fichas (portugués)',
                input: {
                    payload: {
                        locale: 'pt',
                        inviteId: 'aaaaaaaa-0354-4000-8000-000000000003',
                        name: 'João Silva',
                        expiresAt: '2027-01-14T12:00:00.000Z',
                        listingNames: ['Pousada do Rio', 'Passeio de lancha'],
                        reminder: false
                    }
                }
            },
            {
                id: 'es-agreement',
                label: 'Con un acuerdo activo',
                input: {
                    payload: {
                        locale: 'es',
                        inviteId: 'aaaaaaaa-0354-4000-8000-000000000004',
                        name: 'Marta Gómez',
                        expiresAt: '2027-01-14T12:00:00.000Z',
                        listingNames: [],
                        reminder: false,
                        agreementActive: true
                    }
                }
            },
            {
                id: 'en-agreement',
                locale: 'en',
                label: 'Con un acuerdo activo (inglés)',
                input: {
                    payload: {
                        locale: 'en',
                        inviteId: 'aaaaaaaa-0354-4000-8000-000000000005',
                        name: 'John Smith',
                        expiresAt: '2027-01-14T12:00:00.000Z',
                        listingNames: [],
                        reminder: false,
                        agreementActive: true
                    }
                }
            },
            {
                id: 'pt-agreement',
                locale: 'pt',
                label: 'Con un acuerdo activo (portugués)',
                input: {
                    payload: {
                        locale: 'pt',
                        inviteId: 'aaaaaaaa-0354-4000-8000-000000000006',
                        name: 'João Silva',
                        expiresAt: '2027-01-14T12:00:00.000Z',
                        listingNames: [],
                        reminder: false,
                        agreementActive: true
                    }
                }
            },
            {
                id: 'es-agreement-listings',
                label: 'Con un acuerdo activo y fichas para publicar',
                input: {
                    payload: {
                        locale: 'es',
                        inviteId: 'aaaaaaaa-0354-4000-8000-000000000007',
                        name: 'Marta Gómez',
                        expiresAt: '2027-01-14T12:00:00.000Z',
                        listingNames: ['Cabañas del Río'],
                        reminder: false,
                        agreementActive: true
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'account.claim-operator',
        name: 'Aviso al operador sobre una cuenta que creó',
        domain: 'auth',
        audience: 'user',
        scenarios: [
            {
                id: 'es-failed',
                label: 'Una ficha no se pudo publicar',
                input: {
                    payload: {
                        locale: 'es',
                        kind: 'PUBLISH_FAILED',
                        accountEmail: 'cliente@example.com',
                        listingNames: ['Cabañas del Río']
                    }
                }
            },
            {
                id: 'en-expiring',
                locale: 'en',
                label: 'Nadie reclamó la cuenta (inglés)',
                input: {
                    payload: {
                        locale: 'en',
                        kind: 'EXPIRING',
                        accountEmail: 'cliente@example.com',
                        listingNames: []
                    }
                }
            },
            {
                id: 'pt-failed',
                locale: 'pt',
                label: 'Una ficha no se pudo publicar (portugués)',
                input: {
                    payload: {
                        locale: 'pt',
                        kind: 'PUBLISH_FAILED',
                        accountEmail: 'cliente@example.com',
                        listingNames: ['Pousada do Rio']
                    }
                }
            },
            {
                id: 'es-rejected',
                label: 'No se borró por tener un acuerdo',
                input: {
                    payload: {
                        locale: 'es',
                        kind: 'REJECTED_WITH_AGREEMENT',
                        accountEmail: 'cliente@example.com',
                        listingNames: []
                    }
                }
            },
            {
                id: 'en-rejected',
                locale: 'en',
                label: 'No se borró por tener un acuerdo (inglés)',
                input: {
                    payload: {
                        locale: 'en',
                        kind: 'REJECTED_WITH_AGREEMENT',
                        accountEmail: 'cliente@example.com',
                        listingNames: []
                    }
                }
            },
            {
                id: 'pt-rejected',
                locale: 'pt',
                label: 'No se borró por tener un acuerdo (portugués)',
                input: {
                    payload: {
                        locale: 'pt',
                        kind: 'REJECTED_WITH_AGREEMENT',
                        accountEmail: 'cliente@example.com',
                        listingNames: []
                    }
                }
            }
        ]
    })
];
