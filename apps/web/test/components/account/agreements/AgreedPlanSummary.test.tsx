import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgreedPlanSummary } from '../../../../src/components/account/agreements/AgreedPlanSummary';
import { agreementEntry, agreementPayer } from '../../../lib/billing/agreed-plan-fixture';

describe('AgreedPlanSummary', () => {
    it.each([
        ['en', 'Annual', 'Bank transfer'],
        ['pt', 'Anual', 'Transferência']
    ] as const)('renders annual manual terms in %s', (locale, cycle, method) => {
        const entry = agreementEntry({ status: 'ACTIVE', payer: agreementPayer('GRACE_PERIOD') });
        entry.version.paymentMethod = 'MANUAL';
        entry.version.cycle = 'annual';
        const { container } = render(
            <AgreedPlanSummary
                entry={entry}
                locale={locale}
            />
        );
        expect(screen.getByRole('heading', { name: 'Casa del río' })).toBeTruthy();
        expect(container.textContent).toContain(cycle);
        expect(container.textContent).toContain(method);
        expect(
            container.querySelector('article')?.closest('[data-state]')?.getAttribute('data-state')
        ).toBe('ACTIVE');
    });
    it.each([
        ['es', 'Alojamiento', 'Experiencias', 'Comer y salir'],
        ['en', 'Accommodation', 'Experiences', 'Food & nightlife'],
        ['pt', 'Hospedagem', 'Experiências', 'Comer e sair']
    ] as const)('V6 uses capitalized account vertical labels in %s for services and blockers', (locale, accommodation, experience, venue) => {
        const entry = agreementEntry({
            authorize: {
                allowed: false,
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                blockingVerticals: ['accommodation', 'experience', 'venue']
            }
        });
        entry.version.lines = ['accommodation', 'experience', 'venue'].map((vertical) => ({
            vertical: vertical as 'accommodation' | 'experience' | 'venue',
            planName: `Private ${vertical}`,
            complements: []
        }));
        render(
            <AgreedPlanSummary
                entry={entry}
                locale={locale}
            />
        );
        for (const [label, vertical] of [
            [accommodation, 'accommodation'],
            [experience, 'experience'],
            [venue, 'venue']
        ]) {
            expect(screen.getByText(`${label}: Private ${vertical}`)).toBeTruthy();
            expect(screen.getByText(label)).toBeTruthy();
        }
    });
    it('AC-3.1, AC-14.9, AC-14.11: renders names, quantities and ordered free items', () => {
        const { container } = render(
            <AgreedPlanSummary
                entry={agreementEntry()}
                locale="es"
            />
        );
        expect(screen.getByText(/Estadía especial/)).toBeTruthy();
        expect(screen.getByText(/Estadía especial/).textContent).toMatch(/: Estadía especial$/);
        expect(container.textContent).not.toContain('—');
        expect(screen.getByText('Más fotos × 2')).toBeTruthy();
        expect(screen.getByText('Portada')).toBeTruthy();
        expect(container.textContent).not.toContain('internal-');
        expect(container.textContent).not.toContain('× 1');
        const items = container.querySelector('h4 + ul');
        expect(Array.from(items?.querySelectorAll('li') ?? [], (item) => item.textContent)).toEqual(
            ['Sesión de fotos', 'Banner de julio']
        );
        expect(container.textContent).toContain('1.234,56');
        expect(container.textContent).toContain('Mensual');
        expect(container.textContent).toContain('Tarjeta');
    });
    it('AC-3.11: keeps both agreements and renders the previous end date in Argentina', () => {
        const old = agreementEntry({ status: 'ACTIVE', payer: agreementPayer('CANCEL_SCHEDULED') });
        const next = agreementEntry({
            agreementId: '44444444-4444-4444-8444-444444444444',
            authorize: {
                allowed: false,
                reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                availableAfter: '2027-01-02T01:00:00Z'
            }
        });
        render(
            <>
                <AgreedPlanSummary
                    entry={old}
                    locale="es"
                />
                <AgreedPlanSummary
                    entry={next}
                    locale="es"
                />
            </>
        );
        expect(screen.getAllByRole('article')).toHaveLength(2);
        expect(screen.getByText('Disponible después del 1 de enero de 2027')).toBeTruthy();
        expect(screen.getByText('Todavía no podés autorizar este acuerdo')).toBeTruthy();
    });
    it('AC-3.16: preserves the current price and adds the pending price note', () => {
        const entry = agreementEntry({
            status: 'ACTIVE',
            pendingVersion: { amountMinor: 99000, status: 'APPLYING' }
        });
        const { container } = render(
            <AgreedPlanSummary
                entry={entry}
                locale="es"
            />
        );
        expect(container.textContent).toContain('1.234,56');
        expect(screen.getByText(/Estamos confirmando el nuevo precio/).textContent).toContain(
            '990,00'
        );
    });
    it.each([
        'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
        'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
    ] as const)('lists blocking verticals for %s', (reason) => {
        render(
            <AgreedPlanSummary
                entry={agreementEntry({
                    authorize: { allowed: false, reason, blockingVerticals: ['venue'] }
                })}
                locale="es"
            />
        );
        expect(screen.getByText('Comer y salir')).toBeTruthy();
        expect(screen.getByText(/Contactá a Hospeda/)).toBeTruthy();
    });
    it('omits the amount due for expired manual offers', () => {
        const entry = agreementEntry();
        entry.version.paymentMethod = 'MANUAL';
        const { container } = render(
            <AgreedPlanSummary
                entry={entry}
                locale="es"
            />
        );
        expect(container.textContent).not.toContain('1.234,56');
        expect(screen.getByText(/Terminó el plazo/)).toBeTruthy();
    });
});
