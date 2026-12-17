/**
 * HOS-3086 — edition succession at the route layer.
 *
 * - The public detail payload carries the resolved `successor` (what the web
 *   needs for its 301) and never the raw `succeededByEventId`, which could name
 *   an unpublished edition.
 * - The admin PATCH hands the link to the service and answers a refused link
 *   as 400 `VALIDATION_ERROR` with its typed `reason` intact.
 *
 * The service is the shared global mock (test/setup.ts); each test spies on the
 * method it drives. That global mock swaps `ServiceError` for a test double,
 * while the error handler checks `instanceof` against `@repo/service-core/types`;
 * the subpath is pointed at the same double so a thrown 400 is recognised.
 */

import { EventSuccessionErrorReason, ServiceErrorCode } from '@repo/schemas';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

vi.mock('@repo/service-core/types', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    const { ServiceError } = await import('../../helpers/mocks/service-error');
    return { ...actual, ServiceError };
});

const EVENT_ID = '00000000-0000-4000-8000-000000002027';
const SUCCESSOR_ID = '00000000-0000-4000-8000-000000002028';

const ADMIN_HEADERS = {
    'Content-Type': 'application/json',
    'user-agent': 'vitest',
    'x-mock-actor-id': '11111111-1111-4111-8111-111111111111',
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify([
        'access.panelAdmin',
        'event.update',
        'event.viewAll'
    ])
};

let app: AppOpenAPI;

beforeAll(() => {
    app = initApp();
});

afterEach(() => {
    vi.restoreAllMocks();
});

const publicEventRow = (extra: Record<string, unknown>) => ({
    id: EVENT_ID,
    slug: 'fiesta-2027',
    name: 'Fiesta 2027',
    category: 'FESTIVAL',
    summary: 'A mock event summary long enough to satisfy the public read schema.',
    isFeatured: false,
    visibility: 'PUBLIC',
    date: { start: '2027-02-01T00:00:00.000Z', precision: 'EXACT' },
    ...extra
});

describe('GET /api/v1/public/events/slug/{slug} — successor (HOS-3086)', () => {
    it('carries the resolved successor and hides the raw link', async () => {
        // Arrange
        const { EventService } = await import('@repo/service-core');
        vi.spyOn(EventService.prototype, 'getBySlug').mockResolvedValue({
            data: publicEventRow({
                succeededByEventId: SUCCESSOR_ID,
                successor: { id: SUCCESSOR_ID, slug: 'fiesta-2028' }
            })
        } as never);

        // Act
        const res = await app.request('/api/v1/public/events/slug/fiesta-2027', {
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });
        const body = (await res.json()) as { data: Record<string, unknown> };

        // Assert
        expect(res.status).toBe(200);
        expect(body.data.successor).toEqual({ id: SUCCESSOR_ID, slug: 'fiesta-2028' });
        expect(body.data).not.toHaveProperty('succeededByEventId');
    });

    it('omits successor when the service resolved none', async () => {
        // Arrange
        const { EventService } = await import('@repo/service-core');
        vi.spyOn(EventService.prototype, 'getBySlug').mockResolvedValue({
            data: publicEventRow({ succeededByEventId: SUCCESSOR_ID })
        } as never);

        // Act
        const res = await app.request('/api/v1/public/events/slug/fiesta-2027-unlinked', {
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });
        const body = (await res.json()) as { data: Record<string, unknown> };

        // Assert
        expect(res.status).toBe(200);
        expect(body.data.successor ?? null).toBeNull();
        expect(body.data).not.toHaveProperty('succeededByEventId');
    });
});

describe('PATCH /api/v1/admin/events/{id} — succession link (HOS-3086)', () => {
    const patch = (body: unknown) =>
        app.request(`/api/v1/admin/events/${EVENT_ID}`, {
            method: 'PATCH',
            headers: ADMIN_HEADERS,
            body: JSON.stringify(body)
        });

    it.each([
        EventSuccessionErrorReason.CYCLE,
        EventSuccessionErrorReason.SELF_LINK,
        EventSuccessionErrorReason.TARGET_NOT_FOUND,
        EventSuccessionErrorReason.TOO_DEEP
    ])('answers a refused link (%s) as a typed 400', async (reason) => {
        // Arrange
        const { EventService } = await import('@repo/service-core');
        const updateSpy = vi.spyOn(EventService.prototype, 'update').mockResolvedValue({
            error: { code: ServiceErrorCode.VALIDATION_ERROR, message: 'refused', reason }
        } as never);

        // Act
        const res = await patch({ succeededByEventId: SUCCESSOR_ID });
        const body = (await res.json()) as { error?: { code?: string; reason?: string } };

        // Assert
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(body.error?.code).toBe('VALIDATION_ERROR');
        expect(body.error?.reason).toBe(reason);
        expect(updateSpy.mock.calls[0]?.[2]).toMatchObject({ succeededByEventId: SUCCESSOR_ID });
    });

    it('passes an unlink (null) through to the service', async () => {
        // Arrange
        const { EventService } = await import('@repo/service-core');
        const updateSpy = vi.spyOn(EventService.prototype, 'update').mockResolvedValue({
            error: { code: ServiceErrorCode.VALIDATION_ERROR, message: 'stop here' }
        } as never);

        // Act
        await patch({ succeededByEventId: null });

        // Assert
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(updateSpy.mock.calls[0]?.[2]).toMatchObject({ succeededByEventId: null });
    });

    it('rejects a successor that is not a uuid before reaching the service', async () => {
        // Arrange
        const { EventService } = await import('@repo/service-core');
        const updateSpy = vi.spyOn(EventService.prototype, 'update');

        // Act
        const res = await patch({ succeededByEventId: 'fiesta-2028' });

        // Assert
        expect(res.status).toBe(400);
        expect(updateSpy).not.toHaveBeenCalled();
    });
});
