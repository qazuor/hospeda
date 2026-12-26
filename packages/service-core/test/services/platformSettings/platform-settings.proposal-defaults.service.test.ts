/**
 * HOS-3271: the `commercial.proposalDefaults` setting (AC-5.1, AC-5.2).
 */

import { PlatformSettingsModel } from '@repo/db';
import { COMMERCIAL_PROPOSAL_DEFAULTS, PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlatformSettingsService } from '../../../src/services/platformSettings/platform-settings.service.js';
import type { Actor } from '../../../src/types/index.js';
import { createActor } from '../../factories/actorFactory.js';
import { expectForbiddenError, expectSuccess } from '../../helpers/assertions.js';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory.js';
import { asMock } from '../../utils/test-utils.js';

const KEY = 'commercial.proposalDefaults' as const;

const EDITED = {
    validityDays: 30,
    conditions: { es: 'Condiciones nuevas', en: 'New conditions', pt: '' }
};

const row = (value: unknown) => ({
    key: KEY,
    value,
    updatedAt: new Date('2026-12-26T15:00:00Z'),
    updatedBy: '11111111-1111-4111-8111-111111111111'
});

describe('PlatformSettingsService: commercial.proposalDefaults (HOS-3271)', () => {
    let service: PlatformSettingsService;
    let modelMock: PlatformSettingsModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;

    const manager = (): Actor =>
        createActor({
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
        });

    beforeEach(() => {
        modelMock = createTypedModelMock(PlatformSettingsModel, ['findByKey', 'upsertByKey']);
        loggerMock = createLoggerMock();
        service = new PlatformSettingsService({ logger: loggerMock }, modelMock);
    });

    it('refuses to read or write without COMMERCIAL_PROPOSAL_MANAGE', async () => {
        const actor = createActor({
            permissions: [
                PermissionEnum.SETTINGS_GENERAL_VIEW,
                PermissionEnum.SETTINGS_GENERAL_WRITE,
                PermissionEnum.AI_SETTINGS_MANAGE
            ]
        });

        expectForbiddenError(await service.get({ actor, key: KEY }));
        expectForbiddenError(await service.upsert({ actor, key: KEY, value: EDITED }));
        expect(modelMock.findByKey).not.toHaveBeenCalled();
        expect(modelMock.upsertByKey).not.toHaveBeenCalled();
    });

    it('reads and writes with the permission, keeping each language', async () => {
        asMock(modelMock.findByKey).mockResolvedValue(row(EDITED));
        asMock(modelMock.upsertByKey).mockResolvedValue(row(EDITED));

        const read = await service.get({ actor: manager(), key: KEY });
        const write = await service.upsert({ actor: manager(), key: KEY, value: EDITED });

        expectSuccess(read);
        expectSuccess(write);
        expect(read.data?.value).toEqual(EDITED);
        expect(modelMock.upsertByKey).toHaveBeenCalledWith(
            KEY,
            EDITED,
            expect.any(String),
            undefined
        );
    });

    it('getProposalDefaults returns the stored value (AC-5.1)', async () => {
        asMock(modelMock.findByKey).mockResolvedValue(row(EDITED));

        await expect(service.getProposalDefaults()).resolves.toEqual(EDITED);
        expect(modelMock.findByKey).toHaveBeenCalledWith(KEY);
    });

    it('returns the built-in defaults when the row is missing', async () => {
        asMock(modelMock.findByKey).mockResolvedValue(undefined);

        const defaults = await service.getProposalDefaults();

        expect(defaults).toEqual(COMMERCIAL_PROPOSAL_DEFAULTS);
        expect(defaults.validityDays).toBe(15);
        expect(loggerMock.warn).not.toHaveBeenCalled();
    });

    it('returns the built-in defaults and warns when the stored value is invalid', async () => {
        asMock(modelMock.findByKey).mockResolvedValue(row({ ...EDITED, validityDays: 0 }));

        await expect(service.getProposalDefaults()).resolves.toEqual(COMMERCIAL_PROPOSAL_DEFAULTS);
        expect(loggerMock.warn).toHaveBeenCalledOnce();
    });
});
