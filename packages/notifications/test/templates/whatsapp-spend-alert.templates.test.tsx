/**
 * WhatsAppSpendAlert email template (HOS-3020).
 *
 * The previous alert went out as the generic system event, whose body is the
 * raw details as JSON, in English. These tests read the PLAIN-TEXT body (what
 * a text client shows, and the closest thing to what a person reads) and the
 * subject: Spanish copy, the per-category table, the admin link, and nothing
 * that looks like JSON.
 *
 * @module test/templates/whatsapp-spend-alert.templates.test
 */

import { render } from '@react-email/components';
import { describe, expect, it } from 'vitest';
import { renderNotificationEmail } from '../../src/services/notification-render';
import {
    WhatsAppSpendAlert,
    type WhatsAppSpendAlertProps
} from '../../src/templates/admin/whatsapp-spend-alert';
import {
    buildWhatsAppSpendAlertSubject,
    formatSpendUsd,
    spendMonthName
} from '../../src/templates/admin/whatsapp-spend-alert.copy';
import { NotificationType } from '../../src/types/notification.types';

const ADMIN_URL = 'https://admin.hospeda.com.ar/ia/gasto-whatsapp';

const thresholdAlert: WhatsAppSpendAlertProps = {
    month: '2026-12',
    thresholdMicroUsd: 5_000_000,
    estimatedSpendMicroUsd: 5_182_000,
    unpricedMessages: 4,
    categories: [
        { category: 'utility', messages: 214, priceMicroUsd: 4_000, spendMicroUsd: 856_000 },
        { category: 'marketing', messages: 70, priceMicroUsd: 61_800, spendMicroUsd: 4_326_000 },
        {
            category: 'authentication_international',
            messages: 4,
            priceMicroUsd: null,
            spendMicroUsd: 0
        }
    ],
    adminUrl: ADMIN_URL
};

const unpricedAlert: WhatsAppSpendAlertProps = {
    month: '2026-12',
    thresholdMicroUsd: 0,
    estimatedSpendMicroUsd: 0,
    unpricedMessages: 3,
    categories: [{ category: 'utility', messages: 3, priceMicroUsd: null, spendMicroUsd: 0 }],
    adminUrl: ADMIN_URL
};

async function text(props: WhatsAppSpendAlertProps): Promise<string> {
    return render(WhatsAppSpendAlert(props), { plainText: true });
}

async function html(props: WhatsAppSpendAlertProps): Promise<string> {
    return render(WhatsAppSpendAlert(props));
}

/** Anything that would mean a payload was dumped instead of written. */
function expectNoJson(body: string): void {
    expect(body).not.toMatch(/[{}]/);
    expect(body).not.toMatch(/"\w+"\s*:/);
    expect(body).not.toContain('MicroUsd');
    expect(body).not.toContain('2026-12');
}

describe('WhatsAppSpendAlert template (HOS-3020)', () => {
    describe('threshold alert', () => {
        it('says in Spanish which threshold was crossed and the month estimate', async () => {
            const body = await text(thresholdAlert);

            // The plain-text renderer upper-cases headings.
            expect(body).toMatch(/El gasto de WhatsApp superó US\$ 5/i);
            expect(body).toContain('diciembre de 2026');
            expect(body).toContain('llegó a US$ 5,182');
            expect(body).toContain('superó el umbral de US$ 5');
        });

        it('itemizes each category with messages, price and spend, biggest first', async () => {
            const body = await text(thresholdAlert);

            expect(body).toMatch(/CATEGORÍA\s+MENSAJES\s+PRECIO\s+GASTO/i);
            expect(body).toMatch(/marketing\s+70\s+US\$ 0,0618\s+US\$ 4,326/);
            expect(body).toMatch(/utility\s+214\s+US\$ 0,004\s+US\$ 0,856/);
            expect(body).toMatch(/authentication_international\s+4\s+sin precio\s+-/);
            expect(body).toMatch(/Total\s+288\s+US\$ 5,182/);
            expect(body.indexOf('marketing')).toBeLessThan(body.indexOf('utility'));
        });

        it('counts the unpriced messages apart', async () => {
            const body = await text(thresholdAlert);

            expect(body).toContain('4 mensajes cobrables sin precio cargado: no están en el total');
        });

        it('omits the unpriced note when every message is priced', async () => {
            const body = await text({
                ...thresholdAlert,
                unpricedMessages: 0,
                categories: thresholdAlert.categories.filter((c) => c.priceMicroUsd !== null)
            });

            expect(body).not.toContain('sin precio');
        });
    });

    describe('unpriced alert', () => {
        it('uses its own wording, naming the category', async () => {
            const body = await text(unpricedAlert);

            expect(body).toMatch(/Hay mensajes de WhatsApp sin precio cargado/i);
            expect(body).toContain(
                'Meta cobró 3 mensajes de categorías sin precio cargado (categoría utility). Cargá el precio para que el total sea correcto.'
            );
            expect(body).not.toContain('superó');
        });

        it('reads in the singular for one message', async () => {
            const body = await text({
                ...unpricedAlert,
                unpricedMessages: 1,
                categories: [
                    { category: 'service', messages: 1, priceMicroUsd: null, spendMicroUsd: 0 }
                ]
            });

            expect(body).toContain(
                'Meta cobró 1 mensaje de una categoría sin precio cargado (categoría service).'
            );
        });

        it('names every unpriced category', async () => {
            const body = await text({
                ...unpricedAlert,
                unpricedMessages: 5,
                categories: [
                    { category: 'utility', messages: 3, priceMicroUsd: null, spendMicroUsd: 0 },
                    { category: 'service', messages: 2, priceMicroUsd: null, spendMicroUsd: 0 }
                ]
            });

            expect(body).toContain('(categorías utility, service)');
        });
    });

    it('names the panel menu entry without a link when the panel URL is missing', async () => {
        const props = { ...thresholdAlert, adminUrl: '' };
        expect(await text(props)).toContain('IA → Gasto de WhatsApp');
        expect(await html(props)).not.toContain('Ver el gasto de WhatsApp');
    });

    for (const [name, props] of [
        ['threshold', thresholdAlert],
        ['unpriced', unpricedAlert]
    ] as const) {
        describe(`${name} alert, common parts`, () => {
            it('explains it is an estimate and that nothing is blocked', async () => {
                const body = await text(props);

                expect(body).toContain(
                    'Es una estimación: mensajes cobrables entregados por los precios cargados en el panel. No se bloquea nada.'
                );
            });

            it('links to the admin spend page', async () => {
                expect(await html(props)).toContain(`href="${ADMIN_URL}"`);
                expect(await text(props)).toContain('Ver el gasto de WhatsApp');
            });

            it('carries no JSON and no English', async () => {
                const body = await text(props);

                expectNoJson(body);
                // `spend` is left out: it is in the admin URL itself.
                expect(body).not.toMatch(/\b(threshold|estimated|blocked|nothing|billable)\b/i);
            });
        });
    }
});

describe('WhatsApp spend alert subject (HOS-3020)', () => {
    it('names the month in Spanish and the threshold', () => {
        expect(
            buildWhatsAppSpendAlertSubject({ month: '2026-12', thresholdMicroUsd: 5_000_000 })
        ).toBe('WhatsApp: el gasto de diciembre superó US$ 5');
        expect(
            buildWhatsAppSpendAlertSubject({ month: '2027-01', thresholdMicroUsd: 7_500_000 })
        ).toBe('WhatsApp: el gasto de enero superó US$ 7,50');
    });

    it('has its own line for the unpriced alert', () => {
        expect(buildWhatsAppSpendAlertSubject({ month: '2026-12', thresholdMicroUsd: 0 })).toBe(
            'WhatsApp: hay mensajes cobrables sin precio cargado'
        );
    });

    it('is the subject the notification send actually uses', () => {
        const { subject, unresolvedPlaceholders } = renderNotificationEmail({
            payload: {
                type: NotificationType.WHATSAPP_SPEND_ALERT,
                recipientEmail: 'ops@example.com',
                recipientName: 'Admin',
                userId: null,
                ...thresholdAlert
            },
            siteUrl: 'https://hospeda.com.ar'
        });

        expect(unresolvedPlaceholders).toEqual([]);
        expect(subject).toBe('WhatsApp: el gasto de diciembre superó US$ 5');
    });
});

describe('whatsapp spend copy helpers', () => {
    it('formats spend with es-AR decimals', () => {
        expect(formatSpendUsd({ microUsd: 1_234_567_000, minDecimals: 2, maxDecimals: 3 })).toBe(
            'US$ 1.234,567'
        );
    });

    it('returns an unreadable month as given', () => {
        expect(spendMonthName({ month: 'nope' })).toEqual({ name: 'nope', label: 'nope' });
    });
});
