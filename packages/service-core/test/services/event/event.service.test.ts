import { RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import type { Actor, ServiceConfig } from '../../../src/types';
import { makeEventMediaModelStub } from '../../utils/modelMockFactory';

// Mock EventModel
class MockEventModel {
    findAllWithRelations = vi.fn();
    findAll = vi.fn();
    // BaseModel always exposes getTable(); default to an empty table (no deletedAt
    // column) so list() does not inject the SPEC-230 soft-delete predicate here.
    getTable = vi.fn().mockReturnValue({});
    findById = vi.fn();
    findOne = vi.fn();
    count = vi.fn();
    create = vi.fn();
    update = vi.fn();
    delete = vi.fn();
    softDelete = vi.fn();
    restore = vi.fn();
    hardDelete = vi.fn();
}

describe('EventService - Relations Support', () => {
    let service: EventService;
    let mockContext: ServiceConfig;
    let mockModel: MockEventModel;
    let mockActor: Actor;

    const mockPaginatedResult = {
        data: [
            { id: 1, name: 'Evento Test 1', organizerId: 1, locationId: 1 },
            { id: 2, name: 'Evento Test 2', organizerId: 2, locationId: 2 }
        ],
        pagination: {
            page: 1,
            pageSize: 10,
            total: 2,
            totalPages: 1
        }
    };

    beforeEach(() => {
        // Create mocks
        mockContext = {} as ServiceConfig;

        mockActor = {
            id: 'test-user',
            type: 'user',
            roles: [RoleEnum.USER],
            permissions: []
        } as Actor;

        mockModel = new MockEventModel();
        service = new EventService({
            ...mockContext,
            model: mockModel as any,
            eventMediaModel: makeEventMediaModelStub() as never
        });
    });

    describe('getDefaultListRelations method', () => {
        it('should return configured default relations for events', () => {
            // Execute
            const relations = (service as any).getDefaultListRelations();

            // Verify
            expect(relations).toEqual({
                author: true,
                organizer: true,
                location: { destination: true }
            });
        });
    });

    describe('list method with default relations', () => {
        it('projects the location destination into cityDestination (owner list cards)', async () => {
            const destination = {
                id: '11111111-1111-4111-8111-111111111111',
                slug: 'colon',
                name: 'Colón',
                path: '/ar/er/colon',
                summary: 'Ciudad a orillas del río Uruguay.',
                destinationType: 'CITY',
                level: 4,
                pathIds: ''
            };
            mockModel.findAllWithRelations.mockResolvedValue({
                items: [{ ...mockPaginatedResult.data[0], location: { destination } }],
                total: 1
            });

            const result = await service.list(mockActor, {});

            expect(result.data?.items[0]).toHaveProperty('location.cityDestination.name', 'Colón');
        });

        it('should use event-specific default relations when listing', async () => {
            // Setup
            mockModel.findAllWithRelations.mockResolvedValue(mockPaginatedResult);

            // Execute
            const result = await service.list(mockActor, {});

            // Verify
            expect(result.data).toBeDefined();
            expect(mockModel.findAllWithRelations).toHaveBeenCalledWith(
                { author: true, organizer: true, location: { destination: true } },
                {},
                { page: undefined, pageSize: undefined },
                undefined,
                undefined
            );
            expect(mockModel.findAll).not.toHaveBeenCalled();
        });

        it('should override default relations when custom relations provided', async () => {
            // Setup
            const customRelations = {
                category: true,
                participants: true
            };
            mockModel.findAllWithRelations.mockResolvedValue(mockPaginatedResult);

            // Execute
            const result = await service.list(mockActor, { relations: customRelations });

            // Verify
            expect(result.data).toBeDefined();
            expect(mockModel.findAllWithRelations).toHaveBeenCalledWith(
                customRelations,
                {},
                { page: undefined, pageSize: undefined },
                undefined,
                undefined
            );
        });
    });
});
