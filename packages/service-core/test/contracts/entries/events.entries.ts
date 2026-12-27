/**
 * CRUD contract entries: events domain (HOS-2861).
 */

import type {
    EventLocationModel,
    EventMediaModel,
    EventModel,
    EventOrganizerModel
} from '@repo/db';
import { DestinationTypeEnum, PermissionEnum, VisibilityEnum } from '@repo/schemas';
import { vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import { EventLocationService } from '../../../src/services/eventLocation/eventLocation.service';
import { EventOrganizerService } from '../../../src/services/eventOrganizer/eventOrganizer.service';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent, createMockEventCreateInput } from '../../factories/eventFactory';
import {
    createMockEventLocation,
    createMockEventLocationCreateInput
} from '../../factories/eventLocationFactory';
import {
    createMockEventOrganizer,
    createMockEventOrganizerCreateInput
} from '../../factories/eventOrganizerFactory';
import { createLoggerMock, makeEventMediaModelStub } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';

const makeActor: CrudContractInput['makeActor'] = ({ permissions }) =>
    createActor({ permissions: [...permissions] });

/** Contract entries for the events domain services. */
export const EVENTS_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'EventOrganizerService',
        makeService: ({ model }) =>
            new EventOrganizerService(
                { logger: createLoggerMock() },
                asModel<EventOrganizerModel>(model)
            ),
        makeValidInput: () => createMockEventOrganizerCreateInput(),
        makeEntity: () => createMockEventOrganizer(),
        makeActor,
        permissions: {
            create: [PermissionEnum.EVENT_ORGANIZER_MANAGE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.EVENT_ORGANIZER_MANAGE],
            // HOS-3810: restore has its own EVENT_ORGANIZER_RESTORE permission.
            restore: [PermissionEnum.EVENT_ORGANIZER_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'EventLocationService',
        makeService: ({ model }) => {
            const service = new EventLocationService(
                { logger: createLoggerMock() },
                asModel<EventLocationModel>(model)
            );
            // SPEC-095: create asserts the destination is a CITY through a private model.
            Reflect.set(service, '_destinationModel', {
                findById: vi.fn().mockResolvedValue({ destinationType: DestinationTypeEnum.CITY })
            });
            return service;
        },
        makeValidInput: () => createMockEventLocationCreateInput(),
        makeEntity: () => createMockEventLocation(),
        makeActor,
        permissions: {
            create: [PermissionEnum.EVENT_LOCATION_UPDATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.EVENT_LOCATION_UPDATE],
            // HOS-3818: restore has its own EVENT_LOCATION_RESTORE permission.
            restore: [PermissionEnum.EVENT_LOCATION_RESTORE]
        },
        getByIdRelations: { destination: true },
        listRelations: { destination: true }
    },
    {
        name: 'EventService',
        makeService: ({ model }) =>
            new EventService({
                logger: createLoggerMock(),
                model: asModel<EventModel>(model),
                eventMediaModel: asModel<EventMediaModel>(makeEventMediaModelStub())
            }),
        makeValidInput: () => createMockEventCreateInput(),
        makeEntity: () => createMockEvent({ visibility: VisibilityEnum.PUBLIC }),
        makeActor,
        permissions: {
            create: [PermissionEnum.EVENT_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.EVENT_DELETE],
            restore: [PermissionEnum.EVENT_RESTORE]
        },
        getByIdRelations: { author: true, organizer: true, location: { destination: true } },
        listRelations: { author: true, organizer: true, location: { destination: true } }
    }
];
