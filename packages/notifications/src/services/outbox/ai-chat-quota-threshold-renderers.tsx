import type { EmailOutboxRow } from '@repo/db';
import { getLocalDateString } from '@repo/utils';
import { AiChatQuotaThresholdEmail } from '../../templates/ai/index.js';
import { formatDate } from '../../templates/utils/index.js';
import { NotificationType } from '../../types/notification.types.js';
import { buildAiQuotaThresholdSubject } from '../../utils/subject-builder.js';
import {
    isListingNoticeVertical,
    type ListingNoticeVertical,
    resolvePlansPricingUrl
} from './account-listing-paths.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** What the owner calls each vertical in the mail body, lowercase. */
const VERTICAL_NOUN: Readonly<Record<ListingNoticeVertical, string>> = {
    accommodation: 'alojamiento',
    venue: 'local',
    experience: 'experiencia'
};

interface ParsedPayload {
    readonly vertical: ListingNoticeVertical;
    readonly threshold: 80 | 100;
    readonly used: number;
    readonly limit: number;
    readonly resetsAt: Date;
}

function parsePayload(row: EmailOutboxRow): ParsedPayload {
    const payload: unknown = row.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('El payload del aviso de cupo de IA no es válido');
    }
    const data = payload as Record<string, unknown>;
    const resetsAt =
        typeof data.resetsAt === 'string' && ISO_INSTANT.test(data.resetsAt)
            ? new Date(data.resetsAt)
            : null;
    if (
        typeof data.vertical !== 'string' ||
        !isListingNoticeVertical(data.vertical) ||
        (data.threshold !== 80 && data.threshold !== 100) ||
        typeof data.used !== 'number' ||
        !Number.isSafeInteger(data.used) ||
        data.used < 0 ||
        typeof data.limit !== 'number' ||
        !Number.isSafeInteger(data.limit) ||
        data.limit <= 0 ||
        !resetsAt ||
        Number.isNaN(resetsAt.getTime())
    ) {
        throw new TypeError('Faltan datos requeridos del aviso de cupo de IA');
    }
    return {
        vertical: data.vertical,
        threshold: data.threshold,
        used: data.used,
        limit: data.limit,
        resetsAt
    };
}

/**
 * Renderer of the AI chat quota threshold mail (HOS-2674 D-4b). The template id
 * is a `NotificationType`, so the sender applies its TRANSACTIONAL category.
 *
 * @param input.siteUrl - Site origin used to build the plans link
 * @returns The renderer, keyed by outbox template id
 */
export function createAiChatQuotaThresholdRenderers(input: {
    readonly siteUrl: string;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        [NotificationType.AI_CHAT_QUOTA_THRESHOLD]: ({ row }) => {
            const data = parsePayload(row);
            const plansUrl = resolvePlansPricingUrl({
                siteUrl: input.siteUrl,
                vertical: data.vertical
            });
            if (!plansUrl) {
                throw new TypeError(
                    'La vertical del aviso de cupo de IA no tiene página de planes'
                );
            }
            return {
                subject: buildAiQuotaThresholdSubject({
                    threshold: data.threshold,
                    vertical: data.vertical
                }),
                react: (
                    <AiChatQuotaThresholdEmail
                        verticalName={VERTICAL_NOUN[data.vertical]}
                        threshold={data.threshold}
                        used={data.used}
                        limit={data.limit}
                        resetDate={formatDate({
                            dateString: getLocalDateString({ instant: data.resetsAt })
                        })}
                        plansUrl={plansUrl}
                    />
                )
            };
        }
    };
}
