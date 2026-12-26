import {
    PROVIDER_AMOUNT_CEILING_MINOR as schemaCeiling,
    PROVIDER_AMOUNT_FLOOR_MINOR as schemaFloor
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    assertAboveProviderFloor,
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '../../../../src/services/billing/promo/provider-amount-floor.js';

describe('shared provider amount bounds', () => {
    it('preserves the existing service imports as schema re-exports', () => {
        expect(PROVIDER_AMOUNT_FLOOR_MINOR).toBe(schemaFloor);
        expect(PROVIDER_AMOUNT_CEILING_MINOR).toBe(schemaCeiling);
    });

    it('rejects one minor unit below the shared floor', () => {
        expect(() => assertAboveProviderFloor({ amountMinor: schemaFloor - 1 })).toThrow(
            'The composed promo amount is below Mercado Pago minimum'
        );
    });

    it('accepts the shared floor and a higher amount', () => {
        expect(() => assertAboveProviderFloor({ amountMinor: schemaFloor })).not.toThrow();
        expect(() => assertAboveProviderFloor({ amountMinor: schemaFloor + 1 })).not.toThrow();
    });
});
