/**
 * Catalog entries of the AI outbox mails: the owner's AI chat quota threshold
 * notice (`createAiChatQuotaThresholdRenderers`, HOS-2674).
 *
 * The key is the `NotificationType` value reused by the outbox, so the catalog
 * key is `outbox.ai_chat_quota_threshold`. One scenario per threshold and
 * vertical.
 *
 * @module catalog/entries/outbox-ai
 */

import { defineOutboxEntry, type OutboxScenarioInput } from '../define-entry.js';
import type { EmailCatalogEntry, EmailScenario } from '../types.js';

const VERTICAL_LABELS = [
    { vertical: 'accommodation', label: 'alojamiento' },
    { vertical: 'venue', label: 'local' },
    { vertical: 'experience', label: 'experiencia' }
] as const;

const THRESHOLDS = [
    { threshold: 80, used: 40, limit: 50, label: '80%' },
    { threshold: 100, used: 50, limit: 50, label: '100%' }
] as const;

const SCENARIOS: readonly EmailScenario<OutboxScenarioInput>[] = THRESHOLDS.flatMap((step) =>
    VERTICAL_LABELS.map((item) => ({
        id: `${step.threshold}-${item.vertical}`,
        label: `${step.label} del cupo en ${item.label}`,
        input: {
            payload: {
                vertical: item.vertical,
                threshold: step.threshold,
                used: step.used,
                limit: step.limit,
                resetsAt: '2026-12-01T03:00:00.000Z',
                monthLabel: '2026-11-01'
            }
        }
    }))
);

const [FIRST_SCENARIO, ...OTHER_SCENARIOS] = SCENARIOS;
if (!FIRST_SCENARIO) throw new Error('outbox-ai catalog entry has no scenarios');

/** The AI chat quota threshold mail: 80% and 100%, for each vertical. */
export const OUTBOX_AI_ENTRIES: readonly EmailCatalogEntry[] = [
    defineOutboxEntry({
        template: 'ai_chat_quota_threshold',
        name: 'Cupo de consultas de IA al 80% y al 100%',
        domain: 'ai',
        audience: 'user',
        scenarios: [FIRST_SCENARIO, ...OTHER_SCENARIOS]
    })
];
