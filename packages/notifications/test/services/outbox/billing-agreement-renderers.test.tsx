import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingAgreementRenderers } from '../../../src/services/outbox/billing-agreement-renderers.js';
import { row } from './outbox-batch.harness.js';

const template = 'billing.agreement-confirmed';
const renderer = createBillingAgreementRenderers({ siteUrl: 'https://hospeda.test/' })[template]!;

const agreement = {
    tradeName: 'Acuerdo Costa',
    lines: [
        {
            vertical: 'accommodation',
            planName: 'Costa Pro',
            complements: [
                { slug: 'extra-photos-20', name: 'Stored photos', quantity: 2 },
                { slug: 'not-in-the-catalog', name: 'Stored extra', quantity: 1 }
            ]
        },
        { vertical: 'venue', planName: 'Noche Plus', complements: [] }
    ],
    items: ['Sesión de fotos', '<a href="https://evil.test">Banner</a>']
};

function payload(extra: Record<string, unknown> = {}) {
    return {
        subscriptionId: 'payer-id',
        locale: 'es',
        agreement,
        accountUnclaimed: false,
        amountMinor: 4_500_000,
        cycle: 'monthly',
        paymentMethod: 'CARD',
        ...extra
    };
}

async function render(data: Record<string, unknown>) {
    const result = await renderer({ row: row({ template, payload: data }) });
    return { subject: result.subject, html: renderToStaticMarkup(result.react) };
}

describe('HOS-3551 agreement confirmation', () => {
    it.each([
        [
            'es',
            'monthly',
            'Tu acuerdo de Acuerdo Costa está activo',
            'por mes',
            'Alojamiento',
            'Pack de fotos extra (+20 fotos) x 2'
        ],
        [
            'en',
            'annual',
            'Your Acuerdo Costa agreement is active',
            'per year',
            'Accommodation',
            ' x 2'
        ],
        ['pt', 'monthly', 'Seu acordo de Acuerdo Costa está ativo', 'por mês', 'Hospedagem', ' x 2']
    ] as const)('lists everything negotiated in %s (%s)', async (locale, cycle, subject, period, vertical, photos) => {
        const result = await render(payload({ locale, cycle }));

        expect(result.subject).toBe(subject);
        expect(result.html).toContain(vertical);
        expect(result.html).toContain('Costa Pro');
        expect(result.html).toContain('Noche Plus');
        expect(result.html).toContain(photos);
        expect(result.html).toContain('Stored extra');
        expect(result.html).not.toContain('Stored extra x');
        expect(result.html).not.toContain('Stored photos');
        expect(result.html).not.toContain('extra-photos-20');
        expect(result.html).toContain('Sesión de fotos');
        expect(result.html).toMatch(/45[.,]000/);
        expect(result.html).toContain(period);
        expect(result.html).toContain(`/${locale}/mi-cuenta/suscripcion/`);
    });

    it('omits the complement and item blocks when the agreement has none', async () => {
        const result = await render(
            payload({
                agreement: {
                    tradeName: 'Acuerdo Costa',
                    lines: [{ vertical: 'partner', planName: 'Aliado' }]
                }
            })
        );

        expect(result.html).toContain('Aliados');
        expect(result.html).not.toContain('Con estos complementos');
        expect(result.html).not.toContain('también incluye');
    });

    it('shows the free items as literal text', async () => {
        const result = await render(payload());

        expect(result.html).not.toContain('<a href="https://evil.test"');
        expect(result.html).toContain(
            '&lt;a href=&quot;https://evil.test&quot;&gt;Banner&lt;/a&gt;'
        );
    });

    it('names the payment method, and the next installment only for MANUAL', async () => {
        const nextInstallment = { opensOn: '2027-03-01', lastPayableDay: '2027-03-10' };
        const card = await render(payload({ nextInstallment }));
        const manual = await render(payload({ paymentMethod: 'MANUAL', nextInstallment }));
        const withoutDates = await render(payload({ paymentMethod: 'MANUAL' }));

        expect(card.html).toContain('Medio de pago: tarjeta.');
        expect(card.html).not.toContain('La próxima cuota');
        expect(manual.html).toContain('Medio de pago: transferencia o efectivo.');
        expect(manual.html).toContain(
            'se abre el 1 de marzo de 2027 y se puede pagar hasta el 10 de marzo de 2027'
        );
        expect(withoutDates.html).not.toContain('La próxima cuota');
    });

    it.each([
        ['es', 'activá tu cuenta con el link que te enviamos'],
        ['en', 'activate your account with the link we sent you'],
        ['pt', 'ative sua conta com o link que enviamos']
    ] as const)('replaces the My account button for an unclaimed customer in %s (AC-18.10)', async (locale, sentence) => {
        const unclaimed = await render(payload({ locale, accountUnclaimed: true }));
        const claimed = await render(payload({ locale }));

        expect(unclaimed.html).toContain(sentence);
        expect(unclaimed.html).not.toContain('/mi-cuenta/');
        expect(claimed.html).not.toContain(sentence);
        expect(claimed.html).toContain(`/${locale}/mi-cuenta/suscripcion/`);
    });

    it('still renders a row enqueued before the flag existed, as a claimed customer', async () => {
        const { accountUnclaimed: _flag, ...old } = payload();

        expect(await render(old)).toEqual(await render(payload()));
    });

    it('rejects a payload with internal data', async () => {
        await expect(render(payload({ staffNotes: 'secret' }))).rejects.toThrow(
            'Invalid agreement confirmed payload'
        );
    });
});

describe('HOS-3354 agreement link used', () => {
    const linkTemplate = 'billing.agreement-link-used';
    const linkRenderer = createBillingAgreementRenderers({ siteUrl: 'https://hospeda.test/' })[
        linkTemplate
    ]!;

    function linkPayload(extra: Record<string, unknown> = {}) {
        return {
            subscriptionId: 'payer-id',
            locale: 'es',
            agreement,
            accountUnclaimed: false,
            authorizedOn: '2026-12-26',
            ...extra
        };
    }

    async function renderLink(data: Record<string, unknown>) {
        const result = await linkRenderer({
            row: row({ template: linkTemplate, payload: data })
        });
        return { subject: result.subject, html: renderToStaticMarkup(result.react) };
    }

    it.each([
        ['es', 'Se usó el link de tu acuerdo Acuerdo Costa', 'escribinos', 'diciembre'],
        ['en', 'The link of your Acuerdo Costa agreement was used', 'contact us', 'December'],
        ['pt', 'O link do seu acordo Acuerdo Costa foi usado', 'fale conosco', 'dezembro']
    ] as const)('states the date, the name and the contact line in %s', async (locale, subject, contact, month) => {
        const result = await renderLink(linkPayload({ locale }));

        expect(result.subject).toBe(subject);
        expect(result.html).toContain('Acuerdo Costa');
        expect(result.html).toContain(month);
        expect(result.html).toContain(contact);
    });

    it('never carries a token, a payer email or who paid', async () => {
        const result = await renderLink(linkPayload());

        expect(result.html).not.toContain('token');
        expect(result.html).not.toContain('payer@');
        expect(result.html).not.toContain('Mercado Pago');
        expect(result.html).not.toContain('/mi-cuenta/');
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('has neither the button nor the activation sentence in %s (AC-18.10)', async (locale) => {
        const unclaimed = await renderLink(linkPayload({ locale, accountUnclaimed: true }));
        const claimed = await renderLink(linkPayload({ locale }));
        const { accountUnclaimed: _flag, ...old } = linkPayload({ locale });

        expect(unclaimed.html).not.toContain('/mi-cuenta/');
        expect(unclaimed).toEqual(claimed);
        expect(await renderLink(old)).toEqual(claimed);
    });

    it('rejects a payload with a token or a payer email', async () => {
        await expect(renderLink(linkPayload({ token: 'secret-token' }))).rejects.toThrow(
            'Invalid agreement link used payload'
        );
        await expect(renderLink(linkPayload({ payerEmail: 'x@y.test' }))).rejects.toThrow(
            'Invalid agreement link used payload'
        );
    });
});

describe('HOS-3376 agreement price decreased (AC-8.1)', () => {
    const decreasedTemplate = 'billing.agreement-price-decreased';
    const decreasedRenderer = createBillingAgreementRenderers({ siteUrl: 'https://hospeda.test/' })[
        decreasedTemplate
    ]!;

    function decreasedPayload(extra: Record<string, unknown> = {}) {
        return {
            agreementId: 'agreement-id',
            locale: 'es',
            agreement,
            accountUnclaimed: false,
            oldAmountMinor: 4_500_050,
            newAmountMinor: 3_800_000,
            fromChargeOn: '2027-02-01',
            ...extra
        };
    }

    async function renderDecreased(data: Record<string, unknown>) {
        const result = await decreasedRenderer({
            row: row({ template: decreasedTemplate, payload: data })
        });
        return { subject: result.subject, html: renderToStaticMarkup(result.react) };
    }

    it.each([
        [
            'es',
            'Bajó el precio de tu acuerdo de Acuerdo Costa',
            /Antes: \$\s?45\.000,50\. Ahora: \$\s?38\.000\./,
            'desde el cobro del 1 de febrero de 2027',
            'Alojamiento'
        ],
        [
            'en',
            'The price of your Acuerdo Costa agreement went down',
            /Before: ARS\s?45,000\.50\. Now: ARS\s?38,000\./,
            'from the charge of February 1, 2027',
            'Accommodation'
        ],
        [
            'pt',
            'O preço do seu acordo de Acuerdo Costa baixou',
            /Antes: ARS\s?45\.000,50\. Agora: ARS\s?38\.000\./,
            'a partir da cobrança de 1 de fevereiro de 2027',
            'Hospedagem'
        ]
    ] as const)('states both amounts, the first charge and the lines in %s', async (locale, subject, amounts, from, vertical) => {
        const result = await renderDecreased(decreasedPayload({ locale }));

        expect(result.subject).toBe(subject);
        expect(result.html).toMatch(amounts);
        expect(result.html).toContain(from);
        expect(result.html).toContain(vertical);
        expect(result.html).toContain('Costa Pro');
        expect(result.html).toContain('Noche Plus');
        expect(result.html).toContain(`/${locale}/mi-cuenta/suscripcion/`);
    });

    it.each([
        ['es', 'desde tu próximo cobro'],
        ['en', 'from your next charge'],
        ['pt', 'a partir da sua próxima cobrança']
    ] as const)('says «from your next charge» without a date in %s', async (locale, sentence) => {
        const undated = await renderDecreased(decreasedPayload({ locale, fromChargeOn: null }));
        const dated = await renderDecreased(decreasedPayload({ locale }));

        expect(undated.html).toContain(sentence);
        // The footer prints the current year, which is not a charge date.
        expect(undated.html.replace(/© \d{4} Hospeda/, '')).not.toContain('2027');
        expect(dated.html).not.toContain(sentence);
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('has no way into My account for an unclaimed customer in %s (AC-18.10)', async (locale) => {
        const result = await renderDecreased(decreasedPayload({ locale, accountUnclaimed: true }));

        expect(result.html).not.toContain('/mi-cuenta/');
    });

    it('rejects amounts that are not integer centavos', async () => {
        await expect(renderDecreased(decreasedPayload({ newAmountMinor: 380.5 }))).rejects.toThrow(
            'Invalid agreement price decreased payload'
        );
    });
});
