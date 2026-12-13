/**
 * Default prompt texts of the `whatsapp_transcription` feature (HOS-2923).
 *
 * A speech-to-text model receives audio, not a system prompt, so neither text
 * below is ever sent. They exist because `DEFAULT_PROMPTS` and `DEFAULT_RULES`
 * are exhaustive over `AiFeature` and the admin prompt editor shows every
 * feature: the texts tell the operator that editing them has no effect.
 *
 * @module ai-core/engine/transcription-prompt
 */

/** Content placeholder shown in the prompt editor for the transcription feature. */
export const WHATSAPP_TRANSCRIPTION_PROMPT =
    'Not used. The WhatsApp voice-note transcription sends the audio to a speech-to-text model with the language set to the user locale (Spanish, "es"); no system prompt is sent, so editing this text has no effect.';

/** Rules placeholder shown in the prompt editor for the transcription feature. */
export const WHATSAPP_TRANSCRIPTION_RULES =
    'Not used. The transcript is handed to the WhatsApp assistant as the user message, and the assistant rules apply there: they refuse anything outside the assistant role. These rules must not be edited expecting an effect.';
