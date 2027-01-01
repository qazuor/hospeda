import { describe, expect, it } from 'vitest';
import { RETIRED_PREFIXES, rule2Violations } from '../check-admin-paths.js';

/** Runs rule 2 over one panel file that names `address`. */
function violationsOf(address: string) {
    return rule2Violations({
        files: [{ path: 'apps/admin/src/example.ts', content: `const href = '${address}';` }],
        retiredPrefixes: RETIRED_PREFIXES
    });
}

describe('retired billing, platform and allies addresses', () => {
    it.each([
        '/ai/whatsapp-link-reviews',
        '/content/fix-requests',
        '/platform/location-duplicates',
        '/platform/location-exception-requests',
        '/content/partner-types',
        '/partners',
        '/platform/alliance-leads',
        '/platform/partner-applications',
        '/accommodations',
        '/billing/reconciliation',
        '/billing/addon-catalog',
        '/billing/deadlines',
        '/billing/plan-catalog',
        '/billing/plan-migration',
        '/billing/settings',
        '/billing/exchange-rates',
        '/billing/owner-promotions',
        '/billing/permanent-grants',
        '/billing/promo-codes',
        '/billing/referrals',
        '/platform/integrations',
        '/platform/ops/audit-logs',
        '/platform/ops/cloudinary',
        '/platform/ops/cron',
        '/platform/ops/logs',
        '/platform/ops/mcp-activity',
        '/platform/ops/security-logs',
        '/content/host-trade-categories',
        '/platform/host-trades',
        '/billing/sponsorships',
        '/sponsors',
        '/billing/subscriptions'
    ])('rejects stale links under %s', (prefix) => {
        for (const address of [prefix, `${prefix}/example`, `${prefix}?page=2`]) {
            expect(violationsOf(address)).toEqual([expect.objectContaining({ rule: 2, address })]);
        }
    });

    it('retires the refunds screen on its own, besides reconciliation (HOS-4231)', () => {
        expect(violationsOf('/billing/reconciliation/refunds').map(({ reason }) => reason)).toEqual(
            [
                'starts with the retired prefix /billing/reconciliation',
                'starts with the retired prefix /billing/reconciliation/refunds'
            ]
        );
    });

    it.each([
        '/clientes/suscripciones',
        '/clientes/suscripciones/example/pause',
        '/sponsor',
        '/sponsor/analytics',
        '/clientes/aliados/postulaciones',
        '/clientes/oficios/moderacion',
        '/clientes/patrocinadores',
        '/clientes/conciliacion',
        '/plataforma/tareas?estado=con-fallas'
    ])('keeps accepting the live address %s', (address) => {
        expect(violationsOf(address)).toEqual([]);
    });
});
