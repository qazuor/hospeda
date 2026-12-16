import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors/api-error';
import { ReferralProgramCard } from '../ReferralProgramCard';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es-AR',
        tPlural: (key: string, count: number, params?: Record<string, unknown>) => {
            const parts = key.split('.').slice(1);
            const leaf = parts.pop();
            const parent = parts.reduce((value: any, part) => value?.[part], es);
            const template = parent?.[`${leaf}_${count === 1 ? 'one' : 'other'}`] ?? key;
            return Object.entries({ ...params, count }).reduce(
                (result: string, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)),
                template
            );
        },
        t: (key: string, params?: Record<string, unknown>) => {
            const text = key
                .split('.')
                .slice(1)
                .reduce((value: any, part) => value?.[part], es) as string;
            return Object.entries(params ?? {}).reduce(
                (result, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)),
                text
            );
        }
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const program = {
    rewardMonths: 1,
    holdDays: 30,
    annualCapMonths: 6,
    cookieDays: 30,
    enabled: true,
    refereePromoCodeId: null as string | null,
    updatedAt: '2026-12-01T00:00:00.000Z',
    updatedBy: null
};

const PROMO_PATH = '/api/v1/admin/billing-promo-codes';

function promoCode(overrides: Record<string, unknown>) {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        code: 'REFEREE50',
        effect: {
            kind: 'DISCOUNT',
            discountKind: 'PERCENTAGE',
            value: 50,
            durationKind: 'FIRST_CHARGE',
            durationCharges: null
        },
        allVerticals: true,
        verticals: null,
        totalQuota: null,
        validFrom: '2026-01-01T00:00:00.000Z',
        validUntil: null,
        stackable: false,
        usableWithAnotherActive: false,
        systemPurpose: 'REFERRAL_REFEREE',
        closedAt: null,
        closedBy: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        redemptionCount: 0,
        availability: 'OPEN',
        ...overrides
    };
}

const refereeA = promoCode({});
const refereeB = promoCode({
    id: '22222222-2222-4222-8222-222222222222',
    code: 'REFEREE30',
    effect: {
        kind: 'DISCOUNT',
        discountKind: 'PERCENTAGE',
        value: 30,
        durationKind: 'FIRST_CHARGE',
        durationCharges: null
    }
});
const refereeClosed = promoCode({
    id: '33333333-3333-4333-8333-333333333333',
    code: 'REFEREEOLD',
    closedAt: '2026-02-01T00:00:00.000Z',
    availability: 'CLOSED'
});
const typedCode = promoCode({
    id: '44444444-4444-4444-8444-444444444444',
    code: 'TYPED20',
    systemPurpose: null
});

/** Serves the program and the promo code pages; one page per entry of `pages`. */
function serve({
    stored = program,
    pages = [[refereeA, typedCode, refereeClosed, refereeB]]
}: {
    stored?: typeof program;
    pages?: Record<string, unknown>[][];
} = {}) {
    fetchApi.mockImplementation(async ({ method, path }: { method?: string; path: string }) => {
        if (path.startsWith(PROMO_PATH)) {
            const page = Number(new URL(path, 'http://x').searchParams.get('page'));
            return {
                data: {
                    data: {
                        items: pages[page - 1] ?? [],
                        pagination: {
                            page,
                            pageSize: 100,
                            total: 0,
                            totalPages: pages.length
                        }
                    }
                }
            };
        }
        return { data: { data: method === 'PATCH' ? { ...stored, holdDays: 0 } : stored } };
    });
}

function patchBody() {
    const call = fetchApi.mock.calls.find(([arg]) => arg.method === 'PATCH');
    return call?.[0].body as Record<string, unknown> | undefined;
}

function renderCard() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ReferralProgramCard />
        </QueryClientProvider>
    );
}

describe('HOS-3059 ReferralProgramCard', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        serve();
    });

    it('loads the stored values into the form', async () => {
        renderCard();
        expect(await screen.findByTestId('referral-program-holdDays')).toHaveValue(30);
        expect(screen.getByTestId('referral-program-rewardMonths')).toHaveValue(1);
        expect(screen.getByTestId('referral-program-enabled')).toBeChecked();
    });

    it('rejects an invalid number client-side and sends nothing', async () => {
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-rewardMonths'), {
            target: { value: '0' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Revisá los valores');
        expect(fetchApi.mock.calls.filter(([arg]) => arg.method === 'PATCH')).toHaveLength(0);
    });

    it('allows a hold of 0 days and PATCHes only the changed field with expectedUpdatedAt', async () => {
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-holdDays'), {
            target: { value: '0' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'PATCH',
                    path: '/api/v1/admin/billing/referrals/program',
                    body: { holdDays: 0, expectedUpdatedAt: program.updatedAt }
                })
            )
        );
    });

    it('refuses to save when nothing changed', async () => {
        renderCard();
        await screen.findByTestId('referral-program-holdDays');
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('No hay cambios');
        expect(fetchApi.mock.calls.filter(([arg]) => arg.method === 'PATCH')).toHaveLength(0);
    });

    it('rejects a cap below the reward months client-side', async () => {
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-rewardMonths'), {
            target: { value: '7' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Revisá los valores');
        expect(fetchApi.mock.calls.filter(([arg]) => arg.method === 'PATCH')).toHaveLength(0);
    });

    it('shows the stale message on a 409 and reloads the current values', async () => {
        const fresh = { ...program, holdDays: 10, updatedAt: '2026-12-02T00:00:00.000Z' };
        let reads = 0;
        fetchApi.mockImplementation(async ({ method, path }: { method?: string; path: string }) => {
            if (path.startsWith(PROMO_PATH)) {
                return {
                    data: {
                        data: {
                            items: [],
                            pagination: { page: 1, pageSize: 100, total: 0, totalPages: 1 }
                        }
                    }
                };
            }
            if (method === 'PATCH') {
                throw new ApiError('conflict', {
                    status: 409,
                    body: { error: { reason: 'REFERRAL_PROGRAM_STALE' } }
                });
            }
            reads += 1;
            return { data: { data: reads === 1 ? program : fresh } };
        });
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-cookieDays'), {
            target: { value: '45' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Otro admin cambió');
        await waitFor(() =>
            expect(screen.getByTestId('referral-program-holdDays')).toHaveValue(10)
        );
        expect(screen.getByTestId('referral-program-cookieDays')).toHaveValue(30);
    });

    describe('HOS-3104 referee discount code', () => {
        async function optionLabels() {
            const select = await screen.findByTestId('referral-program-refereePromoCodeId');
            await waitFor(() => expect(select).toBeEnabled());
            return Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
        }

        it('lists None plus only the open REFERRAL_REFEREE codes', async () => {
            // Arrange / Act
            renderCard();
            // Assert
            expect(await optionLabels()).toEqual([
                'Ninguno (sin descuento para el referido)',
                'REFEREE50',
                'REFEREE30'
            ]);
        });

        it('lists an open referee code found on a later page', async () => {
            // Arrange
            serve({ pages: [[typedCode], [refereeB]] });
            // Act
            renderCard();
            // Assert
            expect(await optionLabels()).toContain('REFEREE30');
        });

        it('shows the current code selected with its discount read from the code row', async () => {
            // Arrange
            serve({ stored: { ...program, refereePromoCodeId: refereeB.id as string } });
            // Act
            renderCard();
            // Assert
            const select = await screen.findByTestId('referral-program-refereePromoCodeId');
            await waitFor(() => expect(select).toHaveValue(refereeB.id));
            expect(screen.getByTestId('referral-program-refereePromoCodeEffect')).toHaveTextContent(
                '30% en el primer cobro'
            );
        });

        it('still shows a current code that has been closed, marked as closed', async () => {
            // Arrange
            serve({ stored: { ...program, refereePromoCodeId: refereeClosed.id as string } });
            // Act
            renderCard();
            // Assert
            const select = await screen.findByTestId('referral-program-refereePromoCodeId');
            await waitFor(() => expect(select).toHaveValue(refereeClosed.id));
            expect(await optionLabels()).toContain('REFEREEOLD (cerrado)');
        });

        it('PATCHes the chosen code id with expectedUpdatedAt and nothing else', async () => {
            // Arrange
            renderCard();
            await optionLabels();
            // Act
            fireEvent.change(screen.getByTestId('referral-program-refereePromoCodeId'), {
                target: { value: refereeB.id }
            });
            fireEvent.click(screen.getByTestId('referral-program-save'));
            // Assert
            await waitFor(() => expect(patchBody()).toBeDefined());
            expect(patchBody()).toEqual({
                refereePromoCodeId: refereeB.id,
                expectedUpdatedAt: program.updatedAt
            });
        });

        it('PATCHes null when None is chosen', async () => {
            // Arrange
            serve({ stored: { ...program, refereePromoCodeId: refereeA.id as string } });
            renderCard();
            const select = await screen.findByTestId('referral-program-refereePromoCodeId');
            await waitFor(() => expect(select).toHaveValue(refereeA.id));
            // Act
            fireEvent.change(select, { target: { value: '' } });
            fireEvent.click(screen.getByTestId('referral-program-save'));
            // Assert
            await waitFor(() => expect(patchBody()).toBeDefined());
            expect(patchBody()).toEqual({
                refereePromoCodeId: null,
                expectedUpdatedAt: program.updatedAt
            });
        });

        it('does not send the code when it did not change', async () => {
            // Arrange
            serve({ stored: { ...program, refereePromoCodeId: refereeA.id as string } });
            renderCard();
            const select = await screen.findByTestId('referral-program-refereePromoCodeId');
            await waitFor(() => expect(select).toHaveValue(refereeA.id));
            // Act
            fireEvent.change(screen.getByTestId('referral-program-holdDays'), {
                target: { value: '0' }
            });
            fireEvent.click(screen.getByTestId('referral-program-save'));
            // Assert
            await waitFor(() => expect(patchBody()).toBeDefined());
            expect(patchBody()).toEqual({ holdDays: 0, expectedUpdatedAt: program.updatedAt });
        });

        it('shows the program error when the API answers 422 for the chosen code', async () => {
            // Arrange
            renderCard();
            await optionLabels();
            const base = fetchApi.getMockImplementation();
            fetchApi.mockImplementation(async (arg: { method?: string; path: string }) => {
                if (arg.method === 'PATCH') {
                    throw new ApiError('invalid', {
                        status: 422,
                        body: { error: { reason: 'INVALID_REFERRAL_PROGRAM_INPUT' } }
                    });
                }
                return base?.(arg);
            });
            // Act
            fireEvent.change(screen.getByTestId('referral-program-refereePromoCodeId'), {
                target: { value: refereeB.id }
            });
            fireEvent.click(screen.getByTestId('referral-program-save'));
            // Assert
            expect(await screen.findByRole('alert')).toHaveTextContent(
                'Los valores del programa no son válidos.'
            );
        });
    });
});
