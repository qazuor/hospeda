import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DataTable, type DataTableProps } from '@/components/table/DataTable';

type Row = { id: string; name: string };
const data = [
    { id: '1', name: 'Zulu' },
    { id: '2', name: 'Alpha' }
];

function mount({ overrides }: { overrides?: Partial<DataTableProps<Row>> } = {}) {
    const onSortChange = vi.fn();
    const onPageChange = vi.fn();
    render(
        <DataTable<Row>
            columns={[
                { id: 'name', header: 'Name', accessorKey: 'name' },
                { id: 'id', header: 'Identifier', accessorKey: 'id', enableSorting: false }
            ]}
            data={data}
            total={6}
            page={2}
            pageSize={2}
            rowId={(row) => row.id}
            onPageChange={onPageChange}
            onPageSizeChange={vi.fn()}
            sort={[{ id: 'name', desc: false }]}
            onSortChange={onSortChange}
            columnVisibility={{ id: false }}
            onColumnVisibilityChange={vi.fn()}
            {...overrides}
        />
    );
    return { onSortChange, onPageChange };
}

function names() {
    return within(screen.getByRole('table'))
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0]?.textContent);
}

it('preserves the server page order even while a column is sorted', () => {
    const { onSortChange } = mount();
    expect(names()).toEqual(['Zulu', 'Alpha']);
    fireEvent.click(screen.getByRole('button', { name: 'ui.accessibility.sortColumn' }));
    expect(onSortChange).toHaveBeenCalledWith([{ id: 'name', desc: true }]);
    expect(names()).toEqual(['Zulu', 'Alpha']);
});

it('preserves unsorted results and hides columns', () => {
    mount({ overrides: { sort: [] } });
    expect(names()).toEqual(['Zulu', 'Alpha']);
    expect(screen.queryByRole('columnheader', { name: 'Identifier' })).not.toBeInTheDocument();
});

it('requests the next server page without slicing the current one', () => {
    const { onPageChange } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'ui.table.next' }));
    expect(onPageChange).toHaveBeenCalledWith(3);
    expect(names()).toEqual(['Zulu', 'Alpha']);
});

it('shows every header as plain text when the screen does not sort', () => {
    mount({ overrides: { sort: undefined, onSortChange: undefined } });
    const header = screen.getByRole('columnheader', { name: 'Name' });
    expect(within(header).queryByRole('button')).not.toBeInTheDocument();
    expect(
        screen.queryByRole('button', { name: 'ui.accessibility.sortColumn' })
    ).not.toBeInTheDocument();
    expect(names()).toEqual(['Zulu', 'Alpha']);
});
