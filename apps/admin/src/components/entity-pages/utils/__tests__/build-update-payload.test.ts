import { describe, expect, it } from 'vitest';
import {
    buildEntityUpdatePayload,
    completePoliciesPatch,
    readFieldValueForSave
} from '../build-update-payload';

describe('readFieldValueForSave', () => {
    it('prefers the nested copy and falls back to the flat key', () => {
        // Arrange
        const source = { a: { b: 'nested' }, 'a.b': 'flat', 'c.d': 'only-flat' };

        // Act / Assert
        expect(readFieldValueForSave(source, 'a.b')).toBe('nested');
        expect(readFieldValueForSave(source, 'c.d')).toBe('only-flat');
        expect(readFieldValueForSave(source, 'missing.key')).toBeUndefined();
    });
});

describe('completePoliciesPatch', () => {
    it('completes nested rules with their stored keys and leaves the rest alone', () => {
        // Arrange
        const stored = { pets: { admission: 'yes', notes: { es: 'n' } }, minNights: 2 };

        // Act
        const { policies } = completePoliciesPatch({
            patch: { pets: { admission: 'no' }, paymentMethods: ['cash'] },
            stored
        });

        // Assert
        expect(policies).toStrictEqual({
            pets: { admission: 'no', notes: { es: 'n' } },
            paymentMethods: ['cash']
        });
    });

    it('returns the patch as is when nothing is stored', () => {
        // Act
        const { policies } = completePoliciesPatch({
            patch: { pets: { admission: 'no' } },
            stored: null
        });

        // Assert
        expect(policies).toStrictEqual({ pets: { admission: 'no' } });
    });
});

describe('buildEntityUpdatePayload', () => {
    const fieldIds = ['name', 'policies.paymentMethods', 'policies.pets.admission'];
    const initialValues = {
        name: 'A',
        policies: { paymentMethods: ['cash'], pets: { admission: 'yes', extraCost: true } },
        'policies.paymentMethods': ['cash'],
        'policies.pets.admission': 'yes'
    };

    it('returns a null payload when nothing changed', () => {
        // Act
        const { payload } = buildEntityUpdatePayload({
            fieldIds,
            values: initialValues,
            initialValues
        });

        // Assert
        expect(payload).toBeNull();
    });

    it('sends the policies group read from the live nested values', () => {
        // Arrange: TanStack Form wrote the nested copy; the flat seed is stale.
        const values = {
            ...initialValues,
            policies: {
                paymentMethods: ['cash', 'transfer'],
                pets: { admission: 'on_request', extraCost: true }
            }
        };

        // Act
        const { payload } = buildEntityUpdatePayload({ fieldIds, values, initialValues });

        // Assert
        expect(payload).toStrictEqual({
            policies: {
                paymentMethods: ['cash', 'transfer'],
                pets: { admission: 'on_request', extraCost: true }
            }
        });
    });

    it('leaves an unchanged group out of the payload', () => {
        // Act
        const { payload } = buildEntityUpdatePayload({
            fieldIds,
            values: { ...initialValues, name: 'B' },
            initialValues
        });

        // Assert
        expect(payload).toStrictEqual({ name: 'B' });
    });
});

describe('buildEntityUpdatePayload — nullWhenClearedFieldIds (HOS-3086)', () => {
    const SUCCESSOR = '00000000-0000-4000-8000-000000002028';

    it('sends null when a linked successor is cleared', () => {
        // Arrange
        const initialValues = { name: 'Fiesta 2027', succeededByEventId: SUCCESSOR };
        const values = { name: 'Fiesta 2027', succeededByEventId: undefined };

        // Act
        const { payload } = buildEntityUpdatePayload({
            fieldIds: ['name', 'succeededByEventId'],
            values,
            initialValues,
            nullWhenClearedFieldIds: ['succeededByEventId']
        });

        // Assert
        expect(payload).toStrictEqual({ succeededByEventId: null });
    });

    it('sends the new successor when one is picked', () => {
        // Act
        const { payload } = buildEntityUpdatePayload({
            fieldIds: ['succeededByEventId'],
            values: { succeededByEventId: SUCCESSOR },
            initialValues: { succeededByEventId: null },
            nullWhenClearedFieldIds: ['succeededByEventId']
        });

        // Assert
        expect(payload).toStrictEqual({ succeededByEventId: SUCCESSOR });
    });

    it('sends nothing when the field was empty and stays empty', () => {
        // Act
        const { payload } = buildEntityUpdatePayload({
            fieldIds: ['succeededByEventId'],
            values: { succeededByEventId: undefined },
            initialValues: { succeededByEventId: null },
            nullWhenClearedFieldIds: ['succeededByEventId']
        });

        // Assert
        expect(payload).toBeNull();
    });

    it('keeps the old omit-on-clear behaviour for fields that did not opt in', () => {
        // Act
        const { payload } = buildEntityUpdatePayload({
            fieldIds: ['organizerId'],
            values: { organizerId: undefined },
            initialValues: { organizerId: SUCCESSOR }
        });

        // Assert
        expect(payload).toBeNull();
    });
});
