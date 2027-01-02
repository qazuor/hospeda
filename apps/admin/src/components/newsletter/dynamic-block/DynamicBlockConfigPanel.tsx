import {
    applyDynamicBlockDefaults,
    DYNAMIC_SOURCES_BY_ENTITY_TYPE,
    DynamicBlockConfigSchema,
    ENABLED_DYNAMIC_ENTITY_TYPES,
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum,
    NewsletterIfBelowMinEnum
} from '@repo/schemas';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { DestinationSelect } from '@/components/selects/DestinationSelect';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { useTranslations } from '@/hooks/use-translations';
import { checkPayload, SubmitNotice, useAppForm } from '@/lib/forms';
import type { DynamicBlockEditInput } from './dynamic-block.extension';

/** Configuration form for an existing atomic newsletter block. */
export function DynamicBlockConfigPanel({
    selection,
    allowWhatsNew = false,
    dynamicBlockCount,
    onSave
}: {
    readonly selection: DynamicBlockEditInput;
    readonly allowWhatsNew?: boolean;
    readonly dynamicBlockCount: number;
    readonly onSave: (input: DynamicBlockEditInput) => void;
}) {
    const { t } = useTranslations();
    const isTemplateOnly = (type: NewsletterDynamicEntityTypeEnum) =>
        !allowWhatsNew && type === NewsletterDynamicEntityTypeEnum.WHATS_NEW;
    const [manual, setManual] = useState(selection.ifBelowMinManual);
    const { form, formProps, noticeProps, errors, clearNotice } = useAppForm({
        schema: z
            .custom<DynamicBlockEditInput['config']>()
            .superRefine(
                checkPayload({
                    schema: DynamicBlockConfigSchema,
                    t: t as (key: string, params?: Record<string, unknown>) => string,
                    message: t('admin-newsletter.dynamicBlock.invalidField')
                })
            )
            .transform((value) => DynamicBlockConfigSchema.parse(value)),
        defaultValues: selection.config,
        resetOnSuccess: false,
        onSave: (config) =>
            onSave({ blockKey: selection.blockKey, config, ifBelowMinManual: manual })
    });
    useEffect(() => {
        if (manual || form.state.values.entityType === NewsletterDynamicEntityTypeEnum.WHATS_NEW)
            return;
        form.setFieldValue(
            'ifBelowMin',
            dynamicBlockCount <= 1
                ? NewsletterIfBelowMinEnum.SKIP_RUN
                : NewsletterIfBelowMinEnum.HIDE_BLOCK
        );
    }, [dynamicBlockCount, manual, form]);

    const changeEntityType = (entityType: NewsletterDynamicEntityTypeEnum) => {
        const current = form.state.values;
        const sources = DYNAMIC_SOURCES_BY_ENTITY_TYPE[entityType];
        const source = sources.includes(current.source) ? current.source : sources[0];
        if (!source) return;
        const isWhatsNew = entityType === NewsletterDynamicEntityTypeEnum.WHATS_NEW;
        const defaults = applyDynamicBlockDefaults({
            // What's New uses an internal count, never the draft listing controls.
            config: {
                blockKey: current.blockKey,
                entityType,
                source,
                count: isWhatsNew ? 1 : current.count
            },
            dynamicBlockCount: Math.max(1, dynamicBlockCount)
        });
        form.setFieldValue('entityType', entityType);
        form.setFieldValue('source', source);
        if (isWhatsNew) form.setFieldValue('count', defaults.count);
        form.setFieldValue('minItems', defaults.minItems);
        form.setFieldValue('ifBelowMin', defaults.ifBelowMin);
        form.setFieldValue('params', defaults.params);
        form.setFieldValue('excludeRecentEditions', defaults.excludeRecentEditions);
        form.setFieldValue('fillWithRepeats', defaults.fillWithRepeats);
        clearNotice();
        setManual(false);
    };

    const error = (name: string) =>
        errors[name] ? (
            <p
                id={`error-${name}`}
                className="text-destructive text-sm"
            >
                {errors[name]}
            </p>
        ) : null;

    return (
        <form
            className="space-y-4"
            {...formProps}
        >
            <form.Field name="entityType">
                {(field) => (
                    <div>
                        <label htmlFor="dynamic-entity">
                            {t('admin-newsletter.dynamicBlock.entityType')}
                        </label>
                        <Select
                            value={field.state.value}
                            onValueChange={(value) =>
                                changeEntityType(value as NewsletterDynamicEntityTypeEnum)
                            }
                        >
                            <SelectTrigger
                                id="dynamic-entity"
                                name="entityType"
                                aria-invalid={!!errors.entityType}
                                aria-describedby={
                                    errors.entityType ? 'error-entityType' : undefined
                                }
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {Object.values(NewsletterDynamicEntityTypeEnum).map((type) => (
                                    <SelectItem
                                        key={type}
                                        value={type}
                                        disabled={
                                            isTemplateOnly(type) ||
                                            !ENABLED_DYNAMIC_ENTITY_TYPES.includes(type)
                                        }
                                    >
                                        {t(`admin-newsletter.dynamicBlock.entities.${type}`)}
                                        {isTemplateOnly(type) && (
                                            <Badge
                                                variant="secondary"
                                                className="ml-2"
                                            >
                                                {t('admin-newsletter.dynamicBlock.templateOnly')}
                                            </Badge>
                                        )}
                                        {!ENABLED_DYNAMIC_ENTITY_TYPES.includes(type) && (
                                            <Badge
                                                variant="secondary"
                                                className="ml-2"
                                            >
                                                {t('admin-newsletter.dynamicBlock.comingSoon')}
                                            </Badge>
                                        )}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {error('entityType')}
                    </div>
                )}
            </form.Field>
            <form.Subscribe selector={(state) => state.values.entityType}>
                {(entityType) => (
                    <form.Field name="source">
                        {(field) => (
                            <div>
                                <label htmlFor="dynamic-source">
                                    {t('admin-newsletter.dynamicBlock.source')}
                                </label>
                                <select
                                    id="dynamic-source"
                                    name="source"
                                    aria-invalid={!!errors['source']}
                                    aria-describedby={errors['source'] ? 'error-source' : undefined}
                                    className="w-full rounded-md border bg-background p-2"
                                    value={field.state.value}
                                    onChange={(event) => {
                                        const source = event.target
                                            .value as NewsletterDynamicSourceEnum;
                                        const defaults = applyDynamicBlockDefaults({
                                            config: {
                                                blockKey: selection.blockKey,
                                                entityType,
                                                source,
                                                count: 4,
                                                params: {
                                                    destinationId:
                                                        form.state.values.params.destinationId
                                                },
                                                ifBelowMin: form.state.values.ifBelowMin
                                            },
                                            dynamicBlockCount: Math.max(1, dynamicBlockCount),
                                            ifBelowMinManuallyChanged: manual
                                        });
                                        field.handleChange(source);
                                        form.setFieldValue('params', defaults.params);
                                        form.setFieldValue(
                                            'excludeRecentEditions',
                                            defaults.excludeRecentEditions
                                        );
                                        form.setFieldValue(
                                            'fillWithRepeats',
                                            defaults.fillWithRepeats
                                        );
                                        form.setFieldValue('ifBelowMin', defaults.ifBelowMin);
                                    }}
                                >
                                    {DYNAMIC_SOURCES_BY_ENTITY_TYPE[entityType].map((source) => (
                                        <option
                                            key={source}
                                            value={source}
                                        >
                                            {t(`admin-newsletter.dynamicBlock.sources.${source}`)}
                                        </option>
                                    ))}
                                </select>
                                {error('source')}
                            </div>
                        )}
                    </form.Field>
                )}
            </form.Subscribe>
            <form.Subscribe
                selector={(state) =>
                    state.values.entityType === NewsletterDynamicEntityTypeEnum.WHATS_NEW
                }
            >
                {(isWhatsNew) => (
                    <>
                        {(isWhatsNew
                            ? (['minItems'] as const)
                            : (['count', 'minItems', 'excludeRecentEditions'] as const)
                        ).map((name) => (
                            <form.Field
                                key={name}
                                name={name}
                            >
                                {(field) => (
                                    <div>
                                        <label htmlFor={`dynamic-${name}`}>
                                            {t(`admin-newsletter.dynamicBlock.${name}`)}
                                        </label>
                                        <Input
                                            id={`dynamic-${name}`}
                                            name={name}
                                            type="number"
                                            disabled={isWhatsNew && name === 'minItems'}
                                            value={field.state.value}
                                            aria-invalid={!!errors[name]}
                                            aria-describedby={
                                                errors[name] ? `error-${name}` : undefined
                                            }
                                            onChange={(event) =>
                                                field.handleChange(event.target.valueAsNumber)
                                            }
                                        />
                                        {error(name)}
                                    </div>
                                )}
                            </form.Field>
                        ))}
                        <form.Field name="ifBelowMin">
                            {(field) => (
                                <div>
                                    <label htmlFor="dynamic-policy">
                                        {t('admin-newsletter.dynamicBlock.ifBelowMin')}
                                    </label>
                                    <select
                                        id="dynamic-policy"
                                        name="ifBelowMin"
                                        aria-invalid={!!errors['ifBelowMin']}
                                        aria-describedby={
                                            errors['ifBelowMin'] ? 'error-ifBelowMin' : undefined
                                        }
                                        disabled={isWhatsNew}
                                        className="w-full rounded-md border bg-background p-2"
                                        value={field.state.value}
                                        onChange={(event) => {
                                            setManual(true);
                                            field.handleChange(
                                                event.target.value as NewsletterIfBelowMinEnum
                                            );
                                        }}
                                    >
                                        {Object.values(NewsletterIfBelowMinEnum).map((policy) => (
                                            <option
                                                key={policy}
                                                value={policy}
                                            >
                                                {t(
                                                    `admin-newsletter.dynamicBlock.actions.${policy}`
                                                )}
                                            </option>
                                        ))}
                                    </select>
                                    {error('ifBelowMin')}
                                </div>
                            )}
                        </form.Field>
                    </>
                )}
            </form.Subscribe>
            <form.Field name="params.destinationId">
                {(field) => (
                    <fieldset>
                        <legend>{t('admin-newsletter.dynamicBlock.destination')}</legend>
                        <DestinationSelect
                            value={field.state.value}
                            onValueChange={(value) => field.handleChange(value || undefined)}
                            name={field.name}
                            aria-label={t('admin-newsletter.dynamicBlock.destination')}
                            error={errors['params.destinationId']}
                        />
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => field.handleChange(undefined)}
                        >
                            {t('admin-newsletter.dynamicBlock.allDestinations')}
                        </Button>
                    </fieldset>
                )}
            </form.Field>
            <form.Subscribe selector={(state) => state.values.source}>
                {(source) => {
                    const name =
                        source === NewsletterDynamicSourceEnum.MOST_VIEWED
                            ? 'params.windowDays'
                            : source === NewsletterDynamicSourceEnum.TOP_RATED
                              ? 'params.minReviews'
                              : null;
                    return (
                        name && (
                            <form.Field
                                key={name}
                                name={name}
                            >
                                {(field) => (
                                    <div>
                                        <label htmlFor={name}>
                                            {t(
                                                `admin-newsletter.dynamicBlock.${name === 'params.windowDays' ? 'windowDays' : 'minReviews'}`
                                            )}
                                        </label>
                                        <Input
                                            id={name}
                                            name={name}
                                            type="number"
                                            value={field.state.value ?? ''}
                                            aria-invalid={!!errors[name]}
                                            aria-describedby={
                                                errors[name] ? `error-${name}` : undefined
                                            }
                                            onChange={(event) =>
                                                field.handleChange(event.target.valueAsNumber)
                                            }
                                        />
                                        {error(name)}
                                    </div>
                                )}
                            </form.Field>
                        )
                    );
                }}
            </form.Subscribe>
            <form.Subscribe selector={(state) => state.values.entityType}>
                {(entityType) =>
                    entityType !== NewsletterDynamicEntityTypeEnum.WHATS_NEW && (
                        <form.Field name="fillWithRepeats">
                            {(field) => (
                                <label className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        name={field.name}
                                        aria-invalid={!!errors.fillWithRepeats}
                                        aria-describedby={
                                            errors.fillWithRepeats
                                                ? 'error-fillWithRepeats'
                                                : undefined
                                        }
                                        checked={field.state.value}
                                        onChange={(event) =>
                                            field.handleChange(event.target.checked)
                                        }
                                    />
                                    {t('admin-newsletter.dynamicBlock.fillWithRepeats')}
                                    {error('fillWithRepeats')}
                                </label>
                            )}
                        </form.Field>
                    )
                }
            </form.Subscribe>
            <SubmitNotice {...noticeProps} />
            <Button type="submit">{t('admin-newsletter.dynamicBlock.save')}</Button>
        </form>
    );
}
