import { type EntityRef as EntityRefValue, VerticalEnum } from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityRef, EntityRefText } from '@/components/entity-ref/EntityRef';

vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', () => ({
    Link: ({
        to,
        params,
        children
    }: {
        readonly to: string;
        readonly params: Readonly<Record<string, string>>;
        readonly children: React.ReactNode;
    }) => <a href={to.replace(/\$(\w+)/g, (_, key: string) => params[key] ?? '')}>{children}</a>
}));
const addToast = vi.fn();
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));

const ID = '7a1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b';
const SUBSCRIPTION_ID = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const PEPE: EntityRefValue = {
    type: 'accommodation',
    id: ID,
    name: 'Cabaña Pepe',
    context: [
        { kind: 'text', value: 'Concepción del Uruguay' },
        { kind: 'person', name: 'Ana Pérez', deleted: false }
    ],
    status: 'ok'
};
const gone = (type: EntityRefValue['type'], status: 'missing' | 'forbidden'): EntityRefValue => ({
    type,
    id: ID,
    name: null,
    context: [],
    status
});
/** Everything a person reads, with the non-breaking space of amounts made plain. */
const shown = () => (document.body.textContent ?? '').replaceAll('\u00a0', ' ');

const writeText = vi.fn();
beforeEach(() => {
    addToast.mockClear();
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

describe('EntityRef (HOS-4574)', () => {
    it.each(['cell', 'detail'] as const)('%s: linked name, context, no id', (variant) => {
        render(
            <EntityRef
                entity={PEPE}
                variant={variant}
            />
        );

        expect(screen.getByRole('link', { name: 'Cabaña Pepe' })).toHaveAttribute(
            'href',
            `/catalogo/alojamientos/${ID}`
        );
        expect(screen.getByText('Concepción del Uruguay · Ana Pérez')).toBeVisible();
        expect(shown()).not.toContain(ID);
    });

    it('copies the whole id from a button beside the link, without clicking the row', async () => {
        const onRowClick = vi.fn();
        render(
            // biome-ignore lint/a11y/useKeyWithClickEvents: stands for a clickable table row
            // biome-ignore lint/a11y/noStaticElementInteractions: stands for a clickable table row
            <div onClick={onRowClick}>
                <EntityRef entity={PEPE} />
            </div>
        );
        const button = screen.getByRole('button', { name: 'Copiar el identificador: Cabaña Pepe' });

        fireEvent.click(button);

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({
                message: 'Identificador copiado',
                variant: 'success'
            })
        );
        expect(writeText).toHaveBeenCalledWith(ID);
        expect(onRowClick).not.toHaveBeenCalled();
        expect(button.closest('a')).toBeNull();
    });

    it('says so when the browser refuses to copy', async () => {
        writeText.mockRejectedValue(new Error('denied'));
        render(<EntityRef entity={PEPE} />);

        fireEvent.click(screen.getByRole('button'));

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({
                message: 'No pudimos copiar el identificador',
                variant: 'error'
            })
        );
    });

    it.each<[string, EntityRefValue, string]>([
        [
            'deleted',
            { type: 'accommodation', id: ID, name: 'Cabaña Pepe', context: [], status: 'deleted' },
            'Cabaña Pepe (borrada)'
        ],
        [
            'deleted without a name',
            { type: 'user', id: ID, name: null, context: [], status: 'deleted' },
            'Cuenta borrada'
        ],
        ['missing', gone('accommodation', 'missing'), 'Alojamiento que ya no existe'],
        ['forbidden', gone('accommodation', 'forbidden'), 'Alojamiento (sin permiso para verlo)']
    ])('%s: says it in words, copies the id and does not link', (_, entity, text) => {
        render(<EntityRef entity={entity} />);

        expect(shown()).toBe(text);
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: `Copiar el identificador: ${text}` })
        ).toBeInTheDocument();
    });

    it('a failed request offers a retry and never says deleted', () => {
        const onRetry = vi.fn();
        render(<EntityRef loadError={{ onRetry }} />);

        expect(shown()).toBe('No pudimos cargar el nombreReintentar');
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(onRetry).toHaveBeenCalledOnce();
    });

    it.each([null, ID, ID.toUpperCase()])('never uses an id as the title (%s)', (name) => {
        render(<EntityRef entity={{ ...PEPE, name, status: 'ok' }} />);

        expect(screen.getByRole('link', { name: 'Alojamiento sin nombre' })).toBeVisible();
        expect(shown().toLowerCase()).not.toContain(ID);
    });

    it('writes amounts and days in the market time zone, and opens the subscription', () => {
        render(
            <EntityRef
                entity={{
                    type: 'payment',
                    id: ID,
                    // 22:30 of the 3rd in Argentina, already the 4th in UTC.
                    name: {
                        kind: 'payment',
                        amountMinor: 1250000,
                        currency: 'ARS',
                        paidAt: '2026-12-04T01:30:00.000Z'
                    },
                    context: [
                        { kind: 'person', name: null, deleted: true },
                        { kind: 'text', value: 'Profesional' },
                        { kind: 'paymentMethod', value: 'CARD' },
                        { kind: 'providerPaymentId', value: '987654' }
                    ],
                    subscriptionId: SUBSCRIPTION_ID,
                    status: 'ok'
                }}
            />
        );

        expect(shown()).toMatch(/^\$ 12\.500(,00)? del 03\/12\/2026/);
        expect(shown()).toContain('cuenta borrada · Profesional · tarjeta · Mercado Pago 987654');
        expect(screen.getByRole('link')).toHaveAttribute(
            'href',
            `/clientes/suscripciones/${SUBSCRIPTION_ID}`
        );
    });

    it('does not link a payment without a subscription, nor a refund', () => {
        const paidAt = '2026-12-03T15:00:00.000Z';
        render(
            <>
                <EntityRef
                    entity={{
                        type: 'manualPayment',
                        id: ID,
                        name: { kind: 'payment', amountMinor: null, currency: null, paidAt },
                        context: [],
                        status: 'ok'
                    }}
                />
                <EntityRef
                    entity={{
                        type: 'refund',
                        id: ID,
                        name: { kind: 'refund', amountMinor: 500000, currency: 'ARS' },
                        context: [
                            { kind: 'paymentDate', at: paidAt },
                            { kind: 'refundStatus', value: 'REQUESTED' }
                        ],
                        status: 'ok'
                    }}
                />
            </>
        );

        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(screen.getByText('Pago del 03/12/2026')).toBeVisible();
        expect(shown()).toMatch(/Devolución de \$ 5\.000/);
        expect(screen.getByText('pago del 03/12/2026 · Esperando confirmación')).toBeVisible();
    });

    it('names a plan and its vertical, without a page to open (HOS-4576)', () => {
        render(
            <EntityRef
                entity={{
                    type: 'plan',
                    id: ID,
                    name: 'Profesional',
                    context: [{ kind: 'vertical', value: VerticalEnum.ACCOMMODATION }],
                    status: 'ok'
                }}
            />
        );

        expect(shown()).toMatch(/^Profesional.+/);
        expect(shown()).not.toContain('accommodation');
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('opens the subscription of an add-on, and says so when it has none (HOS-4572)', () => {
        const addon = {
            type: 'addonInstance' as const,
            id: ID,
            name: 'Ana Pérez · Destacado',
            context: [],
            status: 'ok' as const
        };
        const { rerender } = render(
            <EntityRef entity={{ ...addon, subscriptionId: SUBSCRIPTION_ID }} />
        );
        expect(screen.getByRole('link', { name: 'Ana Pérez · Destacado' })).toHaveAttribute(
            'href',
            `/clientes/suscripciones/${SUBSCRIPTION_ID}`
        );

        rerender(<EntityRef entity={{ ...addon, context: [{ kind: 'withoutSubscription' }] }} />);
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(shown()).toBe('Ana Pérez · Destacadosin suscripción');
    });

    it('translates every kind of context', () => {
        render(
            <EntityRef
                entity={{
                    ...PEPE,
                    context: [
                        { kind: 'vertical', value: 'accommodation' as never },
                        { kind: 'cycle', value: 'monthly' },
                        { kind: 'subscriptionStatus', value: 'ACTIVE' },
                        { kind: 'venueType', value: 'RESTAURANT' as never },
                        { kind: 'lifecycleState', value: 'DRAFT' as never },
                        { kind: 'month', at: '2026-12-01T00:00:00.000Z' },
                        { kind: 'date', at: '2026-12-01T15:00:00.000Z' }
                    ],
                    status: 'ok'
                }}
            />
        );

        expect(shown()).not.toContain('MISSING');
        expect(shown()).toMatch(/· 12\/2026 · 01\/12\/2026$/);
    });
});

describe('EntityRefText', () => {
    it('gives a dialog the name and context, with no link, button or id', () => {
        render(
            <p>
                <EntityRefText entity={PEPE} />
            </p>
        );

        expect(shown()).toBe('Cabaña Pepe · Concepción del Uruguay · Ana Pérez');
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});
