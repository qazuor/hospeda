import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../src/routes');
// HOS-2101: +1 (ai/protected/listing-questions.ts, owner-scoped, no write permission).
// HOS-1809: +1 (accommodation/protected/sectionStates.ts, owner-scoped READ_OWN, no permission).
// HOS-2184: +1 (ai-connection/protected/list.ts, owner-scoped, no write permission).
// HOS-2119: +1 (views/protected/traffic-stats.ts, owner-scoped via enforceUserGate, no write permission).
// HOS-2270: +1 (venue/protected/listPromotions.ts, owner-scoped READ_OWN, OWNER_PROMOTION_VIEW_OWN).
// HOS-2256: +1 (venue/protected/getWhatsapp.ts, per-visitor read of a number the owner chose to share, no write permission).
// HOS-2348: +1 (ai-connection/protected/activity.ts, scope forced to the session user, no permission).
// HOS-2261: +1 (venue/protected/stats.ts, owner-scoped READ_OWN advanced metrics).
// HOS-2475/HOS-2476: +2 (venue|experience/protected/mineStats.ts, owner dashboard aggregate scoped to actor.id, VENUE_EDIT_OWN / EXPERIENCE_EDIT_OWN).
// Mi cuenta decision 22: +1 (host-trade/protected/mine-tab-counts.ts, the caller's own listing counts, auth-only, no permission).
// HOS-2184 phase B: +1 (ai-connection/protected/access.ts, scope forced to the session user, no permission).
// HOS-2199: +1 (user/protected/received-reviews.ts, scoped in SQL to accommodations.owner_id = actor.id, no write permission).
// HOS-2495: +3 (accommodation|venue|experience/protected/getPhotoAllowance.ts, owner-scoped READ_OWN via listingAccess, no permission).
// HOS-2674: +1 (user/protected/ai-usage.ts, the caller's own AI quota balances, READ_OWN, no permission).
// HOS-2756: +1 (user/protected/pending-items.ts, the caller's own pending counts, READ_OWN, no permission).
// HOS-2185: +1 (whatsapp-assistant/protected/link-status.ts, the caller's own WhatsApp link state, auth-only, no permission).
// HOS-2205: +1 (ai/protected/editor-availability.ts, whether editor AI is configured, READ_OWN, no permission).
// HOS-2033: +1 (accommodation/protected/videoUploads.ts GET, READ_OWN).
// HOS-2588: +1 (accommodation/protected/calendarExport.ts GET, strictly owner-scoped, status only, no URL).
const EXPECTED_GET_PROTECTED_COUNT = 122;
// HOS-1703: empty on purpose; add a file only with a linked owner decision
const PENDING_OWNER_DECISION: readonly string[] = [];

function files(dir: string, prefix = ''): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) return files(join(dir, entry.name), relative);
        return entry.name.endsWith('.ts') ? [relative] : [];
    });
}

function withoutComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const rows = files(ROOT).map((file) => ({
    file,
    text: withoutComments(readFileSync(join(ROOT, file), 'utf8'))
}));
const protectedGets = rows.filter(
    ({ file, text }) =>
        file.split('/').includes('protected') && /^\s*method:\s*'get',?\s*$/m.test(text)
);

describe('TEST:1693:4 no protected GET route reads ACCOMMODATION_UPDATE_ANY as a read bypass', () => {
    it('has no write-permission bypass except declared owner decisions', () => {
        const pending = new Set(PENDING_OWNER_DECISION);
        for (const { file, text } of protectedGets) {
            if (!pending.has(file)) {
                if (file === 'accommodation/protected/videoUploads.ts') {
                    // This module also declares POST and DELETE; inspect the GET factory on its own.
                    const getRoute = text
                        .split('export const protectedGetAccommodationVideoRoute')[1]
                        ?.split('export const ')[0];
                    expect(getRoute).toMatch(/method:\s*'get'/);
                    expect(getRoute).toMatch(/operation:\s*'READ_OWN'/);
                    expect(getRoute).not.toMatch(/Permissions\s*:|ACCOMMODATION_UPDATE_/);
                } else {
                    expect(text, file).not.toMatch(/PermissionEnum\.ACCOMMODATION_UPDATE_ANY\b/);
                }
            }
        }
    });

    it('keeps every pending owner decision as a GET protected route that reads UPDATE_ANY', () => {
        for (const file of PENDING_OWNER_DECISION) {
            const row = protectedGets.find((candidate) => candidate.file === file);
            expect(row, `${file} must exist as a GET protected route`).toBeDefined();
            expect(row?.text, `${file} must still read UPDATE_ANY`).toMatch(
                /PermissionEnum\.ACCOMMODATION_UPDATE_ANY\b/
            );
        }
    });

    it('instruments this sheet and the current protected GET route count', () => {
        const sheetFiles = [
            'accommodation/protected/getById.ts',
            'accommodation/protected/qrCode.ts',
            'accommodation/protected/qrSheet.ts',
            'accommodation-external-reputation/protected/listListings.ts'
        ];
        for (const file of sheetFiles) {
            const row = protectedGets.find((candidate) => candidate.file === file);
            expect(row, `${file} must be matched as GET protected`).toBeDefined();
            expect(row?.text, `${file} must use the inspection permission`).toMatch(
                /PermissionEnum\.ACCOMMODATION_VIEW_ALL\b/
            );
        }
        const importerAccess = protectedGets.find(
            (candidate) => candidate.file === 'accommodation/protected/import-from-url-access.ts'
        );
        expect(
            importerAccess,
            'importer access must be included in protected GET inventory'
        ).toBeDefined();
        expect(importerAccess?.text).not.toMatch(/PermissionEnum\.ACCOMMODATION_UPDATE_ANY\b/);
        expect(protectedGets).toHaveLength(EXPECTED_GET_PROTECTED_COUNT);
    });
});

describe('TEST:1703:4 service read gates use inspection permission', () => {
    it('the service read gates behind protected GET routes do not read ACCOMMODATION_UPDATE_ANY', () => {
        const serviceRoot = join(
            import.meta.dirname,
            '../../../../packages/service-core/src/services/accommodation'
        );
        const occupancy = withoutComments(
            readFileSync(join(serviceRoot, 'accommodation.occupancy.ts'), 'utf8')
        );
        const media = withoutComments(
            readFileSync(join(serviceRoot, 'accommodation.media-reader.ts'), 'utf8')
        );
        const readGate = occupancy.match(/function isOwnerOrInspector\([\s\S]*?\n}/)?.[0];
        const accessGate = occupancy.match(/function assertOwnerReadAccess\([\s\S]*?\n}/)?.[0];
        expect(readGate, 'isOwnerOrInspector block must be instrumented').toBeDefined();
        expect(accessGate, 'assertOwnerReadAccess block must be instrumented').toBeDefined();
        expect(`${readGate}\n${accessGate}`).not.toMatch(/ACCOMMODATION_UPDATE_ANY\b/);
        expect(`${readGate}\n${accessGate}`).toMatch(/ACCOMMODATION_VIEW_ALL\b/);
        expect(media).not.toMatch(/UPDATE_ANY\b/);
        expect(media).toMatch(/ACCOMMODATION_VIEW_ALL\b/);
    });
});
