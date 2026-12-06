import { z } from 'zod';
import { readEditorAiAvailability } from '../../../services/ai-service.factory';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Exposes configuration availability without exposing settings or credentials. */
export const protectedEditorAiAvailabilityRoute = createProtectedRoute({
    method: 'get',
    path: '/editor-availability',
    summary: 'Check editor AI availability',
    description: 'Reports whether AI text improvement and translation are configured.',
    tags: ['AI'],
    emailUnverifiedOperation: 'READ_OWN',
    responseSchema: z.object({ textImprove: z.boolean(), translate: z.boolean() }),
    handler: (ctx) => {
        ctx.header('Cache-Control', 'private, no-store');
        return readEditorAiAvailability();
    }
});
