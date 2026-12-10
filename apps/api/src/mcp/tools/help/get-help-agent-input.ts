/**
 * @file get-help-agent-input.ts
 * @description Repairs the input a model sends to `get_help` from WhatsApp.
 *
 * The schema demands "exactly one of `question` and `topicId`", but a model
 * fills every optional field, often with placeholders (`topicId: "omit"`).
 * Rule: a non-empty `question` ALWAYS wins, so a stale real `topicId` carried
 * over from an earlier answer can never swallow a new user question. A `topicId`
 * is kept only when the `question` is absent or empty AND the id exists in the
 * catalog (a lone unknown id is dropped, so the schema refuses it). Empty strings and an `audience` outside the closed list are dropped too.
 */

import { findHelpArticle } from '@repo/help';
import { OWNER_HELP_CALLER_AUDIENCES } from './help-audience';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * Normalizes a model-produced `get_help` input so "exactly one of question and
 * topicId" holds. Pure; a non-object is returned untouched (the schema refuses it).
 *
 * @param raw - The raw tool input from the model
 * @returns The input with at most one of `question` / `topicId`
 */
export function normalizeGetHelpAgentInput(raw: unknown): unknown {
    if (!isRecord(raw)) {
        return raw;
    }
    const { question, topicId, audience, ...rest } = raw;
    const cleanQuestion = nonEmptyString(question);
    const cleanTopicId = nonEmptyString(topicId);
    const cleanAudience = (OWNER_HELP_CALLER_AUDIENCES as readonly unknown[]).includes(audience)
        ? audience
        : undefined;

    const keepTopic =
        cleanQuestion === undefined &&
        cleanTopicId !== undefined &&
        findHelpArticle({ id: cleanTopicId }) !== undefined;

    return {
        ...rest,
        ...(keepTopic
            ? { topicId: cleanTopicId }
            : cleanQuestion === undefined
              ? {}
              : { question: cleanQuestion }),
        ...(cleanAudience === undefined ? {} : { audience: cleanAudience })
    };
}
