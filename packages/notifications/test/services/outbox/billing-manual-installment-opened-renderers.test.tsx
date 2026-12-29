import type { EmailOutboxRow } from '@repo/db';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ManualInstallmentMailCopy } from '../../../src/services/outbox/billing-manual-installment-opened-renderers.js';
import { createBillingManualInstallmentOpenedRenderers } from '../../../src/services/outbox/billing-manual-installment-opened-renderers.js';

const payload = {
    manualPaymentId: 'manual-payment',
    subscriptionId: 'subscription',
    locale: 'en',
    planSlug: 'partner-gold',
    planName: 'Stored Gold',
    amountMinor: 3_000_000,
    currency: 'ARS',
    dueAt: '2026-10-16T02:00:00.000Z',
    firstInstallment: true
};

function row(value: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-test',
        recipientUserId: 'user-test',
        recipientEmail: 'a@example.test',
        template: 'billing.manual-installment-opened',
        channel: 'email',
        payload: value,
        sendAfter: null,
        status: 'processing',
        dedupKey: 'dedup',
        lockedBy: 'test',
        lockedUntil: new Date(),
        attempts: 0,
        providerMessageId: null,
        lastError: null,
        correlationId: null,
        createdAt: new Date(),
        updatedAt: new Date()
    };
}

function copy(): ManualInstallmentMailCopy {
    return {
        subject: 'Subject',
        preview: 'Preview',
        heading: 'Heading',
        paragraphs: ['First', 'Second'],
        cta: 'Open'
    };
}

function render(payloadValue: Record<string, unknown>, resolveCopy = vi.fn(copy)) {
    const renderer = createBillingManualInstallmentOpenedRenderers({
        siteUrl: 'https://hospeda.test/',
        resolveCopy
    })['billing.manual-installment-opened'];
    if (!renderer) throw new Error('Renderer missing');
    return { result: renderer({ row: row(payloadValue) }), resolveCopy };
}

describe('HOS-2130 manual installment opened renderer', () => {
    it('rejects a payload without a due date', () => {
        // Arrange
        const { dueAt: _dueAt, ...invalid } = payload;
        // Act
        const act = () => render(invalid);
        // Assert
        expect(act).toThrow(TypeError);
    });

    it('rejects an unknown locale', () => {
        // Arrange
        const invalid = { ...payload, locale: 'fr' };
        // Act
        const act = () => render(invalid);
        // Assert
        expect(act).toThrow(TypeError);
    });

    it('rejects an amount without its currency', () => {
        // Arrange
        const invalid = { ...payload, currency: null };
        // Act
        const act = () => render(invalid);
        // Assert
        expect(act).toThrow(TypeError);
    });

    it('accepts an installment whose amount is unknown', () => {
        // Arrange
        const unknownAmount = { ...payload, amountMinor: null, currency: null };
        // Act
        const { result } = render(unknownAmount);
        // Assert
        expect(renderToStaticMarkup(result.react)).toContain('Heading');
    });

    it('passes the parsed facts to the copy resolver', () => {
        // Arrange
        const resolveCopy = vi.fn(copy);
        // Act
        render(payload, resolveCopy);
        // Assert
        expect(resolveCopy).toHaveBeenCalledWith({
            locale: 'en',
            planSlug: 'partner-gold',
            planName: 'Stored Gold',
            amountMinor: 3_000_000,
            currency: 'ARS',
            dueAt: new Date(payload.dueAt),
            firstInstallment: true
        });
    });

    it("links to the partner account page in the recipient's locale", () => {
        // Arrange
        const { result } = render(payload);
        // Act
        const html = renderToStaticMarkup(result.react);
        // Assert
        expect(html.indexOf('href="https://hospeda.test/en/mi-cuenta/partner/"')).toBeGreaterThan(
            -1
        );
    });

    it('renders the subject, heading and every paragraph', () => {
        // Arrange
        const { result } = render(payload);
        // Act
        const html = renderToStaticMarkup(result.react);
        // Assert
        expect(result.subject).toBe('Subject');
        expect(html).toContain('Heading');
        expect(html).toContain('First');
        expect(html).toContain('Second');
    });
});

const agreementPayload = {
    manualPaymentId: 'manual-payment',
    subscriptionId: 'subscription',
    locale: 'es',
    agreement: {
        tradeName: 'Acuerdo Costa',
        lines: [
            {
                vertical: 'accommodation',
                planName: 'Costa Pro',
                complements: [{ slug: 'extra-photos-20', name: 'Stored photos', quantity: 3 }]
            },
            { vertical: 'partner', planName: 'Aliado Plus' }
        ],
        items: ['Sesión de fotos']
    },
    amountMinor: 4_500_000,
    currency: 'ARS',
    // The exclusive end of the window is the 11th: the mail must name the 10th.
    lastPayableDay: '2027-01-10',
    howToPay: 'Alias: hospeda.pagos\nEnviá el <a href="https://evil.test">comprobante</a>',
    firstInstallment: true
};

async function renderAgreement(extra: Record<string, unknown> = {}) {
    const resolveCopy = vi.fn(copy);
    const { result } = render({ ...agreementPayload, ...extra }, resolveCopy);
    const mail = await result;
    expect(resolveCopy).not.toHaveBeenCalled();
    return { subject: mail.subject, html: renderToStaticMarkup(mail.react) };
}

describe('HOS-3399 installment mail of a commercial agreement', () => {
    it('keeps rendering a queued plan-shaped row through the copy resolver', async () => {
        const { result, resolveCopy } = render(payload);

        expect((await result).subject).toBe('Subject');
        expect(resolveCopy).toHaveBeenCalledOnce();
    });

    it.each([
        ['es', 'Podés pagarla hasta el 10 de enero de 2027.', 'Alojamiento'],
        ['en', 'You can pay it through January 10, 2027.', 'Accommodation'],
        ['pt', 'Você pode pagar até 10 de janeiro de 2027.', 'Hospedagem']
    ])('names amount, last payable day and lines in %s', async (locale, deadline, vertical) => {
        const mail = await renderAgreement({ locale });

        expect(mail.subject).toContain('Acuerdo Costa');
        expect(mail.html).toContain(deadline);
        expect(mail.html).not.toMatch(/11 de (enero|janeiro)|January 11/);
        expect(mail.html).toContain(vertical);
        expect(mail.html).toContain('Aliado Plus');
        expect(mail.html).toMatch(/45[.,]000/);
        expect(mail.html).toContain(' x 3');
        expect(mail.html).not.toContain('extra-photos-20');
        expect(mail.html).toContain(`href="https://hospeda.test/${locale}/mi-cuenta/suscripcion/"`);
    });

    it('keeps the line breaks of howToPay and shows its markup literally', async () => {
        const mail = await renderAgreement();

        expect(mail.html).toMatch(/Alias: hospeda\.pagos<br\/>Enviá el &lt;a href=/);
        expect(mail.html).not.toContain('<a href="https://evil.test"');
    });

    it.each([null, '  '])('shows the default copy when howToPay is %j', async (howToPay) => {
        const mail = await renderAgreement({ howToPay });

        expect(mail.html).toContain('El equipo de Hospeda te envía por correo los datos');
    });

    it('says the team confirms an unknown amount', async () => {
        const mail = await renderAgreement({ amountMinor: null, currency: null });

        expect(mail.html).toContain('Importe: el equipo te lo confirma.');
    });

    it('has no link to My account for an unclaimed customer (AC-18.10)', async () => {
        const mail = await renderAgreement({ accountUnclaimed: true, firstInstallment: false });

        expect(mail.html).toContain('activá tu cuenta con el link que te enviamos');
        expect(mail.html).not.toContain('/mi-cuenta/');
    });

    it('says nothing about the account on the first installment of an unclaimed customer: no link was sent yet', async () => {
        const mail = await renderAgreement({ accountUnclaimed: true, firstInstallment: true });

        expect(mail.html).not.toContain('activá tu cuenta');
        expect(mail.html).not.toContain('/mi-cuenta/');
        const claimed = await renderAgreement({ accountUnclaimed: false, firstInstallment: true });
        expect(claimed.html).toContain('/mi-cuenta/');
    });

    it('refuses a payload that carries dueAt next to the agreement', () => {
        expect(() => render({ ...agreementPayload, dueAt: payload.dueAt })).toThrow(
            'Invalid manual installment opened payload'
        );
    });
});
