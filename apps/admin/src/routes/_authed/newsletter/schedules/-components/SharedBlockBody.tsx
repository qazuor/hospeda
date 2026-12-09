import { Fragment, type Ref, useMemo } from 'react';
import {
    RichTextEditor,
    type RichTextEditorHandle,
    type TiptapDocument
} from '@/components/newsletter/RichTextEditor';
import { useTranslations } from '@/hooks/use-translations';
import type { ScheduleLocale } from './schedule-content';
import { scheduleKey } from './schedule-ui';

type Node = TiptapDocument['content'][number];

function SharedTextEditor({
    editorRef,
    content,
    disabled,
    onChange
}: Readonly<{
    editorRef?: Ref<RichTextEditorHandle>;
    content: string | null;
    disabled: boolean;
    onChange: (doc: TiptapDocument) => void;
}>) {
    const { t } = useTranslations();
    // Keep the controlled value stable while another segment or form field changes.
    // Otherwise RichTextEditor can replace a local edit before its debounce emits.
    const value = useMemo(
        () => (content ? (JSON.parse(content) as TiptapDocument) : null),
        [content]
    );
    return (
        <RichTextEditor
            ref={editorRef}
            value={value}
            enableDynamicBlocks={false}
            disabled={disabled}
            ariaLabel={t(`${scheduleKey}.body`)}
            onChange={onChange}
        />
    );
}

function split({ value }: Readonly<{ value: TiptapDocument | null }>) {
    const segments: { before?: Node; nodes: Node[] }[] = [];
    let segment: (typeof segments)[number] = { nodes: [] };
    for (const node of value?.content ?? []) {
        if (node.type === 'dynamicBlock') {
            segments.push(segment);
            segment = { before: node, nodes: [] };
        } else {
            segment.nodes.push(node);
        }
    }
    return [...segments, segment];
}

/** Edit translated text in place without exposing configuration for shared root-level blocks. */
export function SharedBlockBody({
    editorRef,
    value,
    canonical,
    disabled,
    onChange
}: Readonly<{
    editorRef?: Ref<RichTextEditorHandle>;
    value: TiptapDocument | null;
    canonical: ScheduleLocale;
    disabled: boolean;
    onChange: (update: (current: TiptapDocument | null) => TiptapDocument) => void;
}>) {
    const { t } = useTranslations();
    return split({ value }).map(({ before, nodes }) => {
        const key = before?.attrs?.blockKey;
        return (
            <Fragment key={String(key ?? 'start')}>
                {before && (
                    <p className="rounded-md border bg-muted p-3 text-sm">
                        {t(`${scheduleKey}.sharedBlock`, {
                            locale: t(`${scheduleKey}.locale.${canonical}`)
                        })}
                        <span className="ml-2 text-muted-foreground">{key}</span>
                    </p>
                )}
                <SharedTextEditor
                    editorRef={editorRef}
                    content={nodes.length ? JSON.stringify({ type: 'doc', content: nodes }) : null}
                    disabled={disabled}
                    onChange={(doc) =>
                        onChange((current) => ({
                            type: 'doc',
                            content: split({ value: current }).flatMap((segment) => [
                                ...(segment.before ? [segment.before] : []),
                                ...(segment.before?.attrs?.blockKey === key
                                    ? doc.content
                                    : segment.nodes)
                            ])
                        }))
                    }
                />
            </Fragment>
        );
    });
}
