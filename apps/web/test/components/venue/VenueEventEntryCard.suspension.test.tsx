/**
 * @file VenueEventEntryCard.suspension.test.tsx
 * @description HOS-2269: suspend / resume controls of a saved agenda entry, the
 * "Suspendido el ..." label and the help texts.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VenueEventEntryCard } from '../../../src/components/venue/VenueEventEntryCard.client';
import type { EventDraft } from '../../../src/lib/venue/venue-event-draft';

vi.mock('../../../src/components/venue/VenueEventsManager.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

/** Mirrors production for these keys: the inline fallback is what renders. */
const t = ((key: string, fallback?: string, params?: Record<string, unknown>) =>
    (fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name) =>
        String(params?.[name] ?? '')
    )) as never;

const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const BASE: EventDraft = {
    id: 'e1',
    title: 'Jazz',
    description: '',
    recurrence: 'weekly',
    date: '',
    weekday: 4,
    startTime: '21:00',
    endTime: '',
    ticketUrl: '',
    isActive: true,
    suspendedForDate: null
};

function renderCard(
    entry: EventDraft,
    extra: Partial<Parameters<typeof VenueEventEntryCard>[0]> = {}
) {
    const onSuspend = vi.fn();
    const onResume = vi.fn();
    render(
        <VenueEventEntryCard
            entry={entry}
            index={3}
            locale="es"
            t={t}
            weekdayLabels={WEEKDAYS}
            onPatch={vi.fn()}
            onSetRecurrence={vi.fn()}
            onSuspend={onSuspend}
            onResume={onResume}
            {...extra}
        />
    );
    return { onSuspend, onResume };
}

describe('VenueEventEntryCard suspension (HOS-2269)', () => {
    it('offers "Suspender evento" for a saved, unsuspended event and reports its index', () => {
        const { onSuspend, onResume } = renderCard(BASE);

        fireEvent.click(screen.getByRole('button', { name: 'Suspender evento' }));

        expect(onSuspend).toHaveBeenCalledWith(3);
        expect(onResume).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'Reanudar' })).toBeNull();
    });

    it('shows "Reanudar" and the label while the suspended day is today or later', () => {
        const { onResume } = renderCard({ ...BASE, suspendedForDate: '2999-12-24' });

        expect(screen.getByText(/^Suspendido el /)).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Suspender evento' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Reanudar' }));
        expect(onResume).toHaveBeenCalledWith(3);
    });

    it('treats a suspended day in the past as not suspended', () => {
        renderCard({ ...BASE, suspendedForDate: '2020-01-01' });

        expect(screen.queryByText(/^Suspendido el /)).toBeNull();
        expect(screen.getByRole('button', { name: 'Suspender evento' })).toBeDefined();
    });

    it('disables the button with a hint for an unsaved draft', () => {
        const { id: _id, ...unsaved } = BASE;
        renderCard(unsaved);

        const button = screen.getByRole('button', {
            name: 'Suspender evento'
        }) as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(
            screen.getByText('Guardá la agenda para poder suspender este evento.')
        ).toBeDefined();
    });

    it('disables both actions while a call is in flight', () => {
        renderCard(BASE, { suspendBusy: true });

        expect(
            (screen.getByRole('button', { name: 'Suspender evento' }) as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('explains the change notice window and that deleting notifies nobody', () => {
        renderCard(BASE);

        expect(
            screen.getByText(
                'Si cambiás la fecha o la hora, avisamos por correo a quienes tocaron Avisame. Los cambios de los próximos 15 minutos se juntan en un solo aviso.'
            )
        ).toBeDefined();
        expect(
            screen.getByText('Borrar no avisa a nadie. Para avisar, usá Suspender.')
        ).toBeDefined();
    });
});
