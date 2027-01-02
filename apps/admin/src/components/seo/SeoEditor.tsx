import { type Seo, type SeoI18n, SeoSchema, type SeoTranslatedLocale } from '@repo/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/ToastProvider';
import { Textarea } from '@/components/ui/textarea';
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import {
    buildSeoFormValues,
    buildSeoI18nPayload,
    buildSeoPayload,
    buildSeoPreviewDescription,
    buildSeoPreviewTitle,
    getSeoCounterTone,
    SEO_EDITOR_LOCALES,
    SEO_LIMITS,
    type SeoEditorLocale,
    type SeoFormValues,
    type SeoLocaleFallback,
    truncateSeoPreview
} from './seo-editor.utils';

interface SeoEditorErrors {
    title?: string;
    description?: string;
}

/**
 * Per-locale editing (HOS-3170). When present, the editor shows ES/EN/PT tabs:
 * ES keeps saving `seo` through the editor's `onSave`; EN and PT save
 * `seoI18n` through this `onSave`. Entities without translated SEO omit it and see the single
 * Spanish form, as before.
 */
export interface SeoEditorTranslations {
    readonly seoI18n: SeoI18n | null | undefined;
    readonly fallbacks: Readonly<Record<SeoTranslatedLocale, SeoLocaleFallback>>;
    readonly onSave: (seoI18n: SeoI18n | null) => Promise<unknown>;
}

export interface SeoEditorProps {
    readonly seo: Seo | null | undefined;
    readonly fallbackTitle: string;
    readonly fallbackDescription: string;
    readonly previewUrl: string;
    readonly isSaving: boolean;
    readonly saveError?: string;
    readonly onSave: (seo: Seo | null) => Promise<unknown>;
    readonly translations?: SeoEditorTranslations;
}

type SeoValuesByLocale = Readonly<Record<SeoEditorLocale, SeoFormValues>>;

function buildValuesByLocale({
    seo,
    seoI18n
}: {
    readonly seo: Seo | null | undefined;
    readonly seoI18n: SeoI18n | null | undefined;
}): SeoValuesByLocale {
    return {
        es: buildSeoFormValues(seo),
        en: buildSeoFormValues(seoI18n?.en),
        pt: buildSeoFormValues(seoI18n?.pt)
    };
}

export function SeoEditor({
    fallbackDescription: spanishFallbackDescription,
    fallbackTitle: spanishFallbackTitle,
    isSaving,
    onSave,
    previewUrl: spanishPreviewUrl,
    saveError,
    seo,
    translations
}: SeoEditorProps) {
    const { addToast } = useToast();
    const { t } = useTranslations();
    const storedI18n = translations?.seoI18n;
    const [locale, setLocale] = useState<SeoEditorLocale>('es');
    const [valuesByLocale, setValuesByLocale] = useState<SeoValuesByLocale>(() =>
        buildValuesByLocale({ seo, seoI18n: storedI18n })
    );
    const [fieldErrors, setFieldErrors] = useState<SeoEditorErrors>({});

    // Server values each tab was last synced from. A refresh resets ONLY the
    // tabs whose server value changed (the one just saved), so unsaved drafts
    // in the other tabs survive a save (HOS-3170).
    const syncedValuesRef = useRef<SeoValuesByLocale>(valuesByLocale);

    useEffect(() => {
        const next = buildValuesByLocale({ seo, seoI18n: storedI18n });
        const previous = syncedValuesRef.current;
        syncedValuesRef.current = next;
        const changed = SEO_EDITOR_LOCALES.filter(
            (key) =>
                previous[key].title !== next[key].title ||
                previous[key].description !== next[key].description
        );
        if (changed.length === 0) {
            return;
        }
        setValuesByLocale((current) => {
            const updated: Record<SeoEditorLocale, SeoFormValues> = { ...current };
            for (const key of changed) {
                updated[key] = next[key];
            }
            return updated;
        });
        setFieldErrors({});
    }, [seo, storedI18n]);

    const values = valuesByLocale[locale];
    // A translated locale without its own override falls back to the copy
    // generated in THAT locale, never to the Spanish override (HOS-3170).
    const localeFallback = locale === 'es' ? undefined : translations?.fallbacks[locale];
    const fallbackTitle = localeFallback?.title ?? spanishFallbackTitle;
    const fallbackDescription = localeFallback?.description ?? spanishFallbackDescription;
    const previewUrl = localeFallback?.previewUrl ?? spanishPreviewUrl;

    const previewTitle = useMemo(
        () =>
            buildSeoPreviewTitle({
                title: values.title,
                fallbackTitle
            }),
        [fallbackTitle, values.title]
    );
    const previewDescription = useMemo(
        () =>
            buildSeoPreviewDescription({
                description: values.description,
                fallbackDescription
            }),
        [fallbackDescription, values.description]
    );

    const isAutoTitle = values.title.trim().length === 0;
    const isAutoDescription = values.description.trim().length === 0;

    const handleValueChange = (field: keyof SeoFormValues, value: string) => {
        setValuesByLocale((current) => ({
            ...current,
            [locale]: { ...current[locale], [field]: value }
        }));

        if (fieldErrors[field]) {
            setFieldErrors((current) => ({ ...current, [field]: undefined }));
        }
    };

    const handleSave = async () => {
        const payload = buildSeoPayload(values);

        if (payload) {
            const parsed = SeoSchema.safeParse(payload);

            if (!parsed.success) {
                const nextErrors: SeoEditorErrors = {};

                for (const issue of parsed.error.issues) {
                    const path = issue.path[0];
                    if (path === 'title' || path === 'description') {
                        nextErrors[path] = t(issue.message as Parameters<typeof t>[0]);
                    }
                }

                setFieldErrors(nextErrors);
                return;
            }
        }

        try {
            if (locale === 'es' || !translations) {
                await onSave(payload);
            } else {
                await translations.onSave(
                    buildSeoI18nPayload({
                        synced: syncedValuesRef.current[locale],
                        locale,
                        values
                    })
                );
            }
            addToast({
                title: t('error.form.save-success'),
                message: t('error.form.save-success-message'),
                variant: 'success'
            });
        } catch (error) {
            addToast({
                title: t('error.form.save-failed'),
                message: describeError({ error, t, fallback: t('error.form.unexpected-error') }),
                variant: 'error'
            });
        }
    };

    const handleLocaleChange = (next: SeoEditorLocale) => {
        setLocale(next);
        setFieldErrors({});
    };

    return (
        <div className="space-y-6">
            {translations && (
                <div
                    className="flex items-center gap-2"
                    role="tablist"
                    aria-label={t('admin-pages.seo.localeTabs')}
                >
                    {SEO_EDITOR_LOCALES.map((option) => (
                        <Button
                            key={option}
                            type="button"
                            role="tab"
                            size="sm"
                            variant={option === locale ? 'default' : 'outline'}
                            aria-selected={option === locale}
                            data-testid={`seo-locale-${option}`}
                            onClick={() => handleLocaleChange(option)}
                        >
                            {option.toUpperCase()}
                        </Button>
                    ))}
                </div>
            )}
            {translations && locale !== 'es' && (
                <p className="text-muted-foreground text-sm">
                    {t('admin-pages.seo.translatedLocaleNote')}
                </p>
            )}
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">
                        {t('admin-pages.seo.searchEnginePreview')}
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <div className="space-y-1">
                        <div className="flex items-center gap-2">
                            <p
                                className="cursor-pointer text-lg text-primary hover:underline"
                                data-testid="seo-preview-title"
                            >
                                {truncateSeoPreview({
                                    text: previewTitle,
                                    maxLength: SEO_LIMITS.title.max + 10
                                })}
                            </p>
                            {isAutoTitle && (
                                <Badge variant="outline">
                                    {t('admin-pages.seo.autoGenerated')}
                                </Badge>
                            )}
                        </div>
                        <p className="text-green-700 text-sm dark:text-green-300">{previewUrl}</p>
                        <div className="flex items-start gap-2">
                            <p
                                className="text-muted-foreground text-sm"
                                data-testid="seo-preview-description"
                            >
                                {truncateSeoPreview({
                                    text: previewDescription,
                                    maxLength: SEO_LIMITS.description.max
                                })}
                            </p>
                            {isAutoDescription && (
                                <Badge variant="outline">
                                    {t('admin-pages.seo.autoGenerated')}
                                </Badge>
                            )}
                        </div>
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardContent className="space-y-5 pt-6">
                    <div className="space-y-2">
                        <div className="flex items-center justify-between gap-3">
                            <Label htmlFor="seo-title">{t('admin-pages.seo.metaTitle')}</Label>
                            <span
                                className={cn(
                                    'text-sm',
                                    getSeoCounterTone({
                                        length: values.title.length,
                                        min: SEO_LIMITS.title.min,
                                        max: SEO_LIMITS.title.max
                                    })
                                )}
                                data-testid="seo-title-counter"
                            >
                                {values.title.length} / {SEO_LIMITS.title.max}
                            </span>
                        </div>
                        <Input
                            id="seo-title"
                            value={values.title}
                            onChange={(event) => handleValueChange('title', event.target.value)}
                            placeholder={fallbackTitle}
                            disabled={isSaving}
                        />
                        <p className="text-muted-foreground text-xs">
                            {t('admin-pages.seo.metaTitleHint')}
                        </p>
                        {fieldErrors.title && (
                            <p className="text-destructive text-xs">{fieldErrors.title}</p>
                        )}
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between gap-3">
                            <Label htmlFor="seo-description">
                                {t('admin-pages.seo.metaDescription')}
                            </Label>
                            <span
                                className={cn(
                                    'text-sm',
                                    getSeoCounterTone({
                                        length: values.description.length,
                                        min: SEO_LIMITS.description.min,
                                        max: SEO_LIMITS.description.max,
                                        validationMax: SEO_LIMITS.description.validationMax
                                    })
                                )}
                                data-testid="seo-description-counter"
                            >
                                {values.description.length} / {SEO_LIMITS.description.max}
                            </span>
                        </div>
                        <Textarea
                            id="seo-description"
                            value={values.description}
                            onChange={(event) =>
                                handleValueChange('description', event.target.value)
                            }
                            placeholder={fallbackDescription}
                            disabled={isSaving}
                            rows={4}
                        />
                        <p className="text-muted-foreground text-xs">
                            {t('admin-pages.seo.metaDescriptionHint')}
                        </p>
                        {fieldErrors.description && (
                            <p className="text-destructive text-xs">{fieldErrors.description}</p>
                        )}
                    </div>

                    <div className="flex items-center justify-between gap-4">
                        <p className="text-muted-foreground text-sm">
                            {t('admin-pages.seo.emptyFieldFallbackNote')}
                        </p>
                        <Button
                            onClick={handleSave}
                            disabled={isSaving}
                        >
                            {isSaving ? t('admin-pages.seo.saving') : t('admin-pages.seo.save')}
                        </Button>
                    </div>

                    {saveError && <p className="text-destructive text-xs">{saveError}</p>}
                </CardContent>
            </Card>
        </div>
    );
}
