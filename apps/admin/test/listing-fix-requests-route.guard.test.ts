import { describe, expect, it } from 'vitest';
import { sidebars } from '../src/config/ia/sidebars';
import { validatedConfig } from '../src/config/ia/validate';
import { menuLabelIndex } from '../src/lib/nav/menu-label-index';

const MENU_LABELS = menuLabelIndex({ config: validatedConfig });

describe('TEST:1704:8 AC:1704:9 pending fix requests route and navigation', () => {
    it('exposes the catalog entry with its required route and permission', () => {
        const items = sidebars.catalogoSidebar.items.flatMap((item) =>
            item.type === 'group' ? item.items : [item]
        );
        const entry = items.find((item) => item.id === 'fix-requests');
        expect(entry).toBeDefined();
        expect(entry).toMatchObject({
            route: '/content/fix-requests',
            permissions: ['LISTING_MODERATE'],
            onMissing: 'hide'
        });
        expect(MENU_LABELS.get('/content/fix-requests')).toBe('Arreglos pendientes');
    });
});
