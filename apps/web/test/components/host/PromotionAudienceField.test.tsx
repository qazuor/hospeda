/**
 * @file PromotionAudienceField.test.tsx
 * @description HOS-2706: the locked «Solo VIP» radio offers the add-on, in the add-ons store of
 * the promotion's own vertical, next to the plans link.
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PromotionAudienceField } from '../../../src/components/host/PromotionAudienceField';

const t = (key: string) => key;

function renderField(input: {
    readonly vipOnlyAllowed: boolean;
    readonly vertical?: 'accommodation' | 'venue' | 'experience';
}) {
    return render(
        <PromotionAudienceField
            locale="es"
            t={t}
            name="audience"
            value="plus"
            onChange={() => undefined}
            freeQuota={3}
            vipPlanName={null}
            vipOnlyAllowed={input.vipOnlyAllowed}
            plansHref="/es/planes/"
            {...(input.vertical === undefined ? {} : { vertical: input.vertical })}
        />
    );
}

describe('PromotionAudienceField locked state (HOS-2706)', () => {
    it.each([
        [undefined, '/es/mi-cuenta/complementos/?vertical=accommodation'],
        ['venue', '/es/mi-cuenta/complementos/?vertical=venue'],
        ['experience', '/es/mi-cuenta/complementos/?vertical=experience']
    ] as const)('links the add-ons store of the vertical (%s)', (vertical, href) => {
        // Arrange / Act
        renderField({ vipOnlyAllowed: false, vertical });

        // Assert
        const note = screen.getByTestId('promotion-audience-vip-locked');
        const links = note.querySelectorAll('a');
        expect(links[0]?.getAttribute('href')).toBe('/es/planes/');
        expect(links[1]?.getAttribute('href')).toBe(href);
        expect(note.textContent).toContain('host.promotions.audience.vipLockedAddonLink');
    });

    it('shows no locked note when the plan already grants the key', () => {
        renderField({ vipOnlyAllowed: true });
        expect(screen.queryByTestId('promotion-audience-vip-locked')).toBeNull();
    });
});
