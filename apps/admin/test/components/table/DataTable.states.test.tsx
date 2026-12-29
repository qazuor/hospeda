/**
 * What the DataTable shows in each state (HOS-3931, AC-F1-8.1 and AC-F1-8.2).
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable, type DataTableProps } from '@/components/table/DataTable';

// The global setup mocks this hook to echo keys; the texts are asserted in Spanish.
vi.unmock('@/hooks/use-translations');

type Item = { readonly id: string; readonly name: string };

const ITEMS: readonly Item[] = [{ id: '1', name: 'Hotel del Río' }];

const LOADING = 'Cargando...';
const LOAD_ERROR = 'No pudimos cargar la lista.';
const STALE_ERROR = 'No pudimos actualizar la lista.';
const NO_FILTER_RESULTS = 'No hay resultados con estos filtros.';
const EMPTY = 'Todavía no hay nada para mostrar.';
const NO_RECORDS = 'No se encontraron registros';

const ALL_REASONS = [LOADING, LOAD_ERROR, STALE_ERROR, NO_FILTER_RESULTS, EMPTY, NO_RECORDS];

function renderTable(props: Partial<DataTableProps<Item>>) {
    return render(
        <DataTable<Item>
            columns={[{ id: 'name', header: 'Nombre', accessorKey: 'name' }]}
            data={[]}
            total={0}
            rowId={(row) => row.id}
            page={1}
            pageSize={10}
            onPageChange={vi.fn()}
            onPageSizeChange={vi.fn()}
            sort={[]}
            onSortChange={vi.fn()}
            columnVisibility={{}}
            onColumnVisibilityChange={vi.fn()}
            {...props}
        />
    );
}

/** Asserts that exactly these texts, out of all the states, are on screen. */
function expectOnly(...expected: readonly string[]) {
    expect(ALL_REASONS.filter((text) => screen.queryByText(text))).toEqual(expected);
}

describe('DataTable states', () => {
    it('loading without data wins over everything else', () => {
        renderTable({ loading: true, error: new Error('x'), hasActiveFilters: true });
        expectOnly(LOADING);
    });

    it('a failed load says so without the technical message, and retries', () => {
        // Arrange
        const onRetry = vi.fn();
        renderTable({ error: new Error('Failed to parse body'), onRetry, hasActiveFilters: true });

        // Assert
        expectOnly(LOAD_ERROR);
        expect(screen.getByText('Ocurrió un error inesperado.')).toBeInTheDocument();
        expect(screen.queryByText(/Failed to parse body/)).toBeNull();

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('no results with filters offers to clear them', () => {
        // Arrange
        const onClearFilters = vi.fn();
        renderTable({ hasActiveFilters: true, onClearFilters });

        // Assert
        expectOnly(NO_FILTER_RESULTS);

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
        expect(onClearFilters).toHaveBeenCalledTimes(1);
    });

    it('an empty list without filters says there is nothing yet', () => {
        renderTable({ hasActiveFilters: false, onClearFilters: vi.fn(), error: null });
        expectOnly(EMPTY);
        expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).toBeNull();
    });

    it('a screen that passes none of the new props keeps its text', () => {
        renderTable({});
        expectOnly(NO_RECORDS);
    });

    it('with data shows only the rows', () => {
        renderTable({ data: ITEMS, total: 1 });
        expectOnly();
        expect(screen.getByText('Hotel del Río')).toBeInTheDocument();
    });

    it('keeps the rows while they are being refreshed', () => {
        renderTable({ data: ITEMS, total: 1, loading: true });
        expectOnly();
        expect(screen.getByText('Hotel del Río')).toBeInTheDocument();
    });

    it('a failed refresh keeps the rows, adds the notice and retries', () => {
        // Arrange
        const onRetry = vi.fn();
        renderTable({ data: ITEMS, total: 1, error: new Error('x'), onRetry });

        // Assert
        expectOnly(STALE_ERROR);
        expect(screen.getByText('Hotel del Río')).toBeInTheDocument();

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });
});
