/**
 * @fileoverview Admin moderation queue for host replies (HOS-2675): route wiring.
 *
 * Two layers. A static guard over the route source pins the authorization
 * declaration and the literal `/replies` path (a permission that silently
 * changed would otherwise leave every runtime test green, because
 * `test/setup.ts` mocks `@repo/db` wholesale). Registration is pinned by
 * `test/route-manifest/route-manifest.test.ts` and the guest 401 by
 * `test/routes/tier-gates.table.test.ts` (HOS-2860).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const listRepliesSource = readFileSync(
    resolve(
        import.meta.dirname,
        '../../src/routes/accommodation/reviews/admin/listReviewReplies.ts'
    ),
    'utf8'
);

describe('admin reply moderation queue: authorization declaration', () => {
    it('declares ACCOMMODATION_REVIEW_MODERATE and the literal /replies path', () => {
        expect(listRepliesSource).toContain(
            'requiredPermissions: [PermissionEnum.ACCOMMODATION_REVIEW_MODERATE]'
        );
        expect(listRepliesSource).toContain("path: '/replies'");
    });

    it('reads the queue through the admin service, not the host write service', () => {
        expect(listRepliesSource).toContain('AccommodationReviewReplyAdminService');
        expect(listRepliesSource).not.toContain('AccommodationReviewReplyService,');
    });
});
