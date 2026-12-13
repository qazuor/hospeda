/**
 * CRUD contract entries: social publishing catalog services (HOS-2861).
 */

import type {
    SocialAudienceModel,
    SocialCampaignModel,
    SocialContentBatchModel,
    SocialHashtagModel,
    SocialHashtagSetModel,
    SocialPlatformFormatModel,
    SocialPostFooterModel,
    SocialSettingModel
} from '@repo/db';
import {
    PermissionEnum,
    SocialMediaTypeEnum,
    SocialPlatformEnum,
    SocialPublishFormatEnum
} from '@repo/schemas';
import { SocialAudienceService } from '../../../src/services/social/social-audience.service';
import { SocialCampaignService } from '../../../src/services/social/social-campaign.service';
import { SocialContentBatchService } from '../../../src/services/social/social-content-batch.service';
import { SocialHashtagService } from '../../../src/services/social/social-hashtag.service';
import { SocialHashtagSetService } from '../../../src/services/social/social-hashtag-set.service';
import { SocialPlatformFormatService } from '../../../src/services/social/social-platform-format.service';
import { SocialPostFooterService } from '../../../src/services/social/social-post-footer.service';
import { SocialSettingService } from '../../../src/services/social/social-setting.service';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput, type CrudContractPermissions } from '../crud-contract';
import { asEntity, makePlainActor } from './shared';

const logger = () => ({ logger: createLoggerMock() });

const MOCK_UUID = '00000000-0000-4000-8000-000000000123';
const AUDIT = {
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdById: MOCK_UUID,
    updatedById: MOCK_UUID,
    deletedAt: null,
    deletedById: null
};

/** Every write and read of these catalogs is gated by one MANAGE permission. */
const managedBy = (permission: PermissionEnum): CrudContractPermissions => ({
    create: [permission],
    view: [permission],
    list: [permission],
    softDelete: [permission],
    restore: [permission]
});

const ALWAYS_REFUSED =
    'is disabled by design: the hook always answers FORBIDDEN; covered by the entity test file.';

/** Contract entries for the social services. */
export const SOCIAL_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'SocialAudienceService',
        makeService: ({ model }) =>
            new SocialAudienceService(logger(), asModel<SocialAudienceModel>(model)),
        makeValidInput: () => ({ name: 'Turistas', slug: 'turistas', active: true }),
        makeEntity: () =>
            asEntity({ id: MOCK_UUID, name: 'Turistas', slug: 'turistas', active: true, ...AUDIT }),
        makeActor: makePlainActor,
        permissions: managedBy(PermissionEnum.SOCIAL_AUDIENCE_MANAGE),
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'SocialCampaignService',
        makeService: ({ model }) =>
            new SocialCampaignService(logger(), asModel<SocialCampaignModel>(model)),
        makeValidInput: () => ({ name: 'My Campaign', slug: 'my-campaign', active: true }),
        makeEntity: () =>
            asEntity({
                id: MOCK_UUID,
                name: 'My Campaign',
                slug: 'my-campaign',
                active: true,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: managedBy(PermissionEnum.SOCIAL_CAMPAIGN_MANAGE),
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'SocialContentBatchService',
        makeService: ({ model }) =>
            new SocialContentBatchService(logger(), asModel<SocialContentBatchModel>(model)),
        makeValidInput: () => ({ name: 'Launch 2026', slug: 'launch-2026', active: true }),
        makeEntity: () =>
            asEntity({
                id: MOCK_UUID,
                name: 'Launch 2026',
                slug: 'launch-2026',
                active: true,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: managedBy(PermissionEnum.SOCIAL_BATCH_MANAGE),
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'SocialHashtagService',
        makeService: ({ model }) =>
            new SocialHashtagService(logger(), asModel<SocialHashtagModel>(model)),
        makeValidInput: () => ({
            hashtag: 'Playa',
            normalizedHashtag: '#playa',
            category: 'nature',
            priority: 0,
            active: true
        }),
        makeEntity: () =>
            asEntity({
                id: MOCK_UUID,
                hashtag: '#playa',
                normalizedHashtag: '#playa',
                category: 'nature',
                priority: 0,
                active: true,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: {
            ...managedBy(PermissionEnum.SOCIAL_HASHTAG_MANAGE),
            view: [PermissionEnum.SOCIAL_HASHTAG_VIEW],
            list: [PermissionEnum.SOCIAL_HASHTAG_VIEW]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'SocialHashtagSetService',
        makeService: ({ model }) =>
            new SocialHashtagSetService(logger(), asModel<SocialHashtagSetModel>(model)),
        makeValidInput: () => ({
            name: 'Playas Set',
            slug: 'playas-set',
            hashtagsText: '#playa #verano',
            priority: 0,
            active: true
        }),
        makeEntity: () =>
            asEntity({
                id: MOCK_UUID,
                name: 'Playas Set',
                slug: 'playas-set',
                hashtagsText: '#playa #verano',
                priority: 0,
                active: true,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: managedBy(PermissionEnum.SOCIAL_HASHTAG_SET_MANAGE),
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'SocialPostFooterService',
        makeService: ({ model }) =>
            new SocialPostFooterService(logger(), asModel<SocialPostFooterModel>(model)),
        makeValidInput: () => ({
            name: 'Default Footer',
            slug: 'default-footer',
            content: 'Reserva en hospeda.com.ar',
            active: true,
            isDefault: true,
            priority: 0
        }),
        makeEntity: () =>
            asEntity({
                id: MOCK_UUID,
                name: 'Default Footer',
                slug: 'default-footer',
                content: 'Reserva en hospeda.com.ar',
                active: true,
                isDefault: true,
                priority: 0,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: managedBy(PermissionEnum.SOCIAL_FOOTER_MANAGE),
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'SocialPlatformFormatService',
        makeService: ({ model }) =>
            new SocialPlatformFormatService(
                logger(),
                asModel<SocialPlatformFormatModel>(model),
                asModel(createModelMock())
            ),
        makeValidInput: () => ({
            platform: SocialPlatformEnum.INSTAGRAM,
            publishFormat: SocialPublishFormatEnum.FEED_POST,
            mediaType: SocialMediaTypeEnum.IMAGE,
            enabled: true,
            mvpEnabled: false
        }),
        makeEntity: () =>
            asEntity({
                id: MOCK_UUID,
                platform: SocialPlatformEnum.INSTAGRAM,
                publishFormat: SocialPublishFormatEnum.FEED_POST,
                mediaType: SocialMediaTypeEnum.IMAGE,
                enabled: true,
                mvpEnabled: false,
                requiresPublicUrl: false,
                requiresMedia: true,
                makeChannelKey: 'instagram-feed',
                notes: null,
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.SOCIAL_PLATFORM_FORMAT_VIEW],
            list: [PermissionEnum.SOCIAL_PLATFORM_FORMAT_VIEW],
            softDelete: null,
            restore: [PermissionEnum.SOCIAL_PLATFORM_MANAGE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: { softDelete: `SocialPlatformFormatService.softDelete ${ALWAYS_REFUSED}` }
    },
    {
        name: 'SocialSettingService',
        makeService: ({ model }) =>
            new SocialSettingService(logger(), asModel<SocialSettingModel>(model)),
        makeValidInput: () => ({ key: 'new_key', value: 'value', type: 'string', active: true }),
        makeEntity: () =>
            asEntity({
                id: MOCK_UUID,
                key: 'make_webhook_url',
                value: 'https://hook.make.com/path',
                type: 'string',
                active: true,
                description: 'Make.com webhook URL',
                ...AUDIT
            }),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.SOCIAL_SETTINGS_MANAGE],
            list: [PermissionEnum.SOCIAL_SETTINGS_MANAGE],
            softDelete: null,
            restore: [PermissionEnum.SOCIAL_SETTINGS_MANAGE]
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: { softDelete: `SocialSettingService.softDelete ${ALWAYS_REFUSED}` }
    }
];
