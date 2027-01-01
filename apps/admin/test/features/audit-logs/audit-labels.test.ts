import { expect, it } from 'vitest';
import { auditActionLabel } from '@/features/audit-logs/audit-labels';

it.each([
    ['create', 'Creó'],
    ['update', 'Actualizó'],
    ['delete', 'Borró'],
    ['restore', 'Restauró'],
    ['rebuild-index', 'rebuild-index']
])('labels %s', (action, expected) => {
    expect(auditActionLabel({ action })).toBe(expected);
});
