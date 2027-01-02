/**
 * The outgoing-mail status rule lives twice: as the SQL `CASE` of the list
 * (`resolvedStatusExpression`) and as `resolveOutgoingMailStatus` in
 * `@repo/schemas` (HOS-3771, revision 1 M7). This test keeps them honest: every
 * mapping of the schema rule must appear in the SQL with the same answer, the
 * SQL must not carry mappings the schema rule does not know, and both must
 * fall back to `failed`.
 */

import {
    MAIL_DELIVERY_EVENT_VALUES,
    OUTGOING_MAIL_DELIVERY_EVENT_STATUS,
    OUTGOING_MAIL_SEND_STATUS_BY_SOURCE,
    OUTGOING_MAIL_SOURCES,
    type OutgoingMailStatus,
    resolveOutgoingMailStatus
} from '@repo/schemas';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { resolvedStatusExpression } from '../../src/models/email-outbox/outgoing-mail.model.ts';

/** The SQL text of the rule, flattened for the WHEN/THEN reads. */
const SQL_TEXT = new PgDialect().sqlToQuery(resolvedStatusExpression()).sql;

/** Splits the two CASE arms apart: the notices first, the send rows after. */
function caseArm(arm: 'notice' | 'send'): string {
    const noticeStart = SQL_TEXT.indexOf('CASE d.delivery_event');
    const sendStart = SQL_TEXT.indexOf('CASE m.send_status');
    if (noticeStart < 0 || sendStart < 0) return '';
    return arm === 'notice' ? SQL_TEXT.slice(noticeStart, sendStart) : SQL_TEXT.slice(sendStart);
}

/** Every `WHEN '<value>' THEN '<status>'` pair of one arm, in order. */
function whenPairs(arm: string): Map<string, string> {
    const pairs = new Map<string, string>();
    for (const match of arm.matchAll(/WHEN\s+'([a-z_]+)'\s+THEN\s+'([a-z_]+)'/gi)) {
        pairs.set(match[1], match[2]);
    }
    return pairs;
}

describe('HOS-3771 the SQL status rule and resolveOutgoingMailStatus agree', () => {
    it('every delivery notice maps to the status the schema rule answers', () => {
        // Arrange
        const sqlPairs = whenPairs(caseArm('notice'));

        // Act / Assert: each known event, with the schema rule as the oracle.
        for (const event of MAIL_DELIVERY_EVENT_VALUES) {
            const expected = resolveOutgoingMailStatus({
                source: 'queue',
                sendStatus: 'sent',
                deliveryEvent: event
            });
            expect(sqlPairs.get(event)).toBe(expected);
            expect(OUTGOING_MAIL_DELIVERY_EVENT_STATUS[event]).toBe(expected);
        }
        // The SQL arm names exactly the known events, nothing else.
        expect([...sqlPairs.keys()].sort()).toEqual([...MAIL_DELIVERY_EVENT_VALUES].sort());
    });

    it('every send status of every origin maps to the status the schema rule answers', () => {
        // Arrange
        const sqlPairs = whenPairs(caseArm('send'));
        const union = new Map<string, Set<string>>();
        for (const source of OUTGOING_MAIL_SOURCES) {
            for (const [sendStatus, status] of Object.entries(
                OUTGOING_MAIL_SEND_STATUS_BY_SOURCE[source]
            )) {
                const seen = union.get(sendStatus) ?? new Set<string>();
                seen.add(status);
                union.set(sendStatus, seen);
            }
            // The schema rule itself answers through its map for every origin.
            for (const [sendStatus, expected] of Object.entries(
                OUTGOING_MAIL_SEND_STATUS_BY_SOURCE[source]
            )) {
                expect(sqlPairs.get(sendStatus)).toBe(expected);
                expect(resolveOutgoingMailStatus({ source, sendStatus, deliveryEvent: null })).toBe(
                    expected
                );
            }
        }
        // The SQL arm carries no mapping outside that union, and no origin ever
        // disagrees about a status it knows.
        for (const [sendStatus, status] of sqlPairs) {
            expect(union.get(sendStatus)).toEqual(new Set([status as OutgoingMailStatus]));
        }
    });

    it('a queue mail the system suppressed reads as suppressed, not as failed (HOS-4620)', () => {
        const input = { source: 'queue', sendStatus: 'failed', deliveryEvent: null } as const;

        expect(resolveOutgoingMailStatus({ ...input, lastError: 'suppressed:opt_out' })).toBe(
            'suppressed'
        );
        expect(
            resolveOutgoingMailStatus({ ...input, lastError: 'undeliverable:retries_exhausted' })
        ).toBe('failed');
        expect(SQL_TEXT).toMatch(
            /WHEN m\.send_status = 'failed' AND m\.last_error LIKE 'suppressed:%' THEN 'suppressed'/
        );
    });

    it('both rules fall back to failed', () => {
        // Arrange: an unknown send status in the schema rule.
        const unknown = resolveOutgoingMailStatus({
            source: 'queue',
            sendStatus: 'mystery',
            deliveryEvent: null
        });

        // Assert: the fallback of the function...
        expect(unknown).toBe('failed');
        // ...and the two ELSE arms of the SQL.
        expect(caseArm('notice')).toMatch(/ELSE\s+'failed'/i);
        expect(caseArm('send')).toMatch(/ELSE\s+'failed'/i);
    });
});
