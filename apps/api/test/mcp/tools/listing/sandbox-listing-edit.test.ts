/**
 * HOS-2184 — a sandbox (demo) account edits only DRAFT listings through MCP.
 *
 * `update_listing_basic` and `update_listing_amenities` both pass through
 * `authorizeOwnerEdit`, which, after ownership is proven, reads the listing's
 * CURRENT `publication_status` and refuses a sandbox actor unless it is DRAFT.
 * A listing published (or able to come back online) before the account was
 * flagged must not serve a reviewer's edit. Asserted for every vertical and
 * every non-draft state, with the write service never reached; a DRAFT and a
 * regular account are the positive controls.
 *
 * Harness: `update-listing-amenities.harness.ts` (listing access runs for real
 * over mocked ports; services spied). The status read goes through the global
 * `@repo/db` mock, pointed at the row the test wants.
 */

import { getDb } from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOOL_SANDBOX_ACCOUNT_MESSAGE } from '../../../../src/mcp/tools/tool-errors';
import { validateApiEnv } from '../../../../src/utils/env';
import {
    actorFor,
    context,
    givenCapability,
    givenCatalog,
    givenFacts,
    givenRelations,
    givenRow,
    KITCHEN_1,
    LISTING_ID,
    mocks,
    OWNER_ID,
    run as runAmenities,
    VERTICALS,
    writeSpy
} from './update-listing-amenities.harness';

vi.mock('../../../../src/utils/listing-access/ports', async () => {
    const { mocks } = await import('./update-listing-amenities.harness');
    return {
        getListingAccessPorts: () => ({
            loadFacts: mocks.loadFacts,
            billing: { coverage: mocks.coverage },
            effectiveSet: mocks.effectiveSet,
            preTrialDraftLimits: mocks.preTrialDraftLimits
        })
    };
});

vi.mock('../../../../src/middlewares/cache', async (importOriginal) => {
    const { mocks } = await import('./update-listing-amenities.harness');
    const actual = await importOriginal<typeof import('../../../../src/middlewares/cache')>();
    return { ...actual, invalidateCacheByPathPrefix: mocks.invalidateCache };
});

vi.mock('../../../../src/lib/mcp/record-tool-call', async () => {
    const { mocks } = await import('./update-listing-amenities.harness');
    return { recordMcpToolCall: mocks.record };
});

vi.mock('../../../../src/utils/accommodation-catalog-relations', async () => {
    const { mocks } = await import('./update-listing-amenities.harness');
    return {
        fetchProtectedAmenities: mocks.accAmenities,
        fetchProtectedFeatures: mocks.accFeatures
    };
});

vi.mock('../../../../src/utils/listing-catalog-relations', async (importOriginal) => {
    const { mocks } = await import('./update-listing-amenities.harness');
    return {
        ...(await importOriginal<
            typeof import('../../../../src/utils/listing-catalog-relations')
        >()),
        fetchVenueAmenities: mocks.venueAmenities,
        fetchVenueFeatures: mocks.venueFeatures,
        fetchExperienceAmenities: mocks.expAmenities,
        fetchExperienceFeatures: mocks.expFeatures
    };
});

const sandboxActor = (): Actor =>
    ({ ...actorFor(OWNER_ID), isSandboxAccount: true }) as unknown as Actor;

/** Points the status read (`getDb().select().from().where().limit()`) at a row. */
function givenStatus(status: PublicationStatusEnum | null): void {
    const limit = vi.fn().mockResolvedValue(status === null ? [] : [{ status }]);
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    vi.mocked(getDb).mockReturnValue({ select } as unknown as ReturnType<typeof getDb>);
}

const runBasic = async (input: Record<string, unknown>, actor: Actor) => {
    const { updateListingBasicTool } = await import(
        '../../../../src/mcp/tools/listing/update-listing-basic'
    );
    const { runTool } = await import('../../../../src/mcp/tools/run-tool');
    return runTool({ definition: updateListingBasicTool, actor, input, context });
};

const basicInput = (vertical: string) =>
    vertical === VerticalEnum.ACCOMMODATION
        ? { vertical, id: LISTING_ID, summary: 'Cabañas frente al río, con parrilla.' }
        : { vertical, id: LISTING_ID, description: 'Parrilla de barrio con patio y mesas.' };

const amenitiesInput = (vertical: string) => ({
    vertical,
    id: LISTING_ID,
    kind: 'amenity',
    category: 'KITCHEN',
    add: [KITCHEN_1]
});

const NON_DRAFT = Object.values(PublicationStatusEnum).filter(
    (status) => status !== PublicationStatusEnum.DRAFT
);

const TOOLS = [
    ['update_listing_basic', runBasic, basicInput],
    ['update_listing_amenities', runAmenities, amenitiesInput]
] as const;

describe('sandbox account: draft-only listing edits (HOS-2184)', () => {
    beforeAll(() => {
        validateApiEnv();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.coverage.mockResolvedValue({ covered: true, sources: [{ type: 'BASE' }] });
        mocks.preTrialDraftLimits.mockResolvedValue(new Map());
        mocks.expAmenities.mockResolvedValue([]);
        mocks.expFeatures.mockResolvedValue([]);
    });

    afterEach(() => {
        vi.mocked(getDb).mockReset();
        vi.restoreAllMocks();
    });

    it('covers every non-draft publication status', () => {
        // Assert (not vacuous)
        expect(NON_DRAFT.length).toBeGreaterThanOrEqual(3);
        expect(NON_DRAFT).toContain(PublicationStatusEnum.PUBLISHED);
    });

    describe.each(VERTICALS)('%s', (vertical) => {
        beforeEach(() => {
            givenFacts(vertical);
            givenCapability(vertical, true);
            givenRow(vertical);
            givenCatalog();
            givenRelations({ vertical, before: { amenities: [], features: [] } });
        });

        describe.each(TOOLS)('%s', (_name, run, inputFor) => {
            it.each(
                NON_DRAFT
            )('refuses a sandbox edit of a %s listing before any write', async (status) => {
                // Arrange
                givenStatus(status);
                const write = writeSpy(vertical);

                // Act
                const outcome = await run(inputFor(vertical), sandboxActor());

                // Assert
                expect(outcome.ok).toBe(false);
                if (outcome.ok) return;
                expect(outcome.failure.code).toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
                expect(outcome.failure.message).toBe(TOOL_SANDBOX_ACCOUNT_MESSAGE);
                expect(write).not.toHaveBeenCalled();
            });

            it('refuses when the status cannot be read (no row): fail closed', async () => {
                // Arrange
                givenStatus(null);
                const write = writeSpy(vertical);

                // Act
                const outcome = await run(inputFor(vertical), sandboxActor());

                // Assert
                expect(outcome.ok).toBe(false);
                expect(write).not.toHaveBeenCalled();
            });

            it('lets a sandbox account edit its DRAFT listing', async () => {
                // Arrange
                givenStatus(PublicationStatusEnum.DRAFT);
                const write = writeSpy(vertical);

                // Act
                await run(inputFor(vertical), sandboxActor());

                // Assert
                expect(write).toHaveBeenCalledTimes(1);
            });

            it('never applies to a regular account (no status read, write runs)', async () => {
                // Arrange
                givenStatus(PublicationStatusEnum.PUBLISHED);
                const write = writeSpy(vertical);

                // Act
                await run(inputFor(vertical), actorFor(OWNER_ID));

                // Assert
                expect(write).toHaveBeenCalledTimes(1);
            });
        });
    });
});
