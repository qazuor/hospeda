import es from '@repo/i18n/locales/es/admin-common.json';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HostTradeCategoriesSection } from '@/features/host-trade-categories/components/HostTradeCategoriesSection';
import { HostTradeCategoryGroupsSection } from '@/features/host-trade-categories/components/HostTradeCategoryGroupsSection';
import { PartnerTypesScreen } from '@/features/partner-types/components/PartnerTypesScreen';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const addToast = vi.fn();
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => ['hostTradeCategory.create', 'partnerType.create']
}));

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const GROUP = {
    id: GROUP_ID,
    slug: 'instalaciones',
    nameI18n: { es: 'Instalaciones', en: 'Installations', pt: 'Instalações' },
    displayWeight: 10,
    lifecycleState: 'ACTIVE'
};

const page = (items: readonly unknown[]) => ({
    data: {
        success: true,
        data: { items, pagination: { page: 1, pageSize: 100, total: items.length, totalPages: 1 } }
    },
    status: 200
});

function mockApi(write: () => unknown) {
    vi.mocked(fetchApi).mockImplementation(async (input) => {
        if (!input.method || input.method === 'GET') {
            return page(input.path.includes('/host-trade-category-groups') ? [GROUP] : []) as never;
        }
        return (await write()) as never;
    });
}

const writes = () =>
    vi.mocked(fetchApi).mock.calls.filter(([input]) => input.method && input.method !== 'GET');

const validationError = () => {
    throw new ApiError('Invalid', {
        status: 400,
        body: {
            error: {
                code: 'VALIDATION_ERROR',
                messageKey: 'validationError.validation.failed',
                details: [
                    {
                        field: 'slug',
                        messageKey: 'zodError.partnerType.slug.pattern',
                        code: 'INVALID_STRING'
                    }
                ]
            }
        }
    });
};

const byId = (id: string) => screen.getByTestId(id) as HTMLInputElement;
const type = (element: Element, value: string) => fireEvent.change(element, { target: { value } });
const nameInput = (locale: string) =>
    document.querySelector(`[name="nameI18n.${locale}"]`) as HTMLInputElement;

const CASES = [
    {
        label: 'category',
        screenUi: <HostTradeCategoriesSection />,
        prefix: 'category',
        add: 'category-add',
        group: true
    },
    {
        label: 'category group',
        screenUi: <HostTradeCategoryGroupsSection />,
        prefix: 'group',
        add: 'group-add',
        group: false
    },
    {
        label: 'partner type',
        screenUi: <PartnerTypesScreen />,
        prefix: 'partner-type',
        add: 'partner-type-add',
        group: false
    }
] satisfies readonly {
    label: string;
    screenUi: ReactElement;
    prefix: string;
    add: string;
    group: boolean;
}[];

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    addToast.mockReset();
});

describe.each(CASES)('$label dialog', ({ screenUi, prefix, add, group }) => {
    async function open() {
        render(
            <QueryClientProvider client={createTestQueryClient()}>{screenUi}</QueryClientProvider>
        );
        fireEvent.click(await screen.findByTestId(add));
        await screen.findByTestId(`${prefix}-slug`);
    }

    async function fill() {
        type(byId(`${prefix}-slug`), 'nuevo');
        type(nameInput('es'), 'Nuevo');
        // The partner type schema asks for the three locales.
        if (prefix === 'partner-type') {
            type(nameInput('en'), 'New');
            type(nameInput('pt'), 'Novo');
        }
        if (group) {
            await screen.findByRole('option', { name: 'Instalaciones' });
            type(byId('category-group'), GROUP_ID);
        }
    }

    const save = () => fireEvent.click(byId(`${prefix}-save`));

    it('announces an invalid save, focuses the first field and calls nothing', async () => {
        mockApi(() => ({}));
        await open();
        save();
        expect(await screen.findByText(/Revisá los campos marcados: hay \d+/)).toBeVisible();
        expect(byId(`${prefix}-slug`)).toHaveFocus();
        expect(byId(`${prefix}-slug`)).toHaveAttribute('aria-describedby');
        expect(nameInput(prefix === 'partner-type' ? 'en' : 'es')).toHaveAttribute(
            'aria-invalid',
            'true'
        );
        expect(writes()).toHaveLength(0);
    });

    it('marks the field a 400 names and keeps the draft', async () => {
        mockApi(validationError);
        await open();
        await fill();
        save();
        await waitFor(() => expect(byId(`${prefix}-slug`)).toHaveAttribute('aria-invalid', 'true'));
        expect(byId(`${prefix}-slug`).value).toBe('nuevo');
        expect(writes()).toHaveLength(1);
    });

    it('stays open with the reason after a 500 and shows no success', async () => {
        mockApi(() => {
            throw new ApiError('boom', { status: 500 });
        });
        await open();
        await fill();
        save();
        expect(await screen.findByRole('alert')).toHaveTextContent(/No se pudo|Error/);
        expect(byId(`${prefix}-slug`).value).toBe('nuevo');
        await waitFor(() => expect(byId(`${prefix}-save`)).toBeEnabled());
        expect(addToast).not.toHaveBeenCalled();
    });

    it('sends the exact body and reopens with the defaults', async () => {
        mockApi(() => ({ data: { success: true, data: GROUP }, status: 200 }));
        await open();
        await fill();
        save();
        await waitFor(() => expect(screen.queryByTestId(`${prefix}-slug`)).toBeNull());
        expect(writes()[0]?.[0].body).toEqual({
            slug: 'nuevo',
            nameI18n:
                prefix === 'partner-type'
                    ? { es: 'Nuevo', en: 'New', pt: 'Novo' }
                    : { es: 'Nuevo', en: '', pt: '' },
            displayWeight: 50,
            lifecycleState: 'ACTIVE',
            ...(group ? { groupId: GROUP_ID, keywordsI18n: { es: [], en: [], pt: [] } } : {})
        });
        fireEvent.click(screen.getByTestId(add));
        expect(byId(`${prefix}-slug`).value).toBe('');
    });

    it('asks before discarding and reopens with the defaults', async () => {
        mockApi(() => ({}));
        await open();
        type(byId(`${prefix}-slug`), 'borrador');
        fireEvent.keyDown(byId(`${prefix}-slug`), { key: 'Escape' });
        fireEvent.click(await screen.findByText(es.unsavedChanges.stay));
        expect(byId(`${prefix}-slug`).value).toBe('borrador');
        fireEvent.keyDown(byId(`${prefix}-slug`), { key: 'Escape' });
        fireEvent.click(await screen.findByText(es.unsavedChanges.leave));
        await waitFor(() => expect(screen.queryByTestId(`${prefix}-slug`)).toBeNull());
        fireEvent.click(screen.getByTestId(add));
        expect(byId(`${prefix}-slug`).value).toBe('');
    });
});
