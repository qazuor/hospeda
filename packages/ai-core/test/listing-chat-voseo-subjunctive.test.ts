/**
 * Regression test for HOS-2181: the experience chat answered in tuteo
 * subjunctive ("consultes") instead of voseo ("consultés").
 *
 * The listing-chat voseo rule only named imperatives and pronouns, so the
 * subjunctive was left to the model. The rule is shared by the three listing
 * chats, so it is asserted on every one of them.
 *
 * HOS-2113 removed quoted forbidden forms from the chat rules because the small
 * model copied them into answers, so this test also forbids quoting the tuteo
 * subjunctive.
 *
 * @module test/listing-chat-voseo-subjunctive
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '../src/engine/default-prompts.js';
import { LISTING_CHAT_VOSEO_RULE } from '../src/engine/listing-chat-rules.js';

const CHAT_FEATURES = ['chat', 'chat_venue', 'chat_experience'] as const;

/** Voseo subjunctive forms the rule must show as the target register. */
const VOSEO_SUBJUNCTIVE = ['consultés', 'tengás', 'podás'] as const;

/** Tuteo subjunctive forms the rule must never quote (nano copies quoted words). */
const TUTEO_SUBJUNCTIVE = ['consultes', 'tengas', 'podas'] as const;

describe('listing-chat voseo rule — subjunctive (HOS-2181)', () => {
    it.each(VOSEO_SUBJUNCTIVE)('shows the voseo subjunctive form "%s"', (form) => {
        expect(LISTING_CHAT_VOSEO_RULE).toContain(form);
    });

    it.each(TUTEO_SUBJUNCTIVE)('does not quote the tuteo subjunctive form "%s"', (form) => {
        expect(LISTING_CHAT_VOSEO_RULE).not.toContain(form);
    });

    it.each(CHAT_FEATURES)('is part of the %s rules', (feature) => {
        expect(DEFAULT_RULES[feature]).toContain(LISTING_CHAT_VOSEO_RULE);
        for (const form of VOSEO_SUBJUNCTIVE) {
            expect(DEFAULT_RULES[feature]).toContain(form);
        }
    });
});
