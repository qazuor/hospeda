/**
 * @file ConversionPlan.tsx
 * @description What the proposal means for the plan of the owner (HOS-55, AC-18.4). It informs and
 * links to the normal plan change: no payment starts here.
 */

import type { ConversionPreviewResponse } from '@repo/schemas';
import { KeyValueList } from '@/components/account/ui/KeyValueList';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { plansPathForVertical } from '@/lib/billing/addon-purchase';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import {
    type ConversionPlanContext,
    type PlanChangeWay,
    readCap,
    resolveConversionCoverage,
    resolvePlanOffer,
    scheduledPlanFits
} from '@/lib/units/conversion-plan';
import { joinList } from '@/lib/units/unit-beds';
import { buildUrl } from '@/lib/urls';
import styles from './Conversion.module.css';
import { ConversionBlock } from './ConversionPreview';
import { CONVERSION_ROOT } from './conversion-texts';

const ROOT = `${CONVERSION_ROOT}.plan`;

/** Props of {@link ConversionPlan}. */
export interface ConversionPlanProps {
    readonly locale: SupportedLocale;
    readonly preview: ConversionPreviewResponse;
    readonly context: ConversionPlanContext;
    /** The owner accepted: now they can be told which plans are enough. */
    readonly isAccepted: boolean;
    /** A support session reads: nothing to do is offered. */
    readonly isReadOnly: boolean;
}

/** The text of a plan that does not cover any unit, by what the owner has. */
function requiredText({
    context: { now },
    locale
}: Pick<ConversionPlanProps, 'context' | 'locale'>): string {
    const { t } = createTranslations(locale);
    if (now.state === 'UNREAD') return t(`${ROOT}.REQUIRED.unread`);
    if (now.state === 'NONE') return t(`${ROOT}.REQUIRED.none`);
    const key = now.state === 'LIVE' ? 'named' : 'inactive';
    return t(`${ROOT}.REQUIRED.${key}`, undefined, { plan: now.name });
}

/** How many of the new units are published, stored and kept as drafts. */
function UnitCounts({ preview, locale }: Pick<ConversionPlanProps, 'preview' | 'locale'>) {
    const { t } = createTranslations(locale);
    const { maxUnits, unitsInUse, units, storedUnitIds } = preview.plan;
    const stored = units.filter(({ id }) => storedUnitIds.includes(id));
    const drafts = units.filter(
        ({ id, status }) => status === 'DRAFT' && !stored.some((unit) => unit.id === id)
    );
    const published = units.filter(({ status }) => status === 'PUBLISHED');
    const namesOf = (list: typeof units): string =>
        joinList({ items: list.map(({ name }) => name), locale });
    return (
        <KeyValueList
            items={[
                {
                    key: 'max',
                    label: t(`${ROOT}.max`),
                    value: maxUnits === null ? t(`${ROOT}.noMax`) : maxUnits
                },
                { key: 'inUse', label: t(`${ROOT}.inUse`), value: unitsInUse },
                {
                    key: 'published',
                    label: t(`${ROOT}.published`),
                    value:
                        published.length === 0
                            ? t(`${ROOT}.nobody`)
                            : `${published.length} (${namesOf(published)})`
                },
                ...(stored.length > 0
                    ? [
                          {
                              key: 'stored',
                              label: t(`${ROOT}.stored`),
                              value: `${stored.length} (${namesOf(stored)})`
                          }
                      ]
                    : []),
                ...(drafts.length > 0
                    ? [
                          {
                              key: 'draft',
                              label: t(`${ROOT}.draft`),
                              value: `${drafts.length} (${namesOf(drafts)})`
                          }
                      ]
                    : [])
            ]}
        />
    );
}

/** The change, or the end, that waits for its date, and what it does to the units. */
function ScheduledChange({
    preview,
    context,
    locale
}: Pick<ConversionPlanProps, 'preview' | 'context' | 'locale'>) {
    const { t } = createTranslations(locale);
    const { now } = context;
    if (now.state === 'UNREAD' || now.state === 'NONE' || !now.scheduled) return null;
    const root = `${ROOT}.scheduled`;
    const { kind, date, name } = now.scheduled;
    const fits = scheduledPlanFits({ preview, context });
    const what =
        kind === 'END'
            ? t(`${root}.end`, undefined, { date, plan: now.name })
            : name
              ? t(`${root}.date`, undefined, { date, plan: name })
              : t(`${root}.noName`, undefined, { date });
    const effect = fits === null ? 'unknown' : fits ? 'fits' : 'notEnough';
    return (
        <p className={styles.text}>
            {`${what} ${t(`${root}.${kind === 'END' ? 'endEffect' : effect}`)}`}
        </p>
    );
}

/** Ways the page of the subscription solves. The rest need the team. */
const WAYS_OF_THE_TEAM: readonly PlanChangeWay['kind'][] = ['MANUAL', 'GRANTED'];

/** What to do to get another plan: only where it can be changed it says "change". */
function PlanWay({ context: { now }, locale }: Pick<ConversionPlanProps, 'context' | 'locale'>) {
    const { t } = createTranslations(locale);
    const root = `${ROOT}.options`;
    const isContracted = now.state === 'LIVE' || now.state === 'INACTIVE';
    const kind = isContracted ? now.change.kind : null;
    const date = isContracted ? now.change.date : null;
    const isOfTheTeam = kind !== null && WAYS_OF_THE_TEAM.includes(kind);
    const isDirect = kind === null || kind === 'OPEN';
    return (
        <>
            <p className={styles.text}>
                {isDirect
                    ? t(`${root}.help`)
                    : t(`${root}.way.${kind}${date ? '_DATE' : ''}`, undefined, {
                          date: date ?? ''
                      })}
            </p>
            <div className={styles.actions}>
                {isOfTheTeam ? (
                    <ContactLink locale={locale} />
                ) : (
                    <LinkButton
                        variant={isDirect ? 'primary' : 'secondary'}
                        href={buildUrl({
                            locale,
                            path: kind
                                ? 'mi-cuenta/suscripcion'
                                : plansPathForVertical({ vertical: 'accommodation' })
                        })}
                    >
                        {t(`${root}.${kind === null ? 'see' : isDirect ? 'change' : 'manage'}`)}
                    </LinkButton>
                )}
            </div>
        </>
    );
}

/** The way to write to the team. */
function ContactLink({ locale }: Pick<ConversionPlanProps, 'locale'>) {
    const { t } = createTranslations(locale);
    return (
        <LinkButton
            variant="secondary"
            href={buildUrl({ locale, path: 'contacto' })}
        >
            {t(`${ROOT}.options.contact`)}
        </LinkButton>
    );
}

/** The plans that are enough, and the way to get one. */
function PlanOptions({
    preview,
    context,
    locale
}: Pick<ConversionPlanProps, 'preview' | 'context' | 'locale'>) {
    const { t } = createTranslations(locale);
    const root = `${ROOT}.options`;
    const offer = resolvePlanOffer({ preview, context });
    if (offer.state === 'NOT_ENOUGH' || offer.state === 'NONE_ON_SALE') {
        return (
            <>
                <p className={styles.text}>
                    {t(`${root}.${offer.state === 'NOT_ENOUGH' ? 'notEnough' : 'noneOnSale'}`)}
                </p>
                <div className={styles.actions}>
                    <ContactLink locale={locale} />
                </div>
            </>
        );
    }
    const upTo = (value: number): string => {
        const cap = readCap({ value });
        return cap === null ? t(`${root}.unlimited`) : t(`${root}.upTo`, undefined, { count: cap });
    };
    const isHotel = preview.stays.family === 'HOTEL';
    return (
        <>
            {offer.state === 'FITS' ? (
                <>
                    <h3 className={styles.subtitle}>{t(`${root}.title`)}</h3>
                    <ul className={styles.groups}>
                        {offer.options.map((option) => (
                            <li
                                key={option.slug}
                                className={styles.group}
                            >
                                <span className={styles.strong}>{option.name}</span>
                                <span>
                                    {t(`${root}.units`, undefined, {
                                        max: upTo(isHotel ? option.hotelRooms : option.complexUnits)
                                    })}
                                </span>
                                <span>
                                    {t(`${root}.photos`, undefined, {
                                        max: upTo(option.photosPerUnit)
                                    })}
                                </span>
                            </li>
                        ))}
                    </ul>
                </>
            ) : (
                <p className={styles.text}>
                    {offer.state === 'CURRENT'
                        ? t(`${root}.current`, undefined, { plan: offer.name })
                        : t(`${root}.unread`)}
                </p>
            )}
            <PlanWay
                context={context}
                locale={locale}
            />
        </>
    );
}

/**
 * The plan block.
 *
 * @param props - See {@link ConversionPlanProps}
 */
export function ConversionPlan({
    locale,
    preview,
    context,
    isAccepted,
    isReadOnly
}: ConversionPlanProps) {
    const { t } = createTranslations(locale);
    const coverage = resolveConversionCoverage({ plan: preview.plan });
    // A change already asked for that will be enough leaves nothing else to choose.
    const needsPlan =
        coverage !== 'COVERED' &&
        coverage !== 'HELD' &&
        scheduledPlanFits({ preview, context }) !== true;
    const isNonePublished = preview.plan.units.every(({ status }) => status === 'DRAFT');
    return (
        <ConversionBlock title={t(`${ROOT}.title`)}>
            <p className={styles.strong}>{t(`${ROOT}.unchanged`)}</p>
            <p className={styles.text}>
                {coverage === 'REQUIRED'
                    ? requiredText({ context, locale })
                    : t(
                          `${ROOT}.${coverage === 'COVERED' && isNonePublished ? 'COVERED_DRAFT' : coverage}`
                      )}
            </p>
            {coverage === 'REQUIRED' ? null : (
                <UnitCounts
                    preview={preview}
                    locale={locale}
                />
            )}
            <ScheduledChange
                preview={preview}
                context={context}
                locale={locale}
            />
            {needsPlan && !isAccepted ? (
                <p className={styles.text}>{t(`${ROOT}.options.later`)}</p>
            ) : null}
            {needsPlan && isAccepted && !isReadOnly ? (
                <PlanOptions
                    preview={preview}
                    context={context}
                    locale={locale}
                />
            ) : null}
        </ConversionBlock>
    );
}
