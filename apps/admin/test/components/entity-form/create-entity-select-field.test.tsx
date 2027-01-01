/**
 * HOS-4390 (AC-F5-9.1, AC-F5-6.3): event, accommodation and event-location
 * pickers are the same piece with the functions of their entity.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { FieldConfig } from '@/components/entity-form/types/field-config.types';
import { AccommodationSelectField } from '../../../src/components/entity-form/fields/entity-selects/AccommodationSelectField';
import { DestinationSelectField } from '../../../src/components/entity-form/fields/entity-selects/DestinationSelectField';
import { EventLocationSelectField } from '../../../src/components/entity-form/fields/entity-selects/EventLocationSelectField';
import { EventOrganizerSelectField } from '../../../src/components/entity-form/fields/entity-selects/EventOrganizerSelectField';
import { EventSelectField } from '../../../src/components/entity-form/fields/entity-selects/EventSelectField';

const { fetchApi, addToast } = vi.hoisted(() => ({ fetchApi: vi.fn(), addToast: vi.fn() }));

vi.mock('@repo/i18n', () => {
    const t = (key: string, params?: { readonly minChars?: number }) =>
        key === 'admin-common.table.searchMinimum' ? `${key}:${params?.minChars}` : key;
    const tPlural = (key: string, count: number) => `${key}:${count}`;
    return { useTranslations: () => ({ t, tPlural }) };
});
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));

/** 150 rows on the server; a list answer never carries more than `limit`. */
const ROWS = Array.from({ length: 150 }, (_, index) => ({
    id: `id-${index}`,
    label: `Opción ${index}`,
    slug: `opcion-${index}`
}));

const config = (typeConfig?: Record<string, unknown>): FieldConfig =>
    ({
        id: 'entityId',
        type: FieldTypeEnum.EVENT_SELECT,
        label: 'Entity',
        required: false,
        modes: ['edit'],
        typeConfig
    }) as unknown as FieldConfig;

const PICKERS = [
    {
        name: 'DestinationSelectField',
        Field: DestinationSelectField,
        base: '/api/v1/admin/destinations'
    },
    {
        name: 'EventOrganizerSelectField',
        Field: EventOrganizerSelectField,
        base: '/api/v1/admin/event-organizers'
    },
    { name: 'EventSelectField', Field: EventSelectField, base: '/api/v1/admin/events' },
    {
        name: 'AccommodationSelectField',
        Field: AccommodationSelectField,
        base: '/api/v1/admin/accommodations'
    },
    {
        name: 'EventLocationSelectField',
        Field: EventLocationSelectField,
        base: '/api/v1/admin/event-locations'
    }
] as const;

const trigger = () => screen.getByRole('combobox', { name: 'Entity' });
const type = (value: string) =>
    fireEvent.change(screen.getByPlaceholderText('ui.entitySelect.searchPlaceholder'), {
        target: { value }
    });

describe.each(PICKERS)('$name', ({ name, Field, base }) => {
    beforeEach(() => {
        addToast.mockReset();
        fetchApi.mockReset();
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            const url = new URL(path, 'http://api.test');
            if (url.pathname === `${base}/options`) {
                const query = url.searchParams.get('q') ?? '';
                const items = ROWS.filter((row) => row.label.includes(query));
                const payload = { items: items.slice(0, Number(url.searchParams.get('limit'))) };
                return {
                    data: base === '/api/v1/admin/destinations' ? { data: payload } : payload
                };
            }
            const stored = { id: 'id-140', name: 'Opción 140' };
            if (url.pathname === `${base}/batch`) return { data: { data: [stored] } };
            if (url.pathname === `${base}/id-140`) return { data: { data: stored } };
            throw new Error(`unexpected ${path}`);
        });
    });

    it('searches the server and lets any of the 150 options be chosen', async () => {
        const onChange = vi.fn();
        render(
            <Field
                config={config()}
                onChange={onChange}
            />
        );
        fireEvent.click(trigger());
        await screen.findByText('Opción 0');
        expect(screen.queryByText('Opción 149')).toBeNull();

        const hint = 'admin-common.table.searchMinimum:3';
        expect(screen.queryByText(hint)).not.toBeInTheDocument();
        fetchApi.mockClear();
        vi.useFakeTimers();
        try {
            for (const shortQuery of ['1', '14']) {
                type(shortQuery);
                await act(() => vi.advanceTimersByTimeAsync(300));
                expect(screen.getByText(hint)).toBeVisible();
                expect(fetchApi).not.toHaveBeenCalled();
            }
        } finally {
            vi.useRealTimers();
        }
        type('149');
        const result = await screen.findByText('Opción 149');
        expect(screen.queryByText(hint)).not.toBeInTheDocument();
        fireEvent.click(result);

        expect(onChange).toHaveBeenCalledWith('id-149');
        expect(Field.displayName).toBe(name);
    });

    it('shows the name of the stored option, not its id', async () => {
        render(
            <Field
                config={config()}
                value="id-140"
                onChange={vi.fn()}
            />
        );

        await waitFor(() => expect(trigger()).toHaveTextContent('Opción 140'));
        expect(trigger()).not.toHaveTextContent('id-140');
    });

    it('shows the validation error and keeps the classes of the form', () => {
        const { container } = render(
            <Field
                config={config({ itemClassName: 'item-class' })}
                error="Elegí una opción"
                onChange={vi.fn()}
            />
        );

        expect(screen.getByText('Elegí una opción')).toBeInTheDocument();
        expect(container.firstElementChild).toHaveClass('item-class');
        expect(container.firstElementChild).not.toHaveClass('undefined');
    });

    it('reports a failed search instead of passing it off as no results', async () => {
        render(
            <Field
                config={config()}
                onChange={vi.fn()}
            />
        );
        fireEvent.click(trigger());
        await screen.findByText('Opción 0');
        expect(addToast).not.toHaveBeenCalled();
        fetchApi.mockRejectedValue(new Error('caído'));

        type('149');

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'ui.entitySelect.errors.searchFailed',
                    variant: 'error'
                })
            )
        );
    });
});
