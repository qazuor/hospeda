/**
 * @file KeepUnitsSelector.test.tsx
 * @description HOS-4122 (AC-16.1): the list where the owner ticks which units stay published.
 */
import type { PlanChangeUnitChoice } from '@repo/schemas';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it } from 'vitest';
import { KeepUnitsSelector } from '@/components/account/KeepUnitsSelector.client';
import { useKeepUnits } from '@/lib/billing/keep-units';
import { unitChoice } from '../../helpers/unit-keep-fixtures';

let sent: unknown;

/** The selector with the real state behind it. */
function Harness({
    choices,
    effectiveAt = '2027-03-15T15:00:00.000Z'
}: {
    readonly choices: readonly PlanChangeUnitChoice[];
    readonly effectiveAt?: string | null;
}) {
    const keep = useKeepUnits();
    const { receive } = keep;
    useEffect(() => receive({ choices, effectiveAt }), [receive, choices, effectiveAt]);
    sent = keep.selection;
    return (
        <KeepUnitsSelector
            keep={keep}
            locale="es"
            isRequired
        />
    );
}

const COMPLEX = [unitChoice({ count: 3, targetLimit: 2 })];
const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(name) });
const counter = () => screen.getByTestId('keep-units-counter');

describe('KeepUnitsSelector', () => {
    it('shows the date, the counter, the oldest rule and takes focus', () => {
        render(<Harness choices={COMPLEX} />);

        expect(screen.getByTestId('keep-units-date')).toHaveTextContent(
            'Se aplica el 15 de marzo de 2027. Hasta ese día no cambia nada'
        );
        expect(counter()).toHaveTextContent('Elegiste 0 de 2');
        expect(counter()).toHaveAttribute('aria-live', 'polite');
        expect(screen.getByText('Si no elegís, quedan las más antiguas.')).toBeInTheDocument();
        expect(screen.getByRole('group', { name: 'Cabañas' })).toBeInTheDocument();
        expect(
            screen.getByRole('heading', { name: 'Elegí qué unidades siguen publicadas' })
        ).toHaveFocus();
    });

    it('does not take the focus from a field the owner is typing in', () => {
        const input = document.body.appendChild(document.createElement('input'));
        input.focus();

        render(<Harness choices={COMPLEX} />);

        expect(input).toHaveFocus();
        input.remove();
    });

    it('says the change applies on authorization when there is no date', () => {
        render(
            <Harness
                choices={COMPLEX}
                effectiveAt={null}
            />
        );

        expect(screen.getByTestId('keep-units-date')).toHaveTextContent(
            'Se aplica cuando autorices el pago en Mercado Pago.'
        );
    });

    it('locks the rest at the cap, says why, and lets the choice change', () => {
        render(<Harness choices={COMPLEX} />);

        fireEvent.click(box('Cabaña 1'));
        expect(counter()).toHaveTextContent('Elegiste 1 de 2');
        expect(screen.getByText(/Completamos con las más antiguas/)).toBeInTheDocument();
        fireEvent.click(box('Cabaña 3'));

        expect(counter()).toHaveTextContent('Elegiste 2 de 2');
        expect(box('Cabaña 2')).toBeDisabled();
        expect(box('Cabaña 2')).toHaveAccessibleDescription(
            'Llegaste al máximo. Para elegir otra, desmarcá una.'
        );
        expect(box('Cabaña 1')).toBeEnabled();
        fireEvent.click(box('Cabaña 1'));
        fireEvent.click(box('Cabaña 2'));
        expect(sent).toEqual({ max_complex_units: [expect.any(String), expect.any(String)] });
        expect(box('Cabaña 1')).not.toBeChecked();
        expect(box('Cabaña 2')).toBeChecked();
    });

    it('starts with the saved choice', () => {
        const [choice] = COMPLEX;
        render(<Harness choices={[{ ...choice!, selected: [choice!.units[2]!.id] }]} />);

        expect(box('Cabaña 3')).toBeChecked();
        expect(counter()).toHaveTextContent('Elegiste 1 de 2');
    });

    it('draws one independent list per limit, each in its own gender', () => {
        render(
            <Harness
                choices={[
                    unitChoice({ count: 2, targetLimit: 1 }),
                    unitChoice({
                        limitKey: 'max_hotel_rooms',
                        unitNoun: 'APARTMENT',
                        count: 2,
                        targetLimit: 1,
                        listings: ['Hotel Uno', 'Hotel Dos']
                    })
                ]}
            />
        );
        const complex = screen.getByTestId('keep-units-list-max_complex_units');
        const hotel = screen.getByTestId('keep-units-list-max_hotel_rooms');

        fireEvent.click(within(complex).getByRole('checkbox', { name: 'Cabaña 1' }));

        expect(within(complex).getByTestId('keep-units-counter')).toHaveTextContent('1 de 1');
        expect(within(hotel).getByTestId('keep-units-counter')).toHaveTextContent('0 de 1');
        expect(within(hotel).getAllByRole('checkbox')[1]).toBeEnabled();
        expect(hotel).toHaveTextContent('Si no elegís, quedan los más antiguos.');
        // The listing is named only where the list mixes more than one.
        expect(hotel).toHaveTextContent('Hotel Dos');
        expect(complex).not.toHaveTextContent('Cabañas del Río');
    });
});
