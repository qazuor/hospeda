import { useEffect, useState } from 'react';
import {
    type EditorAiAvailability,
    getEditorAiAvailability
} from '@/lib/api/editor-ai-availability';

/** Reads configuration after hydration. A failed check leaves the actions usable. */
export function useEditorAiAvailability(feature: keyof EditorAiAvailability) {
    const [state, setState] = useState<'loading' | 'available' | 'unavailable'>('loading');
    useEffect(() => {
        let active = true;
        async function load() {
            let availability: EditorAiAvailability | undefined;
            try {
                availability = await getEditorAiAvailability();
            } catch {
                // A failed read is not evidence that the feature is unconfigured.
            }
            if (active) setState(availability?.[feature] === false ? 'unavailable' : 'available');
        }
        void load();
        return () => {
            active = false;
        };
    }, [feature]);
    return state;
}
