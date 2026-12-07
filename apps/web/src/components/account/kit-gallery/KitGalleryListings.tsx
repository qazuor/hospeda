/**
 * Gallery group: listing management and billing pieces (HOS-2483, HOS-2485):
 * Menu, ListingCard, PlanSummary (default and `feature`), Stepper, OptionCard and
 * IconTile.
 *
 * Dev-only fixture copy: exempt from i18n (see `Visual.tsx`).
 *
 * @module components/account/kit-gallery/KitGalleryListings
 */

import { BuildingIcon, ImageIcon, ReceiptIcon } from '@repo/icons';
import {
    Button,
    IconTile,
    KeyValueList,
    LinkButton,
    ListingCard,
    ListingCardGrid,
    Menu,
    OptionCard,
    OptionCardGrid,
    PlanSummary,
    PlanSummaryFact,
    PlanSummaryMoney,
    StatusPill,
    Stepper
} from '@/components/account/ui';
import styles from './KitGallery.module.css';
import type { GalleryGroupProps } from './KitGalleryActions';
import { Visual } from './Visual';

const noop = () => undefined;

const STEPS = [
    { id: 'offer', label: 'Elegí el complemento' },
    { id: 'target', label: 'Elegí la ficha' },
    { id: 'confirm', label: 'Confirmá' }
];

/**
 * Listing cards with their menu, a plan summary, the stepper and option cards.
 *
 * @param props - See {@link GalleryGroupProps}.
 * @returns The group.
 */
export function KitGalleryListings({ locale }: GalleryGroupProps) {
    const menu = (name: string) => (
        <Menu
            label={`Más acciones para ${name}`}
            locale={locale}
            items={[
                { id: 'view', label: 'Ver en el sitio', href: '#kit', external: true },
                { id: 'unpublish', label: 'Despublicar', onSelect: noop },
                { id: 'delete', label: 'Eliminar', onSelect: noop, tone: 'danger' }
            ]}
        />
    );
    return (
        <section className={styles.group}>
            <h2 className={styles.groupTitle}>Listings and billing</h2>
            <div className={styles.grid}>
                <Visual name="Menu/closed">{menu('Casa del Río')}</Visual>
                <Visual name="ListingCardGrid/cards">
                    <div className={styles.stack}>
                        <ListingCardGrid label="Mis propiedades">
                            <ListingCard
                                vertical="accommodation"
                                title="Casa del Río"
                                href="#kit"
                                status={<StatusPill tone="success">Publicada</StatusPill>}
                                meta={['Colón', 'Precio a consultar']}
                                primaryAction={
                                    <LinkButton
                                        href="#kit"
                                        variant="secondary"
                                    >
                                        Editar
                                    </LinkButton>
                                }
                                menu={menu('Casa del Río')}
                            />
                            <ListingCard
                                vertical="venue"
                                title="Bar La Esquina"
                                href="#kit"
                                status={<StatusPill tone="neutral">Borrador</StatusPill>}
                                meta={['Bar']}
                                primaryAction={<Button>Publicar</Button>}
                                menu={menu('Bar La Esquina')}
                            >
                                <p>Falta completar: foto principal.</p>
                            </ListingCard>
                        </ListingCardGrid>
                    </div>
                </Visual>
                <Visual name="PlanSummary/active">
                    <div className={styles.stack}>
                        <PlanSummary
                            name="Plan de ejemplo"
                            status={<StatusPill tone="success">Activa</StatusPill>}
                            scope="Alojamientos"
                            price="Precio del catálogo por mes"
                            renewal="Próximo cobro: 1 de diciembre"
                        >
                            <KeyValueList
                                items={[
                                    {
                                        key: 'method',
                                        label: 'Medio de pago',
                                        value: 'Mercado Pago'
                                    },
                                    { key: 'since', label: 'Desde', value: '1 de noviembre' }
                                ]}
                            />
                        </PlanSummary>
                    </div>
                </Visual>
                <Visual name="PlanSummaryMoney/price">
                    <div className={styles.stack}>
                        <PlanSummaryMoney
                            price="Precio del catálogo por mes"
                            renewal="Próximo cobro: 1 de diciembre"
                        />
                    </div>
                </Visual>
                <Visual name="PlanSummary/feature">
                    <div className={styles.stack}>
                        <PlanSummary
                            variant="feature"
                            name="Básico"
                            icon={
                                <BuildingIcon
                                    size={20}
                                    aria-hidden="true"
                                />
                            }
                            scope="Alojamiento"
                            status={<StatusPill tone="success">Activa</StatusPill>}
                            money={
                                <PlanSummaryMoney
                                    layout="tiles"
                                    price="$ 18.000 por mes"
                                    priceLabel="Precio"
                                    renewal="6 de enero de 2027, por $ 18.000"
                                    renewalLabel="Próximo cobro"
                                />
                            }
                            facts={
                                <PlanSummaryFact label="Servicio hasta">
                                    6 de febrero de 2027
                                </PlanSummaryFact>
                            }
                        >
                            <p>Tu plan termina el 6 de febrero de 2027 y no se renueva.</p>
                        </PlanSummary>
                    </div>
                </Visual>
                <Visual name="IconTile/sizes">
                    <div className={styles.stack}>
                        <IconTile size="md">
                            <ImageIcon
                                size={20}
                                aria-hidden="true"
                            />
                        </IconTile>
                        <IconTile>
                            <ReceiptIcon
                                size={20}
                                aria-hidden="true"
                            />
                        </IconTile>
                    </div>
                </Visual>
                <Visual name="Stepper/second">
                    <div className={styles.stack}>
                        <Stepper
                            steps={STEPS}
                            current={1}
                            label="Compra de complemento"
                            locale={locale}
                        />
                    </div>
                </Visual>
                <Visual name="Stepper/with-back">
                    <div className={styles.stack}>
                        <Stepper
                            steps={STEPS}
                            current={2}
                            label="Compra de complemento"
                            locale={locale}
                            action={
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={noop}
                                >
                                    Volver
                                </Button>
                            }
                        />
                    </div>
                </Visual>
                <Visual name="OptionCard/states">
                    <div className={styles.stack}>
                        <OptionCardGrid>
                            <OptionCard
                                title="Destacado"
                                description="Tu ficha aparece primero en la búsqueda."
                                onClick={noop}
                            />
                            <OptionCard
                                title="Video"
                                description="Sumá un video a tu ficha."
                                badge={<StatusPill tone="success">Activo</StatusPill>}
                                disabled
                            />
                            <OptionCard
                                title="Pack de fotos extra (+20 fotos)"
                                description="Suma 20 fotos más a cada alojamiento."
                                icon={
                                    <ImageIcon
                                        size={20}
                                        aria-hidden="true"
                                    />
                                }
                                footer="$ 5.000 · Cada mes"
                                onClick={noop}
                            />
                        </OptionCardGrid>
                    </div>
                </Visual>
            </div>
        </section>
    );
}
