/**
 * @file event.contact-info.test.ts
 * @description `contactInfo` travels through `EventService` both ways
 * (HOS-3877, AC-F1-2.2).
 *
 * The domain schema has always carried `contactInfo` (from `BaseContactFields`),
 * but the Drizzle table declared the property as `contact`, so the model
 * dropped the key on write and returned no contact on read: an event contact
 * edit answered 200 while saving nothing. With the property renamed (DATABASE
 * column still `contact`) and the column opted into merge semantics, a
 * phone-only patch must reach the model carrying `contactInfo`, and a read of
 * an event with stored phone AND email must return both keys.
 *
 * The SQL-level merge guarantee itself lives in
 * `packages/db/test/models/event.model.contact-info-merge.test.ts`; here the
 * contract is the service boundary: what `EventService.update` hands to the
 * model, and what `EventService.getById` returns untouched.
 *
 * @module services/event/event.contact-info
 */

import { EventModel } from '@repo/db';
import { PermissionEnum, VisibilityEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import { createActor } from '../../factories/actorFactory';
import {
    createEventUpdateInput,
    createMockEvent,
    getMockEventId
} from '../../factories/eventFactory';
import { expectSuccess } from '../../helpers/assertions';
import { stubSlugHistory } from '../../helpers/slug-history-doubles';
import {
    createLoggerMock,
    createTypedModelMock,
    makeEventMediaModelStub
} from '../../utils/modelMockFactory';

const PHONE_ONLY_PATCH = { mobilePhone: '+54 11 1234-5678' } as const;
const STORED_CONTACT = {
    mobilePhone: PHONE_ONLY_PATCH.mobilePhone,
    personalEmail: 'fiesta@hospeda.test'
} as const;

describe('EventService — contactInfo reaches the model and returns in the read (HOS-3877)', () => {
    let service: EventService;
    let modelMock: EventModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const actorWithPerm = createActor({ permissions: [PermissionEnum.EVENT_UPDATE] });
    const eventId = getMockEventId('event-1');
    const existingEvent = createMockEvent({
        id: eventId,
        visibility: VisibilityEnum.PUBLIC,
        contactInfo: STORED_CONTACT
    });

    /** The data object handed to `model.update` — the effect at the source. */
    const persistedPayload = (): Record<string, unknown> =>
        ((modelMock.update as Mock).mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;

    beforeEach(() => {
        modelMock = createTypedModelMock(EventModel, [
            'findById',
            'update',
            'findOneWithRelations'
        ]);
        loggerMock = createLoggerMock();
        service = new EventService({
            model: modelMock,
            logger: loggerMock,
            eventMediaModel: makeEventMediaModelStub() as never
        });
        // HOS-3080: a slug-changing update records the retired slug; no DB here.
        stubSlugHistory({ service });
        vi.spyOn(EventModel.prototype, 'findOne').mockResolvedValue(null);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('hands a phone-only contact patch to the model under the `contactInfo` key', async () => {
        (modelMock.findById as Mock).mockResolvedValue(existingEvent);
        (modelMock.update as Mock).mockResolvedValue({ ...existingEvent });

        const result = await service.update(
            actorWithPerm,
            eventId,
            createEventUpdateInput({ contactInfo: PHONE_ONLY_PATCH })
        );

        expectSuccess(result);
        const payload = persistedPayload();
        expect(payload.contactInfo).toStrictEqual(PHONE_ONLY_PATCH);
    });

    it('keeps the email out of a phone-only patch — the model merge preserves it', async () => {
        (modelMock.findById as Mock).mockResolvedValue(existingEvent);
        (modelMock.update as Mock).mockResolvedValue({ ...existingEvent });

        await service.update(
            actorWithPerm,
            eventId,
            createEventUpdateInput({ contactInfo: PHONE_ONLY_PATCH })
        );

        const contact = persistedPayload().contactInfo as Record<string, unknown>;
        expect(contact).not.toHaveProperty('personalEmail');
    });

    it('returns phone AND email in the read of an event that stores both', async () => {
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(existingEvent);

        const result = await service.getById(actorWithPerm, eventId);

        expectSuccess(result);
        expect(result.data?.contactInfo).toStrictEqual(STORED_CONTACT);
    });
});
