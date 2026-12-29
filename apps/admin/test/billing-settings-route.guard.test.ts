import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sidebars } from '../src/config/ia/sidebars';

describe('HOS-1749 billing settings route guard', () => {
    it('adds the permission-gated billing settings menu link', () => {
        const item = sidebars.clientesSidebar.items
            .flatMap((entry) => (entry.type === 'group' ? entry.items : [entry]))
            .find((entry) => entry.type === 'link' && entry.id === 'billing-settings');
        expect(item).toBeDefined();
        expect(item).toMatchObject({
            route: '/clientes/ajustes-de-cobro',
            permissions: ['BILLING_SETTINGS_VIEW']
        });
    });

    it('keeps the freeze feature independent of billing domain internals', () => {
        const source = readFileSync(
            resolve('src/features/billing-signup-freeze/components/SignupFreezeCard.tsx'),
            'utf8'
        );
        expect(source).not.toMatch(/@repo\/(verticals|payments|service-core)/);
    });
});
