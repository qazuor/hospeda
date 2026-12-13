/**
 * @file sections.ts
 * @description What's New sections on the web page (HOS-2985): the order of the
 * filter chips and the i18n key of a section's label.
 *
 * The list mirrors `WHATS_NEW_SECTIONS` in `@repo/schemas` on purpose: importing
 * the runtime value would pull Zod into a client island. A test pins the two
 * together, so a section added to the schema fails there until it is added here.
 */
import type { WhatsNewSection } from '@repo/schemas';

/** Sections in chip order (same order the weekly email uses). */
export const WHATS_NEW_SECTION_ORDER = [
    'accommodation',
    'venue',
    'experience',
    'all-owners',
    'partner',
    'provider',
    'editor',
    'traveler'
] as const satisfies readonly WhatsNewSection[];

/**
 * i18n key of a section's short label (badge and chip).
 *
 * @param input.section - The section.
 * @returns The `account.whatsNewPanel.sections.*` key.
 */
export function sectionLabelKey({ section }: { readonly section: WhatsNewSection }): string {
    return `account.whatsNewPanel.sections.${section}`;
}

/**
 * The sections present in a list of items, in chip order. The chips are derived
 * from the items the API returned for this account, so a reader never sees a
 * chip for a section they cannot see.
 *
 * @param input.items - Items, each optionally carrying its section.
 * @returns Distinct sections, ordered by {@link WHATS_NEW_SECTION_ORDER}.
 */
export function sectionsPresent({
    items
}: {
    readonly items: readonly { readonly section?: WhatsNewSection | undefined }[];
}): readonly WhatsNewSection[] {
    const present = new Set(items.map((item) => item.section));
    return WHATS_NEW_SECTION_ORDER.filter((section) => present.has(section));
}
