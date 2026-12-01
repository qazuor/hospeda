/**
 * Billing Email Templates Test Suite
 *
 * Tests for billing-related email templates including:
 * - Templates render without errors
 * - Templates include required fields from payload
 * - Spanish text is present
 * - Templates handle missing optional fields gracefully
 *
 * @module test/templates/billing.templates.test
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
    PaymentFailure,
    type PaymentFailureProps
} from '../../src/templates/billing/payment-failure';
import {
    PaymentSuccess,
    type PaymentSuccessProps
} from '../../src/templates/billing/payment-success';
import {
    PlanChangeConfirmation,
    type PlanChangeConfirmationProps
} from '../../src/templates/billing/plan-change-confirmation';
import {
    PurchaseConfirmation,
    type PurchaseConfirmationProps
} from '../../src/templates/billing/purchase-confirmation';
import {
    RenewalReminder,
    type RenewalReminderProps
} from '../../src/templates/billing/renewal-reminder';
import { asMajor } from '../../src/types/money.js';

describe('Billing Email Templates', () => {
    describe('PaymentSuccess', () => {
        // `amount` is MAJOR units (pesos), matching `PaymentNotificationPayload`'s
        // only producer, `sendPaymentSuccessNotification` — see HOS-839.
        const validProps: PaymentSuccessProps = {
            recipientName: 'Juan Pérez',
            amount: asMajor(100), // $100,00 ARS
            currency: 'ARS',
            planName: 'Plan Standard',
            baseUrl: 'https://hospeda.com.ar',
            paymentMethod: 'Tarjeta de crédito'
        };

        it('should render without errors', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(PaymentSuccess(validProps));

            // Assert
            expect(render).not.toThrow();
        });

        it('should include required fields from payload', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PaymentSuccess(validProps));

            // Assert
            expect(html).toContain('Juan Pérez');
            expect(html).toContain('Plan Standard');
            expect(html).toContain('$100'); // Formatted amount
        });

        it('should include Spanish text', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PaymentSuccess(validProps));

            // Assert
            expect(html).toContain('Pago confirmado');
            expect(html).toContain('Hola');
            expect(html).toContain('pago ha sido procesado exitosamente');
            expect(html).toContain('Concepto');
            expect(html).toContain('Monto');
        });

        it('should handle missing optional payment method gracefully', () => {
            // Arrange
            const propsWithoutPaymentMethod: PaymentSuccessProps = {
                ...validProps,
                paymentMethod: undefined
            };

            // Act
            const render = () => renderToStaticMarkup(PaymentSuccess(propsWithoutPaymentMethod));

            // Assert - Should not throw and should still render
            expect(render).not.toThrow();
            const html = render();
            expect(html).not.toContain('Método de pago');
        });

        it('should format currency correctly for ARS', () => {
            // Arrange
            const props: PaymentSuccessProps = {
                ...validProps,
                amount: asMajor(1500.5), // $1.500,50
                currency: 'ARS'
            };

            // Act
            const html = renderToStaticMarkup(PaymentSuccess(props));

            // Assert
            expect(html).toContain('$1'); // Should have peso sign and formatting
        });

        it('should format currency correctly for USD', () => {
            // Arrange
            const props: PaymentSuccessProps = {
                ...validProps,
                amount: asMajor(50), // USD 50.00
                currency: 'USD'
            };

            // Act
            const html = renderToStaticMarkup(PaymentSuccess(props));

            // Assert
            expect(html).toContain('USD');
        });

        it('should include call-to-action button', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PaymentSuccess(validProps));

            // Assert
            expect(html).toContain('Ver recibo');
            // HOS-2713: the button leads to the «Recibos» tab, where every receipt is listed.
            expect(html).toContain('/es/mi-cuenta/recibos/');
        });

        it('renders the exact pesos amount without dividing by 100 (regression, HOS-839)', () => {
            // Arrange — a four-figure charge is where the /100 bug hid: a
            // two-figure amount reads plausibly under both the correct value
            // and the amount/100 bug, which is exactly how this went
            // unnoticed until an annual-plan-sized charge exposed it.
            const props: PaymentSuccessProps = {
                ...validProps,
                amount: asMajor(5000), // $5.000 pesos
                currency: 'ARS'
            };

            // Act
            const html = renderToStaticMarkup(PaymentSuccess(props));

            // Assert — must read the real charge, not amount / 100
            expect(html).toContain('$5.000,00');
            expect(html).not.toContain('$50,00');
        });
    });

    describe('PaymentFailure', () => {
        // `amount` is MAJOR units (pesos), matching `PaymentNotificationPayload`'s
        // only producer, `sendPaymentFailureNotifications` — see HOS-839.
        const validProps: PaymentFailureProps = {
            recipientName: 'María González',
            amount: asMajor(150), // $150,00 ARS
            currency: 'ARS',
            baseUrl: 'https://hospeda.com.ar',
            failureReason: 'Fondos insuficientes'
        };

        it('should render without errors', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(PaymentFailure(validProps));

            // Assert
            expect(render).not.toThrow();
        });

        it('should include required fields from payload', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PaymentFailure(validProps));

            // Assert
            expect(html).toContain('María González');
            expect(html).toContain('$150'); // Formatted amount
            expect(html).toContain('Fondos insuficientes');
        });

        it('should include Spanish text', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PaymentFailure(validProps));

            // Assert
            expect(html).toContain('No se pudo procesar tu pago');
            expect(html).toContain('Hola');
            expect(html).toContain('no fue posible completar la transacción');
            expect(html).toContain('Motivo');
        });

        it('should not promise a specific retry date (HOS-746: MercadoPago owns the retry schedule)', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PaymentFailure(validProps));

            // Assert
            expect(html).not.toContain('Próximo intento');
            expect(html).toContain('Vamos a reintentar el cobro automáticamente');
        });

        it('should handle missing optional failure reason gracefully', () => {
            // Arrange
            const propsWithoutReason: PaymentFailureProps = {
                ...validProps,
                failureReason: undefined
            };

            // Act
            const render = () => renderToStaticMarkup(PaymentFailure(propsWithoutReason));

            // Assert
            expect(render).not.toThrow();
        });

        it('renders the exact pesos amount without dividing by 100 (regression, HOS-839)', () => {
            // Arrange — a four-figure charge is where the /100 bug hid: a
            // two-figure amount reads plausibly under both the correct value
            // and the amount/100 bug, which is exactly how this went
            // unnoticed until an annual-plan-sized charge exposed it.
            const props: PaymentFailureProps = {
                ...validProps,
                amount: asMajor(5000), // $5.000 pesos
                currency: 'ARS'
            };

            // Act
            const html = renderToStaticMarkup(PaymentFailure(props));

            // Assert — must read the real charge, not amount / 100
            expect(html).toContain('$5.000,00');
            expect(html).not.toContain('$50,00');
        });
    });

    describe('RenewalReminder', () => {
        const validProps: RenewalReminderProps = {
            recipientName: 'Carlos Rodríguez',
            planName: 'Plan Premium',
            amount: 20000,
            currency: 'ARS',
            baseUrl: 'https://hospeda.com.ar',
            renewalDate: '2024-12-31'
        };

        it('should render without errors', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(RenewalReminder(validProps));

            // Assert
            expect(render).not.toThrow();
        });

        it('should include required fields from payload', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(RenewalReminder(validProps));

            // Assert
            expect(html).toContain('Carlos Rodríguez');
            expect(html).toContain('Plan Premium');
            expect(html).toContain('$200'); // Formatted amount
        });

        it('should include Spanish text', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(RenewalReminder(validProps));

            // Assert
            expect(html).toContain('Recordatorio de renovación');
            expect(html).toContain('Hola');
            expect(html).toContain('se renovará próximamente');
            expect(html).toContain('Plan');
        });

        it('should format renewal date in Spanish', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(RenewalReminder(validProps));

            // Assert
            // Should contain Spanish month name or formatted date
            expect(html).toMatch(/\d{1,2}.*de.*(diciembre|enero|febrero)/i);
        });

        it('should not link to the preferences page yet (HOS-2519 OQ-2)', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(RenewalReminder(validProps));

            // Assert
            // REMINDER category, but the web preferences page does not drive
            // REMINDER opt-outs today, so the footer carries no preferences link
            // and never the old unresolved {{unsubscribe_url}} placeholder.
            // HOS-2565 §8.3: the preferences link is a footer default, not an unsubscribe.
            expect(html).toContain('data-layout-link="preferences"');
            expect(html).not.toContain('unsubscribe_url');
        });

        describe('productDomain footer (HOS-1283)', () => {
            // Regression: RENEWAL_REMINDER fires for an active subscription in
            // ANY of the five business verticals (`notification-schedule.job.ts`
            // does not scope its sweep to accommodation), so a venue
            // renewal used to close with "gracias por confiar en Hospeda para
            // tus necesidades de alojamiento turístico" — the same defect the
            // trial series had.
            it('defaults to the accommodation sentence when productDomain is omitted', () => {
                const html = renderToStaticMarkup(RenewalReminder(validProps));
                expect(html).toContain('tus necesidades de alojamiento turístico');
            });

            it('names the local for a venue renewal, never alojamiento', () => {
                const html = renderToStaticMarkup(
                    RenewalReminder({ ...validProps, productDomain: 'venue' })
                );
                expect(html).toContain('hacer crecer tu local.');
                expect(html).not.toContain('gastronómico');
                expect(html).not.toContain('alojamiento turístico');
            });

            it('names the experience for an experience renewal', () => {
                const html = renderToStaticMarkup(
                    RenewalReminder({ ...validProps, productDomain: 'experience' })
                );
                expect(html).toContain('tu experiencia turística');
                expect(html).not.toContain('alojamiento turístico');
            });

            it('has its own line for a tourist plan renewal', () => {
                const html = renderToStaticMarkup(
                    RenewalReminder({ ...validProps, productDomain: 'tourist' })
                );
                expect(html).toContain('tus próximos viajes');
                expect(html).not.toContain('alojamiento turístico');
            });

            it('has its own line for a partner renewal', () => {
                const html = renderToStaticMarkup(
                    RenewalReminder({ ...validProps, productDomain: 'partner' })
                );
                expect(html).toContain('tu alianza comercial');
                expect(html).not.toContain('alojamiento turístico');
            });

            it('fails open to the accommodation sentence for null or an unrecognized value', () => {
                const nullDomain = renderToStaticMarkup(
                    RenewalReminder({ ...validProps, productDomain: null })
                );
                const unrecognized = renderToStaticMarkup(
                    RenewalReminder({ ...validProps, productDomain: 'addon' })
                );
                expect(nullDomain).toContain('tus necesidades de alojamiento turístico');
                expect(unrecognized).toContain('tus necesidades de alojamiento turístico');
            });
        });
    });

    describe('PlanChangeConfirmation', () => {
        const validProps: PlanChangeConfirmationProps = {
            recipientName: 'Ana Martínez',
            oldPlanName: 'Plan Básico',
            newPlanName: 'Plan Premium',
            amount: 25000,
            currency: 'ARS',
            baseUrl: 'https://hospeda.com.ar'
        };

        it('should render without errors', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(PlanChangeConfirmation(validProps));

            // Assert
            expect(render).not.toThrow();
        });

        it('should include required fields from payload', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PlanChangeConfirmation(validProps));

            // Assert
            expect(html).toContain('Ana Martínez');
            expect(html).toContain('Plan Básico');
            expect(html).toContain('Plan Premium');
            expect(html).toContain('$250'); // Formatted amount
        });

        it('should include Spanish text', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PlanChangeConfirmation(validProps));

            // Assert
            expect(html).toContain('Cambio de plan confirmado');
            expect(html).toContain('Hola');
            expect(html).toContain('cambio de plan ha sido procesado exitosamente');
        });

        it('should handle empty old plan name gracefully', () => {
            // Arrange
            const propsWithoutOldPlan: PlanChangeConfirmationProps = {
                ...validProps,
                oldPlanName: ''
            };

            // Act
            const render = () => renderToStaticMarkup(PlanChangeConfirmation(propsWithoutOldPlan));

            // Assert
            expect(render).not.toThrow();
        });
    });

    describe('PurchaseConfirmation', () => {
        const validProps: PurchaseConfirmationProps = {
            recipientName: 'Diego López',
            planName: 'Plan Enterprise',
            amount: 50000,
            currency: 'ARS',
            baseUrl: 'https://hospeda.com.ar',
            billingPeriod: 'monthly',
            nextBillingDate: '2025-01-31'
        };

        it('should render without errors', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(PurchaseConfirmation(validProps));

            // Assert
            expect(render).not.toThrow();
        });

        it('should include required fields from payload', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PurchaseConfirmation(validProps));

            // Assert
            expect(html).toContain('Diego López');
            expect(html).toContain('Plan Enterprise');
            expect(html).toContain('$500'); // Formatted amount
        });

        it('should include Spanish text', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PurchaseConfirmation(validProps));

            // Assert
            expect(html).toContain('Gracias por tu compra');
            expect(html).toContain('Hola');
            expect(html).toContain('Tu compra quedó confirmada');
        });

        it('should handle missing optional billing period gracefully', () => {
            // Arrange
            const propsWithoutBillingPeriod: PurchaseConfirmationProps = {
                ...validProps,
                billingPeriod: undefined
            };

            // Act
            const render = () =>
                renderToStaticMarkup(PurchaseConfirmation(propsWithoutBillingPeriod));

            // Assert
            expect(render).not.toThrow();
        });

        it('should handle missing optional next billing date gracefully', () => {
            // Arrange
            const propsWithoutNextBilling: PurchaseConfirmationProps = {
                ...validProps,
                nextBillingDate: undefined
            };

            // Act
            const render = () =>
                renderToStaticMarkup(PurchaseConfirmation(propsWithoutNextBilling));

            // Assert
            expect(render).not.toThrow();
        });

        it('should format next billing date in Spanish', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(PurchaseConfirmation(validProps));

            // Assert
            // Should contain Spanish month name or formatted date
            expect(html).toMatch(/\d{1,2}.*de.*(enero|febrero|marzo)/i);
        });
    });
});

describe('HOS-2580 §G billing templates speak in voseo', () => {
    const TUTEO = /\b(tienes|puedes|quieres|necesitas|deseas|haz|revisa|dudes)\b/i;

    it('purchase confirmation has no tuteo', () => {
        const html = renderToStaticMarkup(
            PurchaseConfirmation({
                recipientName: 'Ana',
                planName: 'Plan Profesional',
                amount: 15000,
                currency: 'ARS',
                baseUrl: 'https://hospeda.test'
            })
        );
        expect(html).not.toMatch(TUTEO);
        expect(html).toContain('Si tenés alguna pregunta, escribinos.');
        expect(html).toContain('Podés gestionar tu suscripción');
    });
});
