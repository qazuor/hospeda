import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingAgreementFeaturesRenderers } from '../../src/services/outbox/billing-agreement-features-renderers.js';
import { classifyOutboxTemplate } from '../../src/services/outbox/email-outbox-suppression.js';
import { row } from '../services/outbox/outbox-batch.harness.js';

const template = 'billing.agreement-features-added';
const renderer = createBillingAgreementFeaturesRenderers({ siteUrl: 'https://hospeda.test/' })[
    template
]!;

function payload(extra: Record<string, unknown> = {}) {
    return {
        locale: 'es',
        tradeName: 'Acuerdo Costa',
        accountUnclaimed: false,
        lines: [
            {
                vertical: 'accommodation',
                additions: [
                    { kind: 'FEATURE', label: 'Estadísticas avanzadas', value: null },
                    { kind: 'LIMIT', label: 'Fotos por alojamiento', value: 30 }
                ]
            },
            {
                vertical: 'venue',
                additions: [{ kind: 'LIMIT', label: 'Promociones activas', value: 2147483647 }]
            }
        ],
        ...extra
    };
}

async function render(data: Record<string, unknown>) {
    const result = await renderer({ row: row({ template, payload: data }) });
    return { subject: result.subject, html: renderToStaticMarkup(result.react) };
}

describe('HOS-3499 agreement features added mail', () => {
    it.each([
        [
            'es',
            'Tu acuerdo de Acuerdo Costa sumó funciones',
            'Alojamiento',
            'Comer y salir',
            'sin límite',
            'El precio de tu acuerdo no cambia'
        ],
        [
            'en',
            'Your Acuerdo Costa agreement has new features',
            'Accommodation',
            'Food &amp; nightlife',
            'unlimited',
            'The price of your agreement does not change'
        ],
        [
            'pt',
            'Seu acordo de Acuerdo Costa ganhou funções',
            'Hospedagem',
            'Comer e sair',
            'sem limite',
            'O preço do seu acordo não muda'
        ]
    ])('lists what was added per vertical and keeps the price in %s', async (locale, subject, first, second, unlimited, samePrice) => {
        const mail = await render(payload({ locale }));

        expect(mail.subject).toBe(subject);
        expect(mail.html).toContain(first);
        expect(mail.html).toContain(second);
        expect(mail.html).toContain('• Estadísticas avanzadas<');
        expect(mail.html).toContain('• Fotos por alojamiento: 30<');
        expect(mail.html).toContain(`• Promociones activas: ${unlimited}<`);
        expect(mail.html).not.toContain('2147483647');
        expect(mail.html).not.toContain('accommodation:');
        expect(mail.html).toContain(samePrice);
        expect(mail.html).toContain(`href="https://hospeda.test/${locale}/mi-cuenta/suscripcion/"`);
    });

    it('has no link to My account for an unclaimed customer (AC-18.10)', async () => {
        const mail = await render(payload({ accountUnclaimed: true }));

        expect(mail.html).toContain('activá tu cuenta con el link que te enviamos');
        expect(mail.html).not.toContain('/mi-cuenta/');
    });

    it('still renders a row enqueued before the unclaimed flag existed', async () => {
        const { accountUnclaimed: _flag, ...old } = payload();

        expect(await render(old as never)).toEqual(await render(payload()));
    });

    it('refuses a catalog key next to the label', async () => {
        const lines = [
            {
                vertical: 'venue',
                additions: [{ kind: 'LIMIT', key: 'max_x', label: 'X', value: 1 }]
            }
        ];

        await expect(render(payload({ lines }))).rejects.toThrow(
            'Invalid agreement features added payload'
        );
    });

    it('is transactional: the recipient cannot switch it off', () => {
        expect(classifyOutboxTemplate({ template }).emailClass).toBe('transactional');
    });
});
