import type { contentModerationTermSchema } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createModerationTermColumns } from '@/features/content-moderation/config/moderation-terms.columns';

vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => true }));
vi.mock('@/components/entity-list/DeleteRowButton', () => ({
    DeleteRowButton: () => <button type="button">Delete term</button>
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    Link: ({
        to,
        params,
        children
    }: {
        to: string;
        params: { id: string };
        children: React.ReactNode;
    }) => <a href={to.replace('$id', params.id)}>{children}</a>
}));

const id = '550e8400-e29b-41d4-a716-446655440000';
const date = new Date('2026-12-30T17:07:50Z');
const row = { id, term: 'Example', createdAt: date } as ReturnType<
    typeof contentModerationTermSchema.parse
>;
const columns = createModerationTermColumns((key) => key);

it('uses a date cell rather than printing a raw Date', () => {
    expect(columns.find(({ id }) => id === 'createdAt')?.columnType).toBe('date');
});

it('links a live term and offers editing and deletion', () => {
    const name = columns.find(({ id }) => id === 'term');
    expect(name?.linkHandler?.(row)).toEqual({ to: `/plataforma/moderacion/terminos/${id}` });
    const actions = columns.find(({ id }) => id === 'actions');
    render(<>{actions?.widgetRenderer?.(row)}</>);
    expect(screen.getByRole('link')).toHaveAttribute(
        'href',
        `/plataforma/moderacion/terminos/${id}/edit`
    );
    expect(screen.getByRole('button', { name: 'Delete term' })).toBeVisible();
});
