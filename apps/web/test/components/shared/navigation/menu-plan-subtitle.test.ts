import { describe, expect, it } from 'vitest';
import { resolveMenuPlanSubtitle } from '@/components/shared/navigation/menu-plan-subtitle';
import type { MenuBusinessPlan } from '@/components/shared/navigation/tourist-menu-plan';
import { createTranslations } from '@/lib/i18n';

const VERTICALS = ['accommodation', 'venue', 'experience', 'partner'] as const;

function subtitle(businessPlans: readonly MenuBusinessPlan[]) {
    const { t } = createTranslations('es');
    return resolveMenuPlanSubtitle({
        plan: { name: 'Turista Gratis', paid: false, until: null, upgrade: null, businessPlans },
        locale: 'es',
        t
    });
}

describe('the «Mi suscripción» line names each vertical once', () => {
    it.each([
        ['accommodation', 'Alojamiento Premium'],
        ['venue', 'Comer y salir Premium'],
        ['experience', 'Experiencias Profesional'],
        ['partner', 'Partner Oro']
    ] as const)('keeps a %s plan name that already says it', (vertical, name) => {
        expect(subtitle([{ vertical, name }])).toBe(name);
    });

    it.each(VERTICALS)('adds the vertical to a bare %s plan name', (vertical) => {
        const line = subtitle([{ vertical, name: 'Premium' }]);

        expect(line).toMatch(/^\S.* Premium$/);
    });

    it('joins several verticals without repeating any', () => {
        expect(
            subtitle([
                { vertical: 'accommodation', name: 'Alojamiento Premium' },
                { vertical: 'venue', name: 'Comer y salir Premium' }
            ])
        ).toBe('Alojamiento Premium, Comer y salir Premium');
    });
});
