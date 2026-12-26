# 03. Planes, prueba y cambio de plan

Los valores comerciales son filas del catálogo, nunca constantes del código (guard G7). Los números de esta página son los que cargan esas filas.

## 1. Catálogo

| Slug | Categoría | Rango | `pricingOrder` | Mensual (centavos) | Anual (centavos) |
|---|---|---:|---:|---:|---:|
| `owner-basico`, `-pro`, `-premium` | `SINGLE` | 10, 20, 30 | 1, 2, 3 | sin cambios | sin cambios |
| `complejo-basico` | `COMPLEX` | 40 | 4 | 2_300_000 | 23_000_000 |
| `complejo-pro` | `COMPLEX` | 50 | 5 | 4_400_000 | 44_000_000 |
| `complejo-premium` | `COMPLEX` | 60 | 6 | 8_500_000 | 85_000_000 |
| `hotel-basico` | `HOTEL` | 70 | 7 | 2_800_000 | 28_000_000 |
| `hotel-pro` | `HOTEL` | 80 | 8 | 5_000_000 | 50_000_000 |
| `hotel-premium` | `HOTEL` | 90 | 9 | 9_500_000 | 95_000_000 |

`plan.family varchar(16) NULL`:

- CHECK: obligatorio si el plan es de ACCOMMODATION y `role IS NULL`; NULL en cualquier otro caso.
- Inmutable por trigger. Los tres planes actuales reciben `SINGLE` con un `UPDATE` por `slug`, la única forma que el guard G18 puede seguir.
- **Agrupa y muestra. Nunca autoriza**: lo que habilita son los topes.

El índice `uq_plan_version_sellable_current_rank` no se toca. La prueba necesita un solo orden de rangos en toda la vertical.

## 2. Claves

| Clave nueva | Clase | Alcance, suma, efecto |
|---|---|---|
| `max_complex_units` | tope | vertical, `SUM`, `UNPUBLISH` |
| `max_hotel_rooms` | tope | vertical, `SUM`, `UNPUBLISH` |
| `max_photos_per_unit` | tope | vertical, `SUM`, `ARCHIVE` |
| `view_unit_stats` | permiso | vertical, `MAX` |

Las tres primeras llevan `countingWindow = calendar_month`, como los topes que no son mensuales.

**Trampa**: `PUBLICATION_LIMIT_KEYS` (`packages/verticals/src/publication/publication-types.ts`) lee las posiciones 0, 1 y 2 de `limit-keys.ts`. Las filas nuevas van al final, y en la misma hoja ese mapa pasa a usar nombres.

`UNPUBLISH` describe la intención; en unidades se traduce en `STORED`. No hace falta un efecto nuevo.

## 3. Matriz

| | Común B / P / Pr | Complejo B / P / Pr | Hotel B / P / Pr |
|---|---|---|---|
| `max_accommodations` | 1 / 3 / 10 | 1 / 3 / 10 | 1 / 3 / 10 |
| `max_complex_units` | sin fila | 2 / 8 / sin límite | 2 / 8 / sin límite |
| `max_hotel_rooms` | sin fila | sin fila | 8 / 15 / sin límite |
| `max_photos_per_unit` | sin fila | 5 / 10 / 15 | 5 / 10 / 15 |
| `view_unit_stats` | no | no / sí / sí | no / sí / sí |
| `max_photos_per_accommodation` | 15 / 30 / 50 | igual al nivel | igual al nivel |
| Calendario a mano | sí | sí | sí |
| Calendarios externos | no / sí / sí | igual | igual |
| Chat de IA por mes | 50 / 250 / 1250 | igual | igual |
| Estadísticas avanzadas | solo Premium | igual | igual |

- "Sin límite" es `2147483647`.
- Todo lo que no está en la tabla se **copia** del plan común del mismo nivel, incluidos `inherits_tourist_vip` y los cupos de la prueba. Una prueba compara nivel por nivel para que no se separen.
- `hotel-premium` tiene todos los permisos de los otros ocho, porque la prueba toma los permisos del rango más alto. El admin no deja publicar una versión que rompa eso (AC-19.5).

## 4. Prueba

La prueba toma los topes del rango vendible más bajo (`owner-basico`) y los permisos del más alto. Una clave ausente en `owner-basico` vale 0, así que hacen falta filas propias en el plan de prueba:

| Clave | Valor en la prueba |
|---|---|
| `max_complex_units` | 2147483647 |
| `max_hotel_rooms` | 2147483647 |
| `max_photos_per_unit` | 5 |

- Se suman a `TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL`. `max_photos_per_unit` va también a `PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL` y al plan previo a la prueba, para poder subir fotos en borrador.
- `max_accommodations` sigue en 1 durante la prueba: una ficha común, más complejos y hoteles sin tope.
- Se cargan **antes** de vender ningún plan nuevo. Al revés, habría un rato en que un complejo en prueba no puede publicar nada.
- Las pruebas en curso toman los valores nuevos solas.
- Prueba usada y sin plan: publicar responde 403 y manda a los planes. Fin de la prueba: la ficha se oculta (AC-15.4).

Elegir el plan después: `fitForPlan({ usage, planLimits })`, función pura, compara unidades cargadas por categoría y fichas comunes con cada plan. Devuelve `FITS`, `UNITS_WILL_BE_STORED` o `FAMILY_NOT_COVERED`. "No alcanza" no impide contratar: después de pagar quedan las más antiguas publicadas, y el dueño puede cambiarlas en cualquier momento.

## 5. Dirección del cambio

`decideChangeDirection` responde `DOWN` si se pierde o baja alguna clave. No mira precio ni rango. No se modifica. Resultado con los nueve planes (fila: desde; columna: hacia; mismo ciclo):

| | C-B | C-P | C-Pr | X-B | X-P | X-Pr | H-B | H-P | H-Pr |
|---|---|---|---|---|---|---|---|---|---|
| **C-B** común | = | UP | UP | UP | UP | UP | UP | UP | UP |
| **C-P** | DOWN | = | UP | DOWN | UP | UP | DOWN | UP | UP |
| **C-Pr** | DOWN | DOWN | = | DOWN | DOWN | UP | DOWN | DOWN | UP |
| **X-B** complejo | DOWN | DOWN | DOWN | = | UP | UP | UP | UP | UP |
| **X-P** | DOWN | DOWN | DOWN | DOWN | = | UP | DOWN | UP | UP |
| **X-Pr** | DOWN | DOWN | DOWN | DOWN | DOWN | = | DOWN | DOWN | UP |
| **H-B** hotel | DOWN | DOWN | DOWN | DOWN | DOWN | DOWN | = | UP | UP |
| **H-P** | DOWN | DOWN | DOWN | DOWN | DOWN | DOWN | DOWN | = | UP |
| **H-Pr** | DOWN | DOWN | DOWN | DOWN | DOWN | DOWN | DOWN | DOWN | = |

La tabla es una prueba: 81 casos contra el catálogo real (AC-14.5). Vale solo si las matrices de cada nivel son iguales entre categorías.

### H1: de común a Complejos u Hoteles es inmediato

Común Pro a Complejo Básico es `DOWN` en la tabla, y aun así se aplica en el acto (D-45). El caso cubre seis pares: C-P a X-B y H-B, y C-Pr a X-B, X-P, H-B y H-P. La dirección no cambia; cambia **cuándo** se aplica.

`resolvePlanChangeTiming({ direction, crossesCycle, fromFamily, toFamily })`, nueva y pura, es el único lugar que lo decide:

| Caso | Resultado |
|---|---|
| No es `DOWN` | `IMMEDIATE` |
| `DOWN` que cruza mensual y anual | `IMMEDIATE`, como hoy |
| `DOWN` de `SINGLE` a `COMPLEX` o `HOTEL` | `IMMEDIATE` |
| Cualquier otro `DOWN` | `PERIOD_END` |

`family` es NULL en las otras verticales: nunca entran en la excepción. `readPlanChangeOrigin` y `readPlanChangeTarget` no leen la categoría hoy y la suman.

**Mecanismo**: el camino de sucesión que ya existe en `request-plan-change.service.ts`, el mismo de una suba o un cambio de ciclo. Checkout nuevo, crédito con `readSuccessorCredit`, y la suscripción anterior se cancela cuando la nueva queda autorizada. El monto de la autorización vieja **no** se toca.

El admin anticipa el camino por su cuenta (`resolvePlanChangePreview`: `DOWN` del mismo ciclo es fin de período) y mentiría en estos seis pares: la ruta de opciones devuelve el momento ya resuelto y la pantalla lo usa. Pedido desde el admin no lleva elección: quedan las más antiguas.

| Situación | Qué pasa |
|---|---|
| Baja ya programada | Pedir el cambio no la toca. Al completarse, `writeSuccessionPredecessorCancellation` ya la descarta. Si se abandona, sigue en su fecha |
| Checkout abandonado o vencido | Plan, fichas, monto y fecha siguen iguales. **Única excepción, ya existente en toda sucesión**: si el equipo tenía a la cuenta en una migración de planes, sale de ella al crear el checkout |
| Checkout abierto y quiere cambiar algo | Responde `SUCCESSION_IN_PROGRESS`. Cancela el pendiente desde la cuenta y vuelve a pedir |
| `GRACE_PERIOD` | 409, igual que cualquier cambio |
| `NOT_ACTIVE` | Es propio de la baja programada y acá no aplica. Decide `admitSuccessionPredecessor`: acepta `ACTIVE`, `CANCEL_SCHEDULED` y `SUSPENDED` con la autorización ya cancelada; el resto, `PREDECESSOR_STATUS_NOT_ADMITTED`. La web solo lo ofrece con `ACTIVE` |
| Cerca del próximo cobro | 409 `CHANGE_WINDOW_TOO_SHORT` con `availableFrom`. No se programa como alternativa |
| Fichas comunes por encima del tope nuevo | Se eligen antes del checkout (sección 6) |
| Anual a mensual | El saldo se convierte en días con el precio mensual nuevo, sin tope de días. El primer cobro puede quedar a muchos meses |
| Promo | No pasa: queda en la suscripción anterior |
| Meses de regalo | Destino mensual: pasan. Destino anual: se cierran. Los dos avisos ya existen en `PlanChangeOffer` |

**Sin medir con Mercado Pago real**: un primer cobro a muchos meses. Lo medido son pocos días, y Mercado Pago presenta esa espera como una prueba gratis suya. Se mide en S-11 antes de lanzar.

### Segundo cambio antes del primer cobro (D-51)

Hoy `readSuccessorCredit` mira solo un período pago de la suscripción que se deja. Mientras corren los días a favor esa suscripción no tiene ningún cobro, y un segundo cambio da crédito 0. Se corrige ahí, sin migración (U10.12):

- Con un período propio pago y vigente, se calcula como hoy.
- Sin ningún cobro propio, se busca la suscripción anterior por `succeeded_by_id`, se toma su valor sin usar a la fecha en que nació la actual, se descuenta la parte ya consumida y el resto pasa a días del plan nuevo. Se repite hacia atrás, con control de ciclos y tope de saltos.
- **No** se usa la fecha del primer cobro para calcular el saldo: incluye los días mínimos de espera del checkout, que nadie pagó.
- Un período liberado por reembolso no cuenta. Un checkout abandonado no consume nada.

## 6. Bajar de plan con elección

En una baja programada, `subscription_scheduled_change.keep_selection` ya es un mapa de clave a ids, en jsonb: no hay migración. Una sucesión no usa esa cola, así que la elección viaja en la suscripción nueva: `subscription.keep_selection`, jsonb y NULL, con migración estructural (U10.6b).

| Pieza | Cambio |
|---|---|
| `previewDowngradeSurplus` | Devuelve una lista: un sobrante por clave (`max_accommodations`, `max_complex_units`, `max_hotel_rooms`) |
| Validación en `request-plan-change.service.ts` | Acepta las tres claves. Cada id debe ser del dueño, de esa categoría, estar publicado y no repetirse; no más ids que el tope |
| `apply-due-scheduled-changes.service.ts` y `scheduled-change-surplus-step.ts` | Pasan todas las claves al recálculo |
| Cambio que además cruza mensual y anual | Hoy pierde la elección al volverse una sucesión. Viaja en `subscription.keep_selection` (AC-16.8) |
| De común a Complejos u Hoteles (H1) | Mismo camino. Sobran solo fichas comunes (`max_accommodations`). Se valida **antes** de `startSuccession`, que hoy ignora la elección sin avisar, y se aplica al activarse (AC-14.9) |
| Migración de planes por el equipo | Sin elección: quedan las más antiguas |

Error: 422 `KEEP_SELECTION_INVALID`, `details: { limitKey, reason }`.

Al aplicar, un id que ya no sirve se ignora y el lugar lo toma el siguiente en el orden de `docs/02`, sección 8 (AC-16.5). Elegir menos unidades que el tope es válido: el resto se completa con las más antiguas, para no guardar de más.

**Aviso** (baja programada): al pedir la baja, resumen y fecha. Tres días antes, si no eligió, recordatorio con el enlace. Al aplicarse, email con las que quedaron y las guardadas. Plantilla nueva en `packages/notifications`, con el patrón de las de suscripción.

**Fotos**: sobre `max_photos_per_unit`, por grupo, quedan visibles las primeras por orden y el resto pasa a `state = 'archived'`. Se pueden restaurar cuando hay lugar. Mientras tanto la proyección pública ya aplica el tope, así que nunca se ven de más.

## 7. Lo que no cambia

| Tema | Regla |
|---|---|
| Complementos | Los de fichas y fotos extra no suman unidades ni fotos por unidad. El texto lo aclara (AC-14.8) |
| Beneficios permanentes | Siguen anclados a su plan. Uno sobre un plan común no da unidades. El selector del admin muestra la categoría |
| Beneficio más suscripción | Los topes se suman, como hoy |
| Códigos de descuento | Son por vertical: valen en los planes nuevos |
| Referidos | El premio es un mes propio, sea cual sea el plan. Un mes de Hotel Premium vale 95.000 |
| Una suscripción por cliente | Ya lo garantizan los índices de `subscription` por usuario y vertical |

## 8. Ocultos hasta el lanzamiento

- Los seis planes se crean con `sellable = false`, `current = true` y **sin precio**: el cargador rechaza un precio en una versión no vendible.
- Cada plan se inserta con su versión, permisos y topes en una transacción. Nunca un plan sin versión vigente: bloquearía toda publicación de la vertical.
- No aparecen en precios, checkout, prueba ni MCP, y no ocupan rango.
- `sellable` no se cambia en una versión publicada. Lanzar es publicar una versión nueva, vendible y con precio, desde el admin.
- **Orden**: `hotel-premium` primero, o los seis en una transacción. Si `complejo-basico` queda un momento como el rango más alto, las pruebas tomarían sus permisos.

Carga: migración estructural con `plan.family` y las cuatro claves; extras con el trigger; migración de datos con las filas de prueba (patrón de `0246-hos-2281-venue-notification-trial-cap.ts`); migración de datos con los seis planes. Cada una actualiza también la base inicial en el mismo PR. Hay antecedentes de versiones nuevas por migración de datos, no de planes nuevos: la primera hoja de catálogo comprueba que G18 lo acepte; si no, van en el SQL generado.

## 9. Coordinación con HOS-3258

| Tema | Regla |
|---|---|
| Números de migración, extras y seed | El que integra primero los toma. El otro regenera, nunca mezcla instantáneas a mano |
| `plan-catalog.dbschema.ts` | Los dos lo editan. Conviene integrar `plan.family` temprano y solo |
| Índice de rangos | HOS-3258 lo recrea con visibilidad. HOS-55 no lo toca |
| Planes privados | Se copian de uno base: deben copiar `family` o el CHECK los rechaza |
| Consultas nuevas por categoría | Conservan el filtro de visibilidad de HOS-3258 |
| Constructor de propuestas | Las claves nuevas necesitan etiqueta en los tres idiomas |
| `request-plan-change.service.ts` | Lo tocan los dos. El segundo en integrar vuelve a correr sus pruebas |

## 10. Dónde se muestran

- **API**: `read-sellable-catalog.ts` y `public-plan-catalog.schema.ts` suman `family`.
- **Precios**: agrupa por categoría. `plan-card-delta.ts` y `pricing-card-view.ts` comparan con el anterior **de su grupo**. `plan-change-cards.ts` agrupa igual.
- **MCP**: `get-plan-prices.ts` suma categoría y topes; `my-plan-reader.ts`, el uso de unidades.
- **Admin**: categoría en `CreatePlanDialog.tsx`, sin edición después; lista agrupada en `PlanCatalogScreen.tsx`.
- **CRM**: `build-integration-catalog.ts` exporta rangos; suma `family` como campo opcional.
