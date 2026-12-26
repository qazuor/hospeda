/**
 * Named regression cases for the partial-PATCH defect the generic guard covers.
 *
 * `no-defaults-in-patch-schemas.guard.test.ts` enforces the property across
 * every schema; this file spells out the instances whose consequence is worth
 * naming, so a future reader meets them as sentences rather than as rows in a
 * guard's failure output.
 *
 * All of these were found by the sweep after H-129 (Aug 2026 smoke), and each
 * was reachable through a real PATCH route in production.
 */

import { describe, expect, it } from 'vitest';
import { HostTradeOwnerUpdateSchema } from '../src/entities/host-trade/host-trade.owner.schema.js';
import { updatePartnerSchema } from '../src/entities/partner/partner.update.schema.js';

describe('a partial PATCH must not carry fields the caller never sent', () => {
    it('partner: editing the name does not wipe accumulated analytics', () => {
        // `analytics` carries `.default({})` and PartnerModel does NOT list it in
        // `mergeableJsonbColumns`, so the defaulted `{}` reached a literal SET and
        // erased the impressions/clicks `incrementAnalytics` had been counting.
        // Every admin edit of a partner destroyed its own traffic history.
        const parsed = updatePartnerSchema.parse({ name: 'Nombre nuevo' });

        expect(Object.hasOwn(parsed, 'analytics')).toBe(false);
    });

    it('host-trade: a provider updating their phone stays open 24h', () => {
        // The provider self-service PATCH sends only the field they touched. The
        // ADMIN update schema was already protected by SPEC-217; this one, built
        // straight off the entity, was not — so the provider's own edit was the
        // only path that could silently un-flag their listing.
        const parsed = HostTradeOwnerUpdateSchema.parse({ contact: '+54 9 3442 000000' });

        expect(Object.hasOwn(parsed, 'is24h')).toBe(false);
    });

    it('an explicitly sent false is still honoured — absence and false differ', () => {
        // The fix removes invented values, not intentional ones. Without this
        // case, "nothing is ever written" would also pass.
        const parsed = HostTradeOwnerUpdateSchema.parse({ is24h: false });

        expect(parsed.is24h).toBe(false);
    });
});
