/**
 * HOS-2328 — the shared own plan-state reader. The queries moved unchanged from
 * the route folder (the route's frozen-body test covers what it answers); this
 * suite pins the pure predicate it carries and the export the assistant reuses.
 */

import { type LiveCommitment, subscriptions } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import * as serviceCore from '../../../../src';
import {
    buildPendingAuthorization,
    isNextChargeShown,
    readOwnPlanState,
    readOwnSubscriptions
} from '../../../../src/services/billing/subscription/read-own-plan-state';
import { resolvePendingAttemptCancellability } from '../../../../src/services/billing/subscription/resolve-live-commitment';

const agreementMock = vi.hoisted(() => {
    const wheres: unknown[] = [];
    return { wheres, candidateRows: [] as unknown[] };
});

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    const chain = (resolveTo: unknown) => {
        const query: Record<string, unknown> = {};
        // A thenable, so the awaited query chain resolves to the canned rows.
        Object.defineProperty(query, 'then', {
            value: (resolve: (value: unknown) => unknown) => resolve(resolveTo)
        });
        query.select = () => query;
        query.from = () => query;
        query.innerJoin = () => query;
        query.leftJoin = () => query;
        query.where = (where: unknown) => {
            agreementMock.wheres.push(where);
            return query;
        };
        query.orderBy = () => query;
        return query;
    };
    let selects = 0;
    return {
        ...actual,
        getDb: () => ({
            select: () => {
                selects += 1;
                return chain(selects === 1 ? agreementMock.candidateRows : []);
            }
        })
    };
});

/** Flattens a Drizzle `SQL` object into its concatenated text and leaf params. */
function flattenSql(node: unknown): { readonly text: string; readonly params: unknown[] } {
    const params: unknown[] = [];
    let text = '';
    function walk(n: unknown): void {
        if (n && typeof n === 'object' && Array.isArray((n as { value?: unknown }).value)) {
            text += (n as { value: string[] }).value.join('');
            return;
        }
        if (
            n &&
            typeof n === 'object' &&
            Array.isArray((n as { queryChunks?: unknown }).queryChunks)
        ) {
            for (const chunk of (n as { queryChunks: unknown[] }).queryChunks) walk(chunk);
            return;
        }
        params.push(n);
    }
    walk(node);
    return { text, params };
}

/** Unwraps the `.value` of Drizzle `Param` leaves so literals can be matched directly. */
function leafValues(params: unknown[]): unknown[] {
    return params.map((param) =>
        param && typeof param === 'object' && 'value' in (param as object)
            ? (param as { value: unknown }).value
            : param
    );
}

const NOW = new Date('2026-11-19T12:00:00.000Z');
const LATER = new Date('2026-12-19T12:00:00.000Z');

describe('isNextChargeShown', () => {
    it('shows the next charge only for an ACTIVE card subscription with a future date', () => {
        // Act + Assert
        expect(
            isNextChargeShown({
                status: 'ACTIVE',
                paymentMethod: 'CARD',
                nextChargeAt: LATER,
                now: NOW
            })
        ).toBe(true);
        expect(
            isNextChargeShown({
                status: 'GRACE_PERIOD',
                paymentMethod: 'CARD',
                nextChargeAt: LATER,
                now: NOW
            })
        ).toBe(false);
        expect(
            isNextChargeShown({
                status: 'ACTIVE',
                paymentMethod: 'MANUAL',
                nextChargeAt: LATER,
                now: NOW
            })
        ).toBe(false);
        expect(
            isNextChargeShown({
                status: 'ACTIVE',
                paymentMethod: 'CARD',
                nextChargeAt: NOW,
                now: NOW
            })
        ).toBe(false);
        expect(
            isNextChargeShown({
                status: 'ACTIVE',
                paymentMethod: 'CARD',
                nextChargeAt: null,
                now: NOW
            })
        ).toBe(false);
    });
});

describe('package exports', () => {
    it('exposes the one shared reader from the package root', () => {
        // Assert
        expect(serviceCore.readOwnPlanState).toBe(readOwnPlanState);
        expect(serviceCore.readOwnSubscriptions).toBe(readOwnSubscriptions);
    });
});

const CHECKOUT_URL = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=abc';
const WINDOW_OPEN = new Date('2026-11-19T18:00:00.000Z');
const WINDOW_CLOSED = new Date('2026-11-19T11:00:00.000Z');
const APPLIED = { authorizationId: 'pre-1', applied: true, checkoutUrl: CHECKOUT_URL };
const OPTION_ID = '5b0f2a4e-9c1d-4e7a-8f3b-2d6c1a9e7b40';
const REJECTED = { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' };
const REJECTED_EMAIL = { ...REJECTED, refusal: 'PAYER_EMAIL_NOT_ACCEPTED' };
const REJECTED_SITE = { ...REJECTED, refusal: 'PAYER_SITE_MISMATCH' };
const REJECTED_NOT_CREATED = { ...REJECTED, refusal: 'NOT_CREATED' };
const THROTTLED = { outcome: 'THROTTLED_BY_PROVIDER', code: 'RATE_LIMITED' };

/** A live commitment as the pending-attempt read returns it; every part can be overridden. */
function commitmentWith(
    overrides: {
        readonly status?: string;
        readonly paymentMethod?: string;
        readonly key?: { readonly completedAt: Date | null; readonly result: unknown } | null;
        readonly providerLink?: { readonly providerId: string } | null;
        readonly declaredPayerEmail?: string | null;
    } = {}
): LiveCommitment {
    const key = overrides.key === undefined ? { completedAt: NOW, result: APPLIED } : overrides.key;
    return {
        subscription: {
            id: 'sub-1',
            class: 'PRINCIPAL',
            status: overrides.status ?? 'PENDING_AUTHORIZATION',
            paymentMethod: overrides.paymentMethod ?? 'CARD',
            billingOptionId: OPTION_ID,
            declaredPayerEmail:
                overrides.declaredPayerEmail === undefined
                    ? 'payer@example.test'
                    : overrides.declaredPayerEmail
        },
        idempotencyKey: key ? { key: 'k', ...key } : null,
        providerLink:
            overrides.providerLink === undefined ? { providerId: 'pre-1' } : overrides.providerLink
    } as unknown as LiveCommitment;
}

describe('buildPendingAuthorization (HOS-2714)', () => {
    it('is open with the stored link while the window is open, using the injected now', () => {
        // Act
        const block = buildPendingAuthorization({
            commitment: commitmentWith(),
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });

        // Assert
        expect(block).toEqual({
            state: 'open',
            cancellable: true,
            checkoutUrl: CHECKOUT_URL,
            windowEndsAt: WINDOW_OPEN.toISOString()
        });
    });

    it('decides open or expired from the clock it is given, not from the wall clock', () => {
        // Arrange: the same row, read at two injected instants
        const input = { commitment: commitmentWith(), windowEndsAt: WINDOW_OPEN };

        // Act + Assert
        expect(buildPendingAuthorization({ ...input, now: NOW }).state).toBe('open');
        expect(buildPendingAuthorization({ ...input, now: WINDOW_OPEN }).state).toBe('expired');
    });

    it('is expired with no link once the window has closed, and stays cancellable', () => {
        // Act
        const block = buildPendingAuthorization({
            commitment: commitmentWith(),
            windowEndsAt: WINDOW_CLOSED,
            now: NOW
        });

        // Assert
        expect(block).toEqual({
            state: 'expired',
            cancellable: true,
            checkoutUrl: null,
            windowEndsAt: WINDOW_CLOSED.toISOString()
        });
    });

    it('is preparing and not cancellable while the creation key has not completed', () => {
        // Act
        const unfinished = buildPendingAuthorization({
            commitment: commitmentWith({ key: { completedAt: null, result: null } }),
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });
        const noKey = buildPendingAuthorization({
            commitment: commitmentWith({ key: null, providerLink: null }),
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });

        // Assert
        for (const block of [unfinished, noKey]) {
            expect(block.state).toBe('preparing');
            expect(block.cancellable).toBe(false);
            expect(block.checkoutUrl).toBeNull();
        }
    });

    it('HOS-2728: says why a refused creation failed and lets the person cancel it', () => {
        // Arrange: the provider refused the payer email (RP21) and nothing exists there
        const commitment = commitmentWith({
            key: { completedAt: NOW, result: REJECTED_EMAIL },
            providerLink: null
        });

        // Act
        const block = buildPendingAuthorization({
            commitment,
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });

        // Assert
        expect(block).toEqual({
            state: 'unavailable',
            cancellable: true,
            checkoutUrl: null,
            windowEndsAt: WINDOW_OPEN.toISOString(),
            rejection: {
                cause: 'PAYER_EMAIL_NOT_ACCEPTED',
                payerEmail: 'payer@example.test',
                billingOptionId: OPTION_ID
            }
        });
    });

    it('HOS-3021: carries a stored PAYER_SITE_MISMATCH refusal to the card as its own cause', () => {
        // Arrange: the provider refused an email of another country (RP23)
        const commitment = commitmentWith({
            key: { completedAt: NOW, result: REJECTED_SITE },
            providerLink: null,
            declaredPayerEmail: 'payer@example.test'
        });

        // Act
        const block = buildPendingAuthorization({
            commitment,
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });

        // Assert
        expect(block.cancellable).toBe(true);
        expect(block.rejection).toEqual({
            cause: 'PAYER_SITE_MISMATCH',
            payerEmail: 'payer@example.test',
            billingOptionId: OPTION_ID
        });
    });

    it('HOS-2728: reads an unmeasured refusal or a throttle as CREATION_FAILED, never as the email', () => {
        for (const [result, cancellable] of [
            [REJECTED, false],
            [THROTTLED, false],
            [REJECTED_NOT_CREATED, true]
        ] as const) {
            // Act
            const block = buildPendingAuthorization({
                commitment: commitmentWith({
                    key: { completedAt: NOW, result },
                    providerLink: null,
                    declaredPayerEmail: null
                }),
                windowEndsAt: WINDOW_OPEN,
                now: NOW
            });

            // Assert
            expect(block.rejection).toEqual({
                cause: 'CREATION_FAILED',
                payerEmail: null,
                billingOptionId: OPTION_ID
            });
            // Only a measured refusal is a definitive "nothing created" S40 may abandon alone.
            expect(block.cancellable).toBe(cancellable);
        }
    });

    it('HOS-2728: offers no retry once the window has closed', () => {
        // Act
        const block = buildPendingAuthorization({
            commitment: commitmentWith({
                key: { completedAt: NOW, result: REJECTED_EMAIL },
                providerLink: null
            }),
            windowEndsAt: WINDOW_CLOSED,
            now: NOW
        });

        // Assert
        expect(block.state).toBe('expired');
        expect(block.rejection).toBeUndefined();
    });

    it('is unavailable (cancellable) for an unapplied creation, a manual row or a missing window', () => {
        // Act
        const unapplied = buildPendingAuthorization({
            commitment: commitmentWith({
                key: { completedAt: NOW, result: { authorizationId: 'pre-1', applied: false } }
            }),
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });
        const manual = buildPendingAuthorization({
            commitment: commitmentWith({ paymentMethod: 'MANUAL' }),
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });
        const noWindow = buildPendingAuthorization({
            commitment: commitmentWith(),
            windowEndsAt: null,
            now: NOW
        });

        // Assert
        for (const block of [unapplied, manual, noWindow]) {
            expect(block).toMatchObject({
                state: 'unavailable',
                cancellable: true,
                checkoutUrl: null
            });
        }
    });

    it('is never cancellable when the row is no longer pending', () => {
        // Act
        const block = buildPendingAuthorization({
            commitment: commitmentWith({ status: 'ACTIVE' }),
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });

        // Assert
        expect(block.cancellable).toBe(false);
    });
});

describe('resolvePendingAttemptCancellability (the predicate S40 runs)', () => {
    it('answers COMMITMENT_TAKEN for a row that is not a pending principal', () => {
        expect(
            resolvePendingAttemptCancellability({
                commitment: commitmentWith({ status: 'ACTIVE' })
            })
        ).toEqual({ cancellable: false, refusal: 'COMMITMENT_TAKEN' });
    });

    it('answers PREVIOUS_ATTEMPT_IN_PROGRESS without a link or a completed key', () => {
        for (const commitment of [
            commitmentWith({ providerLink: null }),
            commitmentWith({ key: { completedAt: null, result: null } }),
            commitmentWith({ key: null })
        ]) {
            expect(resolvePendingAttemptCancellability({ commitment })).toEqual({
                cancellable: false,
                refusal: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
            });
        }
    });

    it('HOS-2728: cancels a creation refused with a measured answer, since nothing exists there', () => {
        for (const result of [REJECTED_EMAIL, REJECTED_NOT_CREATED]) {
            expect(
                resolvePendingAttemptCancellability({
                    commitment: commitmentWith({
                        key: { completedAt: NOW, result },
                        providerLink: null
                    })
                })
            ).toEqual({ cancellable: true, providerLink: null });
        }
    });

    it('HOS-2728: refuses an ambiguous refusal (unmeasured 4xx such as 409, or a 429) without a link', () => {
        for (const result of [REJECTED, THROTTLED]) {
            expect(
                resolvePendingAttemptCancellability({
                    commitment: commitmentWith({
                        key: { completedAt: NOW, result },
                        providerLink: null
                    })
                })
            ).toEqual({ cancellable: false, refusal: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        }
    });

    it('HOS-2728 review: a measured refusal after an earlier ambiguous one is not cancellable', () => {
        // Arrange: the newest key is RP21, but an earlier creation on the row answered a 409
        const commitment = commitmentWith({
            key: { completedAt: NOW, result: { ...REJECTED_EMAIL, ambiguousEarlier: true } },
            providerLink: null,
            declaredPayerEmail: 'payer@example.test'
        });

        // Act
        const gate = resolvePendingAttemptCancellability({ commitment });
        const block = buildPendingAuthorization({
            commitment,
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });

        // Assert: S40 and the card read the same state; the cause still names the email
        expect(gate).toEqual({ cancellable: false, refusal: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(block.cancellable).toBe(false);
        expect(block.rejection?.cause).toBe('PAYER_EMAIL_NOT_ACCEPTED');
    });

    it('returns the provider link when it is cancellable', () => {
        expect(resolvePendingAttemptCancellability({ commitment: commitmentWith() })).toEqual({
            cancellable: true,
            providerLink: { providerId: 'pre-1' }
        });
    });
});

describe('readOwnSubscriptions agreement exclusion (HOS-3365)', () => {
    const candidate = () => ({
        subscription: {
            status: 'ACTIVE',
            paymentMethod: 'CARD',
            nextChargeAt: null,
            succeedsId: null,
            authorizationWindowEndsAt: null
        },
        id: '00000000-0000-4000-8000-000000000001',
        vertical: 'accommodation',
        status: 'ACTIVE',
        paymentMethod: 'CARD',
        serviceEndsAt: null,
        graceEndsAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        planVersionId: '00000000-0000-4000-8000-000000000002',
        planSlug: 'basic',
        planName: 'Basic',
        optionAmount: 1500,
        optionCurrency: 'ARS',
        optionCycle: 'monthly'
    });

    it('carries an explicit AGREEMENT exclusion in both PRINCIPAL filters', async () => {
        // Arrange: one settled principal so both the candidate query and the
        // successor query (which only runs for a non-empty id set) are built.
        agreementMock.candidateRows = [candidate()];
        agreementMock.wheres.length = 0;

        // Act
        await readOwnSubscriptions({ userId: 'owner', now: new Date('2026-12-01T00:00:00.000Z') });

        // Assert: exactly the candidate query and the successor query read
        // `payment_method`, and both exclude AGREEMENT next to class PRINCIPAL.
        const principalWheres = agreementMock.wheres
            .map((where) => flattenSql(where))
            .filter(({ params }) => params.includes(subscriptions.paymentMethod));
        expect(principalWheres).toHaveLength(2);
        for (const { text, params } of principalWheres) {
            expect(text).toContain('<>');
            const values = leafValues(params);
            expect(values).toContain('PRINCIPAL');
            expect(values).toContain('AGREEMENT');
        }
    });
});
