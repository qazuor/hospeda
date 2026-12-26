/**
 * modelMockFactory.ts
 *
 * Provides unified helpers for creating model and logger mocks for service-core tests.
 * All mocks are strongly typed, extensible, and DRY.
 */

import { BaseModelImpl as BaseModel } from '@repo/db';
import { type Mock, vi } from 'vitest';
import type { ServiceLogger } from '../../src/utils/service-logger';

/**
 * Standard CRUD methods for a typical repository/model.
 */
export type StandardModelMock = {
    findById: Mock;
    findOne: Mock;
    create: Mock;
    update: Mock;
    softDelete: Mock;
    restore: Mock;
    hardDelete: Mock;
    count: Mock;
    findAll: Mock;
    findAllRows: Mock;
    findAllWithRelations: Mock;
    findWithRelations: Mock;
    findOneWithRelations: Mock;
    getTableName: Mock;
    table: string;
    entityName: string;
    getClient: () => unknown;
    raw: unknown;
    [key: string]: Mock | string | unknown | (() => unknown);
};

/**
 * Creates a model mock object with standard CRUD methods and any additional methods.
 *
 * @param methods - Additional method names to include as mocks (optional).
 * @returns {StandardModelMock} A model mock object with all standard and custom methods mocked.
 *
 * @example
 * const model = createModelMock(['customMethod']);
 * model.customMethod.mockResolvedValue(...);
 */
export function createModelMock(methods: string[] = []): StandardModelMock {
    const base: StandardModelMock = {
        findById: vi.fn(),
        findOne: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        softDelete: vi.fn(),
        restore: vi.fn(),
        hardDelete: vi.fn(),
        count: vi.fn(),
        findAll: vi.fn(),
        findAllRows: vi.fn(),
        findAllWithRelations: vi.fn(),
        findWithRelations: vi.fn(),
        findOneWithRelations: vi.fn(),
        getTableName: vi.fn().mockReturnValue('mock_table'),
        // Mirror the real BaseModel surface: getTable() always exists. Default to an
        // empty table (no `deletedAt` column) so the SPEC-230 soft-delete predicate is
        // not injected unless a test explicitly provides a table with that column.
        getTable: vi.fn().mockReturnValue({}),
        table: 'mock_table',
        entityName: 'mock_entity',
        getClient: () => ({}),
        raw: {}
    };
    for (const m of methods) {
        if (!(m in base)) base[m] = vi.fn();
    }
    return base;
}

/**
 * Creates a mock logger with all standard log methods mocked.
 * @returns {ServiceLogger} A fully mocked logger.
 */
export function createLoggerMock(): ServiceLogger {
    return {
        log: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
        registerCategory: vi.fn(),
        configure: vi.fn(),
        resetConfig: vi.fn(),
        createLogger: vi.fn(),
        registerLogMethod: vi.fn(),
        permission: vi.fn()
    } as unknown as ServiceLogger;
}

/**
 * Creates a strongly-typed mock instance of a model class, with all methods replaced by vi.fn().
 *
 * @template M - The model class to mock (e.g., DestinationModel, AccommodationModel)
 * @param ModelClass - The model class constructor
 * @param methods - Additional method names to mock (optional)
 * @returns {M} An instance of the model class with all methods mocked
 *
 * @example
 * const mock = createTypedModelMock(DestinationModel, ['findWithRelations']);
 * // To access Vitest methods like .mockResolvedValue():
 * const asMock = <T>(fn: T) => fn as unknown as import('vitest').Mock;
 * asMock(mock.findById).mockResolvedValue(...);
 */
export function createTypedModelMock<M extends new (...args: unknown[]) => unknown>(
    ModelClass: M,
    methods: string[] = []
): InstanceType<M> {
    const instance = new ModelClass({}) as unknown as Record<string, unknown>;

    // Mock all prototype methods
    let proto = ModelClass.prototype;
    while (proto && proto !== Object.prototype) {
        for (const key of Object.getOwnPropertyNames(proto)) {
            if (key === 'constructor') continue;
            const desc = Object.getOwnPropertyDescriptor(proto, key);
            if (desc && typeof desc.value === 'function') {
                instance[key] = vi.fn();
            }
        }
        proto = Object.getPrototypeOf(proto);
    }

    // Mock all own methods (instance properties)
    for (const key of Object.keys(instance)) {
        if (typeof instance[key] === 'function') {
            instance[key] = vi.fn();
        }
    }

    // Mock additional methods if needed
    for (const m of methods) {
        if (!(m in instance)) instance[m] = vi.fn();
    }
    return instance as unknown as InstanceType<M>;
}

/**
 * Mock class that extends BaseModel<T> and mocks all required methods/properties for strict type compatibility.
 */
export class MockBaseModel<T extends Record<string, unknown>> extends BaseModel<T> {
    protected table = {} as any;
    public entityName = 'mock_entity';

    protected getTableName(): string {
        return 'mockTable';
    }

    findById = vi.fn();
    findOne = vi.fn();
    create = vi.fn();
    update = vi.fn();
    updateById = vi.fn();
    softDelete = vi.fn();
    restore = vi.fn();
    hardDelete = vi.fn();
    count = vi.fn();
    findAll = vi.fn();
    findAllWithRelations = vi.fn();
    findWithRelations = vi.fn();
    findOneWithRelations = vi.fn();
    raw = vi.fn();
    getTable = vi.fn();
    protected override getClient = vi.fn();
}

/**
 * Creates a strict BaseModel mock instance for use in tests.
 * @returns {MockBaseModel<T>} A mock model instance compatible with BaseModel<T>.
 */
export function createBaseModelMock<T extends Record<string, unknown>>(): BaseModel<T> {
    return new MockBaseModel<T>();
}

/**
 * Creates a minimal no-op stub for AccommodationMediaModel.
 *
 * SPEC-204 T-013: read paths (_afterGetByField, _afterList, _afterSearch, getSummary)
 * now call `this._accommodationMediaModel.findByAccommodations(...)`. Unit tests that
 * do not have a real DB must inject this stub as the 10th AccommodationService
 * constructor arg so the read hooks do not throw.
 *
 * An empty Map return from `findByAccommodations` means "no rows found" — the
 * composition helper PRESERVES the entity's original `media` value in that case,
 * so all existing `media` assertions in tests continue to pass without changes.
 *
 * @returns A stub object that satisfies the AccommodationMediaModel surface used by tests.
 */
export function makeMediaModelStub() {
    return {
        hardDelete: vi.fn().mockResolvedValue(undefined),
        create: vi.fn().mockResolvedValue(undefined),
        findById: vi.fn(),
        findOne: vi.fn(),
        update: vi.fn(),
        softDelete: vi.fn(),
        restore: vi.fn(),
        count: vi.fn(),
        findAll: vi.fn(),
        findByAccommodation: vi.fn(),
        findFeatured: vi.fn(),
        findByAccommodations: vi.fn(async () => new Map())
    };
}

/**
 * Creates a minimal no-op stub for `PostMediaModel`.
 *
 * HOS-390: every post read path (the three lifecycle hooks plus the six public
 * card feeds) calls `findByPosts`. Unit tests that mock the entity model have no
 * database, so they must inject this stub as the 5th `PostService` constructor
 * arg or the read paths throw "Database not initialized".
 *
 * NOTE — differs from {@link makeMediaModelStub} in one respect worth knowing:
 * an empty Map means "no rows", and unlike the accommodation composer the post
 * one does NOT then fall back to the entity's own `media` (that fallback would
 * resurrect deleted photos from the un-dropped `posts.media` blob — see
 * `post.media-read.ts`). A test that asserts on a post's composed `media` must
 * therefore return rows from this stub rather than rely on the blob surviving.
 *
 * @returns A stub satisfying the `PostMediaModel` surface used by the read paths.
 */
export function makePostMediaModelStub() {
    return {
        findById: vi.fn(),
        findAll: vi.fn(async () => ({ items: [], total: 0 })),
        create: vi.fn(),
        update: vi.fn(),
        softDelete: vi.fn(),
        findByPost: vi.fn(async () => ({ items: [], total: 0 })),
        findFeatured: vi.fn(async () => null),
        findByPosts: vi.fn(async () => new Map())
    };
}

/**
 * Creates a minimal no-op stub for `EventMediaModel`.
 *
 * Twin of {@link makePostMediaModelStub}; injected through the `eventMediaModel`
 * key of the `EventService` constructor's context object. The same
 * no-blob-fallback caveat applies — see `event.media-read.ts`.
 *
 * @returns A stub satisfying the `EventMediaModel` surface used by the read paths.
 */
export function makeEventMediaModelStub() {
    return {
        findById: vi.fn(),
        findAll: vi.fn(async () => ({ items: [], total: 0 })),
        create: vi.fn(),
        update: vi.fn(),
        softDelete: vi.fn(),
        findByEvent: vi.fn(async () => ({ items: [], total: 0 })),
        findFeatured: vi.fn(async () => null),
        findByEvents: vi.fn(async () => new Map())
    };
}
