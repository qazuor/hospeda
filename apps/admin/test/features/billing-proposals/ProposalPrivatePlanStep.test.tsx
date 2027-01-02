/** A line's private plan is written only when staff confirms it (HOS-3330). */

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProposalPrivatePlanStep } from '@/features/billing-proposals/components/convert/ProposalPrivatePlanStep';
import { renderWithProviders } from '../../helpers/render-with-providers';
import {
    conversion,
    conversionApi,
    conversionState,
    equalPlan,
    line,
    PRIVATE_VERSION,
    refusal
} from './conversion-fixtures';

vi.unmock('@/hooks/use-translations');
const api = vi.hoisted(() => ({ http: vi.fn() }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: api.http }));

let state = conversionState();
const onSelect = vi.fn();
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    state = conversionState();
    onSelect.mockReset();
    api.http.mockReset();
    api.http.mockImplementation(conversionApi(state));
});

const posts = () => api.http.mock.calls.filter(([input]) => input.init.method === 'POST');
const show = (props: Partial<Parameters<typeof ProposalPrivatePlanStep>[0]> = {}) =>
    renderWithProviders(
        <ProposalPrivatePlanStep
            line={line}
            conversion={conversion as never}
            tradeName="Hostería Sol"
            selected=""
            blocked={false}
            onSelect={onSelect}
            {...props}
        />
    );
const createButton = () => screen.findByRole('button', { name: 'Crear y usar este plan' });

describe('ProposalPrivatePlanStep', () => {
    it('should create nothing on opening or on leaving', async () => {
        const { unmount } = show();
        await createButton();
        expect(screen.getByLabelText('Nombre del plan')).toHaveValue('Hostería Sol · Alojamiento');
        expect(screen.getByText('Veinte fotos × 2')).toBeVisible();
        unmount();
        expect(posts()).toHaveLength(0);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('should create one plan on confirm, however often it is pressed', async () => {
        show();
        const button = await createButton();
        await act(async () => {
            fireEvent.click(button);
            fireEvent.submit(button.closest('form') as HTMLFormElement);
        });
        await waitFor(() => expect(onSelect).toHaveBeenCalledWith(PRIVATE_VERSION));
        expect(posts()).toHaveLength(1);
        expect(JSON.parse(posts()[0]?.[0].init.body)).toMatchObject({
            name: 'Hostería Sol · Alojamiento',
            slug: 'hosteria-sol-alojamiento',
            limits: [{ key: 'max_photos_per_accommodation', value: 30 }]
        });
    });

    it('should offer the equal plan that exists instead of a copy', async () => {
        state.plans = [equalPlan];
        show();
        fireEvent.click(await screen.findByRole('button', { name: 'Usar Plan igual' }));
        expect(onSelect).toHaveBeenCalledWith(PRIVATE_VERSION);
        expect(screen.queryByRole('button', { name: 'Crear y usar este plan' })).toBeNull();
        expect(posts()).toHaveLength(0);
    });

    it('should pick the plan a lost answer did create, without writing again', async () => {
        state.create = () => {
            state.plans = [equalPlan];
            throw new TypeError('Response lost');
        };
        show();
        fireEvent.click(await createButton());
        await waitFor(() => expect(onSelect).toHaveBeenCalledWith(PRIVATE_VERSION));
        expect(posts()).toHaveLength(1);
    });

    it('should offer the repeat with the same name only after reading again', async () => {
        state.create = () => refusal(503, 'INTERNAL');
        show();
        fireEvent.click(await createButton());
        await screen.findByText(/el plan no aparece/);
        expect(screen.getByLabelText('Nombre del plan')).toBeDisabled();
        // The write lands late: the next press finds it and writes nothing.
        state.plans = [equalPlan];
        fireEvent.click(await createButton());
        await waitFor(() => expect(onSelect).toHaveBeenCalledWith(PRIVATE_VERSION));
        expect(posts()).toHaveLength(1);
    });

    it('should repeat with the same name even if the trade name changed meanwhile', async () => {
        state.create = () => refusal(503, 'INTERNAL');
        const view = show();
        fireEvent.click(await createButton());
        await screen.findByText(/el plan no aparece/);
        view.rerender(
            <ProposalPrivatePlanStep
                line={line}
                conversion={conversion as never}
                tradeName="Otro nombre"
                selected=""
                blocked={false}
                onSelect={onSelect}
            />
        );
        expect(screen.getByLabelText('Nombre del plan')).toHaveValue('Hostería Sol · Alojamiento');
        fireEvent.click(await createButton());
        await waitFor(() => expect(posts()).toHaveLength(2));
        expect(JSON.parse(posts()[1]?.[0].init.body).slug).toBe('hosteria-sol-alojamiento');
    });

    it('should offer no repeat while the plans cannot be read', async () => {
        state.create = () => {
            api.http.mockImplementation(async () => {
                throw new TypeError('offline');
            });
            throw new TypeError('Response lost');
        };
        show();
        fireEvent.click(await createButton());
        await screen.findByRole('button', { name: 'Revisar de nuevo' });
        expect(screen.queryByRole('button', { name: 'Crear y usar este plan' })).toBeNull();
    });

    it('should ask for another name when the name is taken', async () => {
        state.create = () => refusal(409, 'PRIVATE_PLAN_SLUG_TAKEN');
        show();
        fireEvent.click(await createButton());
        await screen.findByText('Ya hay un plan con ese nombre. Elegí otro.');
        expect(screen.getByLabelText('Nombre del plan')).toBeEnabled();
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('should show the problems and the block of its own line', async () => {
        show({
            blocked: true,
            conversion: {
                ...conversion,
                problems: [
                    { code: 'PLAN_RETIRED', path: 'lines.0' },
                    { code: 'COMPLEMENT_RETIRED', path: 'lines.0.complements.0' },
                    { code: 'PLAN_RETIRED', path: 'lines.1' }
                ]
            } as never
        });
        expect(
            await screen.findByText('El plan base de Alojamiento ya no está a la venta.')
        ).toBeVisible();
        expect(
            screen.getByText('El complemento Veinte fotos de Alojamiento ya no está a la venta.')
        ).toBeVisible();
        expect(screen.getByText(/Esta vertical está bloqueada/)).toBeVisible();
        expect(screen.getAllByRole('alert')).toHaveLength(3);
    });
});
