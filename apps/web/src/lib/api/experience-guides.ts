/**
 * @file experience-guides.ts
 * @description Typed calls to the owner's guide team (HOS-1040). The photo goes
 * through a multipart upload, which `apiClient` (JSON only) cannot send.
 *
 * @module lib/api/experience-guides
 */

import type { ExperienceGuide, ExperienceGuideCreate, ExperienceGuidePatch } from '@repo/schemas';
import { getApiUrl } from '@/lib/env';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PATH = '/api/v1/protected/experience-guides';
const guidePath = (guideId: string) => `${PATH}/${encodeURIComponent(guideId)}`;

/** Owner operations on guides. */
export const experienceGuidesApi = {
    list: () =>
        apiClient.getProtected<{ readonly items: readonly ExperienceGuide[] }>({ path: PATH }),
    create: ({ body }: { readonly body: ExperienceGuideCreate }) =>
        apiClient.postProtected<ExperienceGuide>({ path: PATH, body }),
    patch: ({ guideId, body }: { readonly guideId: string; readonly body: ExperienceGuidePatch }) =>
        apiClient.patch<ExperienceGuide>({ path: guidePath(guideId), body }),
    remove: ({ guideId }: { readonly guideId: string }) =>
        apiClient.delete({ path: guidePath(guideId) }),
    removePhoto: ({ guideId }: { readonly guideId: string }) =>
        apiClient.delete({ path: `${guidePath(guideId)}/photo` }),
    uploadPhoto: async ({
        guideId,
        file
    }: {
        readonly guideId: string;
        readonly file: File;
    }): Promise<ApiResult<ExperienceGuide>> => {
        const form = new FormData();
        form.set('file', file);
        try {
            const response = await fetch(`${getApiUrl()}${guidePath(guideId)}/photo`, {
                method: 'POST',
                body: form,
                credentials: 'include'
            });
            const payload = (await response.json()) as {
                readonly data?: ExperienceGuide;
                readonly error?: { readonly code?: string; readonly message?: string };
            };
            if (response.ok && payload.data) return { ok: true, data: payload.data };
            return {
                ok: false,
                error: {
                    status: response.status,
                    code: payload.error?.code,
                    message: payload.error?.message ?? 'Upload failed'
                }
            };
        } catch {
            return { ok: false, error: { status: 0, code: 'NETWORK_ERROR', message: 'Network' } };
        }
    }
};
