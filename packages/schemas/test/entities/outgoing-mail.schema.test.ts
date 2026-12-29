import { describe, expect, it } from 'vitest';
import {
    MAIL_DELIVERY_EVENT_VALUES,
    type MailDeliveryEventKind,
    resolveOutgoingMailStatus
} from '../../src/entities/outgoingMail/outgoing-mail.schema.js';

const event = (name: MailDeliveryEventKind) => name;

describe('resolveOutgoingMailStatus, the send side without notices', () => {
    it.each([
        ['queue', 'pending', 'waiting'],
        ['queue', 'processing', 'waiting'],
        ['queue', 'retry', 'retrying'],
        ['queue', 'sent', 'sent'],
        ['queue', 'failed', 'failed'],
        ['notification', 'queued', 'waiting'],
        ['notification', 'sent', 'sent'],
        ['notification', 'failed', 'failed'],
        ['notification', 'bounced', 'bounced'],
        ['notification', 'suppressed', 'suppressed'],
        ['notification', 'undeliverable', 'failed'],
        ['notification', 'skipped', 'suppressed'],
        ['app', 'sent', 'sent'],
        ['app', 'failed', 'failed'],
        ['app', 'skipped', 'suppressed']
    ] as const)('maps %s/%s to %s', (source, sendStatus, expected) => {
        expect(resolveOutgoingMailStatus({ source, sendStatus, deliveryEvent: null })).toBe(
            expected
        );
    });

    it('answers failed for a send status the origin vocabulary does not hold', () => {
        expect(
            resolveOutgoingMailStatus({
                source: 'notification',
                sendStatus: 'mystery',
                deliveryEvent: null
            })
        ).toBe('failed');
    });
});

describe('resolveOutgoingMailStatus, the last notice wins (AC-F7b-1.3/1.4)', () => {
    it.each([
        ['delivered', 'delivered'],
        ['deferred', 'delayed'],
        ['soft_bounce', 'bounced'],
        ['hard_bounce', 'bounced'],
        ['invalid_email', 'bounced'],
        ['spam', 'bounced'],
        ['blocked', 'blocked'],
        ['error', 'failed']
    ] as const)('a %s notice names the status %s over a sent mail', (deliveryEvent, expected) => {
        expect(
            resolveOutgoingMailStatus({
                source: 'queue',
                sendStatus: 'sent',
                deliveryEvent: event(deliveryEvent)
            })
        ).toBe(expected);
    });

    it('covers every notice the base can store', () => {
        for (const deliveryEvent of MAIL_DELIVERY_EVENT_VALUES) {
            expect(
                resolveOutgoingMailStatus({
                    source: 'notification',
                    sendStatus: 'sent',
                    deliveryEvent
                })
            ).not.toBeNull();
        }
    });

    it('a delivered notice lifts a failed queue row to delivered', () => {
        expect(
            resolveOutgoingMailStatus({
                source: 'queue',
                sendStatus: 'failed',
                deliveryEvent: event('delivered')
            })
        ).toBe('delivered');
    });
});
