---
title: Complementos, una sola tienda con badge de alcance, activos rediseñados y paso de destino resuelto solo
linear: HOS-2988
statusSource: linear
created: 2026-12-11
type: feature
areas:
  - web
  - api
  - billing
---

# Complementos: una sola tienda, activos rediseñados, destino resuelto solo

## 1. Summary

En `/{lang}/mi-cuenta/complementos/` (a) la tienda pasa de una sección por vertical a una
sola tienda con todas las cards juntas, cada una con un badge notorio de a qué y cómo
aplica; (b) «Tus complementos activos» se rediseña al nivel de las cards de la tienda;
(c) cuando hay un único destino posible, el stepper conserva los 3 pasos y muestra qué se
eligió solo. Decisiones del owner (2026-12-11), no se reabren.

## 2. Problem

- La tienda se parte en `Complementos de Alojamiento`, `Complementos de Comer y salir`, etc.
  (`index.astro` mapea `addonVerticals` a un `<Section>` + `AddonPurchaseGate` por vertical).
- La lista de activos (`RecurringAddonWithdrawal.client.tsx`) es una `ListRow` pobre: nombre,
  precio, ciclo y `targetName ?? «Sin ficha asociada»`. No dice a qué vertical ni con qué
  alcance aplica.
- Con un solo destino posible, `AddonPurchase.client.tsx` (`items.length === 1` en
  `selectOffer`) salta del paso 1 al 3 sin mostrar nada. En el smoke de HOS-2974 el owner
  compró sin ver selector y no supo si era un bug. El stepper además no marca el paso 2.

## 3. Goals

- G-1 Una sola UI de tienda, sin separación por vertical.
- G-2 Badge de «a qué» (vertical o todas) y «cómo» (por ficha / por suscripción / por cuenta) en cada card de la tienda.
- G-3 Activos con el mismo lenguaje visual: badge, precio, próxima renovación.
- G-4 Stepper siempre de 3 pasos; con destino único, pasos 1 y 2 hechos y paso 2 explica lo elegido.

## 4. Non-goals

- NG-1 Quitar el paso de destino (rechazado por el owner).
- NG-2 Cambiar reglas de elegibilidad, precios, catálogo, checkout o retiro de complementos.
- NG-3 Cambiar el flujo de retorno de Mercado Pago (`?compra=`).

## 5. Current baseline

Datos que ya devuelve la API (`packages/schemas/src/api/billing/addon-offers.schema.ts`),
por oferta: `scopeType` (`LISTING | VERTICAL_SUBSCRIPTION | USER | GLOBAL`),
`compatibleVerticals: string[]`, `chargeKind`, `cycle`, `price`, `validityDays`,
`freeUnderGrantVerticals`. Es decir, para la tienda **no hace falta API nueva**.

`OwnerRecurringAddonSchema` (`addon-withdrawal.schema.ts`) devuelve solo: `addonInstanceId,
slug, name, chargeKind, cycle, price, currency, status, targetId, targetName`. **No trae
`scopeType`, verticales ni próxima renovación.** El servicio
(`apps/api/src/services/billing-addon/owner-recurring-addons.service.ts`) ya selecciona
`scopeType`, `compatibleVerticals` y `endsAt`, y `readOwnerAddonHoldings` ya calcula
`verticals` (con la regla de `listingGone`); `OwnerRecurringAddon` no los expone.

Piezas web actuales:

- `apps/web/src/pages/[lang]/mi-cuenta/complementos/index.astro`: una `Section id="addons-<vertical>"` por vertical con `AddonPurchaseGate onlyVertical`. Los anchors `#addons-<vertical>` los usan los links de los topes («cap offers»).
- `components/billing/addon-purchase/AddonPurchaseGate.client.tsx` (`onlyVertical`), `AddonPurchase.client.tsx` (507 líneas, ya cerca del tope de 500), `AddonOfferList.tsx` (cards con `OptionCard`, chips de categoría, grupos packs/boosts), `AddonTargetPicker.tsx`, `AddonSubscriptionPicker.tsx`, `use-addon-offers.ts`, `use-addon-purchase-back.ts` (`ADDON_PURCHASE_STEP_INDEX`, `resolveBackView`).
- `components/account/ui/Stepper.tsx`: ya soporta pasos terminados vía `current` (índice; los menores a `current` salen «completed»). Solo `current` marca done, no hay estado por paso.
- `lib/billing/addon-purchase.ts`: `eligibleSubscriptionTargets`, `isAddonActiveOnTarget`, `isOfferFullyActive`, `addonPlansPath`.
- `lib/billing/my-subscription-summary.ts`: `resolveMySubscriptionVerticalLabelKey` (etiqueta i18n de vertical).

## 6. Proposed design

### 6.1 Tienda unificada (R-1)

- `index.astro` calcula `addonVerticals` como hoy (solo para decidir si hay tienda y `needsActiveSubscription`), pero renderiza **una** sección «Agregar complementos» con **un** `AddonPurchaseGate` sin `onlyVertical` (usa `accountVerticals` de las suscripciones propias, que `AddonPurchaseGate` ya sabe leer).
- `AddonOfferList` renderiza todas las ofertas juntas. Las ofertas multi-vertical aparecen **una vez** (hoy se repiten en cada sección de vertical).
- Nuevo componente `AddonScopeBadge` (`components/billing/addon-purchase/AddonScopeBadge.tsx` + CSS Module) que recibe `{ scopeType, verticals, locale, t }` y renderiza dos pills (a qué / cómo) con `StatusPill` del kit o variante propia de alto contraste. Reutilizable por la tienda y por los activos.
  - A qué: una vertical con su etiqueta (`resolveMySubscriptionVerticalLabelKey`), varias verticales = lista corta, o «Todas» cuando `compatibleVerticals` cubre todas las verticales con complementos (o `scopeType === 'GLOBAL'`).
  - Cómo: `LISTING` → por ficha, `VERTICAL_SUBSCRIPTION` → por suscripción, `USER` y `GLOBAL` → por cuenta.
- Lógica de mapeo en un helper puro `describeAddonScope({ scopeType, verticals, allVerticals })` en `lib/billing/addon-scope.ts` (testeable sin DOM). La lista de «todas las verticales» sale de la fuente canónica de verticales (`VerticalEnum` / catálogo en `@repo/schemas`), nunca un array local.
- Anchors `#addons-<vertical>`: ver D-3.

### 6.2 Activos rediseñados (R-2)

- `RecurringAddonWithdrawal` pasa de `ListRow` a cards con el mismo lenguaje que `OptionCard` de la tienda: icono de categoría, nombre, `AddonScopeBadge`, precio · ciclo, **próxima renovación** y destino (`targetName`, o para alcance suscripción/cuenta el texto del alcance en lugar de «Sin ficha asociada»). El botón «Retirar» y su confirmación en línea se conservan (HOS-2668: el texto de confirmación va en la columna del título).
- La clave `noListing` («Sin ficha asociada») deja de mostrarse para complementos sin ficha por diseño; solo queda para un `LISTING` huérfano (`listingGone`), con copy propio.
- Datos nuevos necesarios en `OwnerRecurringAddon` (cambio **aditivo y compatible**): `scopeType`, `verticals: string[]` y `nextRenewalAt: string | null` (ISO). Ver sección 7.
- Se extrae a un subcomponente (`RecurringAddonCard.tsx`) para no crecer `RecurringAddonWithdrawal.client.tsx` (298 líneas).

### 6.3 Paso «Destino» resuelto solo (R-3)

- `AddonPurchase` mantiene los 3 pasos (`offer`, `target`, `confirm`). Cuando `selectOffer` resuelve un único destino elegible (suscripción única y no activa, o ficha única, ver D-2), se entra a `SUMMARY` con un nuevo flag `autoSelectedTarget: true` en el estado.
- `ADDON_PURCHASE_STEP_INDEX` sigue siendo 2 para `SUMMARY`, por lo que el Stepper marca 1 y 2 como hechos sin tocar `Stepper`.
- El paso 2 muestra qué se eligió: en el paso 2 del stepper (D-4) con «Destino: Alojamiento · tu suscripción Básico» (suscripción: vertical + plan; ficha: nombre de la ficha + vertical; cuenta/global: «Tu cuenta»). Texto vía i18n con interpolación; el nombre del plan sale de `AddonSubscriptionTarget.planName` (catálogo), nunca hardcodeado.
- Helper puro `resolveAutoSelectedTarget({ scopeType, subscriptionTargets, listingTargets, activeInstances, slug })` en `lib/billing/addon-purchase.ts` (o `addon-auto-target.ts` si supera 500 líneas) que devuelve `{ auto: true, target } | { auto: false }`; reemplaza la rama inline `items.length === 1`.
- `resolveBackView` ya vuelve del summary a las ofertas cuando no hubo picker; se mantiene.
- Para `USER`/`GLOBAL` (sin destino que elegir) el paso 2 muestra «Tu cuenta» con la misma pieza, coherente con «siempre 3 pasos».

## 7. Data model / contracts

- **Tienda (R-1, R-3): sin cambios de API ni DB.**
- **Activos (R-2): cambio de API aditivo.** `OwnerRecurringAddonSchema` en `packages/schemas` suma `scopeType`, `verticals`, `nextRenewalAt`. El servicio reutiliza la regla de verticales de `readOwnerAddonHoldings` (extraer a función compartida, no duplicar). `nextRenewalAt` sale de `subscription.next_charge_at` (D-1). Sin migración de DB prevista; sin env vars.
- Los consumidores del schema (`get_my_plan` del asistente, `/billing-addon/instances`) no deben romperse: campos nuevos, solo aditivos.

## 8. UX / UI behavior

- Badge legible a primera vista (contraste AA, no solo color: texto siempre), mismo componente en tienda y activos, responsive a una columna en mobile.
- Textos en `@repo/i18n` es/en/pt (claves nuevas bajo `billing.addonPurchase.*`: `scope.<tipo>`, `appliesTo.all`, `autoSelected.*`, `renewal.next`). Cero strings hardcodeados.
- La cuenta de una sola vertical ve el mismo componente de tienda (el badge igual aparece).
- Estilos con CSS Modules (web).

## 9. Acceptance criteria

R-1 Tienda unificada
- AC-1.1 La página renderiza una sola sección de compra («Agregar complementos») y un solo `AddonPurchaseGate`; no existe ningún título «Complementos de <vertical>».
- AC-1.2 Cuenta multi-vertical: todas las ofertas elegibles de todas sus verticales están en una grilla; una oferta compatible con varias verticales aparece una sola vez.
- AC-1.3 Cada card tiene el badge «a qué» (una vertical, varias, o «Todas») y «cómo» (por ficha / por suscripción / por cuenta), derivados de `compatibleVerticals` y `scopeType`; nada hardcodeado por slug.
- AC-1.4 El chip de categoría y la agrupación existentes siguen funcionando sobre el conjunto unificado.
- AC-1.5 Una cuenta sin suscripción elegible sigue viendo `needsActiveSubscription` y no la tienda; error de lectura sigue mostrando el bloque reintentable.
- AC-1.6 El retorno `?compra=` sigue mostrando solo el settlement, sin tienda.

R-2 Activos
- AC-2.1 Cada activo se muestra como card con el mismo `AddonScopeBadge`, precio · ciclo y próxima renovación formateada por locale.
- AC-2.2 Un activo por suscripción o por cuenta nunca muestra «Sin ficha asociada»; muestra su alcance. Un listing huérfano muestra copy específico.
- AC-2.3 Sin fecha de renovación disponible, se muestra un texto explícito («Se renueva con tu suscripción») y no una fecha inventada ni vacío.
- AC-2.4 Retirar sigue funcionando (confirmar, cancelar, foco, mensaje de éxito) sin regresiones.
- AC-2.5 El schema de respuesta valida con `OwnerRecurringAddonsResponseSchema`; consumidores existentes no se rompen.

R-3 Destino automático
- AC-3.1 Con un único destino elegible el stepper muestra 3 pasos, con 1 y 2 «completed» y 3 `aria-current="step"`.
- AC-3.2 El paso 2 muestra qué se eligió (ej. «Alojamiento · tu suscripción Básico») con el plan leído del dato real.
- AC-3.3 Con varios destinos, el picker se muestra como hoy y el stepper marca el paso 2 como actual.
- AC-3.4 Si el único destino ya tiene el complemento activo, no se auto-selecciona (comportamiento actual de `isAddonActiveOnTarget`).
- AC-3.5 «Volver» desde el resumen auto-resuelto vuelve a las ofertas.

## 10. Risks

- R-1 `AddonPurchase.client.tsx` ya tiene 507 líneas (tope 500): el cambio debe extraer lógica, no sumar.
- R-2 Los anchors `#addons-<vertical>` los consumen links de topes; al unificar hay que repuntarlos (D-3) o se rompe la navegación.
- R-3 `nextRenewalAt` puede no ser derivable para algún tipo de instancia; el fallback AC-2.3 lo cubre.
- R-4 Una oferta multi-vertical puede tener `scopeType` LISTING con destinos en varias verticales: el badge «a qué» no debe prometer una vertical que no es.

## 11. Decisions (owner + tech lead, 2026-12-11)

- D-1 (was OQ-1) «Próxima renovación» sale de `subscription.next_charge_at` de la suscripción COMPLEMENTO del activo (verificado en staging: la fila `2df0ab31` trae `next_charge_at`). `addon_instances.endsAt` no se usa para esto.
- D-2 (was OQ-2) Destino único aplica a todos los alcances: una sola ficha elegible (`LISTING`) también se auto-selecciona, igual que la suscripción única.
- D-3 (was OQ-3, owner) La tienda unificada lleva chips de filtro por vertical (Todas · Alojamiento · Comer y salir · Experiencias). Los links de topes que hoy apuntan a `#addons-<vertical>` abren la tienda con ese filtro puesto (`?vertical=<slug>` o equivalente), y los anchors viejos siguen resolviendo a la tienda filtrada.
- D-4 (was OQ-4, owner) El destino auto-elegido se muestra en el paso 2 del stepper, marcado como hecho.
- D-5 (was OQ-5, owner) Lista única filtrable. Orden dentro de la lista: primero los complementos que aplican a verticales donde la cuenta tiene plan, después por precio ascendente. La redacción exacta de los badges se define en la implementación con i18n (es/en/pt) y se revisa en el smoke.

## 12. Implementation notes

Test plan
- Unit (pure): `describeAddonScope` (todas las combinaciones scope x verticales, incl. «todas»); `resolveAutoSelectedTarget` (0, 1, 2 destinos, activo, USER/GLOBAL); `ADDON_PURCHASE_STEP_INDEX`/`resolveBackView` con auto-selección.
- Component: `AddonScopeBadge` (texto por scope y vertical, es/en/pt); `AddonOfferList` (una sola sección, oferta multi-vertical una vez, badge en cada card); `AddonPurchase` con un destino (stepper con 1-2 done, texto del paso 2, back a ofertas) y con varios (picker); `RecurringAddonWithdrawal` (badge, precio, renovación, sin «Sin ficha asociada», retiro intacto). Actualizar `AddonPurchaseGate.test.tsx`, `AddonPurchase.vertical-subscription.test.tsx` y los tests de `RecurringAddonWithdrawal`.
- API: servicio de activos devuelve `scopeType`, `verticals`, `nextRenewalAt`; test de schema/contrato.
- Guards de i18n: las claves nuevas existen en es/en/pt (el guard mira estructura, no contenido: traducir de verdad).
- Correr tests por archivo o `pnpm test:changed`, nunca la suite completa.

Smoke en staging (`status-needs-smoke-staging`; toca la superficie de billing de UI)
1. Cuenta de una sola vertical (p. ej. `host-basico`, con suscripción activa): una tienda, badges visibles, activos con badge/precio/renovación, comprar con destino único: stepper 3 pasos, 1 y 2 hechos, paso 2 con lo elegido.
2. Cuenta multi-vertical (suscripciones en 2+ verticales): una sola tienda, complemento multi-vertical una vez, badge «Todas» donde corresponda, picker cuando hay varios destinos, activos de distinto alcance sin «Sin ficha asociada».
3. Comprobar el retiro de un activo y el retorno `?compra=`.
No se ejecuta checkout real de Mercado Pago salvo que el smoke lo pida.
