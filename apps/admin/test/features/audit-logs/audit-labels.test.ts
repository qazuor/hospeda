import { expect, it } from 'vitest';
import { auditActionLabel, auditEntityLabel } from '@/features/audit-logs/audit-labels';

it.each([
    ['create', 'Creó'],
    ['update', 'Actualizó'],
    ['delete', 'Borró'],
    ['restore', 'Restauró'],
    ['disable', 'Desactivó'],
    ['declare-manual-unpaid', 'Declaró una cuota sin pagar'],
    ['billing.mutation', 'Cambio en cobros'],
    ['some-new_code', 'Some new code']
])('labels %s', (action, expected) => {
    expect(auditActionLabel({ action })).toBe(expected);
});

it.each([
    ['host-trades', 'Oficios'],
    ['billing-subscription', 'Suscripciones'],
    ['new-thing', 'New thing']
])('labels the entity %s', (entity, expected) => {
    expect(auditEntityLabel({ entity })).toBe(expected);
});
