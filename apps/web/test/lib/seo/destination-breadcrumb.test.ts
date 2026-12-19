/**
 * @file destination-breadcrumb.test.ts
 * @description HOS-3154: a city's breadcrumb shows its department (flat URLs).
 */
import { describe, expect, it } from 'vitest';
import { buildDestinationAncestorItems } from '@/lib/seo/destination-breadcrumb';

const ok = (ancestors: unknown): PromiseSettledResult<unknown> => ({
    status: 'fulfilled',
    value: { ok: true, data: { ancestors } }
});

describe('buildDestinationAncestorItems', () => {
    it('maps the chain root-first to flat destinos/<slug> paths', () => {
        const result = buildDestinationAncestorItems({
            settled: ok([
                { name: 'Entre Ríos', slug: 'entre-rios' },
                { name: 'Departamento Federación', slug: 'departamento-federacion' }
            ])
        });
        expect(result.degraded).toBe(false);
        expect(result.items).toEqual([
            { label: 'Entre Ríos', path: 'destinos/entre-rios' },
            { label: 'Departamento Federación', path: 'destinos/departamento-federacion' }
        ]);
    });

    it('is not degraded for a destination with no ancestors', () => {
        expect(buildDestinationAncestorItems({ settled: ok([]) })).toEqual({
            items: [],
            degraded: false
        });
    });

    it('omits an ancestor without a name or slug and flags degraded', () => {
        const result = buildDestinationAncestorItems({
            settled: ok([
                { name: ' ', slug: 'x' },
                { name: 'Ok', slug: 'ok' }
            ])
        });
        expect(result.items).toEqual([{ label: 'Ok', path: 'destinos/ok' }]);
        expect(result.degraded).toBe(true);
    });

    it('degrades on a rejected or failed read', () => {
        expect(
            buildDestinationAncestorItems({
                settled: { status: 'rejected', reason: new Error('x') }
            })
        ).toEqual({ items: [], degraded: true });
        expect(
            buildDestinationAncestorItems({
                settled: { status: 'fulfilled', value: { ok: false } }
            })
        ).toEqual({ items: [], degraded: true });
    });
});
