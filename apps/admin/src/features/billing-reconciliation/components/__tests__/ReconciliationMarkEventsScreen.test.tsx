import { PermissionEnum } from '@repo/schemas';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { plainText, VISIBLE_UUID } from '../../../../../test/helpers/payment-entity-ref';
import { SUBSCRIPTION_ENTITY_REF } from '../../../../../test/helpers/subscription-entity-ref';
import { ReconciliationMarkEventsScreen } from '../ReconciliationMarkEventsScreen';

const query = vi.hoisted(() => ({
    current: { isLoading: false, error: null as any, data: undefined as any, refetch: vi.fn() }
}));
vi.mock('../../hooks/useReconciliationMarkEvents', () => ({
    useReconciliationMarkEvents: () => query.current
}));
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
const markId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const base = {
    eventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    occurredAt: '2026-01-01T00:00:00.000Z',
    actorType: 'provider',
    actorId: null,
    actor: null,
    correlationId: 'correlation',
    outcome: 'OPENED',
    changes: []
};

describe('TEST:1620:10 reconciliation mark events screen', () => {
    it('distinguishes a failed condition, a recorded null and a historical event without the field', () => {
        query.current = {
            ...query.current,
            error: null,
            data: {
                mark: {
                    markId,
                    reason: 'PAGO_TARDIO_RECHAZADO',
                    reasonNumber: 7,
                    openedAt: base.occurredAt,
                    liftedAt: null,
                    subject: { kind: 'SUBSCRIPTION', id: markId, ref: SUBSCRIPTION_ENTITY_REF }
                },
                events: [
                    { ...base, failedCondition: 2, conditionRecorded: true },
                    {
                        ...base,
                        eventId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                        failedCondition: null,
                        conditionRecorded: true
                    },
                    {
                        ...base,
                        eventId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                        conditionRecorded: false
                    }
                ]
            }
        };
        render(<ReconciliationMarkEventsScreen markId={markId} />);
        const events = screen.getAllByTestId('reconciliation-mark-event');
        expect(events).toHaveLength(3);
        expect(screen.getByTestId('reconciliation-mark-reason')).toHaveTextContent(
            '7 · Pago tardío rechazado'
        );
        expect(screen.getByTestId('reconciliation-mark-subject')).toHaveTextContent(
            'Suscripción:Ana Pérez · Profesional'
        );
        expect(events[0]).toHaveTextContent('Actor: Proveedor de pagos');
        expect(events[0]).toHaveTextContent('Resultado: Marca abierta');
        expect(screen.queryAllByRole('heading', { level: 1 })).toEqual([]);
        expect(
            within(events[0]!).getByTestId('reconciliation-mark-event-condition')
        ).toHaveTextContent(
            'Condición 2: El monto coincide con el esperado para el período que cubre.'
        );
        expect(
            within(events[1]!).getByTestId('reconciliation-mark-event-condition')
        ).toHaveTextContent('Este camino no evalúa las cuatro condiciones.');
        expect(
            within(events[2]!).getByTestId('reconciliation-mark-event-condition')
        ).toHaveTextContent('Este evento no registra la condición (anterior a este cambio).');
    });

    it('names the person who acted, also after the account was deleted, and never shows an id', () => {
        const adminEvent = (eventId: string, actor: object) => ({
            ...base,
            eventId,
            actorType: 'admin',
            actorId: markId,
            actor: { type: 'user', id: markId, ...actor },
            conditionRecorded: false
        });
        query.current = {
            ...query.current,
            error: null,
            data: {
                mark: {
                    markId,
                    reason: 'PAGO_TARDIO_RECHAZADO',
                    reasonNumber: 7,
                    openedAt: base.occurredAt,
                    liftedAt: null,
                    subject: { kind: 'SUBSCRIPTION', id: markId, ref: SUBSCRIPTION_ENTITY_REF }
                },
                events: [
                    adminEvent('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', {
                        name: 'Beto Operador',
                        context: [{ kind: 'text', value: 'beto@example.test' }],
                        status: 'ok'
                    }),
                    adminEvent('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', {
                        name: null,
                        context: [],
                        status: 'deleted'
                    }),
                    { ...base, conditionRecorded: false }
                ]
            }
        };
        const { container } = render(<ReconciliationMarkEventsScreen markId={markId} />);

        expect(screen.getAllByTestId('reconciliation-mark-event-actor').map(plainText)).toEqual([
            'Actor: AdministraciónBeto Operadorbeto@example.test',
            'Actor: AdministraciónCuenta borrada',
            'Actor: Proveedor de pagos'
        ]);
        expect(plainText(container)).not.toMatch(VISIBLE_UUID);
    });

    it('offers to retry when the history cannot be read, without saying it is gone', () => {
        const refetch = vi.fn();
        query.current = { isLoading: false, error: { status: 500 }, data: undefined, refetch };
        render(<ReconciliationMarkEventsScreen markId={markId} />);

        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent('No se pudo cargar el historial de la marca.');
        expect(alert).not.toHaveTextContent(/no existe|borrad/);
        fireEvent.click(within(alert).getByRole('button', { name: 'Reintentar' }));
        expect(refetch).toHaveBeenCalledTimes(1);
    });

    it('shows the not found response for a 404', () => {
        query.current = {
            isLoading: false,
            error: { status: 404 },
            data: undefined,
            refetch: vi.fn()
        };
        render(<ReconciliationMarkEventsScreen markId={markId} />);
        expect(screen.getByRole('alert')).toHaveTextContent('La marca no existe.');
    });
});
