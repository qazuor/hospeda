/**
 * CRUD contract entries: host trades, their usages, reviews, replies and the
 * category catalog (HOS-2861).
 */

import type {
    HostTradeBenefitUsageModel,
    HostTradeCategoryGroupModel,
    HostTradeCategoryModel,
    HostTradeModel,
    HostTradeReviewModel,
    HostTradeReviewReplyModel
} from '@repo/db';
import {
    HostTradeUsageChannelEnum,
    HostTradeUsageDeclaredByEnum,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum
} from '@repo/schemas';
import { vi } from 'vitest';
import { HostTradeCategoryService } from '../../../src/services/host-trade-category/host-trade-category.service';
import { HostTradeCategoryGroupService } from '../../../src/services/host-trade-category/host-trade-category-group.service';
import { HostTradeService } from '../../../src/services/hostTrade/host-trade.service';
import { HostTradeReviewService } from '../../../src/services/hostTrade/host-trade-review.service';
import { HostTradeReviewReplyService } from '../../../src/services/hostTrade/host-trade-review-reply.service';
import { HostTradeUsageService } from '../../../src/services/hostTrade/host-trade-usage.service';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';
import { asEntity, makePlainActor, toCreateInput } from './shared';

const logger = () => ({ logger: createLoggerMock() });

const HT_ID = getMockId('attraction', 'contract-ht');
const HOST_ID = getMockId('user', 'contract-host');
const GROUP_ID = getMockId('hostTradeCategoryGroup', 'contract-group');
const AUDIT = {
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdById: getMockId('user'),
    updatedById: getMockId('user'),
    deletedAt: null,
    deletedById: null
};

const hostTradeRow = () => ({
    id: HT_ID,
    slug: 'plomero-centro',
    name: 'Plomero Centro',
    category: 'PLOMERIA',
    contact: '+54 3442 123456',
    benefit: '10% descuento presentando Hospeda',
    destinationId: getMockId('destination', 'contract'),
    is24h: false,
    scheduleText: null,
    isActive: true,
    ...AUDIT
});

const usageRow = () => ({
    id: getMockId('feature', 'contract-usage'),
    hostTradeId: HT_ID,
    hostUserId: HOST_ID,
    declaredBy: HostTradeUsageDeclaredByEnum.HOST,
    declaredById: HOST_ID,
    creationChannel: HostTradeUsageChannelEnum.QR,
    status: 'PENDING',
    servicedAt: new Date('2026-08-01'),
    expiresAt: new Date('2026-09-01'),
    ...AUDIT
});

const reviewRow = () => ({
    id: getMockId('feature', 'contract-ht-review'),
    hostTradeId: HT_ID,
    hostUserId: HOST_ID,
    overallRating: 4,
    respectedBenefit: true,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    moderationState: ModerationStatusEnum.APPROVED,
    ...AUDIT
});

const replyRow = () => ({
    id: getMockId('feature', 'contract-ht-reply'),
    reviewId: getMockId('feature', 'contract-ht-review'),
    authorUserId: HOST_ID,
    content: 'Gracias por la resena.',
    moderationState: ModerationStatusEnum.APPROVED,
    reviewEditedAfterReply: false,
    ...AUDIT
});

const groupRow = () => ({
    id: GROUP_ID,
    slug: 'instalaciones',
    nameI18n: { es: 'Instalaciones', en: 'Installations', pt: 'Instalacoes' },
    displayWeight: 50,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    ...AUDIT
});

const categoryRow = () => ({
    id: getMockId('hostTradeCategory', 'contract-category'),
    slug: 'plomeria',
    groupId: GROUP_ID,
    nameI18n: { es: 'Plomeria', en: 'Plumbing', pt: 'Encanamento' },
    keywordsI18n: {},
    displayWeight: 50,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    ...AUDIT
});

const RECOUNT_AFTER_HOOK =
    'its after-hook recounts the host trade aggregates through recalculateHostTradeAggregates (a DB query); covered by the "aggregate recalculation" suites of the entity tests.';

const TRANSACTIONAL_WRITE =
    'overridden to run inside runInServiceTransaction, which needs a DB; covered by the entity test file.';

/** Contract entries for the host trade services. */
export const HOST_TRADE_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'HostTradeService',
        makeService: ({ model }) => {
            model.hydrateCategories = vi.fn().mockResolvedValue(new Map());
            return new HostTradeService(
                logger(),
                asModel<HostTradeModel>(model),
                asModel(createModelMock())
            );
        },
        makeValidInput: () => toCreateInput(hostTradeRow()),
        makeEntity: () => asEntity(hostTradeRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.HOST_TRADE_CREATE],
            view: [PermissionEnum.HOST_TRADE_VIEW],
            list: [PermissionEnum.HOST_TRADE_VIEW],
            softDelete: [PermissionEnum.HOST_TRADE_DELETE],
            restore: [PermissionEnum.HOST_TRADE_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: { create: `HostTradeService.create is ${TRANSACTIONAL_WRITE}` }
    },
    {
        name: 'HostTradeUsageService',
        makeService: ({ model }) =>
            new HostTradeUsageService(
                logger(),
                asModel<HostTradeBenefitUsageModel>(model),
                asModel<HostTradeModel>(createModelMock(['findByIds']))
            ),
        makeValidInput: () => ({
            hostTradeId: HT_ID,
            hostUserId: HOST_ID,
            declaredBy: HostTradeUsageDeclaredByEnum.HOST,
            declaredById: HOST_ID,
            creationChannel: HostTradeUsageChannelEnum.QR,
            servicedAt: '2026-08-01'
        }),
        makeEntity: () => asEntity(usageRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.HOST_TRADE_USAGE_MANAGE],
            view: [PermissionEnum.HOST_TRADE_USAGE_VIEW_ALL],
            list: [PermissionEnum.HOST_TRADE_USAGE_VIEW_ALL],
            softDelete: [PermissionEnum.HOST_TRADE_USAGE_MANAGE],
            restore: [PermissionEnum.HOST_TRADE_USAGE_MANAGE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            'softDelete.success': `HostTradeUsageService.softDelete: ${RECOUNT_AFTER_HOOK}`,
            'restore.success': `HostTradeUsageService.restore: ${RECOUNT_AFTER_HOOK}`
        }
    },
    {
        name: 'HostTradeReviewService',
        makeService: ({ model }) =>
            new HostTradeReviewService(
                logger(),
                asModel<HostTradeReviewModel>(model),
                asModel<HostTradeModel>(createModelMock()),
                asModel<HostTradeBenefitUsageModel>(createModelMock())
            ),
        makeValidInput: () => ({
            hostTradeId: HT_ID,
            hostUserId: HOST_ID,
            overallRating: 4,
            respectedBenefit: true,
            lifecycleState: LifecycleStatusEnum.ACTIVE
        }),
        makeEntity: () => asEntity(reviewRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.HOST_TRADE_REVIEW_CREATE],
            view: [PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL],
            list: [PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL],
            softDelete: [PermissionEnum.HOST_TRADE_REVIEW_MODERATE],
            restore: [PermissionEnum.HOST_TRADE_REVIEW_MODERATE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            'softDelete.success': `HostTradeReviewService.softDelete: ${RECOUNT_AFTER_HOOK}`,
            'restore.success': `HostTradeReviewService.restore: ${RECOUNT_AFTER_HOOK}`
        }
    },
    {
        name: 'HostTradeReviewReplyService',
        makeService: ({ model }) =>
            new HostTradeReviewReplyService(
                logger(),
                asModel<HostTradeReviewReplyModel>(model),
                asModel<HostTradeReviewModel>(createModelMock()),
                asModel<HostTradeModel>(createModelMock())
            ),
        makeValidInput: () => ({
            reviewId: getMockId('feature', 'contract-ht-review'),
            authorUserId: HOST_ID,
            content: 'Gracias por la resena.'
        }),
        makeEntity: () => asEntity(replyRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.HOST_TRADE_REVIEW_MODERATE],
            view: [PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL],
            list: [PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL],
            softDelete: [PermissionEnum.HOST_TRADE_REVIEW_MODERATE],
            restore: [PermissionEnum.HOST_TRADE_REVIEW_MODERATE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'HostTradeCategoryGroupService',
        makeService: ({ model }) =>
            new HostTradeCategoryGroupService(
                logger(),
                asModel<HostTradeCategoryGroupModel>(model)
            ),
        makeValidInput: () => toCreateInput(groupRow()),
        makeEntity: () => asEntity(groupRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.HOST_TRADE_CATEGORY_CREATE],
            view: [PermissionEnum.HOST_TRADE_CATEGORY_VIEW],
            list: [PermissionEnum.HOST_TRADE_CATEGORY_VIEW],
            softDelete: null,
            restore: [PermissionEnum.HOST_TRADE_CATEGORY_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            softDelete: `HostTradeCategoryGroupService.softDelete is ${TRANSACTIONAL_WRITE}`
        }
    },
    {
        name: 'HostTradeCategoryService',
        makeService: ({ model }) =>
            new HostTradeCategoryService(
                logger(),
                asModel<HostTradeCategoryModel>(model),
                asModel<HostTradeCategoryGroupModel>(createModelMock())
            ),
        makeValidInput: () => toCreateInput(categoryRow()),
        makeEntity: () => asEntity(categoryRow()),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.HOST_TRADE_CATEGORY_VIEW],
            list: [PermissionEnum.HOST_TRADE_CATEGORY_VIEW],
            softDelete: null,
            restore: null
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            create: `HostTradeCategoryService.create is ${TRANSACTIONAL_WRITE}`,
            softDelete: `HostTradeCategoryService.softDelete is ${TRANSACTIONAL_WRITE}`,
            restore: `HostTradeCategoryService.restore is ${TRANSACTIONAL_WRITE}`
        }
    }
];
