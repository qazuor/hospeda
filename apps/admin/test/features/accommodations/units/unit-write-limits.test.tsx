/**
 * HOS-4048: what was left from the units panel. Every request has a time limit, nothing can be
 * cancelled once it was sent, and an addition starts from the list as it is now.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    useAccommodationUnits,
    useSetUnitNoun
} from '@/features/accommodations/hooks/useAccommodationUnits';
import { REQUEST_TIME_LIMIT_MS, withTimeLimit } from '@/lib/api/time-limit';
import { createTestWrapper } from '../../../helpers/create-test-wrapper';
import { calls, onGet, onSend, resetListingNetwork } from './listing-network.harness';
import {
    click,
    group,
    ID,
    inDialog,
    listed,
    ok,
    onRead,
    onWrite,
    open,
    refuse,
    resetNetwork,
    sent,
    submit,
    type,
    unit,
    uuid
} from './units-panel.harness';

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));
vi.mock('@/hooks/use-translations', async () => {
    const { useTranslations } = await vi.importActual<typeof import('@repo/i18n')>('@repo/i18n');
    return { useTranslations };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasAllPermissions: () => true }));

beforeEach(() => addToast.mockReset());
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('the time limit', () => {
    it('is of 30 seconds and keeps the cancellation of the query', () => {
        const limit = vi.spyOn(AbortSignal, 'timeout');
        const query = new AbortController();
        const signal = withTimeLimit({ signal: query.signal });
        expect(limit).toHaveBeenCalledWith(REQUEST_TIME_LIMIT_MS);
        expect(REQUEST_TIME_LIMIT_MS).toBe(30_000);
        expect(signal.aborted).toBe(false);
        query.abort();
        expect(signal.aborted).toBe(true);
    });

    it('goes with the reads and the writes of the units', async () => {
        resetListingNetwork();
        const limit = vi.spyOn(AbortSignal, 'timeout');
        onGet('/units', () => ok(listed));
        onSend(() => ok({ unitNoun: 'HOUSE' }));
        const wrapper = createTestWrapper();
        const units = renderHook(
            () => useAccommodationUnits({ accommodationId: ID, enabled: true }),
            { wrapper }
        );
        await waitFor(() => expect(units.result.current.isSuccess).toBe(true));
        const noun = renderHook(() => useSetUnitNoun({ accommodationId: ID }), { wrapper });
        await noun.result.current.mutateAsync('HOUSE');
        expect(limit.mock.calls.length).toBeGreaterThanOrEqual(calls.length);
        expect(limit.mock.calls.every(([milliseconds]) => milliseconds === 30_000)).toBe(true);
    });
});

describe('an addition', () => {
    beforeEach(() => resetNetwork());

    it('cannot be cancelled while it is being saved', async () => {
        await open();
        click('Agregar grupo');
        type('Nombre', 'Loft');
        type('Cantidad de unidades iguales', '1');
        // The network stops answering.
        vi.stubGlobal(
            'fetch',
            vi.fn(() => new Promise(() => undefined))
        );
        const cancel = () => inDialog().getByRole('button', { name: 'Cancelar' });
        expect(cancel()).toBeEnabled();
        submit();
        await waitFor(() => expect(cancel()).toBeDisabled());
    });

    it('is not taken for what somebody else added after the list was shown', async () => {
        const loft = {
            ...group,
            id: uuid(10),
            name: 'Loft',
            price: null,
            capacity: null,
            bedrooms: null,
            bathrooms: null,
            beds: [],
            units: [{ ...unit(uuid(20), 'N0', 'DRAFT'), unitGroupId: uuid(10) }]
        };
        onWrite(() => refuse(500, { code: 'INTERNAL_ERROR' }));
        await open();
        click('Agregar grupo');
        type('Nombre', 'Loft');
        type('Cantidad de unidades iguales', '1');
        onRead({ ...listed, groups: [group, loft] });
        submit();
        await inDialog().findByRole('alert');
        expect(addToast).not.toHaveBeenCalled();
        expect(sent).toHaveLength(1);
    });

    it('sends nothing when the list cannot be read before', async () => {
        await open();
        click('Agregar grupo');
        type('Nombre', 'Loft');
        type('Cantidad de unidades iguales', '1');
        onRead(() => refuse(500, { code: 'INTERNAL_ERROR' }));
        submit();
        expect(await inDialog().findByRole('alert')).toBeInTheDocument();
        expect(sent).toHaveLength(0);
    });
});
