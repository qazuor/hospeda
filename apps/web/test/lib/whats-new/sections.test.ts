import { WHATS_NEW_SECTIONS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    sectionLabelKey,
    sectionsPresent,
    WHATS_NEW_SECTION_ORDER
} from '../../../src/lib/whats-new/sections';

describe("What's New sections (HOS-2985)", () => {
    it('keeps the chip order identical to the schema order', () => {
        expect([...WHATS_NEW_SECTION_ORDER]).toEqual([...WHATS_NEW_SECTIONS]);
    });

    it('derives chips from the sections present, in chip order', () => {
        const result = sectionsPresent({
            items: [{ section: 'traveler' }, { section: 'venue' }, { section: 'traveler' }, {}]
        });

        expect(result).toEqual(['venue', 'traveler']);
    });

    it('builds the i18n key of a section label', () => {
        expect(sectionLabelKey({ section: 'all-owners' })).toBe(
            'account.whatsNewPanel.sections.all-owners'
        );
    });
});
