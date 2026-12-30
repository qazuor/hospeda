import type { PendingItemKind } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingItemsService } from '../../../src/services/pending-items/pending-items.service';
import type { PendingSource } from '../../../src/services/pending-items/pending-source';
import { createPendingSources } from '../../../src/services/pending-items/sources';
import { createActor } from '../../factories/actorFactory';

const actor = createActor();

function source(overrides: Partial<PendingSource> & { kind: PendingItemKind }): PendingSource {
    return {
        href: `/mi-cuenta/${overrides.kind}`,
        severity: 'info',
        appliesTo: () => true,
        count: async () => ({ count: 1 }),
        ...overrides
    };
}

function build(sources: readonly PendingSource[], timeoutMs = 1500) {
    const logger = { warn: vi.fn() };
    return { service: new PendingItemsService({ sources, logger, timeoutMs }), logger };
}

describe('PendingItemsService.listForActor', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('orders by severity, then registry order, and sums the total', async () => {
        // Arrange
        const { service } = build([
            source({
                kind: 'reviews_to_answer',
                severity: 'info',
                count: async () => ({ count: 1 })
            }),
            source({
                kind: 'owner_unread_messages',
                severity: 'warning',
                count: async () => ({ count: 2 })
            }),
            source({
                kind: 'plan_payment_overdue',
                severity: 'critical',
                count: async () => ({ count: 1 })
            }),
            source({
                kind: 'benefit_usages_to_confirm',
                severity: 'warning',
                count: async () => ({ count: 3 })
            })
        ]);

        // Act
        const result = await service.listForActor({ actor });

        // Assert
        expect(result.items.map((i) => i.kind)).toEqual([
            'plan_payment_overdue',
            'owner_unread_messages',
            'benefit_usages_to_confirm',
            'reviews_to_answer'
        ]);
        expect(result.total).toBe(7);
        expect(result.partial).toBe(false);
    });

    it('drops sources that count zero', async () => {
        const { service } = build([
            source({ kind: 'guest_unread_messages', count: async () => ({ count: 0 }) }),
            source({ kind: 'reviews_to_answer', count: async () => ({ count: 2 }) })
        ]);

        const result = await service.listForActor({ actor });

        expect(result.items).toEqual([
            {
                kind: 'reviews_to_answer',
                count: 2,
                href: '/mi-cuenta/reviews_to_answer',
                severity: 'info'
            }
        ]);
        expect(result.items.every((i) => i.count > 0)).toBe(true);
    });

    it('returns an empty, complete response when nothing is pending', async () => {
        const { service } = build([
            source({ kind: 'guest_unread_messages', count: async () => ({ count: 0 }) })
        ]);

        await expect(service.listForActor({ actor })).resolves.toEqual({
            total: 0,
            items: [],
            partial: false
        });
    });

    it('does not run a source whose appliesTo is false', async () => {
        const count = vi.fn(async () => ({ count: 5 }));
        const { service } = build([
            source({ kind: 'owner_unread_messages', appliesTo: () => false, count })
        ]);

        const result = await service.listForActor({ actor });

        expect(count).not.toHaveBeenCalled();
        expect(result.items).toEqual([]);
        expect(result.partial).toBe(false);
    });

    it('runs the applicable sources in parallel', async () => {
        vi.useFakeTimers();
        const starts: string[] = [];
        const slow = (kind: PendingItemKind) =>
            source({
                kind,
                count: async () => {
                    starts.push(kind);
                    await new Promise((resolve) => setTimeout(resolve, 1000));
                    return { count: 1 };
                }
            });
        const { service } = build([slow('guest_unread_messages'), slow('reviews_to_answer')]);

        const pending = service.listForActor({ actor });
        await vi.advanceTimersByTimeAsync(0);

        expect(starts).toEqual(['guest_unread_messages', 'reviews_to_answer']);
        await vi.advanceTimersByTimeAsync(1000);
        await expect(pending).resolves.toMatchObject({ total: 2, partial: false });
    });

    it('flags partial, keeps the other sources and warns with the kind when a source throws', async () => {
        const { service, logger } = build([
            source({
                kind: 'owner_unread_messages',
                count: async () => {
                    throw new Error('db down');
                }
            }),
            source({ kind: 'reviews_to_answer', count: async () => ({ count: 2 }) })
        ]);

        const result = await service.listForActor({ actor });

        expect(result.partial).toBe(true);
        expect(result.items.map((i) => i.kind)).toEqual(['reviews_to_answer']);
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn.mock.calls[0]?.[0]).toMatchObject({ kind: 'owner_unread_messages' });
    });

    it('times a source out after the budget and answers partial', async () => {
        vi.useFakeTimers();
        const { service, logger } = build(
            [
                source({
                    kind: 'guest_unread_messages',
                    count: () => new Promise(() => undefined)
                }),
                source({ kind: 'reviews_to_answer', count: async () => ({ count: 1 }) })
            ],
            1500
        );

        const pending = service.listForActor({ actor });
        await vi.advanceTimersByTimeAsync(1500);
        const result = await pending;

        expect(result.partial).toBe(true);
        expect(result.items.map((i) => i.kind)).toEqual(['reviews_to_answer']);
        expect(logger.warn.mock.calls[0]?.[0]).toMatchObject({ kind: 'guest_unread_messages' });
    });

    it('answers an empty partial response when every source fails', async () => {
        const failing = (kind: PendingItemKind) =>
            source({
                kind,
                count: async () => {
                    throw new Error('boom');
                }
            });
        const { service, logger } = build([
            failing('guest_unread_messages'),
            failing('reviews_to_answer')
        ]);

        await expect(service.listForActor({ actor })).resolves.toEqual({
            total: 0,
            items: [],
            partial: true
        });
        expect(logger.warn).toHaveBeenCalledTimes(2);
    });
});

describe('pending source registry', () => {
    const ALL: readonly PendingItemKind[] = [
        'guest_unread_messages',
        'owner_unread_messages',
        'benefit_usages_to_confirm',
        'reviews_to_answer',
        'plan_payment_overdue',
        'draft_missing_publish_data',
        'referral_updates',
        'agreement_installment_due'
    ];
    let sources: readonly PendingSource[];

    beforeEach(() => {
        const unused = vi.fn();
        sources = createPendingSources({
            conversations: { getUnreadCount: unused },
            benefitUsages: { countPendingForHost: unused },
            reviews: {
                accommodation: { countUnansweredReceived: unused },
                venue: { countUnansweredReceived: unused },
                experience: { countUnansweredReceived: unused }
            },
            canRespondToReviews: unused,
            countOverduePlans: async () => 2,
            findIncompleteDrafts: async () => ['/mi-cuenta/propiedades/draft-id/editar'],
            countReferralUpdates: async () => ({ count: 1 })
        });
    });

    it('registers one source per declared kind, and nothing else', () => {
        expect(sources.map((s) => s.kind).sort()).toEqual([...ALL].sort());
    });

    it('has exactly one source for every kind', () => {
        for (const kind of ALL) {
            expect(
                sources.filter((s) => s.kind === kind),
                kind
            ).toHaveLength(1);
        }
    });

    it('adds overdue plans and incomplete drafts to the same counter', async () => {
        const service = new PendingItemsService({
            sources: sources.filter(
                ({ kind }) =>
                    kind === 'plan_payment_overdue' || kind === 'draft_missing_publish_data'
            )
        });
        expect(await service.listForActor({ actor })).toEqual({
            total: 3,
            partial: false,
            items: [
                {
                    kind: 'plan_payment_overdue',
                    count: 2,
                    severity: 'critical',
                    href: '/mi-cuenta/suscripcion'
                },
                {
                    kind: 'draft_missing_publish_data',
                    count: 1,
                    severity: 'warning',
                    href: '/mi-cuenta/propiedades/draft-id/editar'
                }
            ]
        });
    });
});
