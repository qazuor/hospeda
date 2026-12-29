import { ChevronDownIcon, ChevronUpIcon, DeleteIcon } from '@repo/icons';
import { isWinAnsiPrintable, PROPOSAL_ITEM_MAX_LENGTH, PROPOSAL_MAX_ITEMS } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    addItem,
    getProposalItemIds,
    moveItem
} from '@/features/billing-proposals/lib/proposal-form';
import { useTranslations } from '@/hooks/use-translations';
import type { ProposalFormSectionProps } from './ProposalRecipientSection';

/** Additional customer-visible proposal items. */
export function ProposalItemsSection({ form, onChange, errors }: ProposalFormSectionProps) {
    const { t } = useTranslations();
    const ids = getProposalItemIds({ form });
    const updateItem = (index: number, value: string) =>
        onChange({
            ...form,
            items: form.items.map((item, itemIndex) => (itemIndex === index ? value : item))
        });
    const removeItem = (index: number) =>
        onChange({
            ...form,
            items: form.items.filter((_, itemIndex) => itemIndex !== index),
            itemIds: ids.filter((_, itemIndex) => itemIndex !== index),
            nextItemId: form.nextItemId ?? form.items.length
        });

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-commercial-proposals.builder.items.title')}</CardTitle>
                <CardDescription>
                    {t('admin-commercial-proposals.builder.items.help')}
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {form.items.map((item, index) => {
                    const printable = isWinAnsiPrintable({ text: item });
                    const tooLong = item.length > PROPOSAL_ITEM_MAX_LENGTH;
                    const error =
                        errors?.[`items.${index}`] ??
                        (printable
                            ? tooLong
                                ? t('admin-commercial-proposals.builder.validation.itemTooLong')
                                : undefined
                            : t('admin-commercial-proposals.builder.validation.printable'));
                    return (
                        <div
                            key={ids[index]}
                            className="space-y-1"
                        >
                            <Label htmlFor={`proposal-${ids[index]}`}>
                                {t('admin-commercial-proposals.builder.items.itemLabel', {
                                    number: index + 1
                                })}
                            </Label>
                            <div className="flex gap-2">
                                <Input
                                    id={`proposal-${ids[index]}`}
                                    data-error-path={`items.${index}`}
                                    value={item}
                                    aria-invalid={Boolean(error)}
                                    aria-describedby={
                                        error ? `proposal-${ids[index]}-error` : undefined
                                    }
                                    onChange={(event) => updateItem(index, event.target.value)}
                                />
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    aria-disabled={index === 0}
                                    className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                                    aria-label={t(
                                        'admin-commercial-proposals.builder.items.moveUp',
                                        { number: index + 1 }
                                    )}
                                    onClick={() =>
                                        onChange(moveItem({ form, from: index, to: index - 1 }))
                                    }
                                >
                                    <ChevronUpIcon aria-hidden="true" />
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    aria-disabled={index === form.items.length - 1}
                                    className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                                    aria-label={t(
                                        'admin-commercial-proposals.builder.items.moveDown',
                                        { number: index + 1 }
                                    )}
                                    onClick={() =>
                                        onChange(moveItem({ form, from: index, to: index + 1 }))
                                    }
                                >
                                    <ChevronDownIcon aria-hidden="true" />
                                </Button>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label={t(
                                        'admin-commercial-proposals.builder.items.remove',
                                        { number: index + 1 }
                                    )}
                                    onClick={() => removeItem(index)}
                                >
                                    <DeleteIcon aria-hidden="true" />
                                </Button>
                            </div>
                            {error ? (
                                <p
                                    id={`proposal-${ids[index]}-error`}
                                    className="text-destructive text-sm"
                                >
                                    {error}
                                </p>
                            ) : null}
                        </div>
                    );
                })}
                <Button
                    type="button"
                    variant="outline"
                    disabled={form.items.length >= PROPOSAL_MAX_ITEMS}
                    onClick={() => onChange(addItem({ form }))}
                >
                    {t('admin-commercial-proposals.builder.items.add')}
                </Button>
                {form.items.length >= PROPOSAL_MAX_ITEMS ? (
                    <p className="text-muted-foreground text-sm">
                        {t('admin-commercial-proposals.builder.items.maxReached')}
                    </p>
                ) : null}
            </CardContent>
        </Card>
    );
}
