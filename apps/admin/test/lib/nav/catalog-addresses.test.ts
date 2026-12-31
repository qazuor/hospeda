import { describe, expect, it } from 'vitest';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

describe('catalog addresses', () => {
    it.each([
        ['venues', '/catalogo/comer-y-salir'],
        ['destinations', '/catalogo/destinos'],
        ['amenities', '/catalogo/amenidades'],
        ['features', '/catalogo/caracteristicas'],
        ['attractions', '/catalogo/atracciones'],
        ['pointsOfInterest', '/catalogo/puntos-de-interes'],
        ['experiences', '/catalogo/experiencias']
    ] as const)('%s uses its catalog address', (entity, path) => {
        expect(ADMIN_ROUTES[entity].list).toBe(path);
        expect(ADMIN_ROUTES[entity].detail).toBe(`${path}/$id`);
        expect(ADMIN_ROUTES[entity].create).toBe(`${path}/new`);
    });
});
