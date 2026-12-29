import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors/api-error';
import { PromoCodeCreateDialog } from '../PromoCodeCreateDialog';
import { initialPromoCodeFormValues, makePromoCodeCreateRequest } from '../promo-code-form-values';

const fetchApi = vi.hoisted(() => vi.fn());
const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es-AR',
        t: (key: string) =>
            key
                .split('.')
                .slice(1)
                .reduce((value: any, part) => value?.[part], es),
        tPlural: (key: string, count: number, params?: Record<string, unknown>) => {
            const parts = key.split('.').slice(1);
            const leaf = parts.pop();
            const parent = parts.reduce((value: any, part) => value?.[part], es);
            const template = parent?.[`${leaf}_${count === 1 ? 'one' : 'other'}`] ?? key;
            return Object.entries({ ...params, count }).reduce(
                (result: string, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)),
                template
            );
        }
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));

function renderDialog({ onOpenChange = vi.fn() } = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <PromoCodeCreateDialog
                open
                onOpenChange={onOpenChange}
            />
        </QueryClientProvider>
    );
}

async function fillFixedDraft() {
    fireEvent.change(screen.getByLabelText('Código (mayúsculas)'), {
        target: { value: 'PESOS20' }
    });
    fireEvent.change(screen.getByLabelText('Tipo de descuento'), { target: { value: 'FIXED' } });
    fireEvent.change(screen.getByLabelText('Valor'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Duración'), { target: { value: 'FIRST_CHARGE' } });
    fireEvent.change(screen.getByLabelText('Válido hasta'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    await screen.findByTestId('promo-code-confirmation');
}

function layout() {
    return {
        dialog: screen.getByTestId('promo-code-create-dialog'),
        body: screen.getByTestId('promo-code-dialog-body'),
        footer: screen.getByTestId('promo-code-dialog-footer')
    };
}

describe('AC:B9b:9 HOS-1591 PromoCodeCreateDialog TEST:B9b:9 (support)', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        addToast.mockReset();
    });

    it('shows effect, reach, uses, and validity before any API call, then sends centavos and null limits', async () => {
        fetchApi.mockResolvedValue({ data: { data: {} } });
        renderDialog();
        await fillFixedDraft();
        expect(screen.getByTestId('promo-code-confirmation-effect')).toHaveTextContent(
            'primer cobro'
        );
        expect(screen.getByTestId('promo-code-confirmation-reach')).toHaveTextContent(
            'Todas las verticales, también las futuras'
        );
        expect(screen.getByTestId('promo-code-confirmation-uses')).toHaveTextContent(
            'Sin tope de canjes, uno por persona'
        );
        expect(screen.getByTestId('promo-code-confirmation-validity')).toHaveTextContent(
            'sin fecha de fin'
        );
        expect(fetchApi).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Crear' }));
        await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({
                path: '/api/v1/admin/billing-promo-codes',
                method: 'POST',
                body: expect.objectContaining({
                    code: 'PESOS20',
                    effect: expect.objectContaining({
                        value: 2000,
                        durationKind: 'FIRST_CHARGE',
                        durationCharges: null
                    }),
                    totalQuota: null,
                    validUntil: null
                })
            })
        );
    });

    it('keeps review open and shows PROMO_CODE_ALREADY_EXISTS after a 409', async () => {
        fetchApi.mockRejectedValue(
            new ApiError('Duplicate', {
                status: 409,
                code: 'CONFLICT',
                body: { error: { reason: 'PROMO_CODE_ALREADY_EXISTS' } }
            })
        );
        renderDialog();
        await fillFixedDraft();
        fireEvent.click(screen.getByRole('button', { name: 'Crear' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Ese código ya existe. Elegí otro código.'
        );
        expect(screen.getByTestId('promo-code-confirmation')).toBeInTheDocument();
    });
});

describe('HOS-2306 promo validity date conversion', () => {
    it('uses the end of the selected Argentina date and preserves an empty end date as null', () => {
        const request = makePromoCodeCreateRequest({
            ...initialPromoCodeFormValues,
            validFrom: '2026-06-30',
            validUntil: '2026-06-30'
        });
        const emptyRequest = makePromoCodeCreateRequest(initialPromoCodeFormValues);

        expect(request.validUntil).toBe('2026-07-01T02:59:59.999Z');
        expect(request.validFrom).toBe('2026-06-30T03:00:00.000Z');
        expect(emptyRequest.validUntil).toBeNull();
    });
});

describe('HOS-1761 the promo code dialog keeps its footer visible', () => {
    it('form mode: only the body scrolls and the footer sits outside it', () => {
        // Arrange
        renderDialog();
        const { dialog, body, footer } = layout();
        // Act
        const cancel = within(footer).getByRole('button', { name: 'Cancelar' });
        const review = within(footer).getByRole('button', { name: 'Revisar' });
        // Assert
        expect(dialog.classList.contains('overflow-y-auto')).toBe(false);
        expect(dialog.classList.contains('flex-col')).toBe(true);
        expect(body.classList.contains('overflow-y-auto')).toBe(true);
        expect(body.classList.contains('min-h-0')).toBe(true);
        expect(body.classList.contains('flex-1')).toBe(true);
        expect(body.contains(footer)).toBe(false);
        expect(footer.closest('form')).not.toBeNull();
        expect(cancel).toBeInTheDocument();
        expect(review).toBeInTheDocument();
    });

    it('review mode: the same layout with back and create in the footer', async () => {
        // Arrange
        renderDialog();
        await fillFixedDraft();
        const { dialog, body, footer } = layout();
        // Act
        const back = within(footer).getByRole('button', { name: 'Volver a editar' });
        const create = within(footer).getByRole('button', { name: 'Crear' });
        // Assert
        expect(dialog.classList.contains('overflow-y-auto')).toBe(false);
        expect(dialog.classList.contains('flex-col')).toBe(true);
        expect(body.classList.contains('overflow-y-auto')).toBe(true);
        expect(body.classList.contains('min-h-0')).toBe(true);
        expect(body.classList.contains('flex-1')).toBe(true);
        expect(body.contains(footer)).toBe(false);
        expect(within(body).getByTestId('promo-code-confirmation')).toBeInTheDocument();
        expect(back).toBeInTheDocument();
        expect(create).toBeInTheDocument();
    });
});

describe('HOS-3104 PromoCodeCreateDialog reserves a code for the referral program', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockResolvedValue({ data: { data: {} } });
    });

    function fillPercentDraft() {
        fireEvent.change(screen.getByLabelText('Código (mayúsculas)'), {
            target: { value: 'REFEREE50' }
        });
        fireEvent.change(screen.getByLabelText('Valor'), { target: { value: '50' } });
        fireEvent.change(screen.getByLabelText('Duración'), { target: { value: 'FIRST_CHARGE' } });
    }

    async function review() {
        fireEvent.click(screen.getByRole('button', { name: 'Revisar' }));
        await screen.findByTestId('promo-code-confirmation');
    }

    async function createAndGetBody() {
        fireEvent.click(screen.getByRole('button', { name: 'Crear' }));
        await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
        return fetchApi.mock.calls[0]?.[0].body as Record<string, unknown>;
    }

    it('sends systemPurpose REFERRAL_REFEREE when the box is checked and shows it in the review', async () => {
        // Arrange
        renderDialog();
        fillPercentDraft();
        // Act
        fireEvent.click(screen.getByTestId('promo-code-referral-referee'));
        await review();
        const purpose = screen.getByTestId('promo-code-confirmation-purpose');
        const body = await createAndGetBody();
        // Assert
        expect(purpose).toHaveTextContent('Referidos');
        expect(body.systemPurpose).toBe('REFERRAL_REFEREE');
    });

    it('omits systemPurpose when the box is not checked', async () => {
        // Arrange
        renderDialog();
        fillPercentDraft();
        // Act
        await review();
        const body = await createAndGetBody();
        // Assert
        expect(screen.queryByTestId('promo-code-confirmation-purpose')).toBeNull();
        expect(body).not.toHaveProperty('systemPurpose');
    });

    it('disables the box for a trial extension and never sends systemPurpose for it', async () => {
        // Arrange
        renderDialog();
        fireEvent.change(screen.getByLabelText('Código (mayúsculas)'), {
            target: { value: 'TRIAL10' }
        });
        fireEvent.click(screen.getByTestId('promo-code-referral-referee'));
        expect(screen.getByTestId('promo-code-referral-referee')).toBeChecked();
        // Act
        fireEvent.change(screen.getByLabelText('Efecto'), { target: { value: 'TRIAL_EXTENSION' } });
        // Assert
        const box = screen.getByTestId('promo-code-referral-referee');
        expect(box).toBeDisabled();
        expect(box).not.toBeChecked();
        await review();
        const body = await createAndGetBody();
        expect(body).not.toHaveProperty('systemPurpose');
    });

    it('re-enables the box, unchecked, when the effect goes back to a discount', () => {
        // Arrange
        renderDialog();
        fireEvent.click(screen.getByTestId('promo-code-referral-referee'));
        fireEvent.change(screen.getByLabelText('Efecto'), { target: { value: 'TRIAL_EXTENSION' } });
        // Act
        fireEvent.change(screen.getByLabelText('Efecto'), { target: { value: 'DISCOUNT' } });
        // Assert
        expect(screen.getByTestId('promo-code-referral-referee')).toBeEnabled();
        expect(screen.getByTestId('promo-code-referral-referee')).not.toBeChecked();
    });

    it('never builds systemPurpose for a trial extension even if the flag is still set', () => {
        // Arrange
        const values = {
            ...initialPromoCodeFormValues,
            kind: 'TRIAL_EXTENSION' as const,
            referralReferee: true
        };
        // Act
        const request = makePromoCodeCreateRequest(values);
        // Assert
        expect(request).not.toHaveProperty('systemPurpose');
    });
});

describe('PromoCodeCreateDialog Cancel (HOS-3928)', () => {
    it('closes an untouched dialog and asks before dropping a draft', () => {
        const onOpenChange = vi.fn();
        renderDialog({ onOpenChange });
        const cancel = screen.getByRole('button', { name: 'Cancelar' });
        fireEvent.click(cancel);
        expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
        onOpenChange.mockClear();

        fireEvent.change(screen.getByLabelText('Código (mayúsculas)'), {
            target: { value: 'PESOS20' }
        });
        fireEvent.click(cancel);
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        expect(onOpenChange).not.toHaveBeenCalled();
    });
});

describe('HOS-4279 PromoCodeCreateDialog sends the same body for every effect and scope', () => {
    const change = (label: string, value: string) =>
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const check = (label: string) => fireEvent.click(screen.getByLabelText(label));

    const openEnded = {
        code: 'BODY1',
        allVerticals: true,
        verticals: null,
        totalQuota: null,
        validUntil: null,
        stackable: false,
        usableWithAnotherActive: false
    };
    const percentage = {
        kind: 'DISCOUNT',
        discountKind: 'PERCENTAGE',
        value: 15,
        durationKind: 'N_CHARGES',
        durationCharges: 3
    };

    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockResolvedValue({ data: { data: {} } });
    });

    it.each([
        {
            name: 'a percentage over a number of charges',
            fill: () => {
                change('Valor', '15');
                fireEvent.change(document.getElementById('durationCharges') as HTMLElement, {
                    target: { value: '6' }
                });
            },
            body: { ...openEnded, effect: { ...percentage, durationCharges: 6 } }
        },
        {
            name: 'a percentage forever',
            fill: () => {
                change('Valor', '15');
                change('Duración', 'FOREVER');
            },
            body: {
                ...openEnded,
                effect: { ...percentage, durationKind: 'FOREVER', durationCharges: null }
            }
        },
        {
            name: 'a fixed amount, in whole centavos',
            fill: () => {
                change('Tipo de descuento', 'FIXED');
                change('Valor', '1500.5');
                change('Duración', 'FIRST_CHARGE');
            },
            body: {
                ...openEnded,
                effect: {
                    kind: 'DISCOUNT',
                    discountKind: 'FIXED',
                    value: 150050,
                    durationKind: 'FIRST_CHARGE',
                    durationCharges: null
                }
            }
        },
        {
            name: 'a trial extension',
            fill: () => {
                change('Efecto', 'TRIAL_EXTENSION');
                change('Días de extensión', '45');
            },
            body: { ...openEnded, effect: { kind: 'TRIAL_EXTENSION', extensionDays: 45 } }
        },
        {
            name: 'chosen verticals, a quota, dates and both stacking options',
            fill: () => {
                change('Valor', '15');
                check('Todas las verticales, incluidas las futuras');
                check('Alojamientos');
                check('Partners');
                check('Experiencias');
                check('Partners');
                change('Cupo total de canjes', '50');
                change('Válido desde (opcional)', '2030-06-01');
                change('Válido hasta', '2030-06-30');
                check('Se puede apilar con otra promo activa');
                check('Usable con otra promo activa');
            },
            body: {
                code: 'BODY1',
                effect: percentage,
                allVerticals: false,
                verticals: ['accommodation', 'experience'],
                totalQuota: 50,
                validFrom: '2030-06-01T03:00:00.000Z',
                validUntil: '2030-07-01T02:59:59.999Z',
                stackable: true,
                usableWithAnotherActive: true
            }
        }
    ])('sends $name', async ({ fill, body }) => {
        // Arrange
        renderDialog();
        change('Código (mayúsculas)', 'body1');
        fill();
        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Revisar' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Crear' }));
        await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
        // Assert: through JSON, as it travels.
        const request = fetchApi.mock.calls[0]?.[0];
        expect(request).toMatchObject({
            path: '/api/v1/admin/billing-promo-codes',
            method: 'POST'
        });
        expect(JSON.parse(JSON.stringify(request.body))).toEqual(body);
    });
});
