/**
 * Regression test for HOS-2969 (read path): an authenticated actor asking for
 * the gallery of a experience listing they do not own must get the same answer as
 * for a listing that does not exist (NOT_FOUND), never FORBIDDEN, so the
 * response does not confirm the id exists (apps/api/docs/error-contract.md).
 * An actor with no edit permission at all still gets FORBIDDEN.
 *
 * The real ownership decision runs here: only the model is a double.
 *
 * @module test/services/experience/experience.media.read-foreign
 */
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { getExperienceMedia } from '../../../src/services/experience/experience.media';
import type { Actor } from '../../../src/types';

const LISTING_ID = '00000000-0000-4000-a000-000000000001';
const OWNER_ID = '00000000-0000-4000-a000-000000000003';
const OTHER_ID = '00000000-0000-4000-a000-000000000004';

const ownerActor: Actor = {
    id: OWNER_ID,
    roles: [RoleEnum.EXPERIENCE_OWNER],
    permissions: [PermissionEnum.EXPERIENCE_EDIT_OWN]
};
const foreignOwnerActor: Actor = { ...ownerActor, id: OTHER_ID };
const staffActor: Actor = {
    id: '00000000-0000-4000-a000-000000000005',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.EXPERIENCE_EDIT_ALL]
};
const touristActor: Actor = { id: OTHER_ID, roles: [RoleEnum.USER], permissions: [] };

type Model = Parameters<typeof getExperienceMedia>[0];
const modelWith = (entity: Record<string, unknown> | null): Model =>
    ({ findById: vi.fn().mockResolvedValue(entity) }) as unknown as Model;
const input = { experienceId: LISTING_ID } as Parameters<typeof getExperienceMedia>[2];

describe('getExperienceMedia: foreign listing is indistinguishable from a missing one (HOS-2969)', () => {
    it('answers NOT_FOUND to an owner of another listing, same as a missing listing', async () => {
        const foreign = await getExperienceMedia(
            modelWith({ id: LISTING_ID, ownerId: OWNER_ID }),
            foreignOwnerActor,
            input
        );
        const missing = await getExperienceMedia(modelWith(null), foreignOwnerActor, input);

        expect(foreign.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(foreign.error).toEqual(missing.error);
    });

    it('still answers FORBIDDEN to an actor with no edit permission at all', async () => {
        const result = await getExperienceMedia(
            modelWith({ id: LISTING_ID, ownerId: OWNER_ID }),
            touristActor,
            input
        );
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    it('does not deny the real owner nor staff with EDIT_ALL', async () => {
        for (const actor of [ownerActor, staffActor]) {
            const result = await getExperienceMedia(
                modelWith({ id: LISTING_ID, ownerId: OWNER_ID }),
                actor,
                input
            );
            expect(result.error?.code).not.toBe(ServiceErrorCode.NOT_FOUND);
            expect(result.error?.code).not.toBe(ServiceErrorCode.FORBIDDEN);
        }
    });
});
