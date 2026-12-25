import { z } from 'zod';

/**
 * Meta WhatsApp Cloud API webhook payload (HOS-2185 spec §6.3, NG-4).
 *
 * Only the parts the assistant reads are typed: inbound text messages,
 * interactive button replies, audio messages (HOS-2923), delivery statuses and
 * contacts. Every object is
 * loose so fields Meta adds later are kept, and optional fields accept `null`
 * because Meta sends `null` for absent values. Message types the assistant
 * does not handle (image, video, location, …) are kept as `type: 'other'` with
 * their `originalType`, so the processor can answer "text only" instead of
 * the whole batch failing validation.
 *
 * @module entities/whatsapp/whatsapp-webhook
 */

/** Message types the assistant handles; anything else becomes `other`. */
const HANDLED_MESSAGE_TYPES = ['text', 'interactive', 'audio'] as const;

/** Longest media id the inbound row stores (`media_id varchar(255)`). */
const MEDIA_ID_MAX_LENGTH = 255;

/** Fields shared by every inbound message. */
const WhatsAppMessageBaseShape = {
    /** Sender `wa_id` (digits, no `+`). */
    from: z.string().min(1),
    /** Meta message id (`wamid.…`), the idempotency key. */
    id: z.string().min(1),
    /** Unix seconds, as a string. */
    timestamp: z.string().min(1),
    /** Present when the message replies to one of ours. */
    context: z.looseObject({ from: z.string().nullish(), id: z.string().nullish() }).nullish()
};

/** An inbound text message. */
export const WhatsAppTextMessageSchema = z.looseObject({
    ...WhatsAppMessageBaseShape,
    type: z.literal('text'),
    text: z.looseObject({ body: z.string() })
});

/**
 * An inbound interactive reply: a button reply (confirmations) or a list reply
 * (HOS-2971, the «menu» list rows). Both carry the id we set on the row.
 */
export const WhatsAppInteractiveMessageSchema = z.looseObject({
    ...WhatsAppMessageBaseShape,
    type: z.literal('interactive'),
    interactive: z.looseObject({
        type: z.string(),
        button_reply: z.looseObject({ id: z.string(), title: z.string() }).nullish(),
        list_reply: z
            .looseObject({
                id: z.string(),
                title: z.string(),
                description: z.string().nullish()
            })
            .nullish()
    })
});

/**
 * An inbound audio message (HOS-2923). A voice note recorded in WhatsApp has
 * `voice: true` and `mime_type: 'audio/ogg; codecs=opus'`. The payload carries
 * no duration and no URL: the media is fetched later by its `id`.
 */
export const WhatsAppAudioMessageSchema = z.looseObject({
    ...WhatsAppMessageBaseShape,
    type: z.literal('audio'),
    audio: z.looseObject({
        /** Meta media id, resolved to a short-lived URL through the Graph API. */
        id: z.string().min(1).max(MEDIA_ID_MAX_LENGTH),
        mime_type: z.string().nullish(),
        voice: z.boolean().nullish()
    })
});

/** Any message type the assistant does not handle. */
export const WhatsAppOtherMessageSchema = z.looseObject({
    ...WhatsAppMessageBaseShape,
    type: z.literal('other'),
    /** The type Meta reported (e.g. `image`). */
    originalType: z.string()
});

/** Whether a raw audio message carries a usable media id (non-empty, at most 255 chars). */
function hasAudioMediaId(raw: object): boolean {
    const audio = (raw as { readonly audio?: unknown }).audio;
    if (typeof audio !== 'object' || audio === null) return false;
    const id = (audio as { readonly id?: unknown }).id;
    return typeof id === 'string' && id.length > 0 && id.length <= MEDIA_ID_MAX_LENGTH;
}

/**
 * One inbound message, discriminated by `type`. Unhandled types are rewritten
 * to `other` before validation, keeping the original as `originalType`; so is
 * an `audio` without a media id (HOS-2923).
 */
export const WhatsAppInboundMessageSchema = z.preprocess(
    (raw) => {
        if (typeof raw !== 'object' || raw === null || !('type' in raw)) {
            return raw;
        }
        const { type } = raw as { readonly type: unknown };
        if (type === 'audio' && !hasAudioMediaId(raw)) {
            // An audio with no media id cannot be fetched: it degrades to
            // `other` (answered as non-text) instead of failing the whole batch.
            return { ...raw, type: 'other', originalType: 'audio' };
        }
        if (
            typeof type !== 'string' ||
            (HANDLED_MESSAGE_TYPES as readonly string[]).includes(type)
        ) {
            return raw;
        }
        return { ...raw, type: 'other', originalType: type };
    },
    z.discriminatedUnion('type', [
        WhatsAppTextMessageSchema,
        WhatsAppInteractiveMessageSchema,
        WhatsAppAudioMessageSchema,
        WhatsAppOtherMessageSchema
    ])
);

/** Delivery status values Meta reports for an outbound message. */
export const WhatsAppDeliveryStatusSchema = z.enum(['sent', 'delivered', 'read', 'failed']);

/** A delivery status callback for one outbound message. */
export const WhatsAppStatusSchema = z.looseObject({
    /** The outbound `wamid.…` this status refers to. */
    id: z.string().min(1),
    status: WhatsAppDeliveryStatusSchema,
    /** Unix seconds, as a string. */
    timestamp: z.string().min(1),
    recipient_id: z.string().min(1),
    /**
     * HOS-3020: what Meta charges for this message, sent on the `sent` callback
     * and on one of `delivered`/`read`. An unexpected shape reads as absent, so
     * it never rejects the whole batch.
     */
    pricing: z
        .looseObject({
            billable: z.boolean().nullish(),
            category: z.string().nullish(),
            type: z.string().nullish()
        })
        .nullish()
        .catch(null),
    errors: z.array(z.looseObject({ code: z.number().nullish() })).nullish()
});

/** A contact entry; `wa_id` is the sender's WhatsApp id. */
export const WhatsAppContactSchema = z.looseObject({
    wa_id: z.string().min(1),
    profile: z.looseObject({ name: z.string().nullish() }).nullish()
});

/** The `value` of one `messages` change. */
export const WhatsAppChangeValueSchema = z.looseObject({
    messaging_product: z.string().nullish(),
    metadata: z
        .looseObject({
            display_phone_number: z.string().nullish(),
            phone_number_id: z.string().nullish()
        })
        .nullish(),
    contacts: z.array(WhatsAppContactSchema).nullish(),
    messages: z.array(WhatsAppInboundMessageSchema).nullish(),
    statuses: z.array(WhatsAppStatusSchema).nullish()
});

/** One change inside an entry. */
export const WhatsAppChangeSchema = z.looseObject({
    field: z.string(),
    value: WhatsAppChangeValueSchema
});

/** One entry (one WhatsApp Business Account) of a webhook batch. */
export const WhatsAppEntrySchema = z.looseObject({
    id: z.string(),
    changes: z.array(WhatsAppChangeSchema)
});

/**
 * The full webhook POST body. Meta may batch several entries and several
 * messages per change.
 */
export const WhatsAppWebhookPayloadSchema = z.looseObject({
    object: z.literal('whatsapp_business_account'),
    entry: z.array(WhatsAppEntrySchema)
});

/** Parsed webhook POST body. */
export type WhatsAppWebhookPayload = z.infer<typeof WhatsAppWebhookPayloadSchema>;
/** One parsed inbound message. */
export type WhatsAppInboundMessage = z.infer<typeof WhatsAppInboundMessageSchema>;
/** One parsed delivery status. */
export type WhatsAppStatus = z.infer<typeof WhatsAppStatusSchema>;
/** Delivery status value. */
export type WhatsAppDeliveryStatus = z.infer<typeof WhatsAppDeliveryStatusSchema>;
