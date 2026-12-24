/**
 * Unit tests for the HOS-3216 tracking mode setting (`analytics.trackingMode`).
 *
 * @module test/services/platformSettings/platform-settings.tracking-mode.service.test
 */

import { PlatformSettingsModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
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

const KEY = 'analytics.trackingMode' as const;
const SUPER_ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const WRITTEN_AT = new Date('2026-12-24T15:00:00Z');

const modeRow = (value: unknown) => ({
    key: KEY,
    value,
    updatedAt: WRITTEN_AT,
    updatedBy: SUPER_ADMIN_ID
});

describe('PlatformSettingsService — analytics.trackingMode (HOS-3216)', () => {
    let service: PlatformSettingsService;
    let modelMock: PlatformSettingsModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;

    beforeEach(() => {
        modelMock = createTypedModelMock(PlatformSettingsModel, ['findByKey', 'upsertByKey']);
        loggerMock = createLoggerMock();
        service = new PlatformSettingsService({ logger: loggerMock }, modelMock);
    });

    describe('admin read and write gate', () => {
        const manager = (): Actor =>
            createActor({ permissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE] });

        it('reads the setting with ANALYTICS_TRACKING_MODE_MANAGE', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(modeRow({ mode: 'all' }));
            const result = await service.get({ actor: manager(), key: KEY });
            expectSuccess(result);
            expect(result.data).toEqual(modeRow({ mode: 'all' }));
        });

        it('writes the complete value with ANALYTICS_TRACKING_MODE_MANAGE', async () => {
            asMock(modelMock.upsertByKey).mockResolvedValue(modeRow({ mode: 'all' }));
            const result = await service.upsert({
                actor: manager(),
                key: KEY,
                value: { mode: 'all' }
            });
            expectSuccess(result);
            expect(modelMock.upsertByKey).toHaveBeenCalledWith(
                KEY,
                { mode: 'all' },
                expect.any(String),
                undefined
            );
        });

        it('AC-4: the session recording permission neither reads nor writes the key', async () => {
            const actor = createActor({
                permissions: [PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE]
            });
            const read = await service.get({ actor, key: KEY });
            const write = await service.upsert({ actor, key: KEY, value: { mode: 'all' } });
            expectForbiddenError(read);
            expectForbiddenError(write);
            expect(modelMock.upsertByKey).not.toHaveBeenCalled();
        });

        it('rejects a value outside consent|all', async () => {
            const result = await service.upsert({
                actor: manager(),
                key: KEY,
                value: { mode: 'everyone' }
            });
            expectValidationError(result);
            expect(modelMock.upsertByKey).not.toHaveBeenCalled();
        });
    });

    describe('getTrackingMode', () => {
        it('answers consent when the row was never written', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(null);
            await expect(service.getTrackingMode()).resolves.toBe('consent');
        });

        it('answers the stored mode', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(modeRow({ mode: 'all' }));
            await expect(service.getTrackingMode()).resolves.toBe('all');
        });

        it('AC-2: answers consent and warns when the stored value is invalid', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(modeRow({ mode: 'ALL' }));
            await expect(service.getTrackingMode()).resolves.toBe('consent');
            expect(loggerMock.warn).toHaveBeenCalledTimes(1);
        });

        it('AC-3: propagates a DB read error instead of guessing', async () => {
            asMock(modelMock.findByKey).mockRejectedValue(new Error('connection refused'));
            await expect(service.getTrackingMode()).rejects.toThrow('connection refused');
        });
    });

    describe('getTrackingModeState', () => {
        it('answers consent and a null since when the row was never written', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(null);
            await expect(service.getTrackingModeState()).resolves.toEqual({
                mode: 'consent',
                since: null
            });
        });

        it('answers the stored mode and the row updated_at as an instant', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(modeRow({ mode: 'all' }));
            const state = await service.getTrackingModeState();
            expect(state.mode).toBe('all');
            expect(state.since).toBeInstanceOf(Date);
            expect(state.since?.toISOString()).toBe('2026-12-24T15:00:00.000Z');
        });

        it('keeps since but falls back to consent when the stored value is invalid', async () => {
            asMock(modelMock.findByKey).mockResolvedValue(modeRow({ nope: true }));
            await expect(service.getTrackingModeState()).resolves.toEqual({
                mode: 'consent',
                since: WRITTEN_AT
            });
            expect(loggerMock.warn).toHaveBeenCalledTimes(1);
        });

        it('propagates a DB read error', async () => {
            asMock(modelMock.findByKey).mockRejectedValue(new Error('boom'));
            await expect(service.getTrackingModeState()).rejects.toThrow('boom');
        });
    });
});
