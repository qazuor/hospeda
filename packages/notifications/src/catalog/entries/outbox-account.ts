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
    })
];
