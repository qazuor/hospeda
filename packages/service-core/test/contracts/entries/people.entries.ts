/**
 * CRUD contract entries: users, bookmarks and bookmark collections (HOS-2861).
 */

import {
    accountClosureModel,
    type UserBookmarkCollectionModel,
    type UserBookmarkModel,
    type UserModel
} from '@repo/db';
import { LifecycleStatusEnum, PermissionEnum } from '@repo/schemas';
import { vi } from 'vitest';
import { UserService } from '../../../src/services/user/user.service';
import { UserBookmarkService } from '../../../src/services/userBookmark/userBookmark.service';
import { UserBookmarkCollectionService } from '../../../src/services/userBookmarkCollection/userBookmarkCollection.service';
import {
    createMockUserBookmark,
    createMockUserBookmarkCreateInput
} from '../../factories/userBookmarkFactory';
import { createMockUser, createMockUserCreateInput } from '../../factories/userFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';
import { asEntity, makePlainActor } from './shared';

const logger = () => ({ logger: createLoggerMock() });

/**
 * Why the foreign-row success case does not apply: the owner needs no permission
 * (the entry grants `[]`), and a different user only gets through with the
 * `*_VIEW_ANY` permission, which the empty grant cannot express.
 */
const OWNER_SCOPED =
    'is owner-scoped: the owner needs no permission and another user needs *_VIEW_ANY';

/** Contract entries for the user-owned services. */
export const PEOPLE_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'UserService',
        makeService: ({ model }) => {
            // Restoring asks whether the account was closed (HOS-4501): here, never.
            vi.spyOn(accountClosureModel, 'isClosed').mockResolvedValue(false);
            return new UserService(logger(), asModel<UserModel>(model));
        },
        makeValidInput: () => createMockUserCreateInput(),
        makeEntity: () => createMockUser(),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.USER_CREATE],
            view: [PermissionEnum.USER_READ_ALL],
            list: [PermissionEnum.USER_READ_ALL],
            softDelete: [PermissionEnum.USER_DELETE],
            restore: [PermissionEnum.USER_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            list: 'UserService.list is overridden to read through findAllWithCounts; covered by test/services/user/list.test.ts.'
        }
    },
    {
        name: 'UserBookmarkService',
        makeService: ({ model }) =>
            new UserBookmarkService(logger(), asModel<UserBookmarkModel>(model)),
        makeValidInput: () => createMockUserBookmarkCreateInput(),
        // Bookmarks are owner-scoped: the row belongs to the acting user.
        makeEntity: ({ actor }) => asEntity(createMockUserBookmark({ userId: actor.id })),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.USER_BOOKMARK_CREATE],
            view: [],
            list: null,
            softDelete: [],
            restore: []
        },
        getByIdRelations: { user: true },
        listRelations: { user: true },
        notApplicable: {
            'softDelete.foreignGranted': `UserBookmarkService.softDelete ${OWNER_SCOPED} (canAccessBookmark); covered by test/services/userBookmark/userBookmark.permissions.test.ts.`,
            'restore.foreignGranted': `UserBookmarkService.restore ${OWNER_SCOPED} (canAccessBookmark); covered by test/services/userBookmark/userBookmark.permissions.test.ts.`
        }
    },
    {
        name: 'UserBookmarkCollectionService',
        makeService: ({ model }) =>
            new UserBookmarkCollectionService(
                logger(),
                asModel<UserBookmarkCollectionModel>(model)
            ),
        makeValidInput: () => ({
            userId: getMockId('user'),
            name: 'Favoritas'
        }),
        // Collections are owner-scoped: the row belongs to the acting user.
        makeEntity: ({ actor }) =>
            asEntity({
                id: getMockId('feature', 'contract-collection'),
                userId: actor.id,
                name: 'Favoritas',
                lifecycleState: LifecycleStatusEnum.ACTIVE,
                createdAt: new Date('2026-01-01T00:00:00.000Z'),
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
                deletedAt: null
            }),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.USER_BOOKMARK_COLLECTION_CREATE],
            view: [],
            list: null,
            softDelete: [],
            restore: []
        },
        getByIdRelations: { user: true },
        listRelations: { user: true },
        notApplicable: {
            'softDelete.foreignGranted': `UserBookmarkCollectionService.softDelete ${OWNER_SCOPED} (canAccessCollection); covered by test/services/userBookmarkCollection/userBookmarkCollection.permissions.test.ts.`,
            'restore.foreignGranted': `UserBookmarkCollectionService.restore ${OWNER_SCOPED} (canAccessCollection); covered by test/services/userBookmarkCollection/userBookmarkCollection.permissions.test.ts.`
        }
    }
];
