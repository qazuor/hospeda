/**
 * Interactive list messages of the WhatsApp Cloud API (HOS-2971): Meta's
 * limits and the schema every list is validated with before it is sent. One
 * section per message, which is all the «menu» needs.
 *
 * @module whatsapp/channel/whatsapp-list
 */

import { z } from 'zod';

/** Meta limit: characters in the body of an interactive list message. */
export const WHATSAPP_LIST_BODY_LIMIT = 1024;

/** Meta limit: characters in the button that opens a list. */
export const WHATSAPP_LIST_BUTTON_LIMIT = 20;

/** Meta limit: characters in a list section title. */
export const WHATSAPP_LIST_SECTION_TITLE_LIMIT = 24;

/** Meta limit: rows in one list message (all sections together). */
export const WHATSAPP_LIST_MAX_ROWS = 10;

/** Meta limit: characters in a list row title. */
export const WHATSAPP_LIST_ROW_TITLE_LIMIT = 24;

/** Meta limit: characters in a list row description. */
export const WHATSAPP_LIST_ROW_DESCRIPTION_LIMIT = 72;

/** Meta limit: characters in a list row id. */
export const WHATSAPP_LIST_ROW_ID_LIMIT = 200;

/** One row of an interactive list. */
export interface WhatsAppListRow {
    readonly id: string;
    readonly title: string;
    readonly description?: string;
}

/** An interactive list message with a single section (HOS-2971). */
export interface WhatsAppListMessage {
    readonly body: string;
    /** Text of the button that opens the list. */
    readonly buttonText: string;
    readonly sectionTitle: string;
    readonly rows: readonly WhatsAppListRow[];
}

/** Validates a list message against Meta's limits. */
export const WhatsAppListMessageSchema = z.object({
    body: z.string().min(1).max(WHATSAPP_LIST_BODY_LIMIT),
    buttonText: z.string().min(1).max(WHATSAPP_LIST_BUTTON_LIMIT),
    sectionTitle: z.string().min(1).max(WHATSAPP_LIST_SECTION_TITLE_LIMIT),
    rows: z
        .array(
            z.object({
                id: z.string().min(1).max(WHATSAPP_LIST_ROW_ID_LIMIT),
                title: z.string().min(1).max(WHATSAPP_LIST_ROW_TITLE_LIMIT),
                description: z.string().min(1).max(WHATSAPP_LIST_ROW_DESCRIPTION_LIMIT).optional()
            })
        )
        .min(1)
        .max(WHATSAPP_LIST_MAX_ROWS)
});
