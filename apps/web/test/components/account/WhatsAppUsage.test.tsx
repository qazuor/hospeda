/**
 * @file WhatsAppUsage.test.tsx
 * @description HOS-2783 spec 6.8 (AC-26 to AC-29): the per-term breakdown of the
 * WhatsApp usage panel, rendered with the real `es` translations.
 */

import type { WhatsAppLinkStatusResponse, WhatsAppQuotaTerm } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WhatsAppUsage } from '../../../src/components/account/WhatsAppUsage';

const MONTH_END = '2027-01-01T03:00:00.000Z';
const TRIAL_END = '2026-12-20T15:00:00.000Z';

function status(usage: WhatsAppLinkStatusResponse['usage']): WhatsAppLinkStatusResponse {
    return {
        linked: true,
        phoneMasked: '+54 ••• 3456',
        linkedAt: new Date('2026-11-20T10:00:00.000Z'),
        hasAccess: true,
        addonAvailable: false,
        usage
    };
}

const trialTerm = (used: number): WhatsAppQuotaTerm => ({
    id: 'trial:accommodation',
    kind: 'trial',
    limit: 50,
    used,
    remaining: Math.max(0, 50 - used),
    windowEndsAt: TRIAL_END,
    sources: [{ sourceKind: 'TRIAL', vertical: 'accommodation', name: 'Prueba', limit: 50 }]
});

const monthly = (
    remaining: number,
    sources: WhatsAppQuotaTerm['sources'],
    limit = 300
): WhatsAppQuotaTerm => ({
    id: 'monthly',
    kind: 'monthly',
    limit,
    used: limit - remaining,
    remaining,
    windowEndsAt: MONTH_END,
    sources
});

const renderUsage = (usage: WhatsAppLinkStatusResponse['usage']) =>
    render(
        <WhatsAppUsage
            locale="es"
            status={status(usage)}
        />
    );

describe('WhatsAppUsage — HOS-2783 breakdown', () => {
    it('AC-26: a trial alone shows the trial title, the date in the locale and the trial part', () => {
        // Act
        renderUsage({
            count: 12,
            limit: 50,
            remaining: 38,
            period: { kind: 'trial_period', endsAt: TRIAL_END },
            terms: [trialTerm(12)]
        });

        // Assert
        expect(screen.getByText('Uso de tu prueba')).toBeTruthy();
        expect(screen.getByText('12 de 50 interacciones hasta el 20/12/2026')).toBeTruthy();
        expect(screen.getByText('Te quedan 38: 38 de la prueba de Alojamiento')).toBeTruthy();
        expect(screen.queryByText(/este mes/)).toBeNull();
    });

    it('AC-27: trial + one paid plan reads exactly as the owner example, trial first', () => {
        // Act
        renderUsage({
            count: 70,
            limit: 350,
            remaining: 280,
            period: { kind: 'mixed', endsAt: MONTH_END },
            terms: [
                trialTerm(20),
                monthly(250, [
                    {
                        sourceKind: 'PLAN',
                        vertical: 'venue',
                        name: 'Comer y salir Premium',
                        limit: 300
                    }
                ])
            ]
        });

        // Assert
        expect(screen.getByText('70 de 350 interacciones hasta el 31/12/2026')).toBeTruthy();
        expect(
            screen.getByText(
                'Te quedan 280: 30 de la prueba de Alojamiento y 250 de Comer y salir Premium'
            )
        ).toBeTruthy();
    });

    it('AC-28: two paid plans name both inside "de tus planes (...)"', () => {
        // Act
        renderUsage({
            count: 0,
            limit: 600,
            remaining: 600,
            period: { kind: 'mixed', endsAt: MONTH_END },
            terms: [
                trialTerm(50),
                monthly(
                    600,
                    [
                        {
                            sourceKind: 'PLAN',
                            vertical: 'accommodation',
                            name: 'Alojamiento Premium',
                            limit: 300
                        },
                        {
                            sourceKind: 'PLAN',
                            vertical: 'venue',
                            name: 'Comer y salir Premium',
                            limit: 300
                        }
                    ],
                    600
                )
            ]
        });

        // Assert: the spent trial adds no part
        expect(
            screen.getByText(
                'Te quedan 600: 600 de tus planes (Alojamiento Premium y Comer y salir Premium)'
            )
        ).toBeTruthy();
    });

    it("AC-29: one paid plan shows exactly today's line and no breakdown", () => {
        // Act
        const { container } = renderUsage({
            count: 12,
            limit: 300,
            remaining: 288,
            period: { kind: 'calendar_month', endsAt: MONTH_END },
            terms: [
                monthly(288, [
                    { sourceKind: 'PLAN', vertical: 'accommodation', name: 'Premium', limit: 300 }
                ])
            ]
        });

        // Assert
        expect(container.textContent).toBe('12 de 300 interacciones este mes');
    });

    it('names an unnamed source as "un beneficio"', () => {
        // Act
        renderUsage({
            count: 0,
            limit: 70,
            remaining: 70,
            period: { kind: 'mixed', endsAt: MONTH_END },
            terms: [
                trialTerm(30),
                monthly(
                    50,
                    [{ sourceKind: 'COURTESY', vertical: 'venue', name: null, limit: 50 }],
                    50
                )
            ]
        });

        // Assert
        expect(
            screen.getByText('Te quedan 70: 20 de la prueba de Alojamiento y 50 de un beneficio')
        ).toBeTruthy();
    });

    it('cuts off a trial with the trial copy and a link to the plans of the trial vertical', () => {
        // Act
        renderUsage({
            count: 50,
            limit: 50,
            remaining: 0,
            period: { kind: 'trial_period', endsAt: TRIAL_END },
            terms: [trialTerm(50)]
        });

        // Assert
        expect(screen.getByText(/Llegaste al límite de interacciones de tu prueba\./)).toBeTruthy();
        const link = screen.getByRole('link', { name: 'Ver planes' });
        expect(link.getAttribute('href')).toContain('/planes/anfitriones');
        // A trial alone has no monthly quota for the pack to raise
        expect(screen.queryByRole('link', { name: 'Sumar más interacciones' })).toBeNull();
    });

    it('warns at 80% of a mixed total with the neutral copy, the pack and no plans link', () => {
        // Act
        renderUsage({
            count: 0,
            limit: 100,
            remaining: 20,
            period: { kind: 'mixed', endsAt: MONTH_END },
            terms: [
                { ...trialTerm(50), limit: 50 },
                monthly(20, [{ sourceKind: 'PLAN', vertical: 'venue', name: 'Pro', limit: 50 }], 50)
            ]
        });

        // Assert
        expect(screen.getByText('Ya usaste el 80% de tus interacciones.')).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Ver planes' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Sumar más interacciones' })).toBeTruthy();
    });

    it('warns at 80% of a monthly quota with the monthly copy and no title or breakdown', () => {
        // Act
        const { container } = renderUsage({
            count: 40,
            limit: 50,
            remaining: 10,
            period: { kind: 'calendar_month', endsAt: MONTH_END },
            terms: [
                monthly(
                    10,
                    [{ sourceKind: 'PLAN', vertical: 'venue', name: 'Básico', limit: 50 }],
                    50
                )
            ]
        });

        // Assert
        expect(container.textContent).toBe(
            '40 de 50 interacciones este mesAtención: Ya usaste el 80% de tus interacciones de este mes. Sumar más interacciones'
        );
    });
});

describe('WhatsAppUsage — near-limit links (HOS-3253 follow-up)', () => {
    it('at the limit of a plan quota links only the extra pack, preselected in the store', () => {
        // Act
        renderUsage({
            count: 300,
            limit: 300,
            remaining: 0,
            period: { kind: 'calendar_month', endsAt: MONTH_END },
            terms: [
                monthly(0, [
                    { sourceKind: 'PLAN', vertical: 'accommodation', name: 'Premium', limit: 300 }
                ])
            ]
        });

        // Assert: the plan already includes the assistant, so no plans link
        expect(screen.getByText(/Llegaste al límite de interacciones de este mes\./)).toBeTruthy();
        const pack = screen.getByRole('link', { name: 'Sumar más interacciones' });
        expect(pack.getAttribute('href')).toBe(
            '/es/mi-cuenta/complementos/?product=extra-whatsapp-interactions-150'
        );
        expect(screen.queryByRole('link', { name: 'Ver planes' })).toBeNull();
    });

    it('near the limit of an add-on-only quota links the pack and the plans of its vertical', () => {
        // Act
        renderUsage({
            count: 120,
            limit: 150,
            remaining: 30,
            period: { kind: 'calendar_month', endsAt: MONTH_END },
            terms: [
                monthly(
                    30,
                    [
                        {
                            sourceKind: 'ADDON',
                            vertical: 'venue',
                            name: 'Asistente por WhatsApp',
                            limit: 150
                        }
                    ],
                    150
                )
            ]
        });

        // Assert
        expect(
            screen.getByText(/Ya usaste el 80% de tus interacciones de este mes\./)
        ).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Sumar más interacciones' })).toBeTruthy();
        const plans = screen.getByRole('link', { name: 'Ver planes' });
        expect(plans.getAttribute('href')).toContain('/planes/');
        expect(plans.getAttribute('href')).not.toContain('/planes/anfitriones');
    });

    it('offers no plans link when the add-on sits next to a courtesy or grant', () => {
        // Act
        renderUsage({
            count: 0,
            limit: 450,
            remaining: 0,
            period: { kind: 'calendar_month', endsAt: MONTH_END },
            terms: [
                monthly(
                    0,
                    [
                        {
                            sourceKind: 'PERMANENT_GRANT',
                            vertical: 'accommodation',
                            name: null,
                            limit: 300
                        },
                        { sourceKind: 'ADDON', vertical: 'accommodation', name: null, limit: 150 }
                    ],
                    450
                )
            ]
        });

        // Assert
        expect(screen.getByRole('link', { name: 'Sumar más interacciones' })).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Ver planes' })).toBeNull();
    });

    it('shows no links while under 80%', () => {
        // Act
        renderUsage({
            count: 10,
            limit: 150,
            remaining: 140,
            period: { kind: 'calendar_month', endsAt: MONTH_END },
            terms: [
                monthly(
                    140,
                    [{ sourceKind: 'ADDON', vertical: 'accommodation', name: null, limit: 150 }],
                    150
                )
            ]
        });

        // Assert
        expect(screen.queryAllByRole('link')).toHaveLength(0);
    });
});
