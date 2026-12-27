---
title: Ubicación de locales y experiencias como la de alojamientos
linear: HOS-806
statusSource: linear
created: 2026-12-27
type: feature
areas:
  - web
  - admin
  - api
  - db
smoke:
  - status-needs-smoke-staging
---

# Ubicación de locales y experiencias como la de alojamientos

## 1. Summary

Completar la sección de ubicación de locales y experiencias para que funcione como
la de alojamientos: campos de dirección, buscador, mapa y el texto del pin como
referencia. Las experiencias suman una dirección postal **opcional** y conservan
el punto de encuentro.

La descripción original de HOS-806 quedó vieja. Gran parte ya está construida y
esta spec cubre solo lo que falta.

## 2. Problem

- El dueño de un local o de una experiencia no puede buscar una dirección: tiene
  que arrastrar el pin desde el centro por defecto del mapa.
- Una experiencia que arranca en una dirección con calle y altura solo puede
  escribirla como texto libre.
- En el admin, la experiencia tiene dos campos numéricos de latitud y longitud y
  ningún mapa.
- El geocoder del admin de locales busca por calle y número sin ciudad, así que
  puede caer en otra localidad.
- Los labels de estas secciones del admin están escritos en español en el código.

## 3. Goals

- G-1: los editores de dueño de locales y experiencias tienen el mismo buscador y
  la misma referencia del pin que alojamientos.
- G-2: las experiencias guardan una dirección postal opcional con la forma de
  `PostalAddressType`.
- G-3: el admin de experiencias edita el punto de encuentro sobre un mapa.
- G-4: los labels de las secciones de ubicación del admin salen de i18n.
- G-5: el geocoder del admin de locales incluye la ciudad del destino.

## 4. Afuera (non-goals)

- NG-1: hacer obligatoria la dirección para publicar, en cualquier vertical.
- NG-2: reemplazar el punto de encuentro por la dirección (opción 3, rechazada por
  el dueño el 27/12).
- NG-3: regla de una sola dirección (HOS-1810: `location_key`, excepciones,
  `DUPLICATE_LOCATION`) para experiencias.
- NG-4: backfill. No se parsea `meeting_point` para armar direcciones.
- NG-5: cambiar qué entrega el plan de experiencias. El mapa público y las
  indicaciones siguen atados a `manage_experience_directions`.
- NG-6: cambiar la ubicación de alojamientos, incluidos sus labels hardcodeados
  del admin y su geocoder.
- NG-7: cambiar el centro por defecto del mapa o sumar la ciudad al buscador de
  los editores web. Se busca paridad con alojamientos.
- NG-8: cargar la dirección desde el alta web. Se completa en el editor.

## 5. Current baseline

Leído en `origin/staging` (b69ea81fc2).

### Lo que ya existe

| Pieza | Estado |
|---|---|
| `venues.location` (`PostalAddressType`, HOS-2189) | Columna, schemas, API, editor de dueño, admin con geocoding, ficha pública con mapa exacto |
| `experiences.meeting_point`, `_lat`, `_long`, `_directions` | Columnas, editor de dueño con pin, admin con campos numéricos, ficha pública |
| `ListingLocationSection` (HOS-2496) | Sección compartida por los tres editores web. Orden: `lead`, dirección, `finder`, mapa, `trail` |
| `EditorLocationFinder` | Buscador, «usar mi ubicación» y referencia del pin en un `Alert`, fuera de todo control |

`finder` solo lo pasa `host/editor/forms/LocationForm.client.tsx` (alojamientos).
`renderVenueLocation` (`listing/editor/section-renderers.tsx`) y
`MeetingPointSection.client.tsx` no lo pasan.

### Qué ve hoy un dueño de experiencia sin `manage_experience_directions`

- **Ficha pública:** texto del punto de encuentro y link al destino. Sin mapa y
  sin «Cómo llegar». El projector quita `meetingPointDirections` y manda
  `meetingPointDirectionsEnabled: false`. Las coordenadas viajan igual; el que
  decide si hay mapa es `buildExperienceLocation`.
- **Editor de dueño:** puede editar el texto y el pin. El campo «Cómo llegar»
  aparece **habilitado**, porque `protected/getById.ts` devuelve
  `meetingPointDirectionsEnabled: true` fijo desde HOS-1416. El PATCH con ese
  campo pasa por el trait `directions` de la sección `meetingPoint`. No se
  verificó en runtime qué mensaje ve el dueño. Ver OQ-1.

## 6. Proposed design

### 6.1 Reutilizar, sin extraer nada nuevo

El componente compartido ya existe. `ListingLocationSection` resuelve las
diferencias por parámetro y `EditorLocationFinder` ya cumple la lección de
HOS-795 (el texto de reverse geocoding nunca se escribe en un input). El cambio
web es pasar `finder` (y `address` en experiencias) desde los dos renderers.

`LocationForm.client.tsx` **no** se reutiliza: es la isla de alojamientos, atada a
`useAccommodationSectionForm`, su save bar y sus campos planos. Extraer algo de
ahí duplicaría lo que la sección compartida ya hace.

- Local: `finder.onAddressFound` llama `context.onLocationChange` con `street` y
  `number`. El pin ya lo mueve la sección.
- Experiencia: `finder.onAddressFound` escribe `location.street` y
  `location.number`. El pin que se mueve es `meetingPointLat` / `meetingPointLong`.
- El buscador nunca pisa el texto del punto de encuentro.
- Como en alojamientos, solo completa las partes que devolvió el geocoder y nunca
  vacía lo tipeado (H-117).
- `/api/v1/protected/geocoding/*` solo pide sesión, así que no cambia.

### 6.2 Dirección de experiencias

- Columna nueva `location` jsonb, nullable, en `experiences`.
- La escritura usa `PostalAddressSchema.omit({ coordinates: true })`. Las
  coordenadas de una experiencia viven **solo** en `meeting_point_lat` / `_long`.
  Guardarlas también en el jsonb dejaría dos fuentes para el mismo pin.
- Es dato de ficha: sin entitlement, desde el plan básico, igual que el punto de
  encuentro.
- No es requisito para publicar.

## 7. Data model / contracts

### 7.1 Migración

`ALTER TABLE experiences ADD COLUMN location jsonb` vía `pnpm db:generate`. Carril
estructural solamente: sin default, sin backfill, sin data-migration de seed. Los
fixtures baseline no necesitan cambios.

### 7.2 `@repo/schemas`

- `ExperienceSchema.location`, nullish, con el schema del §6.2. El create y el
  update lo heredan.
- `ExperienceOwnerUpdateInputSchema`: sumar `location: true` al pick.
- Access schemas (público, protegido y admin): `location` con un schema de lectura
  tolerante (`PostalAddressReadSchema`, sin `coordinates`).
- `catalog/listing-sections.ts`: sumar `location` a `fields` de la sección
  `meetingPoint` de experiencias, fuera del trait `directions`.
- Mensajes de validación: se reutilizan las claves
  `zodError.accommodation.location.*`, como en locales.

### 7.3 API y servicio

- `ExperienceModel.mergeableJsonbColumns` suma `location`. Sin esto, un PATCH que
  solo cambia el número borra la calle.
- Vaciar un campo se hace con `''` (HOS-910).
- `protected/getById` y las rutas admin y públicas devuelven `location`.
- `listing-support-edit.ts`: la entrada `location` pasa a cubrir experiencias.
- No hay rutas nuevas.

### 7.4 Admin

**Ciudad en el geocoder.** `addressFields` suma una opción para tomar la ciudad del
`destinationId` seleccionado en el formulario (nombre del destino). No alcanza con
`cityContext: 'destination.name'`: el `getById` admin de locales usa
`VenueAdminSchema`, que no declara la relación, y en modo `create` la relación no
existe. Resolver desde el id cubre alta, edición y cambio de destino antes de
guardar. Se aplica a locales y experiencias.

**Mapa de experiencias.** Se usa el campo `COORDINATES` existente. Ese campo lee y
escribe `{ lat, long }` en strings y la experiencia tiene dos números planos, así
que `typeConfig` suma un mapeo a `meetingPointLat` / `meetingPointLong`. El
contrato de la API no cambia. Reemplaza a los dos campos numéricos (el campo ya
permite tipear las coordenadas).

**Dirección de experiencias.** La sección suma calle, número, piso y departamento,
con los mismos límites que la sección de locales, cableados al geocoder.

**i18n.** `createVenueLocationSection` y `createMeetingPointSection` reciben `t` y
toman título, descripción, labels, ayudas y placeholders de `admin-entities`. El
punto de encuentro tiene «vacío» y «borrado» como hoy: nada cambia en permisos.

## 8. UX / UI behavior

### 8.1 Editor de dueño

Local (`ubicacion`): calle, número, piso, departamento, buscador, «usar mi
ubicación», «El pin está en:», mapa.

Experiencia (`punto-de-encuentro`): texto del punto de encuentro, dirección (todos
opcionales, con una ayuda que avisa que se publica), buscador, «usar mi
ubicación», «El pin está en:», mapa, «Cómo llegar».

El aviso de «sin pin» de la sección compartida no cambia.

### 8.2 Ficha pública de experiencia

| Dirección (con calle) | Punto de encuentro | Título | Líneas |
|---|---|---|---|
| No | No | Sin bloque | Sin bloque |
| No | Sí | «Punto de encuentro» | El texto (como hoy) |
| Sí | No | «Ubicación» | La dirección |
| Sí | Sí | «Punto de encuentro» | El texto y abajo la dirección |

- La línea de dirección se arma como la de locales (calle y número, piso, depto.).
  El formateador se comparte, no se copia.
- «Tiene dirección» significa que tiene calle, la misma regla que locales.
- El mapa no cambia: plan con `manage_experience_directions` **y** pin. Nunca se
  geocodifica la dirección para dibujar un mapa.
- «Cómo llegar» no cambia: solo con el plan y con indicaciones cargadas.
- Sin el plan, la dirección se ve igual.
- El link al destino se mantiene en todos los casos con bloque.

La ficha de locales no cambia.

### 8.3 i18n (es, en, pt)

- Web (`account.editorFields.location.*`): ayuda de la dirección opcional de
  experiencias. El buscador reutiliza `host.properties.editor.location.*`; hay que
  revisar que ningún texto que se muestre hable de «alojamiento».
- Web (`experience.detail.*`): título «Ubicación», piso y departamento.
- Admin (`admin-entities`): las dos secciones completas.

## 9. Acceptance criteria

Todos se verifican en staging.

### Dueño de local

- AC-1: en `ubicacion`, el orden es campos de dirección, buscador y mapa.
- AC-2: al elegir una sugerencia se mueve el pin y se completan calle y número si
  el geocoder los devolvió; lo ya tipeado no se vacía. Guardado y recargado,
  persiste.
- AC-3: «El pin está en:» aparece como texto, se actualiza al mover el pin y no
  cambia ningún input ni se guarda.
- AC-4: «usar mi ubicación» coloca el pin; con el permiso denegado muestra el
  error.

### Dueño de experiencia

- AC-5: `punto-de-encuentro` muestra texto, dirección, buscador, referencia del
  pin, mapa y «Cómo llegar», en ese orden.
- AC-6: se puede guardar y publicar sin dirección.
- AC-7: guardada calle y número, cambiar solo el número conserva la calle; vaciar
  los campos borra la dirección.
- AC-8: elegir una sugerencia mueve el pin del punto de encuentro, completa la
  dirección y no modifica el texto del punto de encuentro.
- AC-9: con un plan básico se puede buscar, cargar dirección y pin y guardar.

### Admin

- AC-10: en un local de un destino que no es el del centro por defecto, «ubicar
  desde la dirección» con una calle que existe en varias ciudades cae en la ciudad
  del destino, tanto en alta como en edición.
- AC-11: cambiar el destino sin guardar y volver a geocodificar usa la ciudad
  nueva.
- AC-12: el admin de experiencias muestra el mapa; arrastrar el pin, guardar y
  recargar conserva las coordenadas. Vaciarlo deja la experiencia sin pin.
- AC-13: el admin de experiencias edita calle, número, piso y departamento y
  geocodifica con la ciudad del destino.
- AC-14: con el admin en `en` y en `pt`, las dos secciones de ubicación no
  muestran texto en español ni claves sin resolver.

### Público

- AC-15: experiencia solo con punto de encuentro: se ve igual que antes.
- AC-16: experiencia solo con dirección: título «Ubicación», línea de dirección y
  link al destino.
- AC-17: experiencia con ambas: punto de encuentro y debajo la dirección.
- AC-18: con plan básico, pin y dirección: se ve el texto y la dirección, sin mapa
  ni «Cómo llegar».
- AC-19: con plan que incluye indicaciones y pin: el mapa usa el pin, no la
  dirección.
- AC-20: los casos AC-16 y AC-17 se ven correctos en `es`, `en` y `pt`.

## 10. Risks

- R-1: un proveedor que trabaja desde su casa puede publicar su domicilio sin
  querer. La ayuda del editor tiene que decir que la dirección es pública.
- R-2: elegir una sugerencia mueve un pin que el dueño ya había ajustado. Es el
  comportamiento de alojamientos.
- R-3: Nominatim puede no tener la altura y caer en el medio de la calle. El pin
  queda arrastrable.
- R-4: el campo `COORDINATES` es compartido por alojamientos, destinos, POI y
  lugares de eventos. Las opciones nuevas son opt-in y necesitan tests de no
  regresión.

## 11. Open questions

No las resuelven las decisiones del dueño. Donde hay un default, es lo que se
implementa si nadie dice lo contrario.

- OQ-1: el editor de dueño muestra «Cómo llegar» habilitado a quien no tiene el
  plan. ¿Se corrige acá (por `sectionStates`) o va en un issue aparte? Default:
  issue aparte.
- OQ-2: `create-listing` del MCP escribe calle y número de una experiencia dentro
  de `meetingPoint`. ¿Pasa a escribir `location`? Default: no se toca.
- OQ-3: ¿la dirección de la experiencia aparece en el folleto, el export markdown,
  el contexto de IA, `get-listing-context` y el JSON-LD? Default: no en esta spec.
- OQ-4: en el admin, «completar dirección desde el mapa» escribe en los inputs
  previa confirmación (alojamientos y locales ya lo hacen). ¿Se ofrece también en
  experiencias? Default: sí, por paridad.
- OQ-5: las decisiones piden mapa en el admin de experiencias y no mencionan los
  campos de dirección. Esta spec los incluye (§7.4, AC-13). Confirmar.
- OQ-6: ¿el título «Ubicación» y el orden texto / dirección de la tabla del §8.2
  están bien?

## 12. Implementation notes: fases

Cada fase es un PR a `staging` con sus tests. Solo el último lleva la magic word.

| # | Slice | Contenido | Depende de |
|---|---|---|---|
| 1 | Datos y API | Migración, schemas, catálogo de secciones, merge jsonb, rutas, support edit. Tests de schema, servicio y ruta (incluido el PATCH parcial) | |
| 2 | Editores de dueño | `finder` en locales; dirección y `finder` en experiencias; initial data y diff; i18n web | 1 |
| 3 | Ficha pública | `buildExperienceLocation` con la tabla del §8.2, formateador compartido, i18n. Tests de los cuatro casos por plan | 1 |
| 4 | Admin geocoder e i18n | Ciudad desde `destinationId`; i18n de la sección de locales | |
| 5 | Admin experiencias | Mapeo de coordenadas, mapa, campos de dirección, i18n | 1, 4 |

Variables de entorno: ninguna. Migraciones: una, aditiva (fase 1).

Smoke: `status-needs-smoke-staging`. Las cuentas de prueba necesitan un local, y
una experiencia con plan básico y otra con un plan que incluya
`manage_experience_directions`.

## 13. Linear

HOS-806.
