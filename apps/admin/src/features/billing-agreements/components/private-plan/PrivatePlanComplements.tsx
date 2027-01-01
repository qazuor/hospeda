import type { TranslationKey } from '@repo/i18n';
import { type PrivatePlanOptionsResponse, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslations } from '@/hooks/use-translations';
import {
    complementHasCapabilities,
    type PrivatePlanDraft,
    privatePlanResult
} from '../../lib/private-plan-draft';

/** Complement selection and the resulting values, separate from the editable own values. */
export function PrivatePlanComplements({
    draft,
    options,
    onChange
}: {
    readonly draft: PrivatePlanDraft;
    readonly options: PrivatePlanOptionsResponse;
    readonly onChange: (draft: PrivatePlanDraft) => void;
}) {
    const { t } = useTranslations();
    const [removed, setRemoved] = useState(false);
    const result = privatePlanResult({ draft, options });
    const finite = result?.ok && result.limits.every((row) => Number.isFinite(row.value));
    const redundant = result?.ok
        ? draft.complements.filter((selected) => {
              const without = privatePlanResult({
                  draft: {
                      ...draft,
                      complements: draft.complements.filter(
                          (row) => row.addonVersionId !== selected.addonVersionId
                      )
                  },
                  options
              });
              return without?.ok && JSON.stringify(without) === JSON.stringify(result);
          })
        : [];
    return (
        <section className="space-y-3">
            {redundant.map((row) => (
                <p
                    key={row.addonVersionId}
                    role="status"
                >
                    {t('admin-billing.agreements.privatePlan.noEffect', {
                        name:
                            options.complements.find(
                                (option) => option.addonVersionId === row.addonVersionId
                            )?.name ?? ''
                    })}
                </p>
            ))}
            <h3>{t('admin-billing.agreements.terms.complements')}</h3>
            {options.complements.map((option) => {
                const selected = draft.complements.find(
                    (row) => row.addonVersionId === option.addonVersionId
                );
                return (
                    <div
                        key={option.addonVersionId}
                        className="flex items-center gap-3"
                    >
                        <label>
                            <input
                                type="checkbox"
                                checked={Boolean(selected)}
                                disabled={
                                    !selected &&
                                    !complementHasCapabilities({
                                        draft,
                                        options,
                                        candidate: option
                                    })
                                }
                                onChange={(event) => {
                                    if (!event.target.checked) setRemoved(true);
                                    onChange({
                                        ...draft,
                                        complements: event.target.checked
                                            ? [
                                                  ...draft.complements,
                                                  {
                                                      addonVersionId: option.addonVersionId,
                                                      quantity: 1
                                                  }
                                              ]
                                            : draft.complements.filter(
                                                  (row) =>
                                                      row.addonVersionId !== option.addonVersionId
                                              )
                                    });
                                }}
                            />{' '}
                            {option.name}
                        </label>
                        {selected && option.maxQuantity !== 1 && (
                            <Input
                                type="number"
                                min={1}
                                step={1}
                                aria-label={t('admin-billing.agreements.privatePlan.quantity', {
                                    name: option.name
                                })}
                                value={selected.quantity}
                                onChange={(event) =>
                                    onChange({
                                        ...draft,
                                        complements: draft.complements.map((row) =>
                                            row.addonVersionId === option.addonVersionId
                                                ? { ...row, quantity: Number(event.target.value) }
                                                : row
                                        )
                                    })
                                }
                            />
                        )}
                    </div>
                );
            })}
            {draft.complements
                .filter(
                    (row) =>
                        !options.complements.some(
                            (option) => option.addonVersionId === row.addonVersionId
                        )
                )
                .map((row) => (
                    <div key={row.addonVersionId}>
                        <p>{t('admin-billing.agreements.privatePlan.unavailable')}</p>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                                setRemoved(true);
                                onChange({
                                    ...draft,
                                    complements: draft.complements.filter(
                                        (item) => item.addonVersionId !== row.addonVersionId
                                    )
                                });
                            }}
                        >
                            {t('admin-billing.planCatalogEditor.form.remove')}
                        </Button>
                    </div>
                ))}
            {removed && draft.retainedKeys.length > 0 && (
                <div role="status">
                    <p>{t('admin-billing.agreements.privatePlan.retained')}</p>
                    <ul>
                        {draft.retainedKeys.map((key) => (
                            <li key={key}>
                                {t(
                                    (key.startsWith('max_')
                                        ? `billing.comparison.limitLabel.${key}`
                                        : `billing.entitlement.${key}`) as TranslationKey
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <h3>{t('admin-billing.agreements.privatePlan.total')}</h3>
            {result?.ok && finite ? (
                <ul>
                    {result.limits.map((row) => (
                        <li key={row.key}>
                            {t(`billing.comparison.limitLabel.${row.key}` as TranslationKey)}:{' '}
                            {row.value === UNLIMITED_LIMIT_VALUE
                                ? t('admin-billing.agreements.privatePlan.unlimited')
                                : row.value}
                        </li>
                    ))}
                    {result.entitlements.map((row) => (
                        <li key={row.key}>
                            {t(`billing.entitlement.${row.key}` as TranslationKey)}
                        </li>
                    ))}
                </ul>
            ) : (
                result && (
                    <p role="alert">
                        {t('admin-billing.agreements.reasons.PRIVATE_PLAN_INVALID_VALUES')}
                    </p>
                )
            )}
        </section>
    );
}
