import { describe, expect, it } from 'vitest';
import {
    AGREEMENT_CYCLE_MIN_DAYS,
    type AgreementCycle,
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '../../../src/index.js';

describe('commercial agreement constants', () => {
    it('exports the provider minimum charge in minor units', () => {
        expect(PROVIDER_AMOUNT_FLOOR_MINOR).toBe(1_500);
    });

    it('exports the provider maximum charge in minor units', () => {
        expect(PROVIDER_AMOUNT_CEILING_MINOR).toBe(200_000_000);
    });

    it('uses the shortest month for monthly agreements', () => {
        const cycle: AgreementCycle = 'monthly';
        expect(AGREEMENT_CYCLE_MIN_DAYS[cycle]).toBe(28);
    });

    it('uses a non-leap year for annual agreements', () => {
        const cycle: AgreementCycle = 'annual';
        expect(AGREEMENT_CYCLE_MIN_DAYS[cycle]).toBe(365);
    });
});
