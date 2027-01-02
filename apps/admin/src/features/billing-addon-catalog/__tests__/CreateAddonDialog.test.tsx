import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiErrorCode } from '@/lib/errors/api-error';
import { CreateAddonDialog } from '../CreateAddonDialog';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', async () => {
    const { createTranslationMock } = await import(
        '../../billing-plan-catalog/components/__tests__/translation-mock'
    );
    return { useTranslations: createTranslationMock };
});

describe('TEST:B13b:3 AC:B13b:3 creating an addon keeps its first version when product creation fails', () => {
    it('retries only the product on the already created version', async () => {
        fetchApi.mockReset();
        fetchApi.mockResolvedValueOnce({
            data: {
                data: {
                    addon: { id: '11111111-1111-4111-8111-111111111111' },
                    version: { id: '22222222-2222-4222-8222-222222222222' }
                }
            }
        });
        fetchApi.mockRejectedValueOnce(
            new ApiError('product failure', {
                status: 409,
                code: 'ALREADY_EXISTS' as ApiErrorCode,
                body: { error: { reason: 'ADDON_PRODUCT_ALREADY_EXISTS' } }
            })
        );
        fetchApi.mockResolvedValueOnce({
            data: {
                data: {
                    id: '33333333-3333-4333-8333-333333333333',
                    addonId: '11111111-1111-4111-8111-111111111111',
                    versionId: '22222222-2222-4222-8222-222222222222',
                    price: 1500049,
                    currency: 'ARS',
                    chargeKind: 'PERIODICO',
                    cycle: 'monthly',
                    compatibleVerticals: ['accommodation']
                }
            }
        });
        const onCreated = vi.fn();
        render(
            <QueryClientProvider client={new QueryClient()}>
                <CreateAddonDialog
                    open
                    onOpenChange={vi.fn()}
                    onCreated={onCreated}
                />
            </QueryClientProvider>
        );
        fireEvent.change(screen.getByLabelText(es.addonCatalogEditor.slug), {
            target: { value: 'featured' }
        });
        fireEvent.change(screen.getByLabelText(es.addonCatalogEditor.name), {
            target: { value: 'Featured' }
        });
        fireEvent.change(screen.getByLabelText(es.addonCatalogEditor.price), {
            target: { value: '1500049' }
        });
        fireEvent.click(screen.getByTestId('addon-create-submit'));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.addonCatalogEditor.errors.ALREADY_EXISTS
        );
        fireEvent.click(screen.getByTestId('addon-create-submit'));
        await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
        expect(fetchApi.mock.calls.map(([request]) => request.path)).toEqual([
            '/api/v1/admin/addon-catalog/addons',
            '/api/v1/admin/billing-addon-products',
            '/api/v1/admin/billing-addon-products'
        ]);
        const product = {
            addonId: '11111111-1111-4111-8111-111111111111',
            versionId: '22222222-2222-4222-8222-222222222222',
            price: 1500049,
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: ['accommodation']
        };
        expect(fetchApi.mock.calls[1][0].body).toEqual(product);
        expect(fetchApi.mock.calls[2][0].body).toEqual(product);
    });
});

it('marks every blank field at once and focuses the first (HOS-4619)', async () => {
    fetchApi.mockReset();
    render(
        <QueryClientProvider client={new QueryClient()}>
            <CreateAddonDialog
                open
                onOpenChange={vi.fn()}
                onCreated={vi.fn()}
            />
        </QueryClientProvider>
    );
    const texts = es.addonCatalogEditor;
    fireEvent.click(screen.getByTestId('addon-create-submit'));

    // The label wraps its message too, so only how it starts is fixed.
    const field = (label: string) => screen.getByLabelText((text) => text.startsWith(label));
    await waitFor(() => expect(field(texts.slug)).toHaveFocus());
    for (const label of [texts.slug, texts.name, texts.price]) expect(field(label)).toBeInvalid();
    expect(fetchApi).not.toHaveBeenCalled();
});

describe('CreateAddonDialog dismissal (HOS-3928)', () => {
    const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });

    it('opens with defaults after discarding an add-on that was not created', async () => {
        const client = new QueryClient();
        const onOpenChange = vi.fn();
        const dialog = (open: boolean) => (
            <QueryClientProvider client={client}>
                <CreateAddonDialog
                    open={open}
                    onOpenChange={onOpenChange}
                    onCreated={vi.fn()}
                />
            </QueryClientProvider>
        );
        const { rerender } = render(dialog(true));
        const slug = es.addonCatalogEditor.slug;
        fireEvent.change(screen.getByLabelText(slug), { target: { value: 'unfinished' } });
        pressEscape();
        fireEvent.click(
            await screen.findByRole('button', { name: 'admin-common.unsavedChanges.leave' })
        );
        expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
        rerender(dialog(false));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        rerender(dialog(true));
        expect(screen.getByLabelText(slug)).toHaveValue('');
        expect(screen.getByLabelText(es.addonCatalogEditor.price)).toHaveValue(null);
    });

    it('asks before dropping a draft, but keeps the product retry of a created add-on', async () => {
        fetchApi.mockReset();
        fetchApi.mockResolvedValueOnce({
            data: {
                data: {
                    addon: { id: '11111111-1111-4111-8111-111111111111' },
                    version: { id: '22222222-2222-4222-8222-222222222222' }
                }
            }
        });
        fetchApi.mockRejectedValueOnce(new Error('product failure'));
        const onOpenChange = vi.fn();
        const client = new QueryClient();
        const dialog = (open: boolean) => (
            <QueryClientProvider client={client}>
                <CreateAddonDialog
                    open={open}
                    onOpenChange={onOpenChange}
                    onCreated={vi.fn()}
                />
            </QueryClientProvider>
        );
        const { rerender } = render(dialog(true));
        for (const [label, value] of [
            [es.addonCatalogEditor.slug, 'featured'],
            [es.addonCatalogEditor.name, 'Featured'],
            [es.addonCatalogEditor.price, '100']
        ] as const) {
            fireEvent.change(screen.getByLabelText(label), { target: { value } });
        }
        pressEscape();
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        expect(onOpenChange).not.toHaveBeenCalled();
        pressEscape();

        fireEvent.click(screen.getByTestId('addon-create-submit'));
        const retry = es.addonCatalogEditor.retryProduct;
        await screen.findByRole('button', { name: retry });
        pressEscape();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);

        rerender(dialog(false));
        rerender(dialog(true));
        expect(screen.getByRole('button', { name: retry })).toBeInTheDocument();
        expect(screen.getByLabelText(es.addonCatalogEditor.price)).toHaveValue(100);
    });
});

describe('HOS-4280 CreateAddonDialog sends the same bodies, with the price in whole centavos', () => {
    const ids = {
        addonId: '11111111-1111-4111-8111-111111111111',
        versionId: '22222222-2222-4222-8222-222222222222'
    };
    const texts = es.addonCatalogEditor;
    const change = (label: string, value: string) =>
        fireEvent.change(screen.getByLabelText(label), { target: { value } });

    async function submitAndGetBodies({ fill }: { readonly fill: () => void }) {
        fetchApi.mockReset();
        fetchApi.mockResolvedValueOnce({
            data: { data: { addon: { id: ids.addonId }, version: { id: ids.versionId } } }
        });
        fetchApi.mockRejectedValueOnce(new Error('stop after the product request'));
        render(
            <QueryClientProvider client={new QueryClient()}>
                <CreateAddonDialog
                    open
                    onOpenChange={vi.fn()}
                    onCreated={vi.fn()}
                />
            </QueryClientProvider>
        );
        change(texts.slug, 'featured');
        change(texts.name, 'Featured');
        fill();
        fireEvent.click(screen.getByTestId('addon-create-submit'));
        await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2));
        return fetchApi.mock.calls.map(([request]) => request.body);
    }

    it('sends a recurring add-on with its cycle', async () => {
        const [addon, product] = await submitAndGetBodies({
            fill: () => {
                change(texts.price, '150050');
                change(texts.cycle, 'annual');
            }
        });
        expect(addon).toEqual({
            slug: 'featured',
            name: 'Featured',
            description: null,
            firstVersion: {
                validity: 'WHILE_SUBSCRIPTION_ALIVE',
                validityDays: null,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                entitlements: [],
                limits: []
            }
        });
        expect(product).toEqual({
            ...ids,
            price: 150050,
            chargeKind: 'PERIODICO',
            cycle: 'annual',
            compatibleVerticals: ['accommodation']
        });
    });

    it('sends a one-time add-on without a cycle, with its days, keys and verticals', async () => {
        const [addon, product] = await submitAndGetBodies({
            fill: () => {
                change(texts.description, 'Más fotos');
                change(texts.validity, 'FIXED_DAYS');
                change(texts.validityDays, '30');
                fireEvent.click(screen.getByRole('button', { name: texts.addLimit }));
                change(`${texts.limitKey} 1`, 'max_accommodations');
                change(`${texts.limitValue} 1`, '5');
                change(texts.price, '9900');
                change(texts.chargeKind, 'UNA_VEZ');
                fireEvent.click(screen.getByLabelText(texts.verticalNames.experience));
            }
        });
        expect(addon).toEqual({
            slug: 'featured',
            name: 'Featured',
            description: 'Más fotos',
            firstVersion: {
                validity: 'FIXED_DAYS',
                validityDays: 30,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                entitlements: [],
                limits: [{ key: 'max_accommodations', value: 5 }]
            }
        });
        expect(product).toEqual({
            ...ids,
            price: 9900,
            chargeKind: 'UNA_VEZ',
            cycle: null,
            compatibleVerticals: ['accommodation', 'experience']
        });
    });
});
