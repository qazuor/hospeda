import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderAgreementCustomerResponse } from '../../../src/services/outbox/agreement-customer-response-renderer';
import { attemptNotCompleted } from '../../../src/services/outbox/billing-attempt-not-completed-renderer';

describe.each(['es', 'en', 'pt'] as const)('agreement notices (%s)', (locale) => {
    it('names the agreement and explains no charge, with no account link for an unclaimed account', () => {
        const data = {
            subscriptionId: 'payer',
            attempt: 'AGREEMENT',
            locale,
            agreement: {
                tradeName: 'Coast & River',
                lines: [{ vertical: 'venue', planName: 'Private' }]
            },
            accountUnclaimed: true
        };
        const mail = attemptNotCompleted({
            data,
            subscriptionUrl: 'https://example.test/es/mi-cuenta/suscripcion/'
        });
        const html = renderToStaticMarkup(mail.react);
        expect(mail.subject).toContain('Coast & River');
        expect(html).toContain('Private');
        expect(html).not.toContain('/mi-cuenta/');
        expect(html).not.toMatch(/rechaz|declined|recusad/i);
        expect(html).toContain(
            { es: 'No se cobró nada', en: 'Nothing was charged', pt: 'Nada foi cobrado' }[locale]
        );
        const claimed = attemptNotCompleted({
            data: { ...data, accountUnclaimed: false },
            subscriptionUrl: 'https://example.test/es/mi-cuenta/suscripcion/'
        });
        expect(renderToStaticMarkup(claimed.react)).toContain(`/${locale}/mi-cuenta/suscripcion/`);
    });

    it('escapes adjustment text and links staff to the panel', () => {
        const agreementId = crypto.randomUUID();
        const mail = renderAgreementCustomerResponse({
            kind: 'adjustment',
            adminUrl: 'https://admin.example.test',
            payload: {
                agreementId,
                versionId: crypto.randomUUID(),
                locale,
                tradeName: 'Coast',
                message: '<script>alert(1)</script>'
            }
        });
        const html = renderToStaticMarkup(mail.react);
        expect(html).toContain('&lt;script&gt;');
        expect(html).not.toContain('<script>');
        expect(html).toContain('https://admin.example.test/clientes/suscripciones');
    });

    it('keeps the line breaks of the adjustment text without rendering its markup', () => {
        const mail = renderAgreementCustomerResponse({
            kind: 'adjustment',
            payload: {
                agreementId: crypto.randomUUID(),
                versionId: crypto.randomUUID(),
                locale,
                tradeName: 'Coast',
                message: 'First\nSecond\r\n\n<b>Third</b>'
            }
        });
        expect(renderToStaticMarkup(mail.react)).toContain(
            'First<br/>Second<br/><br/>&lt;b&gt;Third&lt;/b&gt;'
        );
    });
});
