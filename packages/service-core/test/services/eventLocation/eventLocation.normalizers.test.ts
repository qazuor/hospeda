import { describe, expect, it } from 'vitest';
import {
    normalizeCreateInput,
    normalizeUpdateInput
} from '../../../src/services/eventLocation/eventLocation.normalizers';
import { createActor } from '../../factories/actorFactory';
import { EventLocationFactoryBuilder } from '../../factories/eventLocationFactory';

const baseInput = EventLocationFactoryBuilder.create({
    street: ' Main St ',
    number: ' 123 ',
    floor: ' 2 ',
    apartment: ' B ',
    placeName: ' Venue '
});
const actor = createActor();

describe('eventLocation normalizers', () => {
    it('normalizeCreateInput trims all string fields', () => {
        const result = normalizeCreateInput(baseInput, actor);
        expect(result.street).toBe('Main St');
        expect(result.number).toBe('123');
        expect(result.floor).toBe('2');
        expect(result.apartment).toBe('B');
        expect(result.placeName).toBe('Venue');
    });

    it('normalizeUpdateInput trims only present fields', () => {
        const partial = { placeName: ' Venue ', street: ' Main St ' };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.placeName).toBe('Venue');
        expect(result.street).toBe('Main St');
    });

    it('normalizeCreateInput ignores coordinates if invalid', () => {
        const input = {
            ...baseInput,
            coordinates: { lat: '', long: undefined as unknown as string }
        } as typeof baseInput;
        const result = normalizeCreateInput(input, actor);
        expect(result.coordinates).toBeUndefined();
    });

    it('normalizeCreateInput handles adminInfo undefined', () => {
        const input = { ...baseInput, adminInfo: undefined };
        const result = normalizeCreateInput(input, actor);
        expect(result.adminInfo).toBeUndefined();
    });

    it('normalizeCreateInput ignores unexpected fields', () => {
        const input = { ...baseInput, unexpectedField: 'foo' } as typeof baseInput & {
            unexpectedField: string;
        };
        const result = normalizeCreateInput(input, actor);
        expect(
            (result as typeof baseInput & { unexpectedField?: string }).unexpectedField
        ).toBeUndefined();
    });

    it('normalizeUpdateInput ignores coordinates if invalid', () => {
        const partial = { coordinates: { lat: '', long: undefined as unknown as string } } as {
            coordinates: { lat: string; long: string };
        };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.coordinates).toBeUndefined();
    });

    it('normalizeUpdateInput handles adminInfo undefined', () => {
        const partial = { adminInfo: undefined };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.adminInfo).toBeUndefined();
    });

    it('normalizeUpdateInput ignores unexpected fields', () => {
        const partial = { placeName: 'Venue', unexpectedField: 'foo' } as { placeName: string } & {
            unexpectedField: string;
        };
        const result = normalizeUpdateInput(partial, actor);
        expect(
            (result as { placeName: string } & { unexpectedField?: string }).unexpectedField
        ).toBeUndefined();
    });

    it('normalizeUpdateInput does not mutate non-string fields', () => {
        const partial = { coordinates: { lat: '1.0', long: '2.0' } };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.coordinates).toEqual({ lat: '1.0', long: '2.0' });
    });

    it('normalizeUpdateInput handles all optional fields as undefined', () => {
        const partial = { placeName: undefined, street: undefined };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.placeName).toBeUndefined();
        expect(result.street).toBeUndefined();
    });

    it('normalizeUpdateInput clears every postal field sent as null (HOS-4493)', () => {
        const partial = {
            street: null,
            number: null,
            floor: null,
            apartment: null,
            placeName: null,
            coordinates: null
        };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.street).toBeNull();
        expect(result.number).toBeNull();
        expect(result.floor).toBeNull();
        expect(result.apartment).toBeNull();
        expect(result.placeName).toBeNull();
        expect(result.coordinates).toBeNull();
    });

    it('normalizeUpdateInput keeps a field the payload does not carry', () => {
        const partial = { street: 'New St' };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.street).toBe('New St');
        expect(result.number).toBeUndefined();
        expect(result.floor).toBeUndefined();
        expect(result.apartment).toBeUndefined();
        expect(result.placeName).toBeUndefined();
        expect(result.coordinates).toBeUndefined();
    });

    it('normalizeUpdateInput saves a whitespace-only text as empty', () => {
        const partial = { street: '   ', placeName: '\t ' };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.street).toBeNull();
        expect(result.placeName).toBeNull();
    });

    it('normalizeUpdateInput keeps slug and destinationId untouched by the clearing', () => {
        const partial = {
            slug: 'kept-slug',
            destinationId: '44444444-4444-4444-8444-444444444444'
        };
        const result = normalizeUpdateInput(partial, actor);
        expect(result.slug).toBe('kept-slug');
        expect(result.destinationId).toBe('44444444-4444-4444-8444-444444444444');
    });
});
