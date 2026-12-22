import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RedundantAddonsPorts } from '../../../src/services/billing-addon/redundant-addons.service';

const { enqueue, selectOwner, readLocale } = vi.hoisted(() => ({
    enqueue: vi.fn(),
    selectOwner: vi.fn(),
    readLocale: vi.fn()
}));

vi.mock('@repo/db', () => ({
    buildEmailDedupKey: ({
        recipient,
        template,
        occurrence
    }: {
        recipient: string;
        template: string;
        occurrence: string;
    }) => `${recipient}|${template}|${occurrence}`,
    buildEventOccurrence: ({ eventId }: { eventId: string }) => `event:${eventId}`,
    emailOutboxModel: { enqueue },
    eq: vi.fn(),
    getDb: () => ({
        select: () => ({ from: () => ({ where: () => ({ limit: selectOwner }) }) })
    }),
    partnerApplicationModel: { readAccountLocaleByEmail: readLocale },
    users: { email: {}, id: {} }
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }
}));
vi.mock('../../../src/services/billing-addon/redundant-addons.ports', () => ({
    redundantAddonsPorts: {}
}));

const { enqueueRedundantAddonsNotice } = await import(
    '../../../src/services/billing-addon/redundant-addons-notice'
);

const redundantPorts = (): RedundantAddonsPorts => ({
    readLivePacks: async () => [
        {
            addonInstanceId: 'pack-1',
            addonVersionId: 'v1',
            slug: 'events-5',
            name: 'Eventos +5',
            targetName: 'La Barra',
            vertical: 'venue',
            createdAt: new Date('2026-11-01T00:00:00Z'),
            businessLines: ['nightlife']
        }
    ],
    readPackEffects: async () => ({
        entitlementKeys: [],
        limits: [{ key: 'max_venue_active_events', amount: 5 }]
    }),
    readPlanContext: async () => ({
        planOnly: new Map([['max_venue_active_events', 10]]),
        previous: {
            limits: new Map([['max_venue_active_events', 5]]),
            changedAt: new Date('2026-12-01T00:00:00Z')
        }
    })
});

const NOW = new Date('2026-12-03T00:00:00Z');
const base = { userId: 'owner-1', trigger: 'PLAN_CHANGE' as const, now: NOW };

beforeEach(() => {
    vi.clearAllMocks();
    selectOwner.mockResolvedValue([{ email: 'owner@example.test' }]);
    readLocale.mockResolvedValue('pt');
    enqueue.mockResolvedValue({ enqueued: true });
});

describe('enqueueRedundantAddonsNotice (HOS-3205)', () => {
    it('mails the redundant packs in the owner locale and only warns', async () => {
        const result = await enqueueRedundantAddonsNotice({ ...base, ports: redundantPorts() });

        expect(result.outcome).toBe('ENQUEUED');
        const sent = enqueue.mock.calls[0]?.[0];
        expect(sent).toMatchObject({
            recipientUserId: 'owner-1',
            template: 'billing.redundant-addons-notice',
            payload: {
                locale: 'pt',
                items: [
                    {
                        addonSlug: 'events-5',
                        addonName: 'Eventos +5',
                        listingName: 'La Barra',
                        reason: 'PLAN_COVERS'
                    }
                ]
            }
        });
    });

    it('sends nothing when every pack still helps', async () => {
        const ports = redundantPorts();
        const result = await enqueueRedundantAddonsNotice({
            ...base,
            ports: {
                ...ports,
                readPlanContext: async () => ({
                    planOnly: new Map([['max_venue_active_events', 7]]),
                    previous: {
                        limits: new Map([['max_venue_active_events', 5]]),
                        changedAt: new Date('2026-12-01T00:00:00Z')
                    }
                })
            }
        });

        expect(result.outcome).toBe('NOTHING_REDUNDANT');
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('uses the same dedup key for the same set, so a renewal re-sends nothing', async () => {
        await enqueueRedundantAddonsNotice({ ...base, ports: redundantPorts() });
        await enqueueRedundantAddonsNotice({ ...base, ports: redundantPorts() });

        expect(enqueue.mock.calls[0]?.[0].dedupKey).toBe(enqueue.mock.calls[1]?.[0].dedupKey);
    });

    it('reports ALREADY_ENQUEUED when the outbox deduplicates', async () => {
        enqueue.mockResolvedValue({ enqueued: false });
        const result = await enqueueRedundantAddonsNotice({ ...base, ports: redundantPorts() });
        expect(result.outcome).toBe('ALREADY_ENQUEUED');
    });

    it('skips an owner with no email', async () => {
        selectOwner.mockResolvedValue([{ email: null }]);
        const result = await enqueueRedundantAddonsNotice({ ...base, ports: redundantPorts() });
        expect(result.outcome).toBe('NO_RECIPIENT');
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('does not mail a plan change older than the window (no mass mail after a deploy)', async () => {
        const result = await enqueueRedundantAddonsNotice({
            ...base,
            now: new Date('2027-01-15T00:00:00Z'),
            ports: redundantPorts()
        });

        expect(result.outcome).toBe('NOTHING_REDUNDANT');
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('a rubro change mails only the packs the rubro does not use', async () => {
        const result = await enqueueRedundantAddonsNotice({
            ...base,
            trigger: 'RUBRO_CHANGE',
            ports: redundantPorts()
        });

        // The only redundant pack here is a PLAN_COVERS one: the rubro did not cause it.
        expect(result.outcome).toBe('NOTHING_REDUNDANT');
    });

    it('a rubro change mails a pack whose rubro is unused', async () => {
        const ports = redundantPorts();
        const result = await enqueueRedundantAddonsNotice({
            ...base,
            trigger: 'RUBRO_CHANGE',
            ports: {
                ...ports,
                readLivePacks: async () => [
                    {
                        addonInstanceId: 'guest-list',
                        addonVersionId: 'v2',
                        slug: 'guest-list-100',
                        name: 'Lista +100',
                        targetName: 'La Barra',
                        vertical: 'venue',
                        createdAt: new Date('2026-11-01T00:00:00Z'),
                        businessLines: ['food']
                    }
                ],
                readPackEffects: async () => ({
                    entitlementKeys: [],
                    limits: [{ key: 'max_venue_guest_list_size', amount: 100 }]
                })
            }
        });

        expect(result.outcome).toBe('ENQUEUED');
        expect(enqueue.mock.calls[0]?.[0].payload.items[0]).toMatchObject({
            addonSlug: 'guest-list-100',
            reason: 'RUBRO_UNUSED'
        });
    });
});
