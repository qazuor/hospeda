/**
 * Unit tests for the HOS-2211 agreement settings (`billing.agreementDefaults`
 * and `billing.manualPaymentInstructions`).
 */

import { PlatformSettingsModel } from '@repo/db';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import { readAgreementDefaults } from '../../../src/services/platformSettings/agreement-settings.reader.js';
import { PlatformSettingsService } from '../../../src/services/platformSettings/platform-settings.service.js';
import type { Actor } from '../../../src/types/index.js';
import { createActor } from '../../factories/actorFactory.js';
import {
    expectForbiddenError,
    expectSuccess,
    expectValidationError
} from '../../helpers/assertions.js';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory.js';
import { asMock } from '../../utils/test-utils.js';

const DEFAULTS_KEY = 'billing.agreementDefaults' as const;
const INSTRUCTIONS_KEY = 'billing.manualPaymentInstructions' as const;
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

const stored = {
    defaultGraceDays: 3,
    maxChargeMinor: 5_000,
    linkExpiryDays: 7,
    applyingStaleHours: 12
};

const row = (key: string, value: unknown) => ({
    key,
    value,
    updatedAt: new Date('2026-12-24T15:00:00Z'),
    updatedBy: ACTOR_ID
});

const WRITES = [
    [DEFAULTS_KEY, stored],
    [INSTRUCTIONS_KEY, { text: 'CBU 123' }]
] as const;

describe('PlatformSettingsService — agreement settings (HOS-2211)', () => {
    let service: PlatformSettingsService;
    let modelMock: PlatformSettingsModel;

    beforeEach(() => {
        modelMock = createTypedModelMock(PlatformSettingsModel, ['findByKey', 'upsertByKey']);
        service = new PlatformSettingsService({ logger: createLoggerMock() }, modelMock);
    });

    const holder = (): Actor =>
        createActor({
            roles: [RoleEnum.USER],
            permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
        });

    const admin = (): Actor =>
        createActor({
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.BILLING_SETTINGS_VIEW,
                PermissionEnum.BILLING_SETTINGS_WRITE,
                PermissionEnum.SETTINGS_GENERAL_VIEW,
                PermissionEnum.SETTINGS_GENERAL_WRITE
            ]
        });

    it.each(WRITES)('AC-9.3: an ADMIN with billing settings gets 403 on %s', async (key, value) => {
        const read = await service.get({ actor: admin(), key });
        const write = await service.upsert({ actor: admin(), key, value });

        expectForbiddenError(read);
        expectForbiddenError(write);
        expect(modelMock.findByKey).not.toHaveBeenCalled();
        expect(modelMock.upsertByKey).not.toHaveBeenCalled();
    });

    it.each(
        WRITES
    )('AC-10.6: the single agreements permission reads and writes %s', async (key, value) => {
        asMock(modelMock.findByKey).mockResolvedValue(row(key, value));
        asMock(modelMock.upsertByKey).mockResolvedValue(row(key, value));

        const read = await service.get({ actor: holder(), key });
        const write = await service.upsert({ actor: holder(), key, value });

        expectSuccess(read);
        expectSuccess(write);
        expect(modelMock.upsertByKey).toHaveBeenCalledWith(key, value, holder().id, undefined);
    });

    it('AC-9.3: accepts an empty instruction text', async () => {
        asMock(modelMock.upsertByKey).mockResolvedValue(row(INSTRUCTIONS_KEY, { text: '' }));

        const result = await service.upsert({
            actor: holder(),
            key: INSTRUCTIONS_KEY,
            value: { text: '' }
        });

        expectSuccess(result);
        expect(modelMock.upsertByKey).toHaveBeenCalledWith(
            INSTRUCTIONS_KEY,
            { text: '' },
            expect.any(String),
            undefined
        );
    });

    it('AC-9.3: a 2001 character text is a VALIDATION_ERROR and writes nothing', async () => {
        const result = await service.upsert({
            actor: holder(),
            key: INSTRUCTIONS_KEY,
            value: { text: 'a'.repeat(2001) }
        });

        expectValidationError(result);
        expect(modelMock.upsertByKey).not.toHaveBeenCalled();
    });

    describe('readAgreementDefaults', () => {
        it('answers the defaults while the row is missing', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(undefined);

            await expect(readAgreementDefaults({ model: modelMock })).resolves.toEqual({
                defaultGraceDays: 10,
                maxChargeMinor: 200_000_000,
                linkExpiryDays: 14,
                applyingStaleHours: 24
            });
        });

        it('answers the stored values, reading in the caller transaction', async () => {
            const tx = {} as never;
            asMock(modelMock.findByKey).mockResolvedValue(row(DEFAULTS_KEY, stored));

            await expect(readAgreementDefaults({ tx, model: modelMock })).resolves.toEqual(stored);
            expect(modelMock.findByKey).toHaveBeenCalledWith(DEFAULTS_KEY, tx);
        });

        it('refuses to fall back to the ceiling on an invalid stored row', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(
                row(DEFAULTS_KEY, { ...stored, maxChargeMinor: 'all' })
            );

            await expect(readAgreementDefaults({ model: modelMock })).rejects.toMatchObject({
                code: ServiceErrorCode.INTERNAL_ERROR
            });
        });
    });
});
