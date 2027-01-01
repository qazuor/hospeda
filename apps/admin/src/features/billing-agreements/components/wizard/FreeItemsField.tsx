import { AgreementCreateRequestSchema } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';

/** Controlled form-array editor; order is the order sent to the offer. */
export function FreeItemsField({
    items,
    onChange
}: {
    readonly items: readonly string[];
    readonly onChange: (items: string[]) => void;
}) {
    const { t } = useTranslations();
    const move = (index: number, destination: number) => {
        if (destination < 0 || destination >= items.length) return;
        const next = [...items];
        const [item] = next.splice(index, 1);
        if (item === undefined) return;
        next.splice(destination, 0, item);
        onChange(next);
    };
    return (
        <section
            className="space-y-3"
            aria-label={t('admin-billing.agreements.wizard.itemsStep')}
        >
            <p>{t('admin-billing.agreements.wizard.itemsHint')}</p>
            {items.map((item, index) => (
                <div
                    // Rows are controlled text slots with no local state; order is the request order.
                    // biome-ignore lint/suspicious/noArrayIndexKey: duplicate text is allowed and slots own no local state.
                    key={`item-${index}`}
                    className="space-y-2"
                >
                    <Label htmlFor={`agreement-item-${index}`}>
                        {t('admin-billing.agreements.wizard.item', { number: index + 1 })}
                    </Label>
                    <Input
                        id={`agreement-item-${index}`}
                        value={item}
                        maxLength={300}
                        aria-invalid={
                            !AgreementCreateRequestSchema.shape.items.element.safeParse(item)
                                .success
                        }
                        onChange={(event) =>
                            onChange(
                                items.map((value, position) =>
                                    position === index ? event.target.value : value
                                )
                            )
                        }
                    />
                    <div className="flex flex-wrap gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={index === 0}
                            onClick={() => move(index, index - 1)}
                        >
                            {t('admin-billing.agreements.wizard.moveUp', { number: index + 1 })}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            disabled={index === items.length - 1}
                            onClick={() => move(index, index + 1)}
                        >
                            {t('admin-billing.agreements.wizard.moveDown', { number: index + 1 })}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                                onChange(items.filter((_, position) => position !== index))
                            }
                        >
                            {t('admin-billing.agreements.wizard.removeItem', { number: index + 1 })}
                        </Button>
                    </div>
                </div>
            ))}
            {!AgreementCreateRequestSchema.shape.items.safeParse(items).success && (
                <p role="alert">{t('admin-billing.agreements.wizard.invalidItems')}</p>
            )}
            <Button
                type="button"
                disabled={items.length >= 20}
                onClick={() => {
                    if (items.length < 20) onChange([...items, '']);
                }}
            >
                {t('admin-billing.agreements.wizard.addItem')}
            </Button>
        </section>
    );
}
