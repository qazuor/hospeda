/**
 * CRUD contract entries: partners, QR codes, exchange rates, content moderation
 * and price alerts (HOS-2861).
 */

import type {
    AccommodationModel,
    ContentModerationTermModel,
    ContentModerationThresholdModel,
    ExchangeRateModel,
    PartnerMentionModel,
    PartnerModel,
    PartnerTypeModel,
    QrCodeModel,
    QrCodeTagModel,
    TouristPriceAlertModel
} from '@repo/db';
import {
    ExchangeRateSourceEnum,
    ExchangeRateTypeEnum,
    LifecycleStatusEnum,
    ModerationCategoryEnum,
    PartnerMentionChannelEnum,
    PartnerTypeEnum,
    PermissionEnum,
    PriceCurrencyEnum,
    QrCodeSourceEnum
} from '@repo/schemas';
import { vi } from 'vitest';
import { AlertSubscriptionService } from '../../../src/services/alert/alert-subscription.service';
import { ContentModerationTermService } from '../../../src/services/contentModeration/term.service';
import { ContentModerationThresholdService } from '../../../src/services/contentModeration/threshold.service';
import { ExchangeRateService } from '../../../src/services/exchange-rate/exchange-rate.service';
import { PartnerService } from '../../../src/services/partner/partner.service';
import { PartnerMentionService } from '../../../src/services/partner/partner-mention.service';
import { PartnerTypeService } from '../../../src/services/partner-type/partner-type.service';
import { QrCodeService } from '../../../src/services/qr-code/qr-code.service';
import { QrCodeTagService } from '../../../src/services/qr-code/qr-code-tag.service';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';
import { asEntity, makePlainActor, toCreateInput } from './shared';

const logger = () => ({ logger: createLoggerMock() });

const AUDIT = {
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdById: null,
    updatedById: null,
    deletedAt: null,
    deletedById: null
};

const TRANSACTIONAL_WRITE =
    'overridden to run inside runInServiceTransaction, which needs a DB; covered by the entity test file.';

const partnerRow = () => ({
    id: getMockId('attraction', 'contract-partner'),
    slug: 'acme-turismo',
    name: 'Acme Turismo',
    type: PartnerTypeEnum.BUSINESS,
    description: 'Texto vivo.',
    websiteUrl: 'https://acme.example.com',
    lifecycleState: LifecycleStatusEnum.DRAFT,
    ...AUDIT
});

const mentionRow = () => ({
    id: getMockId('user', 'contract-mention'),
    partnerId: getMockId('attraction', 'contract-partner'),
    channel: PartnerMentionChannelEnum.INSTAGRAM,
    batchId: null,
    mentionedAt: new Date('2026-08-01T12:00:00.000Z'),
    url: 'https://ig.test/1',
    internalNote: null,
    ...AUDIT
});

const partnerTypeRow = () => ({
    id: getMockId('attraction', 'contract-partner-type'),
    slug: 'media',
    nameI18n: { es: 'Medio', en: 'Media outlet', pt: 'Meio de comunicacao' },
    translationMeta: null,
    displayWeight: 40,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    ...AUDIT
});

const qrCodeRow = () => ({
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'k7Qm2XbT',
    targetUrl: 'https://hospeda.com.ar/alojamientos/foo',
    label: 'Cartelera plaza Ramirez',
    description: null,
    source: QrCodeSourceEnum.MANUAL,
    entityType: null,
    entityId: null,
    isActive: true,
    ...AUDIT
});

const qrTagRow = () => ({
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Verano 2026',
    slug: 'verano-2026',
    color: null,
    ...AUDIT
});

const exchangeRateRow = () => ({
    id: '550e8400-e29b-41d4-a716-446655440000',
    fromCurrency: PriceCurrencyEnum.USD,
    toCurrency: PriceCurrencyEnum.ARS,
    rate: 1500,
    inverseRate: 0.0006666667,
    rateType: ExchangeRateTypeEnum.OFICIAL,
    source: ExchangeRateSourceEnum.DOLARAPI,
    isManualOverride: false,
    fetchedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
    ...AUDIT
});

const ALERT_OWNER_ID = getMockId('user', 'contract-alert-owner');
const alertRow = () => ({
    id: getMockId('accommodation', 'contract-alert'),
    userId: ALERT_OWNER_ID,
    accommodationId: getMockId('accommodation', 'contract-alert-target'),
    basePriceSnapshot: 2_000_000,
    targetPercentDrop: 10,
    isActive: true,
    ...AUDIT
});

/** Contract entries for the platform services. */
export const PLATFORM_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'PartnerService',
        makeService: ({ model }) =>
            new PartnerService({
                logger: createLoggerMock(),
                model: asModel<PartnerModel>(model),
                partnerTypeModel: asModel<PartnerTypeModel>({
                    findByIdForShare: vi.fn().mockResolvedValue(null),
                    findRefsByIds: vi.fn().mockResolvedValue(new Map())
                })
            }),
        makeValidInput: () => toCreateInput(partnerRow()),
        makeEntity: () => asEntity(partnerRow()),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.PARTNER_VIEW_ALL],
            list: [PermissionEnum.PARTNER_VIEW_ALL],
            softDelete: [PermissionEnum.PARTNER_MANAGE],
            restore: [PermissionEnum.PARTNER_MANAGE]
        },
        getByIdRelations: {},
        listRelations: {},
        notApplicable: { create: `PartnerService.create is ${TRANSACTIONAL_WRITE}` }
    },
    {
        name: 'PartnerMentionService',
        makeService: ({ model }) =>
            new PartnerMentionService({
                logger: createLoggerMock(),
                model: asModel<PartnerMentionModel>(model),
                partnerModel: asModel<PartnerModel>(createModelMock())
            }),
        makeValidInput: () => toCreateInput(mentionRow()),
        makeEntity: () => asEntity(mentionRow()),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.PARTNER_MANAGE],
            list: [PermissionEnum.PARTNER_MANAGE],
            softDelete: [PermissionEnum.PARTNER_MANAGE],
            restore: [PermissionEnum.PARTNER_MANAGE]
        },
        getByIdRelations: {},
        listRelations: {},
        notApplicable: {
            create: 'PartnerMentionService.create always refuses: mentions are created in batches (createBatch); covered by test/services/partner/partner-mention.create-batch.test.ts.'
        }
    },
    {
        name: 'PartnerTypeService',
        makeService: ({ model }) =>
            new PartnerTypeService(logger(), asModel<PartnerTypeModel>(model)),
        makeValidInput: () => toCreateInput(partnerTypeRow()),
        makeEntity: () => asEntity(partnerTypeRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.PARTNER_TYPE_CREATE],
            view: [PermissionEnum.PARTNER_TYPE_VIEW],
            list: [PermissionEnum.PARTNER_TYPE_VIEW],
            softDelete: null,
            restore: null
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            softDelete: `PartnerTypeService.softDelete is ${TRANSACTIONAL_WRITE}`,
            restore: `PartnerTypeService.restore is ${TRANSACTIONAL_WRITE}`
        }
    },
    {
        name: 'QrCodeService',
        makeService: ({ model }) => new QrCodeService(logger(), asModel<QrCodeModel>(model)),
        makeValidInput: () => ({
            targetUrl: 'https://hospeda.com.ar/alojamientos/foo',
            label: 'Cartelera plaza Ramirez',
            source: QrCodeSourceEnum.MANUAL
        }),
        makeEntity: () => asEntity(qrCodeRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.QR_CODE_CREATE],
            view: [PermissionEnum.QR_CODE_VIEW],
            list: [PermissionEnum.QR_CODE_VIEW],
            softDelete: [PermissionEnum.QR_CODE_DELETE],
            restore: [PermissionEnum.QR_CODE_DELETE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'QrCodeTagService',
        makeService: ({ model }) =>
            new QrCodeTagService(
                logger(),
                asModel<QrCodeTagModel>(model),
                asModel<QrCodeModel>(createModelMock())
            ),
        makeValidInput: () => ({ name: 'Verano 2026' }),
        makeEntity: () => asEntity(qrTagRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.QR_CODE_CREATE],
            view: [PermissionEnum.QR_CODE_VIEW],
            list: [PermissionEnum.QR_CODE_VIEW],
            softDelete: [PermissionEnum.QR_CODE_DELETE],
            restore: [PermissionEnum.QR_CODE_DELETE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'ExchangeRateService',
        makeService: ({ model }) =>
            new ExchangeRateService(logger(), asModel<ExchangeRateModel>(model)),
        makeValidInput: () => toCreateInput(exchangeRateRow()),
        makeEntity: () => asEntity(exchangeRateRow()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.EXCHANGE_RATE_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.EXCHANGE_RATE_DELETE],
            restore: [PermissionEnum.EXCHANGE_RATE_UPDATE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'ContentModerationTermService',
        makeService: ({ model }) => {
            model.findEnabledTerms = vi.fn().mockResolvedValue([]);
            return new ContentModerationTermService(
                logger(),
                asModel<ContentModerationTermModel>(model)
            );
        },
        makeValidInput: () => ({
            term: 'contract-term',
            kind: 'word',
            category: ModerationCategoryEnum.SPAM,
            severity: 1,
            enabled: true
        }),
        makeEntity: () =>
            asEntity({
                id: '33333333-3333-4333-8333-333333333333',
                term: 'contract-term',
                kind: 'word',
                category: ModerationCategoryEnum.SPAM,
                severity: 1,
                enabled: true,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.MODERATION_TERM_CREATE],
            view: [PermissionEnum.MODERATION_TERM_VIEW],
            list: [PermissionEnum.MODERATION_TERM_VIEW],
            softDelete: [PermissionEnum.MODERATION_TERM_DELETE],
            restore: [PermissionEnum.MODERATION_TERM_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'ContentModerationThresholdService',
        makeService: ({ model }) =>
            new ContentModerationThresholdService(
                logger(),
                asModel<ContentModerationThresholdModel>(model)
            ),
        // Creation is disabled: the create schema is a strict empty object and
        // `_canCreate` always answers NOT_IMPLEMENTED, so there is no permission to deny.
        makeValidInput: () => ({}),
        makeInvalidInput: () => ({ context: 'default' }),
        makeEntity: () =>
            asEntity({
                id: '11111111-1111-1111-1111-111111111111',
                context: 'default',
                pending: 0.5,
                reject: 0.85,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.MODERATION_THRESHOLD_VIEW],
            list: [PermissionEnum.MODERATION_THRESHOLD_VIEW],
            softDelete: null,
            restore: [PermissionEnum.MODERATION_THRESHOLD_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            softDelete:
                'Threshold soft delete is disabled: _canSoftDelete always answers NOT_IMPLEMENTED; covered by test/services/contentModeration/threshold.service.permissions.test.ts.'
        }
    },
    {
        name: 'AlertSubscriptionService',
        makeService: ({ model }) =>
            new AlertSubscriptionService({
                logger: createLoggerMock(),
                model: asModel<TouristPriceAlertModel>(model),
                accommodationModel: asModel<AccommodationModel>({ findById: vi.fn() })
            }),
        makeValidInput: () => ({
            accommodationId: getMockId('accommodation', 'contract-alert-target'),
            targetPercentDrop: 10
        }),
        makeEntity: () => asEntity(alertRow()),
        makeActor: ({ permissions }) => ({
            ...makePlainActor({ permissions }),
            id: ALERT_OWNER_ID
        }),
        permissions: {
            create: null,
            view: [],
            list: null,
            softDelete: [PermissionEnum.ACCOMMODATION_VIEW_ALL],
            restore: null
        },
        getByIdRelations: { accommodation: true, experience: true },
        listRelations: { accommodation: true, experience: true },
        listWhere: ({ actor }) => ({ userId: actor.id }),
        notApplicable: {
            restore:
                'Price alerts do not support restore: _canRestore always refuses; covered by test/services/alert/alert-subscription.service.test.ts.',
            'softDelete.ownerDenied':
                'The owner may delete their own alert without a permission (checkCanAccessAlert).'
        }
    }
];
