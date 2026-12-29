import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DataTable } from '@/components/table/DataTable';

vi.unmock('@/hooks/use-translations');

it.each([
    [132, 1, '1 a 25 de 132'],
    [132, 2, '26 a 50 de 132'],
    [1, 1, '1 resultado']
] as const)('shows the range for a total of %i on page %i', (total, page, text) => {
    render(
        <DataTable
            columns={[{ id: 'id', accessorKey: 'id', header: 'ID' }]}
            data={Array.from({ length: Math.min(25, total) }, (_, id) => ({ id: String(id) }))}
            total={total}
            page={page}
            pageSize={25}
            rowId={(row) => row.id}
            onPageChange={vi.fn()}
            onPageSizeChange={vi.fn()}
            sort={[]}
            onSortChange={vi.fn()}
            columnVisibility={{}}
            onColumnVisibilityChange={vi.fn()}
        />
    );

    expect(screen.getByText(text)).toBeVisible();
});
