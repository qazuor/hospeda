---
title: Salidas con cupo para experiencias, fase 2 (reservas, guías, temporada y admin)
linear: HOS-1040
statusSource: linear
created: 2026-12-27
type: feature
areas:
  - db
  - api
  - web
  - admin
smokeGates:
  - status-needs-smoke-staging
---

# Salidas con cupo para experiencias, fase 2

## 1. Resumen

La fase 1 dejó salidas que solo se muestran. Esta fase agrega lo que falta: el
viajero pide lugares en una salida (sin pago), el dueño confirma o rechaza, el cupo
se descuenta solo, cada salida puede tener un guía del equipo del dueño, la
experiencia puede declarar una temporada, una salida se puede repetir
semanalmente, la ficha muestra cuántos lugares quedan y el equipo de Hospeda
puede ver y cancelar salidas desde el admin.

## 2. Problema

- No hay forma de reservar: la agenda es informativa.
- El cupo se carga pero la ficha no lo muestra. La entrada de Novedades
  (`2026-12-19-experience-departures-addons`) y el complemento prometen «fecha,
  hora y cupo», pero `transformExperienceDepartures` descarta `capacity`.
- No hay guía asignado, ni temporada, ni manera de cargar un mes de salidas sin
  hacerlo de a una.
- El staff no puede ver ni cancelar salidas.

## 3. Objetivos

- G-1: solicitud de reserva de N lugares, con el mismo patrón que `venue_reservation`.
- G-2: cupo descontado por las reservas confirmadas, con paso automático a completa.
- G-3: equipo de guías por dueño y un guía opcional por salida.
- G-4: temporada opcional en la experiencia y repetición semanal en un solo paso.
- G-5: «Quedan N lugares» en la ficha pública.
- G-6: vista y cancelación desde el admin.

## 4. Afuera

- Seña, pagos y cualquier cosa de Mercado Pago (HOS-1050 puede construirse arriba
  de este modelo sin reescribirlo).
- Recurrencia automática y crons que generen salidas.
- Cuentas de guía. HOS-4505 podrá vincular un guía a una cuenta más adelante.
- Sincronización de calendarios. `CAN_SYNC_EXTERNAL_CALENDAR` **no aplica a
  experiencias**: descartado, no pospuesto. Tampoco se reusa
  `accommodationOccupancy`.
- Grupos con invitación, cumpleaños, QR de ingreso, check-in y no-show (existen en
  locales, ver OQ-7).
- Que el staff cree o edite salidas.

## 5. Línea de base (`origin/staging`, fase 1)

| Pieza | Dónde |
|---|---|
| Tabla `experience_departures` (`starts_at`, `capacity` nullable, `status` `SCHEDULED`/`FULL`/`CANCELLED`, `notes`, soft delete) | `packages/db/src/schemas/experience/experience-departure.dbschema.ts` |
| Servicio (CRUD del dueño con `pg_advisory_xact_lock` por dueño, lectura pública) | `packages/service-core/src/services/experience/experience-departure.service.ts` |
| Gate (`manage_experience_departures`, `max_experience_departures`) | `apps/api/src/routes/experience/departure-service.ts` |
| Rutas | `apps/api/src/routes/experience/{protected,public}/departures.ts` |
| Editor del dueño | `ExperienceDeparturesEditor.client.tsx`, página `.../editar/salidas.astro` |
| «Próximas salidas» | `ExperienceDepartures.astro` en `experiencias/[slug].astro`, con `departure-visibility.ts` para ocultar pasadas en HTML cacheado |
| Entitlements | Pro tope 5, Premium sin tope (migración de seed 0233); complementos «Salidas con cupo» (Básico, hasta 5) y «Salidas extra (+5)» (migración 0315, `SUM`) |
| Ayuda | `packages/help/content/es/common/opening-hours.md` |

Comportamiento vigente que se mantiene:

- El tope cuenta las salidas **futuras no canceladas** de **todas** las experiencias
  vivas del dueño.
- **Downgrade**: la lectura pública recorta. Con tope N, se toman las primeras N
  salidas futuras entre las experiencias publicadas del dueño y se muestran las
  que sean de esa ficha. Sin la capacidad, o con tope 0, la lista va vacía. No se
  borra nada.
- Los cambios de cobertura ya purgan las fichas publicadas del dueño
  (`subscribeListingGalleryRevalidation`).

Patrón a reusar: `venue_reservation` (tabla, `transitions.ts`,
`VenueReservationService`, `venue-reservation-notifications.ts`, crons
`venue-reservation-expiry` y `-retention`, rate limit por usuario).

## 6. Diseño

### 6.1 Cupo y estado de una salida

`confirmados` es la suma de `party_size` de las reservas `CONFIRMED` de la salida.
No se guarda un contador: se calcula, y las escrituras que dependen de él bloquean
la fila de la salida (`SELECT ... FOR UPDATE`).

- Una salida está **completa** si el dueño la marcó a mano (`manually_full`) o si
  `capacity` no es nulo y `confirmados >= capacity`. `status = 'FULL'` refleja esa
  regla y se recalcula en la misma transacción que la cambia.
- Cancelar una reserva confirmada vuelve a `SCHEDULED` solo si no estaba marcada a
  mano.
- Las solicitudes **pendientes no ocupan lugar** (diferencia deliberada con
  locales: la decisión es que cuentan las confirmadas). Por eso aceptar vuelve a
  validar el cupo y puede fallar con `NO_AVAILABILITY`. Las pendientes que ya no
  entran quedan para rechazar o vencen solas.
- **Editar el cupo por debajo de los confirmados se rechaza** con 409
  `CAPACITY_BELOW_CONFIRMED` (con `details.confirmed`). Primero se cancelan
  reservas. Igualar los confirmados deja la salida completa. Borrar el cupo
  (nulo) siempre se puede.
- Sin cupo cargado no hay «Quedan N» ni paso automático a completa (ver OQ-3).

### 6.2 Reservas

Estados: `REQUESTED`, `CONFIRMED`, `REJECTED`, `EXPIRED`, `CANCELLED_BY_GUEST`,
`CANCELLED_BY_OWNER`. Los cuatro últimos son finales. La tabla de transiciones es
una sola y pura, como en locales.

| Acción | Desde | Hacia | Quién |
|---|---|---|---|
| Pedir | (nueva) | `REQUESTED` | viajero |
| Confirmar | `REQUESTED` | `CONFIRMED` | dueño, si entra en el cupo |
| Rechazar (motivo opcional) | `REQUESTED` | `REJECTED` | dueño |
| Vencer | `REQUESTED` | `EXPIRED` | cron |
| Cancelar | `REQUESTED`, `CONFIRMED` | `CANCELLED_BY_GUEST` | viajero |
| Cancelar (motivo opcional) | `REQUESTED`, `CONFIRMED` | `CANCELLED_BY_OWNER` | dueño, o efecto de cancelar la salida (dueño o staff) |

Reglas, tomadas del patrón de locales (mismos valores, ver OQ-4):

- Sesión con email verificado. De 1 a 50 lugares. Nombre, teléfono y nota.
- Solo salidas futuras, visibles en la ficha pública, no completas, con la
  anticipación mínima de locales.
- Vence en `min(pedido + 24 h, salida - 1 h)`. El viajero cancela hasta 2 h antes.
- Una solicitud viva por viajero y salida; máximo 3 pendientes por viajero y
  experiencia; 5 pedidos por hora por cuenta.
- El nombre, el teléfono y la nota se anonimizan 90 días después de la salida. El
  dueño nunca ve el email del viajero.
- La experiencia tiene que **activar las reservas** (`accepts_reservations`,
  apagado por defecto), como la configuración de reservas de un local. Así nadie
  que hoy muestra su agenda empieza a recibir pedidos sin saberlo.

Efectos sobre la salida:

- **Cancelar la salida**: en la misma transacción, todas sus reservas vivas pasan a
  `CANCELLED_BY_OWNER` y se avisa a cada viajero.
- **Borrar** una salida con reservas vivas: 409 `HAS_ACTIVE_RESERVATIONS`.
- **Cambiar fecha u hora** con reservas vivas: se permite, se avisa a cada viajero
  y puede cancelar. La ventana de 2 h se mide contra la nueva hora.
- Reactivar una salida cancelada no revive reservas.
- **Purga de la experiencia** con reservas confirmadas futuras: 409
  `HAS_CONFIRMED_RESERVATIONS`, como en locales. Despublicar no cancela nada:
  no entran pedidos nuevos y las reservas existentes se siguen gestionando.

### 6.3 Guías

El dueño carga su equipo una vez: nombre (obligatorio), foto (opcional) e idiomas
(al menos uno, de la misma lista cerrada que ya usan los alojamientos:
`es`, `en`, `pt`, `it`, `fr`, `de`, `other`). Tope técnico de 50 guías por dueño
(no es un límite de catálogo).

- Cada salida elige cero o un guía del mismo dueño. El de otro dueño responde 404.
- Borrar un guía es soft delete: sus salidas quedan sin guía.
- La foto se sube por una ruta propia del guía, se borra del proveedor al
  reemplazarla o borrar el guía, y no consume el cupo de fotos de la ficha.
- El guía no es una cuenta. Al tener id propio, HOS-4505 puede sumarle una columna
  `user_id` nullable sin migrar datos; esa columna no se crea ahora.

### 6.4 Temporada

Rango opcional en la experiencia: «Opera del 1/12 al 31/3». Se propone como
**rango anual** (día y mes, puede cruzar el año), a confirmar en OQ-2. Es dato de
ficha, como la duración: no lleva entitlement.

- La ficha lo muestra siempre que exista.
- Fuera de temporada muestra además «Fuera de temporada, vuelve el 1 de
  diciembre». Las salidas futuras cargadas se siguen listando.
- La ficha está cacheada: el cartel se decide en el cliente con la fecha de
  Argentina (mismo truco que `departure-visibility.ts`).
- No bloquea cargar ni reservar salidas (ver OQ-6).

### 6.5 Repetir semanalmente

Acción «Repetir semanalmente hasta…» sobre una salida no cancelada.

- Crea copias cada 7 días, misma hora de Argentina, hasta la fecha elegida
  inclusive (máximo 52 semanas, para acotar el caso sin tope).
- Copia cupo, guía y nota. No copia reservas ni la marca de completa.
- Saltea las fechas donde esa experiencia ya tiene una salida viva a la misma hora
  (repetir dos veces no duplica).
- Bajo el mismo lock por dueño, crea en orden cronológico **las que entran** en
  `max_experience_departures` y devuelve `{ created, skippedByLimit,
  skippedDuplicate }`. Si no entra ninguna, responde 200 con `created: 0`.
- Cada copia es una salida suelta, sin vínculo de serie. No hay cron.

## 7. Datos y contratos

### 7.1 Migraciones estructurales

No hay claves de catálogo nuevas, así que no hay migración de seed (cambia si
OQ-1 se resuelve con clave propia).

`experience_guide` (nueva): `id`, `owner_id` (FK `users`, cascade), `name`
`varchar(80)`, `photo_url`, `photo_public_id`, `languages text[] not null`,
auditoría y soft delete. Índice `(owner_id)` parcial sobre las vivas.

`experience_departures` (cambios):

- `guide_id uuid` nullable, FK `experience_guide`, `ON DELETE SET NULL`, indexada.
- `manually_full boolean not null default false`. La migración pone `true` en las
  filas que hoy están en `FULL`.

`experiences` (cambios): `season_start`, `season_end` (`varchar(5)`, `MM-DD`,
nullable) y `accepts_reservations boolean not null default false`. CHECK en
`extras/`: las dos fechas nulas o las dos con formato válido.

`experience_departure_reservation` (nueva, singular como las tablas nuevas):

- `id`, `departure_id` (FK, `ON DELETE RESTRICT`), `experience_id` (FK,
  `RESTRICT`), `user_id` (FK `users`, cascade), `party_size smallint`, `status`
  (enum nuevo), `contact_name`, `contact_phone`, `note`, `short_code` único,
  `requested_at`, `expires_at`, `decided_at`, `decided_by_id`, `decision_note`,
  `cancelled_at`, `anonymized_at`, auditoría y soft delete.
- Índices: `(departure_id, status)`, `(experience_id, status)`, `(user_id,
  status)`; único parcial `(user_id, departure_id)` sobre estados vivos; parcial
  de vencimiento `(status, expires_at)`; parcial de retención.
- CHECK en `extras/`: `party_size > 0`, `expires_at > requested_at`.

Las tablas nuevas entran en `listing-purge.model.ts` (reservas antes que salidas)
y en `scripts/guards/purged-closed-list.json`. Los guías son del dueño, no de la
ficha: se borran en el cierre de cuenta, junto con sus fotos.

### 7.2 Rutas

Schemas Zod en `@repo/schemas`; rutas finas sobre `service-core`.

**Públicas**

| Ruta | Cambio |
|---|---|
| `GET /public/experiences/{experienceId}/departures` | Cada ítem suma `remaining` (número o nulo), `guide` (`{ name, photoUrl, languages }` o nulo) y `bookable`. No expone confirmados, notas ni ids de usuario |
| `GET /public/experiences/...` (detalle) | Suma `seasonStart`, `seasonEnd` |

**Protegidas, viajero** (autorizan por fila; `actAs: 'DENY'` al pedir)

- `POST /protected/experience-departure-reservations`
- `GET /protected/me/experience-departure-reservations`
- `POST /protected/me/experience-departure-reservations/{id}/cancel`

**Protegidas, dueño** (`actAs: 'CONFIRM'` en las transiciones)

- `GET/POST /protected/experience-guides`, `PATCH/DELETE .../{guideId}`,
  `POST/DELETE .../{guideId}/photo`
- `POST /protected/experiences/{experienceId}/departures/{departureId}/repeat`
- `POST/PATCH .../departures` suman `guideId`
- `GET /protected/experiences/{experienceId}/reservations`
- `POST /protected/experiences/{experienceId}/reservations/{rid}/{accept|reject|cancel}`
- Temporada y `accepts_reservations` van en el `PATCH` existente de la experiencia.

**Admin** (solo `PermissionEnum`, nunca roles)

| Ruta | Permiso |
|---|---|
| `GET /admin/experiences/{id}/departures` (incluye canceladas y pasadas) | `EXPERIENCE_VIEW_ALL` |
| `GET /admin/experiences/{id}/reservations` (`departureId`, `status`, `page`, `pageSize`) | `EXPERIENCE_VIEW_ALL` |
| `POST /admin/experiences/{id}/departures/{departureId}/cancel` (motivo obligatorio) | `EXPERIENCE_EDIT_ALL` |

La cancelación del staff sigue el efecto de 6.2 y avisa también al dueño (ver
OQ-5 y OQ-8).

### 7.3 Errores

Según `apps/api/docs/error-contract.md`: 401 sin sesión, 403
`EMAIL_NOT_VERIFIED`, 403 permiso (admin), 400 forma, **404 para lo inexistente y
lo ajeno, nunca 403**, y recién después reglas de negocio. El invitado se detecta
con `isGuestActor`.

| Caso | Status | `error.code` |
|---|---|---|
| Sin lugar al pedir o confirmar | 409 | `NO_AVAILABILITY` |
| Reservas apagadas, salida no visible o sin la capacidad | 409 | `RESERVATIONS_DISABLED` (el viajero nunca se entera del plan) |
| Pedido repetido | 409 | `ALREADY_EXISTS` (`DUPLICATE_REQUEST`) |
| Más de 3 pendientes | 409 | `PENDING_LIMIT_REACHED` |
| Transición inválida o vencida | 409 | `INVALID_TRANSITION` |
| Cancelación del viajero fuera de plazo | 409 | `TOO_LATE_TO_CANCEL` |
| Fuera de la ventana de reserva | 400 | `VALIDATION_ERROR` (`OUTSIDE_BOOKING_WINDOW`) |
| Cupo menor a los confirmados | 409 | `CAPACITY_BELOW_CONFIRMED` |
| Borrar salida con reservas vivas | 409 | `HAS_ACTIVE_RESERVATIONS` |
| Tope técnico de guías | 403 | `LIMIT_REACHED` |

La tabla de `error-contract.md` se actualiza en el mismo PR que cada ruta.

### 7.4 Cómo gatea cada operación

El gate es el effective set de la vertical experiencia (`enforceUserGate` /
`readEffectiveKeys`). No hay claves nuevas (ver OQ-1).

| Operación | `manage_experience_departures` | `max_experience_departures` |
|---|---|---|
| Ver agenda, guías y reservas propias | No | No |
| Crear salida, o reactivar una cancelada | Sí | Sí |
| Repetir | Sí | Sí, crea lo que entra |
| Editar salida futura | Sí, como hoy en la UI | Solo si pasa a contar |
| Cancelar o borrar salida | No | No |
| Crear o editar guía | Sí | No |
| Borrar guía o su foto | No | No |
| Activar reservas | Sí (apagarlas no) | No |
| Pedir lugares (se lee el set **del dueño**, fail closed) | Sí | La salida tiene que estar dentro del recorte público |
| Confirmar, rechazar, cancelar reserva | No | No |
| Temporada | No | No |
| Viajero: ver y cancelar lo suyo | No | No |
| Staff | No (permiso) | No |

Las transiciones del dueño usan `listingAccess` con `operation: 'EDIT'` y la
sección `departures` con intent `delete`, como locales: perder la capacidad no
deja reservas colgadas, pero sin ninguna cobertura responde 403 y los pedidos
vencen solos.

### 7.5 Downgrade

El recorte público no cambia. Además:

- Las salidas que quedan fuera no admiten pedidos nuevos.
- Las reservas existentes, incluso en salidas ocultas, **siguen vigentes**: el
  dueño las ve y gestiona, el viajero las conserva en «Mis reservas». No se
  cancela nada de forma automática.
- Al recuperar plan o complemento reaparece todo, sin migrar nada.

## 8. UX / UI

### 8.1 Editor del dueño

- `.../editar/salidas`: interruptor «Recibir reservas», temporada (dos selectores
  día/mes), selector de guía en el formulario, «Repetir semanalmente hasta…» con
  resumen («Se crearon 3. 5 no entraron en el tope de tu plan.»), y por salida
  «confirmados / cupo» y pendientes. Cancelar una salida con reservas pide
  confirmación e informa cuántas personas se van a avisar.
- Guías: pantalla por dueño `mi-cuenta/comercio/guias`, enlazada desde el editor
  de salidas. La ruta se declara en `@repo/portal-routes`.
- Reservas: `mi-cuenta/comercio/experience/{id}/reservas`, con la misma forma que
  el panel de locales (pendientes primero).
- CSS Modules, sin Tailwind.

### 8.2 Ficha pública

- Cada salida: fecha y hora, «Quedan N lugares» (singular «Queda 1 lugar») o
  «Completa», «Te guía: Ana (español, inglés)» con foto si tiene, y «Pedir lugar»
  si `bookable`.
- «Pedir lugar» es una isla; la página sigue **sin leer sesión** (contrato de
  caché). Sin sesión lleva al login y vuelve. El éxito dice que es una solicitud,
  que no se cobra nada y cuándo vence.
- Temporada y cartel de fuera de temporada. La temporada se muestra aunque no haya
  salidas.
- La vista previa de la ficha (`listing-preview.service.ts`) muestra lo mismo.

### 8.3 Mis reservas

`mi-cuenta/reservas` suma las reservas de experiencias: experiencia, fecha,
lugares, estado, código, motivo y «Cancelar» cuando corresponde.

### 8.4 Admin

Pestaña «Salidas» en la experiencia (`experiences/$id_.departures.tsx`): tabla de
salidas con estado, cupo, confirmados y guía; detalle con reservas (nombre,
lugares, estado; sin teléfono ni nota, ver OQ-8); «Cancelar salida» con motivo.
TanStack Table y Query, Shadcn.

## 9. Emails y avisos

En el idioma de cada destinatario (`resolveRecipientLocale`), categoría
`TRANSACTIONAL`, fire-and-forget: un envío fallido nunca revierte una transición.
Plantillas en `@repo/notifications` e incorporadas al catálogo de vista previa.

| Evento | Viajero | Dueño |
|---|---|---|
| Pedido | «Recibimos tu pedido» (con vencimiento) | «Tenés un pedido nuevo» |
| Confirmado | Sí, con código y guía | No |
| Rechazado | Sí, con motivo | No |
| Vencido | Sí | No |
| Cancela el viajero | No | Sí |
| Cancela el dueño (reserva o salida) | Sí, con motivo | No |
| Cambia fecha u hora | Sí | No |
| Cancela el staff | Sí | Sí |

Los cambios que hace el propio dueño no le mandan mail: los ve en el panel.

Crons nuevos (no generan salidas): `experience-reservation-expiry` (cada 15
minutos) y `experience-reservation-retention` (diario), registrados en
`schedules.manifest.ts`.

## 10. i18n

`es`, `en` y `pt` para todo texto nuevo: `listing.departures.*`, guías,
temporada, reservas (con plurales de «lugares»), nombres de idiomas, razones de
error (`reasons.*`), validaciones (`zodError.experience.*`), admin y asuntos y
cuerpos de email.

Además hay texto que hoy dice lo contrario y se corrige: «La agenda es
informativa y no recibe reservas» (`listing.departures.presentation`, la
presentación de experiencias y `opening-hours.md`), y la etiqueta «Capacidad
informativa» pasa a «Cupo». El artículo de ayuda suma reservas, guías, temporada
y repetición. La fila de la comparativa de planes describe las reservas.

## 11. Caché de la ficha

Se usa la misma vía que hoy (`scheduleRevalidation({ entityType: 'experience',
id })`), después del commit:

| Cambio | Purga |
|---|---|
| Salida creada, editada, cancelada, borrada o repetida | Esa experiencia |
| Reserva confirmada, o confirmada que se cancela | Esa experiencia (cambia `remaining`) |
| Pedido, rechazo, vencimiento o cancelación de una pendiente | Nada |
| Guía editado, borrado o con foto nueva | Fichas publicadas del dueño que lo usan |
| Temporada o `accepts_reservations` | Esa experiencia |
| Cambio de plan o complemento | Ya cubierto por la revalidación de cobertura |

El pedido valida contra la base, así que una ficha vieja nunca sobrevende.

## 12. Criterios de aceptación

Se verifican en staging. «Dueño» tiene Experiencias Pro o Premium.

- AC-1: con cupo 10 y sin reservas, la ficha muestra «Quedan 10 lugares» en es, en
  y pt. Una salida sin cupo no muestra contador.
- AC-2: con «Recibir reservas» apagado no aparece «Pedir lugar»; al prenderlo,
  aparece.
- AC-3: un viajero pide 3 lugares. Queda pendiente, la ve en «Mis reservas», el
  contador público no cambia, y llegan los dos mails.
- AC-4: el dueño confirma. La ficha, sin sesión, pasa a «Quedan 7 lugares» y el
  viajero recibe el mail.
- AC-5: confirmar hasta llenar el cupo marca la salida «Completa» sola y saca
  «Pedir lugar». Cancelar una confirmada la reabre.
- AC-6: confirmar una pendiente que no entra responde `NO_AVAILABILITY` y no
  cambia nada.
- AC-7: el dueño rechaza con motivo; el viajero recibe el mail con el motivo.
- AC-8: bajar el cupo por debajo de los confirmados muestra el error y no guarda.
- AC-9: cancelar una salida con reservas cancela todas y avisa a cada viajero; la
  salida sale de la ficha. Borrarla antes de cancelar está bloqueado.
- AC-10: el viajero cancela más de 2 h antes y el dueño recibe el mail; dentro de
  las 2 h está bloqueado.
- AC-11: una solicitud sin respuesta pasa a vencida y el viajero recibe un mail.
- AC-12: otra cuenta que intenta ver o resolver reservas, salidas o guías ajenos
  recibe 404.
- AC-13: el dueño crea un guía con foto e idiomas, lo asigna y la ficha muestra
  «Te guía: Ana (español, inglés)». Al borrarlo, la ficha deja de mostrarlo.
- AC-14: con temporada 1/12 al 31/3, la ficha la muestra; con una temporada que no
  incluye hoy muestra «Fuera de temporada, vuelve el …».
- AC-15: con tope 5 y 2 salidas futuras repartidas en dos experiencias, repetir 8
  semanas crea 3 e informa 5 salteadas. Repetir de nuevo no duplica.
- AC-16: con Premium, repetir 8 semanas crea 8.
- AC-17: al bajar a un plan sin salidas, la ficha no muestra la agenda ni admite
  pedidos, y el dueño sigue pudiendo cancelar las reservas existentes. Al volver
  a Pro, reaparece.
- AC-18: un staff con `EXPERIENCE_VIEW_ALL` ve salidas y reservas; con
  `EXPERIENCE_EDIT_ALL` cancela una con motivo, y reciben mail viajero y dueño.
  El admin no ofrece crear salidas.
- AC-19: purgar una experiencia con reservas confirmadas futuras está bloqueado.
- AC-20: editor, ficha, «Mis reservas» y los mails se ven sin claves crudas en es,
  en y pt, y la ayuda y la presentación ya no dicen que no se reciben reservas.

## 13. Fases (un PR cada una, a `staging`)

| Fase | Contenido | Depende de | AC |
|---|---|---|---|
| F1 | Cupo público (`remaining` sin reservas todavía) y textos i18n de cupo | | 1 |
| F2 | Guías: migración, servicio, rutas, foto, editor, ficha | | 12, 13 |
| F3 | Temporada y repetición semanal | F2 (copia el guía) | 14, 15, 16 |
| F4 | Reservas, backend: migración, máquina de estados, servicio, rutas, gates, crons, emails, purga | F1 | 6, 8, 11, 12, 19 |
| F5 | Reservas, web: interruptor, pedir lugar, panel del dueño, «Mis reservas», caché | F4 | 2 a 5, 7, 9, 10, 17 |
| F6 | Admin: rutas y pestaña | F4 | 18 |
| F7 | Ayuda, presentación, comparativa y cierre i18n | F5, F6 | 20 |

Solo el PR de F7 lleva la palabra mágica de Linear. F5 no puede llegar a
producción sin F7: hoy varios textos dicen que no hay reservas.

## 14. Riesgos

- R-1: sobreventa por concurrencia. Lock de fila al confirmar y al editar cupo;
  test de integración con dos confirmaciones en paralelo.
- R-2: el dueño no mira el panel. Mail por cada pedido y vencimiento a las 24 h.
- R-3: datos personales de viajeros y guías. Retención a 90 días y borrado de
  fotos.
- R-4: ficha cacheada con cupo viejo. La purga cubre lo normal y el pedido valida
  siempre contra la base.

## 15. Preguntas abiertas

La columna «Propuesta» es lo que la spec asume; el dueño puede cambiarlo.

| Id | Pregunta | Propuesta |
|---|---|---|
| OQ-1 (plan de las reservas) | ¿Las reservas vienen con `manage_experience_departures` o llevan clave propia? | Con la misma. Clave propia suma catálogo, seed, comparativa y precios |
| OQ-2 (forma de temporada) | ¿Rango anual (día y mes) o fechas concretas con año? | Anual |
| OQ-3 (salida sin cupo) | ¿Una salida sin cupo cargado admite pedidos? | Sí, sin contador ni paso automático |
| OQ-4 (plazos de reserva) | ¿Sirven 24 h para responder y 2 h para cancelar, o una excursión pide más? | Los de locales |
| OQ-5 (reactivar lo cancelado por staff) | ¿El dueño puede reactivar una salida que canceló el staff? | Hoy podría. Si no, hace falta una marca en la salida |
| OQ-6 (salidas fuera de temporada) | ¿Se bloquea cargar o repetir fuera de temporada? | No se bloquea |
| OQ-7 (asistencia) | ¿Hace falta check-in y no-show como en locales? | No en esta fase |
| OQ-8 (datos visibles al staff) | ¿El staff ve teléfono y nota del viajero? | No |
| OQ-9 (cupo sin reservas) | Con reservas apagadas, ¿se muestra «Quedan N» (que es el cupo entero)? | Sí |

## 16. Notas de implementación

- Variables de entorno: ninguna.
- Los guards de catálogo de emails, lista de purga, inventario de rutas
  (`route-manifest.json`) y secciones de ayuda se actualizan en el PR que
  corresponda.
- Smoke: `status-needs-smoke-staging`. No toca Mercado Pago.

## 17. Linear

Tracking canónico: HOS-1040. Relacionados: HOS-1050 (seña), HOS-1051 (perfil del
guía), HOS-4505 (delegación a cuentas), HOS-3156 (complementos de salidas).
