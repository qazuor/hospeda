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
 * The model is told the truth but never given a way to confirm: only a button
 * tap runs a write (see `confirmation-resolver.ts`).
 *
 * @module whatsapp/agent/conversation-context
 */

import type { ButtonReplyOutcome } from './confirmation-resolver';

/** Longest preview quoted back to the model. */
const MAX_PREVIEW_CHARS = 800;

/** Marker that tells a system note apart from something the user typed. */
export const SYSTEM_NOTE_PREFIX = '[Aviso del sistema]';

/** A preview still awaiting a tap. */
export interface PendingPreview {
    readonly toolName: string;
    readonly previewText: string;
}

const clip = (text: string): string =>
    text.length > MAX_PREVIEW_CHARS ? `${text.slice(0, MAX_PREVIEW_CHARS)}...` : text;

const quote = (text: string): string => `«${clip(text.trim())}»`;

/**
 * Builds the assistant-side history line recording a button tap.
 *
 * @param input - What the tap came to and the preview it was about (when known).
 * @returns The note to store.
 */
export function buildButtonOutcomeNote(input: {
    readonly outcome: ButtonReplyOutcome;
    readonly previewText?: string | undefined;
}): string {
    const about = input.previewText ? ` Vista previa: ${quote(input.previewText)}` : '';
    switch (input.outcome) {
        case 'sent':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó Enviar y la acción se ejecutó: el cambio quedó guardado.${about}`;
        case 'cancelled':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó Cancelar: la acción se descartó y no se hizo ningún cambio.${about}`;
        case 'failed':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó Enviar pero la acción no se pudo completar: no se hizo ningún cambio.${about}`;
        case 'expired':
            return `${SYSTEM_NOTE_PREFIX} El usuario tocó un botón de una acción vencida o ya resuelta: no se hizo nada.`;
    }
}

/**
 * Builds the system-prompt block for the previews waiting for a tap.
 *
 * @param input - The user's live previews, oldest first.
 * @returns The block, or `''` when nothing is pending.
 */
export function buildPendingContext(input: {
    readonly pending: readonly PendingPreview[];
}): string {
    if (input.pending.length === 0) return '';
    const list = input.pending
        .map((item, index) => `${index + 1}. ${quote(item.previewText)}`)
        .join('\n');
    return [
        'ESTADO ACTUAL (lo agrega el sistema, no el usuario):',
        `Hay ${input.pending.length} vista(s) previa(s) preparada(s) esperando que el usuario toque Enviar o Cancelar:`,
        list,
        'Reglas para este estado:',
        '- Algo SÍ está preparado: nunca digas que no se preparó nada ni que la acción no existe.',
        '- Solo los botones Enviar y Cancelar confirman o descartan. Un "sí", "dale" u "ok" escrito NO confirma nada y vos no podés confirmar.',
        '- Si el usuario escribe una afirmación, explicale que tiene que tocar Enviar en el mensaje de la vista previa (o Cancelar para descartarlo).',
        '- No vuelvas a preparar el mismo cambio salvo que el usuario pida otro distinto o diga que ya no ve los botones.'
    ].join('\n');
}
