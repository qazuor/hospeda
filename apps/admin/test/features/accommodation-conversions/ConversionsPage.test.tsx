import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import {
    ConversionsPage,
    type ConversionsSearch,
    readConversionsSearch
} from '@/features/accommodation-conversions/ConversionsPage';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { CONVERSION, conversion, SECOND, TARGET, THIRD, uuid } from './conversion.fixtures';
import {
    change,
    click,
    clickTwice,
    confirm,
    inDialog,
    network,
    ok,
    refuse,
    resetNetwork,
    write
} from './conversion.harness';

vi.unmock('@/hooks/use-translations');

const OWNER = uuid(950);
const {
    listings: _l,
    plan: _p,
    proposal: _q,
    result: _r,
    note: _n,
    planHash: _h,
    ...row
} = conversion();
const item = { ...row, targetName: 'Cabaña Ceibo', ownerName: 'Ana Pérez', listingCount: 3 };
const page = (items: readonly unknown[], totalPages = 1) =>
    ok({
        items,
        pagination: {
            page: 1,
            pageSize: 20,
            total: items.length,
            totalPages,
            hasNextPage: totalPages > 1,
            hasPreviousPage: false
        }
    });
const option = (id: string, name: string, overrides: object = {}) => ({
    id,
    name,
    ownerId: OWNER,
    family: 'SINGLE',
    publicationStatus: 'PUBLISHED',
    ...overrides
});

const onSearchChange = vi.fn();
const onStarted = vi.fn();
let listed: URLSearchParams[] = [];
let searched: URLSearchParams[] = [];

function open(search: ConversionsSearch = {}) {
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <ToastProvider>
                <ConversionsPage
                    {...search}
                    onSearchChange={onSearchChange}
                    onStarted={onStarted}
                />
            </ToastProvider>
        </QueryClientProvider>
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    resetNetwork();
    listed = [];
    searched = [];
    network.list = (params) => {
        listed.push(params);
        return page([item], 3);
    };
    network.search = (params) => {
        searched.push(params);
        return params.get('ownerId')
            ? page([
                  option(TARGET, 'Cabaña Ceibo'),
                  option(SECOND, 'Cabaña Timbó'),
                  option(THIRD, 'Cabaña Sauce', { publicationStatus: 'MODERATED' })
              ])
            : page([option(TARGET, 'Cabaña Ceibo')]);
    };
});

describe('the list of conversions', () => {
    it('shows the state, the owner, the listings, the kind and the date', async () => {
        open({ status: 'REQUESTED', page: 2 });
        expect(await screen.findByRole('link', { name: 'Cabaña Ceibo' })).toBeVisible();
        for (const text of ['Ana Pérez', '3', 'Unir fichas · Complejo']) {
            expect(screen.getByRole('cell', { name: text })).toBeVisible();
        }
        expect(screen.getByRole('cell', { name: 'Pedida' })).toBeVisible();
        expect(screen.getByRole('cell', { name: /2026/ })).toBeVisible();
        expect(String(listed[0])).toBe('status=REQUESTED&page=2&pageSize=20');
    });

    it('filters from the first page and goes through them keeping the filter', async () => {
        open({ status: 'SENT', page: 2 });
        await screen.findByText('Página 2 de 3');
        click('Siguiente');
        expect(onSearchChange).toHaveBeenLastCalledWith({ status: 'SENT', page: 3 });
        change('Estado', 'ACCEPTED');
        expect(onSearchChange).toHaveBeenLastCalledWith({ status: 'ACCEPTED' });
    });

    it('reads only what is valid from the address', () => {
        expect(readConversionsSearch({ status: 'SENT', page: '2' })).toEqual({
            status: 'SENT',
            page: 2
        });
        expect(readConversionsSearch({ status: 'x', page: '-1' })).toEqual({});
    });

    it('tells when it cannot be read', async () => {
        network.list = () => refuse(500, {});
        open();
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Reintentar' })).toBeVisible();
    });
});

describe('starting a conversion', () => {
    async function chooseTarget() {
        open();
        click('Empezar conversión');
        write('Buscar la ficha que queda', 'Cabaña');
        fireEvent.click(await inDialog().findByRole('button', { name: 'Elegir Cabaña Ceibo' }));
    }

    it('does not list every listing before a name is written', async () => {
        open();
        click('Empezar conversión');
        write('Buscar la ficha que queda', 'C');
        expect(inDialog().getByText(/al menos dos letras/)).toBeVisible();
        expect(inDialog().getByRole('button', { name: 'Empezar' })).toBeDisabled();
        expect(searched).toEqual([]);
    });

    it('offers only common listings of the same owner, by pages, and opens it', async () => {
        await chooseTarget();
        fireEvent.click(await inDialog().findByRole('button', { name: 'Sumar Cabaña Timbó' }));
        const last = Object.fromEntries(searched.at(-1) ?? []);
        expect(last).toEqual({ ownerId: OWNER, family: 'SINGLE', page: '1', pageSize: '10' });
        expect(inDialog().queryByRole('button', { name: 'Sumar Cabaña Ceibo' })).toBeNull();
        expect(inDialog().queryByRole('button', { name: 'Sumar Cabaña Sauce' })).toBeNull();
        expect(inDialog().getByRole('button', { name: 'Quitar Cabaña Timbó' })).toBeVisible();

        write('Categoría', 'HOTEL');
        const { listings: _listings, proposal: _proposal, ...created } = conversion();
        network.writes.push(() => ok({ ...created, alreadyExisted: false }));
        const start = inDialog().getByRole('button', { name: 'Empezar' });
        clickTwice(start);
        await waitFor(() => expect(onStarted).toHaveBeenCalledWith(CONVERSION));
        expect(network.sent).toEqual([
            {
                call: 'POST /conversions',
                body: {
                    kind: 'MERGE',
                    targetId: TARGET,
                    sourceIds: [SECOND],
                    targetFamily: 'HOTEL'
                }
            }
        ]);
    });

    it('converts a listing alone and shows why it was refused', async () => {
        await chooseTarget();
        network.writes.push(() =>
            refuse(409, {
                code: 'CONVERSION_SOURCES_INVALID',
                reason: 'CONVERSION_SOURCES_INVALID',
                details: { reason: 'ALREADY_IN_CONVERSION' }
            })
        );
        confirm('Empezar');
        expect(await inDialog().findByText(/ya está en otra conversión abierta/)).toBeVisible();
        expect(network.sent[0]?.body).toMatchObject({ kind: 'CONVERT', sourceIds: [] });
        expect(onStarted).not.toHaveBeenCalled();
    });

    it('asks before losing what was chosen', async () => {
        await chooseTarget();
        confirm('Cancelar');
        fireEvent.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(network.sent).toEqual([]);
    });

    it('needs a listing to add to one that already is a complex', async () => {
        network.search = (params) =>
            page(
                params.get('ownerId') ? [] : [option(TARGET, 'Cabaña Ceibo', { family: 'COMPLEX' })]
            );
        await chooseTarget();
        expect(inDialog().queryByLabelText('Categoría')).toBeNull();
        confirm('Empezar');
        expect(await inDialog().findByText('Elegí al menos una ficha para sumarle.')).toBeVisible();
        expect(network.sent).toEqual([]);
    });
});
