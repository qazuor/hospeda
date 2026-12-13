/**
 * What the model must know about confirmations it never sees (HOS-2901,
 * HOS-2902).
 *
 * Enviar / Cancelar taps are resolved without the model, so by default the
 * model neither knows a preview is waiting nor that a tap already ran. Two
 * pure builders close that gap:
 * - {@link buildButtonOutcomeNote}: the history line stored when a button was
 *   resolved.
 * - {@link buildPendingContext}: a per-turn block appended to the system
 *   prompt while previews are waiting.
 *
 * SECURITY: both texts are built ONLY from constants. A preview's stored text
 * can carry third-party words (a guest's message, a provider name; see
 * `display-text.ts`), and this text lands in the system prompt and in an
 * assistant-role history row, so none of it is ever quoted here. The model is
 * told the KIND of action that is waiting (from the tool name, mapped through
 * {@link ACTION_LABELS}) and nothing else. The model is also given no way to
 * confirm: only a button tap runs a write (see `confirmation-resolver.ts`).
 *
 * @module whatsapp/agent/conversation-context
 */

import type { ButtonReplyOutcome } from './confirmation-resolver';

/** Marker that tells a system note apart from something the user typed. */
export const SYSTEM_NOTE_PREFIX = '[Aviso del sistema]';

/**
 * Defangs the system-note marker in text the user typed (HOS-2903). A `user`
 * history row is the owner's own words, so one that opens with the marker must
 * never read as a system note: a leading quote mark makes it visibly different
 * while keeping the words.
 *
 * @param input - `text`: what the user typed (or a stored `user` row).
 * @returns The text, unchanged unless it starts with the marker.
 */
export function neutralizeSystemMarker(input: { readonly text: string }): string {
    const trimmed = input.text.trimStart();
    return trimmed.startsWith(SYSTEM_NOTE_PREFIX) ? `"${trimmed}"` : input.text;
}

/** Most pending actions listed in the prompt; the rest are counted. */
export const MAX_PENDING_LISTED = 5;

/** Trusted, fixed description of each write tool's action. */
const ACTION_LABELS: Readonly<Record<string, string>> = {
    reply_inquiry: 'una respuesta a una consulta de un huésped',
    reply_review: 'una respuesta pública a una reseña de un alojamiento',
    update_listing_basic: 'un cambio en los datos de un alojamiento',
    update_listing_amenities: 'un cambio en las comodidades de un alojamiento',
    set_listing_publication: 'un cambio en la publicación de un alojamiento',
    create_listing: 'la creación de un alojamiento',
    confirm_benefit_usage: 'la confirmación de un beneficio usado',
    reject_benefit_usage: 'el rechazo de un beneficio usado',
    undo_benefit_rejection: 'deshacer el rechazo de un beneficio'
};

const GENERIC_LABEL = 'una acción';

/** A preview still awaiting a tap: only its tool name is ever used. */
export interface PendingPreview {
    readonly toolName: string;
}

/** The fixed label of a tool; unknown names read as a generic action. */
function labelOf(toolName: string | undefined): string {
    if (toolName !== undefined && Object.hasOwn(ACTION_LABELS, toolName)) {
        return ACTION_LABELS[toolName] as string;
    }
    return GENERIC_LABEL;
}

/**
 * Builds the assistant-side history line recording a button tap.
 *
 * @param input - What the tap came to and the tool of the action, when known.
 * @returns The note to store. Constant text only.
 */
export function buildButtonOutcomeNote(input: {
    readonly outcome: ButtonReplyOutcome;
    readonly toolName?: string | undefined;
}): string {
    const label = labelOf(input.toolName);
    switch (input.outcome) {
        case 'sent':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó Enviar y la acción se ejecutó (${label}): el cambio quedó guardado.`;
        case 'cancelled':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó Cancelar (${label}): la acción se descartó y no se hizo ningún cambio.`;
        case 'failed':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó Enviar (${label}) pero la acción no se pudo completar: no se hizo ningún cambio.`;
        case 'expired':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó un botón de una acción vencida o ya resuelta: no se hizo nada.`;
    }
}

/**
 * Builds the assistant-side history line recording a quota notice the system
 * sent on its own (HOS-2903), so the next turn can explain it when asked.
 *
 * SECURITY: `noticeText` is rendered by `copy.ts` from numbers and URLs of
 * ours; it is never user or third-party text, which is why it may be quoted.
 *
 * @param input - `noticeText`: the exact notice that left.
 * @returns The note to store.
 */
export function buildQuotaNoticeNote(input: { readonly noticeText: string }): string {
    return `${SYSTEM_NOTE_PREFIX} El sistema le envió al usuario este aviso sobre su cupo de consultas de WhatsApp (no lo escribió el usuario ni vos): "${input.noticeText}"`;
}

/**
 * Builds the system-prompt block for the previews waiting for a tap.
 *
 * @param input - The user's live previews, oldest first.
 * @returns The block, or `''` when nothing is pending. Constant text only.
 */
export function buildPendingContext(input: {
    readonly pending: readonly PendingPreview[];
}): string {
    if (input.pending.length === 0) return '';
    const listed = input.pending
        .slice(0, MAX_PENDING_LISTED)
        .map((item, index) => `${index + 1}. ${labelOf(item.toolName)}`);
    const left = input.pending.length - MAX_PENDING_LISTED;
    if (left > 0) listed.push(`y ${left} más`);
    return [
        'ESTADO ACTUAL (lo agrega el sistema, no el usuario):',
        `Hay ${input.pending.length} vista(s) previa(s) preparada(s) esperando que el usuario toque Enviar o Cancelar:`,
        ...listed,
        'Reglas para este estado:',
        '- Algo SÍ está preparado: nunca digas que no se preparó nada ni que la acción no existe.',
        '- Solo los botones Enviar y Cancelar confirman o descartan. Un "sí", "dale" u "ok" escrito NO confirma nada y vos no podés confirmar.',
        '- Si el usuario escribe una afirmación, explicale que tiene que tocar Enviar en el mensaje de la vista previa (o Cancelar para descartarlo).',
        '- No vuelvas a preparar el mismo cambio salvo que el usuario pida otro distinto o diga que ya no ve los botones.'
    ].join('\n');
}
