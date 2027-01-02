import type { NewsletterCampaign, NewsletterContentTypeEnum } from '@repo/schemas';
import { CreateNewsletterCampaignSchema, NewsletterCampaignLocaleFilterEnum } from '@repo/schemas';
import { z } from 'zod';
import { useTranslations } from '@/hooks/use-translations';
import { checkPayload, refusalOr, useAppForm } from '@/lib/forms';

/** Form state keeps the rich document opaque to avoid excessive recursive inference. */
export interface CampaignFormValues {
    title: string;
    subject: string;
    localeFilter: NewsletterCampaignLocaleFilterEnum;
    contentType: NewsletterContentTypeEnum | null;
    bodyJson: unknown;
}

/** Build initial editor values from the saved campaign. */
export function buildCampaignDefaults({
    campaign
}: {
    readonly campaign?: NewsletterCampaign;
}): CampaignFormValues {
    return {
        title: campaign?.title ?? '',
        subject: campaign?.subject ?? '',
        localeFilter: campaign?.localeFilter ?? NewsletterCampaignLocaleFilterEnum.ALL,
        contentType: campaign?.contentType ?? null,
        bodyJson: campaign?.bodyJson ?? null
    };
}

/** Normalize an empty editor to the persisted TipTap document shape. */
export function buildCampaignBody({
    raw
}: {
    readonly raw: unknown;
}): NewsletterCampaign['bodyJson'] {
    if (raw && typeof raw === 'object' && 'type' in raw && raw.type === 'doc') {
        return raw as NewsletterCampaign['bodyJson'];
    }
    return { type: 'doc', content: [] };
}

/** Stable snapshot used to avoid saving an unchanged document. */
export function campaignSnapshot({ value }: { readonly value: CampaignFormValues }): string {
    return JSON.stringify([
        value.title,
        value.subject,
        value.localeFilter,
        value.contentType,
        buildCampaignBody({ raw: value.bodyJson })
    ]);
}

/** Everything of the editor form but what a save does, which its screen owns. */
export function useCampaignDoorOptions({ campaign }: { readonly campaign?: NewsletterCampaign }) {
    const { t } = useTranslations();
    const check = checkPayload({
        schema: CreateNewsletterCampaignSchema,
        t: t as (key: string, params?: Record<string, unknown>) => string
    });
    return {
        schema: z.custom<CampaignFormValues>().superRefine((value, ctx) => {
            check({ ...value, bodyJson: buildCampaignBody({ raw: value.bodyJson }) }, ctx);
        }),
        defaultValues: buildCampaignDefaults({ campaign }),
        resetOnSuccess: false,
        onSaveError: ({ error }: { readonly error: unknown }) =>
            refusalOr({
                error,
                t,
                fallback: t('admin-common.errorBoundary.generic.description')
            })
    };
}

/** The save door of the editor: validation, refusal notice and submit. */
export function useCampaignEditorDoor({
    campaign,
    onSubmit
}: {
    readonly campaign?: NewsletterCampaign;
    readonly onSubmit: (value: CampaignFormValues) => Promise<void>;
}) {
    return useAppForm({ ...useCampaignDoorOptions({ campaign }), onSave: onSubmit });
}

/** Typed form factory shared with the extracted field components. */
export function useCampaignEditorForm(input: Parameters<typeof useCampaignEditorDoor>[0]) {
    return useCampaignEditorDoor(input).form;
}

/** Concrete form API, inferred once instead of duplicating TanStack generics. */
export type CampaignEditorForm = ReturnType<typeof useCampaignEditorForm>;

/** Autosave feedback states. */
export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error';
