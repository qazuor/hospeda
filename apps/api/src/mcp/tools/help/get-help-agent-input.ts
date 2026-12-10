/**
 * @file get-help-agent-input.ts
 * @description Repairs the input a model sends to `get_help` from WhatsApp.
 *
 * The schema demands "exactly one of `question` and `topicId`", but a model
 * fills every optional field, often with placeholders (`topicId: "omit"`).
 * Rule: a `topicId` that names a real catalog topic wins (it was fetched from an
 * earlier answer); otherwise the `question` wins and the `topicId` is dropped.
 * Empty strings and an `audience` outside the closed list are dropped too.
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

    const topicIsReal = cleanTopicId !== undefined && findHelpArticle({ id: cleanTopicId });
    const keepTopic = topicIsReal || (cleanQuestion === undefined && cleanTopicId !== undefined);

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
