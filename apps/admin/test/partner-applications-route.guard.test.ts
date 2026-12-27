import { describe, expect, it } from 'vitest';
import { sidebars } from '../src/config/ia/sidebars';
import { validatedConfig } from '../src/config/ia/validate';
import { menuLabelIndex } from '../src/lib/nav/menu-label-index';

const MENU_LABELS = menuLabelIndex({ config: validatedConfig });

describe('partner application panel route and navigation', () => {
    it('exposes the sidebar entry and breadcrumb', () => {
        const items = sidebars.comercialSidebar.items.flatMap((item) =>
            item.type === 'group' ? item.items : [item]
        );
        const entry = items.find((item) => item.id === 'partner-applications');
        expect(entry).toBeDefined();
        expect(entry).toMatchObject({
            route: '/platform/partner-applications',
            permissions: ['PARTNER_RESOLVE_APPLICATION'],
            onMissing: 'hide'
        });
        expect(MENU_LABELS.get('/platform/partner-applications')).toBe('Postulaciones de aliados');
    });
});
