import { readFileSync } from 'node:fs';
import {
    AGREEMENT_CYCLE_MIN_DAYS,
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';

describe('agreement migration constants (HOS-3531)', () => {
    const migration = readFileSync(
        new URL('../src/migrations/0339_hos2211_commercial_agreements.sql', import.meta.url),
        'utf8'
    );
    it('pins CARD amount bounds to the shared provider constants', () => {
        expect(migration).toContain(
            `BETWEEN ${PROVIDER_AMOUNT_FLOOR_MINOR} AND ${PROVIDER_AMOUNT_CEILING_MINOR}`
        );
    });
    it('pins grace bounds to the shortest real cycle', () => {
        for (const [cycle, days] of Object.entries(AGREEMENT_CYCLE_MIN_DAYS)) {
            expect(migration).toContain(
                `"cycle" = '${cycle}' AND "agreement_version"."grace_days" < ${days}`
            );
        }
    });
});
