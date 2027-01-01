import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ApiError } from '@/lib/errors';

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));

const base = { data: undefined, isPending: false, error: null, refetch: vi.fn() };
const props = { emptyTitle: 'Empty', filteredEmptyTitle: 'No matches', notFoundTitle: 'Missing' };

describe('QueryState', () => {
    it('shows loading, then content, preserving the latter on background failure', () => {
        const { rerender } = render(
            <QueryState
                {...props}
                query={{ ...base, isPending: true }}
                isEmpty
            >
                Rows
            </QueryState>
        );
        expect(screen.getByRole('status')).toHaveTextContent('listStates.loading');
        rerender(
            <QueryState
                {...props}
                query={{ ...base, data: [1], error: new Error() }}
                isEmpty={false}
            >
                Rows
            </QueryState>
        );
        expect(screen.getByText('Rows')).toBeVisible();
        expect(screen.getByRole('status')).toHaveTextContent('listStates.staleDataError');
    });

    it('offers retry for a failed load and treats only an actual 404 as missing', () => {
        const { rerender } = render(
            <QueryState
                {...props}
                query={{ ...base, error: new ApiError('fail', { status: 500 }) }}
                isEmpty
            >
                Rows
            </QueryState>
        );
        expect(screen.getByRole('alert')).toHaveTextContent('listStates.loadDataError');
        fireEvent.click(screen.getByRole('button', { name: /retry/ }));
        expect(base.refetch).toHaveBeenCalledOnce();
        rerender(
            <QueryState
                {...props}
                query={{ ...base, error: new ApiError('fail', { status: 404 }) }}
                isEmpty
            >
                Rows
            </QueryState>
        );
        expect(screen.getByText('Missing')).toBeVisible();
    });

    it('shows a separate unfiltered empty state', () => {
        render(
            <QueryState
                {...props}
                query={base}
                isEmpty
            >
                Rows
            </QueryState>
        );
        expect(screen.getByText('Empty')).toBeVisible();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('offers to clear active filters', () => {
        const clear = vi.fn();
        render(
            <QueryState
                {...props}
                query={base}
                isEmpty
                hasActiveFilters
                onClearFilters={clear}
            >
                Rows
            </QueryState>
        );
        expect(screen.getByText('No matches')).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: /clearFilters/ }));
        expect(clear).toHaveBeenCalledOnce();
    });
});
