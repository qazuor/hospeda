import type { CommercialProposalOptions } from '@repo/schemas';
import { useEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { ProposalFormLine } from '@/features/billing-proposals/lib/proposal-form-line';
import { useTranslations } from '@/hooks/use-translations';

type VerticalOption = CommercialProposalOptions['verticals'][number];

/** Props for one line's commercial entitlement controls. */
export interface ProposalLineEntitlementsProps {
    readonly line: ProposalFormLine;
    readonly option: VerticalOption;
    readonly lineIndex: number;
    readonly errorPath?: string;
    readonly onToggle: (key: string, enabled: boolean) => void;
    readonly onQuotaChange: (key: string, quota: number | null) => void;
}

/** Accessible feature switches and metered quota inputs. */
export function ProposalLineEntitlements({
    line,
    option,
    lineIndex,
    errorPath,
    onToggle,
    onQuotaChange
}: ProposalLineEntitlementsProps) {
    const { t } = useTranslations();
    const errorRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        errorRef.current?.focus();
    });
    const changed = option.entitlements.filter((entry) => {
        const current = line.entitlements.find(({ key }) => key === entry.key);
        const base = line.baseEntitlements.find(({ key }) => key === entry.key);
        return current?.quota !== base?.quota || Boolean(current) !== Boolean(base);
    });
    const unchanged = option.entitlements.filter((entry) => !changed.includes(entry));
    const renderFeature = (entry: VerticalOption['entitlements'][number]) => {
        const current = line.entitlements.find(({ key }) => key === entry.key);
        const entitlementIndex = line.entitlements.findIndex(({ key }) => key === entry.key);
        const path = `lines.${lineIndex}.entitlements.${entitlementIndex}`;
        const isChanged = changed.includes(entry);
        return (
            <div
                key={entry.key}
                className="rounded-md border p-3"
                data-changed={isChanged || undefined}
            >
                <div className="flex items-center justify-between gap-3">
                    <Label htmlFor={`${path}-enabled`}>{entry.label}</Label>
                    <div className="flex items-center gap-2">
                        {isChanged ? (
                            <span className="font-medium text-primary text-xs">
                                {t('admin-commercial-proposals.builder.lines.changed')}
                            </span>
                        ) : null}
                        <Switch
                            id={`${path}-enabled`}
                            checked={Boolean(current)}
                            aria-invalid={errorPath === path}
                            onCheckedChange={(enabled) => onToggle(entry.key, enabled)}
                        />
                    </div>
                </div>
                {entry.metered && current ? (
                    <Input
                        ref={errorPath === `${path}.quota` ? errorRef : undefined}
                        className="mt-2"
                        type="number"
                        min={0}
                        value={current.quota ?? ''}
                        aria-label={t('admin-commercial-proposals.builder.lines.quota', {
                            label: entry.label
                        })}
                        aria-invalid={errorPath === `${path}.quota`}
                        onChange={(event) =>
                            onQuotaChange(
                                entry.key,
                                event.target.value === '' ? null : Number(event.target.value)
                            )
                        }
                    />
                ) : null}
            </div>
        );
    };
    return (
        <section className="space-y-2">
            <h4 className="font-medium">
                {t('admin-commercial-proposals.builder.lines.features')}
            </h4>
            {changed.map(renderFeature)}
            {unchanged.length > 4 ? (
                <details>
                    <summary className="cursor-pointer text-muted-foreground text-sm">
                        {t('admin-commercial-proposals.builder.lines.moreFeatures')}
                    </summary>
                    <div className="mt-2 space-y-2">{unchanged.map(renderFeature)}</div>
                </details>
            ) : (
                unchanged.map(renderFeature)
            )}
        </section>
    );
}
