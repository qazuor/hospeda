/**
 * HOS-2328 — the shared own plan-state reader. The queries moved unchanged from
 * the route folder (the route's frozen-body test covers what it answers); this
 * suite pins the pure predicate it carries and the export the assistant reuses.
 */

import type { LiveCommitment } from '@repo/db';
import { describe, expect, it } from 'vitest';
import * as serviceCore from '../../../../src';
import {
    buildPendingAuthorization,
    isNextChargeShown,
    readOwnPlanState,
    readOwnSubscriptions
} from '../../../../src/services/billing/subscription/read-own-plan-state';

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

/** A live commitment whose completed creation key stored an applied authorization. */
function commitmentWith(result: unknown): LiveCommitment {
    return {
        subscription: { id: 'sub-1' },
        idempotencyKey: { key: 'k', completedAt: NOW, result },
        providerLink: { providerId: 'pre-1' }
    } as unknown as LiveCommitment;
}

describe('buildPendingAuthorization (HOS-2714)', () => {
    it('offers the stored link while the authorization window is open', () => {
        // Arrange
        const commitment = commitmentWith({
            authorizationId: 'pre-1',
            applied: true,
            checkoutUrl: CHECKOUT_URL
        });

        // Act
        const block = buildPendingAuthorization({
            commitment,
            windowEndsAt: WINDOW_OPEN,
            now: NOW
        });

        // Assert
        expect(block).toEqual({
            checkoutUrl: CHECKOUT_URL,
            windowEndsAt: WINDOW_OPEN.toISOString()
        });
    });

    it('withholds the link once the window has closed, keeping the closing instant', () => {
        // Arrange
        const commitment = commitmentWith({
            authorizationId: 'pre-1',
            applied: true,
            checkoutUrl: CHECKOUT_URL
        });

        // Act
        const block = buildPendingAuthorization({
            commitment,
            windowEndsAt: WINDOW_CLOSED,
            now: NOW
        });

        // Assert
        expect(block).toEqual({ checkoutUrl: null, windowEndsAt: WINDOW_CLOSED.toISOString() });
    });

    it('gives no link when the creation was not applied or nothing was stored', () => {
        // Act + Assert
        expect(
            buildPendingAuthorization({
                commitment: commitmentWith({ authorizationId: 'pre-1', applied: false }),
                windowEndsAt: WINDOW_OPEN,
                now: NOW
            }).checkoutUrl
        ).toBeNull();
        expect(
            buildPendingAuthorization({ commitment: null, windowEndsAt: null, now: NOW })
        ).toEqual({ checkoutUrl: null, windowEndsAt: null });
    });
});
