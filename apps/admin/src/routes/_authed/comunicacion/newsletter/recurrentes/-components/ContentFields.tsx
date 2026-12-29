import { NewsletterContentTypeEnum, NewsletterSoftCapPolicyEnum } from '@repo/schemas';
import { type Ref, useId, useImperativeHandle, useRef, useState } from 'react';
import { RichTextEditor, type RichTextEditorHandle } from '@/components/newsletter/RichTextEditor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTranslations } from '@/hooks/use-translations';
import { SharedBlockBody } from './SharedBlockBody';
import {
    type BodyDraft,
    type ContentDraft,
    emptyBody,
    inspectContent,
    type ScheduleLocale,
    scheduleLocales,
    synchronizeBlocks
} from './schedule-content';
import { scheduleKey } from './schedule-ui';

/** Localized template bodies and immutable version settings. */
export function ContentFields({
    ref,
    value,
    onChange,
    disabled
}: Readonly<{
    ref?: Ref<RichTextEditorHandle>;
    value: ContentDraft;
    onChange: (next: ContentDraft | ((previous: ContentDraft) => ContentDraft)) => void;
    disabled: boolean;
}>) {
    const { t } = useTranslations();
    const id = useId();
    const [selected, setSelected] = useState<string>();
    const editors = useRef(new Set<RichTextEditorHandle>());
    const registerEditor = (editor: RichTextEditorHandle | null) => {
        if (!editor) return;
        editors.current.add(editor);
        return () => {
            editors.current.delete(editor);
        };
    };
    const flush = () => {
        for (const editor of editors.current) editor.flush();
    };
    useImperativeHandle(ref, () => ({
        flush,
        hasPendingChanges: () => [...editors.current].some((editor) => editor.hasPendingChanges())
    }));
    const report = inspectContent({ value });
    const active =
        value.enabledLocales.find((locale) => locale === selected) ?? value.enabledLocales[0];
    const updateBody = ({
        locale,
        patch
    }: Readonly<{ locale: ScheduleLocale; patch: Partial<BodyDraft> }>) => {
        onChange((previous) => ({
            ...previous,
            bodies: {
                ...previous.bodies,
                [locale]: { ...(previous.bodies[locale] ?? emptyBody), ...patch }
            }
        }));
    };
    return (
        <fieldset
            disabled={disabled}
            className="space-y-4 rounded-md border p-4"
        >
            <legend className="px-2 font-semibold">{t(`${scheduleKey}.content`)}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm">
                    {t(`${scheduleKey}.contentTypeLabel`)}
                    <select
                        className="h-9 rounded-md border bg-background px-3"
                        value={value.contentType}
                        onChange={(e) => {
                            const contentType =
                                Object.values(NewsletterContentTypeEnum).find(
                                    (item) => item === e.target.value
                                ) ?? '';
                            onChange({ ...value, contentType });
                        }}
                    >
                        <option value="">{t(`${scheduleKey}.choose`)}</option>
                        {Object.values(NewsletterContentTypeEnum).map((item) => (
                            <option
                                key={item}
                                value={item}
                            >
                                {t(`${scheduleKey}.contentType.${item}`)}
                            </option>
                        ))}
                    </select>
                </label>
                <label
                    htmlFor={`${id}-mode`}
                    className="grid gap-1 text-sm"
                >
                    {t(`${scheduleKey}.sendMode`)}
                    <Input
                        id={`${id}-mode`}
                        disabled
                        value={t(`${scheduleKey}.auto`)}
                    />
                </label>
                <label
                    htmlFor={`${id}-catch-up`}
                    className="grid gap-1 text-sm"
                >
                    {t(`${scheduleKey}.catchUp`)}
                    <Input
                        id={`${id}-catch-up`}
                        type="number"
                        min={1}
                        max={168}
                        value={value.catchUp}
                        onChange={(e) => onChange({ ...value, catchUp: e.target.value })}
                    />
                </label>
                <label className="grid gap-1 text-sm">
                    {t(`${scheduleKey}.softCap`)}
                    <select
                        className="h-9 rounded-md border bg-background px-3"
                        value={value.softCapPolicy}
                        onChange={(e) => {
                            const softCapPolicy = Object.values(NewsletterSoftCapPolicyEnum).find(
                                (item) => item === e.target.value
                            );
                            if (softCapPolicy) onChange({ ...value, softCapPolicy });
                        }}
                    >
                        {Object.values(NewsletterSoftCapPolicyEnum).map((item) => (
                            <option
                                key={item}
                                value={item}
                            >
                                {t(`${scheduleKey}.policy.${item}`)}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            <fieldset className="flex flex-wrap gap-4">
                <legend className="mb-2 font-medium text-sm">{t(`${scheduleKey}.locales`)}</legend>
                {scheduleLocales.map((locale) => (
                    <label
                        key={locale}
                        className="flex items-center gap-2 text-sm"
                    >
                        <input
                            type="checkbox"
                            checked={value.enabledLocales.includes(locale)}
                            onChange={(e) => {
                                const enabled = e.target.checked;
                                flush();
                                onChange((previous) => {
                                    const enabledLocales = enabled
                                        ? [...previous.enabledLocales, locale]
                                        : previous.enabledLocales.filter((item) => item !== locale);
                                    const promoted = enabledLocales[0];
                                    const canonical = previous.enabledLocales[0];
                                    // Move shared settings when the canonical locale changes.
                                    const draft =
                                        canonical && promoted && promoted !== canonical
                                            ? synchronizeBlocks({
                                                  value: previous,
                                                  locale: promoted
                                              })
                                            : previous;
                                    return { ...draft, enabledLocales };
                                });
                            }}
                        />
                        {t(`${scheduleKey}.locale.${locale}`)}
                    </label>
                ))}
            </fieldset>
            {report.missing.length > 0 && (
                <p
                    role="status"
                    className="text-sm"
                >
                    {t(`${scheduleKey}.warning.locale_without_body`, {
                        locales: report.missing
                            .map((locale) => t(`${scheduleKey}.locale.${locale}`))
                            .join(', ')
                    })}
                </p>
            )}
            {report.mismatch.length > 0 && (
                <p
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {t(`${scheduleKey}.mismatch`, {
                        locales: report.mismatch
                            .map((locale) => t(`${scheduleKey}.locale.${locale}`))
                            .join(', ')
                    })}
                </p>
            )}
            {active && (
                <Tabs
                    value={active}
                    onValueChange={setSelected}
                >
                    <TabsList aria-label={t(`${scheduleKey}.locales`)}>
                        {value.enabledLocales.map((locale) => (
                            <TabsTrigger
                                key={locale}
                                value={locale}
                            >
                                {t(`${scheduleKey}.locale.${locale}`)}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {value.enabledLocales.map((locale) => {
                        const body = value.bodies[locale] ?? emptyBody;
                        return (
                            <TabsContent
                                key={locale}
                                value={locale}
                                forceMount
                                hidden={active !== locale}
                                className="space-y-3"
                            >
                                <label
                                    htmlFor={`${id}-${locale}-subject`}
                                    className="grid gap-1 text-sm"
                                >
                                    {t(`${scheduleKey}.subject`)}
                                    <Input
                                        id={`${id}-${locale}-subject`}
                                        value={body.subject}
                                        maxLength={120}
                                        onChange={(e) =>
                                            updateBody({
                                                locale,
                                                patch: { subject: e.target.value }
                                            })
                                        }
                                    />
                                </label>
                                <label
                                    htmlFor={`${id}-${locale}-name`}
                                    className="grid gap-1 text-sm"
                                >
                                    {t(`${scheduleKey}.publicName`)}
                                    <Input
                                        id={`${id}-${locale}-name`}
                                        value={body.publicName}
                                        maxLength={80}
                                        onChange={(e) =>
                                            updateBody({
                                                locale,
                                                patch: { publicName: e.target.value }
                                            })
                                        }
                                    />
                                </label>
                                {report.canonical && locale !== report.canonical && !disabled && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => {
                                            flush();
                                            onChange((previous) =>
                                                synchronizeBlocks({ value: previous, locale })
                                            );
                                        }}
                                    >
                                        {t(`${scheduleKey}.syncBlocks`, {
                                            locale: t(`${scheduleKey}.locale.${report.canonical}`)
                                        })}
                                    </Button>
                                )}
                                {locale === report.canonical ? (
                                    <RichTextEditor
                                        ref={registerEditor}
                                        key="canonical"
                                        value={body.bodyJson}
                                        onChange={(bodyJson) =>
                                            updateBody({ locale, patch: { bodyJson } })
                                        }
                                        disabled={disabled}
                                        enableDynamicBlocks
                                        allowWhatsNew
                                        ariaLabel={t(`${scheduleKey}.body`)}
                                    />
                                ) : (
                                    report.canonical && (
                                        <SharedBlockBody
                                            editorRef={registerEditor}
                                            value={body.bodyJson}
                                            canonical={report.canonical}
                                            disabled={disabled}
                                            onChange={(update) =>
                                                onChange((previous) => {
                                                    const body =
                                                        previous.bodies[locale] ?? emptyBody;
                                                    return {
                                                        ...previous,
                                                        bodies: {
                                                            ...previous.bodies,
                                                            [locale]: {
                                                                ...body,
                                                                bodyJson: update(body.bodyJson)
                                                            }
                                                        }
                                                    };
                                                })
                                            }
                                        />
                                    )
                                )}
                            </TabsContent>
                        );
                    })}
                </Tabs>
            )}
        </fieldset>
    );
}
