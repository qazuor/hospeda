import {
    type CreateNewsletterScheduleVersion,
    DynamicBlockConfigSchema,
    type NewsletterContentTypeEnum,
    type NewsletterScheduleBody,
    NewsletterScheduleLocaleSchema,
    NewsletterScheduleSendModeEnum,
    type NewsletterScheduleVersion,
    NewsletterSoftCapPolicyEnum
} from '@repo/schemas';
import type { TiptapDocument } from '@/components/newsletter/RichTextEditor';

/** Supported locale identifier for the template editor. */
export type ScheduleLocale = NewsletterScheduleBody['locale'];

/** Available languages shown in the editor. */
export const scheduleLocales = NewsletterScheduleLocaleSchema.options;

/** Form fields for a single localized newsletter body. */
export type BodyDraft = Readonly<{
    subject: string;
    publicName: string;
    bodyJson: TiptapDocument | null;
}>;

/** Editable version data, including incomplete localized drafts. */
export type ContentDraft = Readonly<{
    segmentBy?: NewsletterScheduleVersion['segmentBy'];
    contentType: NewsletterContentTypeEnum | '';
    softCapPolicy: NewsletterSoftCapPolicyEnum;
    catchUp: string;
    enabledLocales: readonly ScheduleLocale[];
    bodies: Readonly<Partial<Record<ScheduleLocale, BodyDraft>>>;
}>;

/** Empty body values for a newly enabled locale. */
export const emptyBody: BodyDraft = { subject: '', publicName: '', bodyJson: null };

/** Initialize the editor from the current version, or from new-template defaults. */
export function contentDraft({
    version,
    bodies = []
}: Readonly<{
    version?: NewsletterScheduleVersion;
    bodies?: readonly NewsletterScheduleBody[];
}>): ContentDraft {
    return {
        contentType: version?.contentType ?? '',
        segmentBy: version?.segmentBy,
        softCapPolicy: version?.softCapPolicy ?? NewsletterSoftCapPolicyEnum.RESPECT,
        catchUp: String(version?.catchUpWindowHours ?? ''),
        enabledLocales: version?.enabledLocales ?? ['es'],
        bodies: Object.fromEntries(
            bodies.map(({ locale, subject, publicName, bodyJson }) => [
                locale,
                { subject, publicName, bodyJson }
            ])
        )
    };
}

function hasContent({ doc }: Readonly<{ doc?: TiptapDocument | null }>): boolean {
    return !!doc?.content.some((node) => node.type !== 'paragraph' || !!node.content?.length);
}

/** Inspect locale documents and derive authoritative settings without minting block keys. */
export function inspectContent({ value }: Readonly<{ value: ContentDraft }>) {
    const populated = value.enabledLocales.filter((locale) =>
        hasContent({ doc: value.bodies[locale]?.bodyJson })
    );
    const missing = value.enabledLocales.filter((locale) => !populated.includes(locale));
    const canonical = value.enabledLocales[0];
    const canonicalNodes = canonical
        ? (value.bodies[canonical]?.bodyJson?.content ?? []).filter(
              (node) => node.type === 'dynamicBlock'
          )
        : [];
    const keys = new Set(canonicalNodes.map((node) => node.attrs?.blockKey));
    const mismatch = populated.filter((locale) => {
        const nodes =
            value.bodies[locale]?.bodyJson?.content.filter(
                (node) => node.type === 'dynamicBlock'
            ) ?? [];
        const localeKeys = new Set(nodes.map((node) => node.attrs?.blockKey));
        return (
            localeKeys.size !== keys.size ||
            nodes.length !== localeKeys.size ||
            [...localeKeys].some((key) => !keys.has(key))
        );
    });
    const blocks = canonicalNodes.flatMap((node) => {
        try {
            const parsed = DynamicBlockConfigSchema.safeParse({
                ...JSON.parse(String(node.attrs?.config)),
                blockKey: node.attrs?.blockKey
            });
            return parsed.success ? [parsed.data] : [];
        } catch {
            return [];
        }
    });
    return {
        missing,
        mismatch,
        canonical,
        canonicalNodes,
        blocks,
        invalidBlocks: blocks.length !== canonicalNodes.length
    };
}

/** Synchronize a locale's block references, retaining text and existing block positions. */
export function synchronizeBlocks({
    value,
    locale
}: Readonly<{ value: ContentDraft; locale: ScheduleLocale }>): ContentDraft {
    const { canonicalNodes } = inspectContent({ value });
    const remaining = new Map(canonicalNodes.map((node) => [node.attrs?.blockKey, node]));
    const body = value.bodies[locale] ?? emptyBody;
    const content = (body.bodyJson?.content ?? []).flatMap((node) => {
        if (node.type !== 'dynamicBlock') return [node];
        const key = node.attrs?.blockKey;
        const replacement = remaining.get(key);
        remaining.delete(key);
        return replacement ? [replacement] : [];
    });
    return {
        ...value,
        bodies: {
            ...value.bodies,
            [locale]: {
                ...body,
                bodyJson: { type: 'doc', content: [...content, ...remaining.values()] }
            }
        }
    };
}

/** Build the input for shared schema validation from the editable locale data. */
export function versionPayload({ value }: Readonly<{ value: ContentDraft }>) {
    const { blocks } = inspectContent({ value });
    const authoritative = new Map(blocks.map((block) => [block.blockKey, block]));
    const bodies = value.enabledLocales.flatMap((locale) => {
        const body = value.bodies[locale];
        if (!body || !hasContent({ doc: body.bodyJson }) || !body.bodyJson) return [];
        // Localized nodes reference shared settings by key; the wire document includes them.
        const content = body.bodyJson.content.map((node) => {
            const block = authoritative.get(String(node.attrs?.blockKey));
            return node.type === 'dynamicBlock' && block
                ? { ...node, attrs: { ...node.attrs, config: JSON.stringify(block) } }
                : node;
        });
        return [
            {
                locale,
                subject: body.subject,
                publicName: body.publicName,
                bodyJson: { type: 'doc' as const, content }
            }
        ];
    });
    return {
        sendMode: NewsletterScheduleSendModeEnum.AUTO,
        softCapPolicy: value.softCapPolicy,
        contentType: value.contentType,
        segmentBy: value.segmentBy,
        enabledLocales: [...value.enabledLocales],
        catchUpWindowHours: value.catchUp ? Number(value.catchUp) : undefined,
        blocks,
        bodies
    } satisfies Omit<CreateNewsletterScheduleVersion, 'contentType'> & {
        readonly contentType: ContentDraft['contentType'];
    };
}
