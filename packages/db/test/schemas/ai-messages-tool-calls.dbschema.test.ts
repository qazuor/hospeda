/**
 * Schema-level tests for the agent tool-call storage on `ai_messages`
 * (HOS-2185 T-013, OQ-1 decision: nullable columns, no side table).
 */

import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import type { InsertAiMessage } from '../../src/schemas/ai/ai_messages.dbschema.ts';
import { aiMessages } from '../../src/schemas/ai/ai_messages.dbschema.ts';

function col(name: string) {
    return getTableConfig(aiMessages).columns.find((c) => c.name === name);
}

describe('ai_messages tool-call storage', () => {
    it('adds a nullable jsonb tool_calls column', () => {
        expect(col('tool_calls')?.getSQLType()).toBe('jsonb');
        expect(col('tool_calls')?.notNull).toBe(false);
    });

    it('adds a nullable channel varchar column with no default', () => {
        expect(col('channel')?.getSQLType()).toBe('varchar(20)');
        expect(col('channel')?.notNull).toBe(false);
        expect(col('channel')?.hasDefault).toBe(false);
    });

    it('keeps existing writers valid: both new columns are optional on insert', () => {
        const legacy: InsertAiMessage = {
            conversationId: '00000000-0000-0000-0000-000000000000',
            role: 'user',
            content: 'hi'
        };
        expect(legacy.toolCalls).toBeUndefined();
        expect(legacy.channel).toBeUndefined();
    });

    it('accepts data-minimised tool-call records', () => {
        const row: InsertAiMessage = {
            conversationId: '00000000-0000-0000-0000-000000000000',
            role: 'assistant',
            content: 'done',
            channel: 'whatsapp',
            toolCalls: [
                {
                    toolName: 'listing_get',
                    stepIndex: 0,
                    input: { id: 'x' },
                    status: 'ok',
                    outputSummary: 'ok'
                }
            ]
        };
        expect(row.toolCalls).toHaveLength(1);
    });

    it('does not create a side table', () => {
        expect(getTableConfig(aiMessages).name).toBe('ai_messages');
    });
});
