import type { VenueMenuSection } from '@repo/schemas';
import { and, eq } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueMenuItems } from '../../schemas/venue/venue_menu_item.dbschema.ts';
import { venueMenuSections } from '../../schemas/venue/venue_menu_section.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * VenueMenuSectionModel — DB access for the course headings of a venue's
 * menu (HOS-895).
 *
 * Thin `BaseModelImpl` wrapper, exactly like `VenueFaqModel`. Ordering
 * (`display_order ASC`) is applied by the caller, which is the same convention
 * the FAQ model documents.
 *
 * There is no soft delete here on purpose: a removed course is removed, and the
 * whole menu is rewritten transactionally by `replaceVenueMenu`, so a
 * tombstoned section would only ever be dead weight the read has to filter.
 */
export class VenueMenuSectionModel extends BaseModelImpl<VenueMenuSection> {
    protected table = venueMenuSections;
    public entityName = 'venueMenuSections';

    protected getTableName(): string {
        return 'venueMenuSections';
    }

    /** Reads the structured menu from one statement snapshot, including empty sections. */
    async findMenuSnapshot({
        venueId,
        maxRows,
        tx
    }: {
        venueId: string;
        maxRows: number;
        tx?: DrizzleClient;
    }) {
        const rows = await this.getClient(tx)
            .select({ section: venueMenuSections, item: venueMenuItems })
            .from(venueMenuSections)
            .leftJoin(
                venueMenuItems,
                and(
                    eq(venueMenuItems.sectionId, venueMenuSections.id),
                    eq(venueMenuItems.venueId, venueId)
                )
            )
            .where(eq(venueMenuSections.venueId, venueId))
            // At most one row per dish plus one per empty section. Any extra row
            // means at least one of the individual bounds was exceeded.
            .limit(2 * maxRows + 1);

        const sections = new Map<
            string,
            (typeof rows)[number]['section'] & {
                items: NonNullable<(typeof rows)[number]['item']>[];
            }
        >();
        let itemCount = 0;
        for (const { section, item } of rows) {
            let entry = sections.get(section.id);
            if (!entry) {
                entry = { ...section, items: [] };
                sections.set(section.id, entry);
            }
            if (item) {
                entry.items.push(item);
                itemCount++;
            }
        }
        if (sections.size > maxRows || itemCount > maxRows) {
            throw new Error(`Venue menu exceeds the read limit of ${maxRows} sections or dishes`);
        }
        return { sections: [...sections.values()] };
    }
}

/** Singleton instance of VenueMenuSectionModel. */
export const venueMenuSectionModel = new VenueMenuSectionModel();
