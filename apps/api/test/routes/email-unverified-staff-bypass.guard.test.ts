import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PermissionEnum } from '@repo/schemas';
import { ADMINISTRATIVE_ACTION_PERMISSIONS } from '@repo/verticals';
import { describe, expect, it } from 'vitest';
import { UNVERIFIED_STAFF_BYPASS_PERMISSIONS } from '../../src/middlewares/step2-staff-bypass';

const ROOT = join(import.meta.dirname, '../../src/routes');
const OWN_PERMISSIONS = [PermissionEnum.BILLING_VIEW_OWN];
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
const closedListRows = rows.filter(({ text }) =>
    /^\s*emailUnverifiedOperation:\s*'[A-Z_]+'[,]?\s*$/m.test(text)
);

describe('TEST:1692:7 the staff bypass set covers every permission read on a closed-list route', () => {
    it('includes every route permission read outside the own-read exception', () => {
        const allowed = new Set([...UNVERIFIED_STAFF_BYPASS_PERMISSIONS, ...OWN_PERMISSIONS]);
        for (const { file, text } of closedListRows) {
            for (const [, permission] of text.matchAll(/PermissionEnum\.([A-Z_]+)/g)) {
                expect(
                    allowed.has(PermissionEnum[permission as keyof typeof PermissionEnum]),
                    `${file}: ${permission}`
                ).toBe(true);
            }
        }
    });

    // HOS-2495 added three READ_OWN photo-allowance reads (39 -> 42). They read no
    // PermissionEnum value (listingAccess decides), so the six permissions hold.
    // HOS-2566 added one file, `billing-subscription/receipts.ts` (43): its two own-receipt
    // reads declare READ_OWN and gate on BILLING_VIEW_OWN, already in the six.
    // HOS-2616 added one more, `billing-subscription/read-remembered-payer-email.ts` (44): it
    // declares READ_OWN and gates on BILLING_VIEW_OWN, also already in the six.
    // HOS-2674 added one more, `user/protected/ai-usage.ts` (45): it declares READ_OWN and reads
    // only the actor's own data, no PermissionEnum value, so the six permissions hold.
    // HOS-2756 added one more, `user/protected/pending-items.ts` (46): READ_OWN, own data only; its
    // conversation system actor lives in `utils/`, so no PermissionEnum value is read in the route.
    // HOS-2205 added one more, `ai/protected/editor-availability.ts` (47): READ_OWN, it reports only
    // whether editor AI is configured, reads no PermissionEnum value, so the six permissions hold.
    // HOS-2187 added one more, `listing-engagement/engagement-stats.ts` (48): the shared factory of
    // `GET /{id}/stats` for accommodations and experiences declares READ_OWN, owner-scoped through
    // listingAccess, and reads no PermissionEnum value, so the six permissions hold.
    // HOS-2033 added one more, `accommodation/protected/getVideoUpload.ts` (49): READ_OWN, listingAccess
    // decides and no PermissionEnum value is read. It lives apart from the POST/DELETE routes of
    // `videoUploads.ts` (which read ACCOMMODATION_UPDATE_*) because this guard scans whole files.
    // HOS-2707 added two more, `venue|experience/protected/reviewReply.ts` (51): the owner's received-reviews
    // GET declares READ_OWN, listingAccess decides and no PermissionEnum value is read.
    // HOS-3066 added two more, `venue|experience/protected/getVideoUpload.ts` (53): the same
    // READ_OWN owner read as the accommodation one, kept apart from their `videoUploads.ts`
    // (which read VENUE_EDIT_* / EXPERIENCE_EDIT_*) for the same reason.
    // HOS-2705 added one more, `experience/protected/listPromotions.ts` (54): the owner's
    // promotions read declares READ_OWN, `ExperiencePromotionService.list` checks the permission.
    // HOS-1040 added one more, `experience/protected/departures.ts` (55): only its GET owner list
    // declares READ_OWN (the POST/PATCH/DELETE declare none). Ownership is decided by the departure
    // service and no PermissionEnum value is read in the file, so the six permissions hold.
    // HOS-2265 added one more, `venue/protected/eventStats.ts` (56): the owner's per-event stats read
    // declares READ_OWN, listingAccess decides (ownership + `venue_event_stats`) and no PermissionEnum
    // value is read in the file, so the six permissions hold.
    // HOS-2274 added one more, `venue-guest-list/owner.ts` (57): its two owner GETs (the date table
    // and the CSV export) declare READ_OWN, listingAccess decides and no PermissionEnum value is
    // read in the file, so the six permissions hold. The tourist routes declare none (verified email).
    // HOS-2275 added two more (59), `venue/protected/getReservationSettings.ts` and `getReservations.ts`:
    // the owner reads declare READ_OWN, listingAccess decides and no PermissionEnum value is read.
    // HOS-2278 added one more (60), `venue/protected/getBirthdayBenefit.ts`: the owner read declares
    // READ_OWN, listingAccess decides and no PermissionEnum value is read.
    // HOS-354 added one more (61), `listing-preview/protected/preview-link.ts`: the owner's read of
    // the preview link declares READ_OWN, listingAccess decides and no PermissionEnum value is read.
    // It added one more (62), `account-access/protected/history.ts`: the GET of who entered the
    // actor's own account declares READ_OWN and no PermissionEnum value is read.
    // HOS-1040 added one more (63), `experience-guide/protected.ts`: the owner's read of their guide
    // team declares READ_OWN and no PermissionEnum value is read.
    // It added one more (64), `experience/protected/reservations.ts`: the owner's reservation list
    // declares READ_OWN, listingAccess decides and no PermissionEnum value is read.
    // The visual review added one more (65), `billing-subscription/plan-change-preview.ts`: the
    // owner's read of what a plan change does declares READ_OWN and no PermissionEnum value is read.
    // HOS-4469 added one more (66), `accommodation/protected/units/getUnits.ts`: the owner's read of the
    // units declares READ_OWN, listingAccess decides and no PermissionEnum value is read.
    // HOS-4473 added one more (67), `accommodation/protected/units/getCommonAreas.ts`: the same read, of the
    // common areas.
    // HOS-4054 added one more (68), `accommodation/protected/units/conversion.ts`: only its GET, the
    // owner's read of their conversion, declares READ_OWN and no PermissionEnum value is read.
    // HOS-4028 added one more (69), `accommodation/protected/units/unitGroupMedia.ts`: only its GET, the
    // owner's read of the photos of a group, declares READ_OWN and no PermissionEnum value is read.
    // HOS-4123 added one more (70), `accommodation/protected/units/unitStats.ts`: the owner's read of the
    // statistics by group declares READ_OWN, listingAccess decides and no PermissionEnum value is read.
    it('instruments the current 70 declarations and six route-read permissions', () => {
        const permissions = [
            ...new Set(
                closedListRows.flatMap(({ text }) =>
                    [...text.matchAll(/PermissionEnum\.([A-Z_]+)/g)].map(
                        ([, permission]) => permission
                    )
                )
            )
        ].sort();
        expect(closedListRows).toHaveLength(70);
        expect(closedListRows.map(({ file }) => file)).toEqual(
            expect.arrayContaining([
                'accommodation/protected/getPhotoAllowance.ts',
                'experience/protected/getPhotoAllowance.ts',
                'venue/protected/getPhotoAllowance.ts',
                'billing-subscription/receipts.ts'
            ])
        );
        expect(permissions).toEqual([
            'ACCOMMODATION_VIEW_ALL',
            'BILLING_VIEW_OWN',
            'EXPERIENCE_VIEW_ALL',
            'LISTING_FOREIGN_CONTENT_EDIT',
            'USER_READ_ALL',
            'VENUE_VIEW_ALL'
        ]);
    });

    it('includes administrative action 15 and 23 permissions', () => {
        for (const permission of [
            ...ADMINISTRATIVE_ACTION_PERMISSIONS.ACC_15.permissions,
            ...ADMINISTRATIVE_ACTION_PERMISSIONS.ACC_23.permissions
        ]) {
            expect(UNVERIFIED_STAFF_BYPASS_PERMISSIONS).toContain(permission);
        }
    });
});
