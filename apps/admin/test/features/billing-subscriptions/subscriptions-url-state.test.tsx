import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/clientes/suscripciones';
import { mountListRoute } from '../mount-list-route';

vi.unmock('@tanstack/react-router');
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: React.ReactNode }) => children
}));

const query = vi.hoisted(() => vi.fn());
vi.mock('@/features/billing-subscriptions/hooks/useAdminSubscriptions', () => ({
    useAdminSubscriptions: (filters: unknown) => {
        query(filters);
        return {
            data: { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }
        };
    }
}));

vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));
function validate(search: Record<string, unknown>) {
    const validator = Route.options.validateSearch;
    if (typeof validator !== 'function') throw new Error('Missing subscription search validator');
    return validator({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' });
}

function mount(url: string, beforeLoad?: () => Promise<void>) {
    return mountListRoute({
        path: '/clientes/suscripciones/',
        url,
        component: Route.options.component,
        validateSearch: validate,
        beforeLoad
    });
}

it('restores the same query from a shared URL', () => {
    const url = new URL(
        'https://example.test/clientes/suscripciones?q=owner&vertical=venue&status=PAUSED&page=4&sort=id'
    );
    const restore = () => validate(Object.fromEntries(url.searchParams));
    expect(restore()).toEqual({
        q: 'owner',
        vertical: 'venue',
        status: 'PAUSED',
        page: 4,
        pageSize: 20
    });
    expect(restore()).toEqual(restore());
});

it('keeps valid filters while discarding invalid inputs', () => {
    expect(
        validate({
            vertical: 'venue',
            page: '-2',
            status: 'unknown',
            pageSize: '101'
        })
    ).toMatchObject({ vertical: 'venue', page: 1, pageSize: 20, status: undefined });
});

it('writes filters to history, restores Back, and replaces the current entry for search', async () => {
    const history = mount('/clientes/suscripciones?q=owner&status=PAUSED&page=4&sort=id');
    const input = await screen.findByTestId('subscriptions-search');
    expect(input).toHaveValue('owner');
    expect(query).toHaveBeenLastCalledWith({ q: 'owner', status: 'PAUSED', page: 4, pageSize: 20 });
    const select = screen.getByTestId('subscriptions-filter-vertical');
    fireEvent.change(select, { target: { value: 'venue' } });
    await waitFor(() => expect(history.location.search).toContain('vertical=venue'));
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, vertical: 'venue' }));
    await act(async () => history.back());
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ page: 4 }));
    expect(history.location.search).not.toContain('vertical=');
    await act(async () => history.forward());
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, vertical: 'venue' }));
    await act(async () => history.back());
    fireEvent.change(input, { target: { value: 'replacement' } });
    await waitFor(() =>
        expect(query).toHaveBeenLastCalledWith(
            expect.objectContaining({ q: 'replacement', page: 1 })
        )
    );
    expect(history.canGoBack()).toBe(false);
});

it('keeps letters typed while an earlier search navigation is waiting for its guard', async () => {
    let block = false;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const history = mount('/clientes/suscripciones', async () => {
        if (block) await gate;
    });
    const input = await screen.findByTestId('subscriptions-search');
    const user = userEvent.setup({ delay: null });
    try {
        block = true;
        await user.type(input, 'jua');
        await waitFor(() => expect(history.location.search).toContain('q=jua'));
        await user.type(input, 'n');
    } finally {
        await act(async () => {
            block = false;
            release();
        });
    }
    await waitFor(() =>
        expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'juan' }))
    );
    expect(input).toHaveValue('juan');
});

it('preserves a trailing space across a committed search before the next word', async () => {
    mount('/clientes/suscripciones');
    const input = await screen.findByTestId('subscriptions-search');
    const user = userEvent.setup({ delay: null });
    await user.type(input, 'juan ');
    await waitFor(() =>
        expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'juan' }))
    );
    await user.type(input, 'perez');
    await waitFor(() =>
        expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'juan perez' }))
    );
    expect(input).toHaveValue('juan perez');
});

it('saves the pending draft with a filter change and restores text through Back and Forward', async () => {
    const history = mount('/clientes/suscripciones?q=owner&page=4');
    const input = await screen.findByTestId('subscriptions-search');
    fireEvent.change(input, { target: { value: 'juan ' } });
    fireEvent.change(screen.getByTestId('subscriptions-filter-vertical'), {
        target: { value: 'venue' }
    });
    expect(new URLSearchParams(history.location.search).get('q')).toBe('juan');
    await waitFor(() =>
        expect(query).toHaveBeenLastCalledWith(
            expect.objectContaining({ q: 'juan', vertical: 'venue', page: 1 })
        )
    );
    expect(input).toHaveValue('juan ');
    expect(history.length).toBe(2);
    fireEvent.change(input, { target: { value: 'discard me' } });
    await act(async () => history.back());
    expect(input).toHaveValue('owner');
    await act(async () => history.forward());
    expect(input).toHaveValue('juan');
});

it.each(['12345', 'true'])('restores hand-written text %s', async (text) => {
    mount(`/clientes/suscripciones?q=${text}`);
    expect(await screen.findByTestId('subscriptions-search')).toHaveValue(text);
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ q: text }));
});

it.each([
    ['before', 'cancels the pending text'],
    ['after', 'ignores what is typed while the next page loads']
])('leaving with text typed %s the click %s', async (moment) => {
    let release = () => {};
    let block = false;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const history = mount('/clientes/suscripciones', async () => {
        if (block) await gate;
    });
    const input = await screen.findByTestId('subscriptions-search');
    block = true;
    const type = () => fireEvent.change(input, { target: { value: 'juan' } });

    if (moment === 'before') type();
    act(() => history.push('/other'));
    if (moment === 'after') type();
    await act(() => new Promise((resolve) => setTimeout(resolve, 450)));

    expect(history.location.href).toBe('/other');
    await act(async () => release());
});

it('takes one person from the address, tells it and drops it on request (HOS-4165)', async () => {
    const userId = '9c26f3ea-8d47-4f3e-9d1c-1f2b3c4d5e6f';
    const history = mount(`/clientes/suscripciones?userId=${userId}&status=PAUSED&page=2`);
    const remove = await screen.findByRole('button', { name: 'admin-filters.person.remove' });
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ userId, page: 2 }));

    fireEvent.click(remove);

    await waitFor(() => expect(history.location.search).not.toContain('userId'));
    expect(query).toHaveBeenLastCalledWith({ status: 'PAUSED', page: 1, pageSize: 20 });
    expect(screen.queryByText('admin-filters.person.label')).toBeNull();
});

it('ignores a person that is not an id', () => {
    expect(validate({ userId: 'owner@example.test' })).toMatchObject({ userId: undefined });
});

it('sends the person to the API and keeps each person in its own cache entry', async () => {
    const { adminSubscriptionsQueryKey, buildAdminSubscriptionsPath } = await vi.importActual<
        typeof import('@/features/billing-subscriptions/hooks/useAdminSubscriptions')
    >('@/features/billing-subscriptions/hooks/useAdminSubscriptions');
    const filters = { page: 1, pageSize: 20 };

    expect(buildAdminSubscriptionsPath({ ...filters, userId: 'a' })).toContain('userId=a');
    expect(buildAdminSubscriptionsPath(filters)).not.toContain('userId');
    expect(adminSubscriptionsQueryKey({ ...filters, userId: 'a' })).not.toEqual(
        adminSubscriptionsQueryKey(filters)
    );
});
