import { apiClient } from './client';

/** Configuration availability for the editor's AI controls. */
export interface EditorAiAvailability {
    readonly textImprove: boolean;
    readonly translate: boolean;
}

let inFlight: Promise<EditorAiAvailability | undefined> | undefined;

async function readAvailability() {
    try {
        const result = await apiClient.getProtected<EditorAiAvailability>({
            path: '/api/v1/protected/ai/editor-availability'
        });
        return result.ok ? result.data : undefined;
    } finally {
        inFlight = undefined;
    }
}

/** Shares simultaneous reads from the editor's AI controls. */
export function getEditorAiAvailability(): Promise<EditorAiAvailability | undefined> {
    inFlight ??= readAvailability();
    return inFlight;
}
