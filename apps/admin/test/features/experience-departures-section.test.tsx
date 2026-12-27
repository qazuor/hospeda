/**
 * Staff view of experience departures (HOS-1040, AC-18): it lists them, shows
 * the reservations without contact data, cancels with a mandatory reason and
 * offers no way to create one.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceDeparturesSection } from '@/features/experience/components/ExperienceDeparturesSection';

const cancelMutate = vi.hoisted(() => vi.fn());
const departures = vi.hoisted(() => ({ value: [] as unknown[] }));

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key, locale: 'es' })
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/features/experience/hooks/useExperienceDepartures', () => ({
    useExperienceDepartures: () => ({ data: departures.value, isLoading: false, error: null }),
    useCancelDeparture: () => ({
        mutate: cancelMutate,
        reset: vi.fn(),
        isError: false,
        isPending: false
    }),
    useDepartureReservations: () => ({
        data: {
            items: [{ id: 'r1', contactName: 'Ana', partySize: 2, status: 'CONFIRMED' }],
            pagination: { page: 1, totalPages: 1 }
        },
        isLoading: false,
        error: null
    })
}));

const PREFIX = 'admin-pages.experienceDepartures';
const departure = (overrides: Record<string, unknown>) => ({
    id: 'd1',
    startsAt: '2099-01-01T12:00:00Z',
    status: 'SCHEDULED',
    capacity: 10,
    confirmed: 2,
    pending: 1,
    guideName: 'Bruno',
    ...overrides
});

beforeEach(() => {
    cancelMutate.mockReset();
    departures.value = [departure({})];
});
afterEach(cleanup);

describe('ExperienceDeparturesSection', () => {
    it('lists the departure and its reservations, with no create action', () => {
        render(<ExperienceDeparturesSection experienceId="x" />);

        fireEvent.click(screen.getByRole('button', { name: `${PREFIX}.reservations` }));

        expect(screen.getByRole('cell', { name: 'Ana' })).toBeInTheDocument();
        expect(screen.getByText(/Bruno/)).toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(2);
    });

    it('cancels only with a reason', () => {
        render(<ExperienceDeparturesSection experienceId="x" />);
        fireEvent.click(screen.getByRole('button', { name: `${PREFIX}.cancel` }));
        const confirm = screen.getByRole('button', { name: `${PREFIX}.confirmCancel` });

        expect(confirm).toBeDisabled();
        fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Temporal ' } });
        fireEvent.click(confirm);

        expect(cancelMutate).toHaveBeenCalledWith(
            { departureId: 'd1', reason: 'Temporal' },
            expect.anything()
        );
    });

    it.each([
        ['cancelled', { status: 'CANCELLED' }],
        ['past', { startsAt: '2020-01-01T12:00:00Z' }]
    ])('offers no cancellation on a %s departure', (_name, overrides) => {
        departures.value = [departure(overrides)];

        render(<ExperienceDeparturesSection experienceId="x" />);

        expect(screen.queryByRole('button', { name: `${PREFIX}.cancel` })).not.toBeInTheDocument();
    });
});
