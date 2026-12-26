# 05. Calendarios, búsqueda, combinaciones, IA y otras superficies

## 1. Ocupación

- Una fila por noche, unidad y origen, como hoy, con `unit_id`. Rango semiabierto: la noche de salida queda libre.
- **Bloqueo múltiple** (`POST /units/occupancy/batch`): todo o nada. Toma con `FOR UPDATE` las filas de las unidades, ordenadas por `id`; si alguna noche ya está ocupada por cualquier origen, 409 `UNIT_DATES_TAKEN`. Hasta 300 unidades, 366 noches y 20.000 filas por pedido; si se pasa, 400.
- `free` borra solo filas `MANUAL`. Una noche que además tiene un origen externo sigue ocupada.
- Una sincronización **sí** puede superponerse con un bloqueo a mano u otro proveedor: son filas distintas y la noche sigue ocupada mientras quede una.
- El dormi usa las mismas filas. "Completo" es bloqueado.

## 2. Calendarios externos

Una conexión es de **una** unidad. Nunca se adivina a cuál pertenece una reserva.

| Plataforma | Qué conecta | Qué hace el dueño con varias iguales |
|---|---|---|
| Airbnb | Una publicación | Una publicación y un calendario por unidad |
| Booking.com | Una habitación con cantidad 1 | Con cantidad mayor a 1 no hay iCal: bloquea a mano |
| Google | Un calendario | Uno por unidad |

### Cambios en el código

| Pieza | Cambio |
|---|---|
| `replaceFutureSyncOccupancy` | `unitId` en el borrado, el lock y el destino del conflicto. **El error más caro de la épica**: si falta en el borrado, sincronizar una unidad borra las reservas de otra (AC-7.2). Parámetro obligatorio `unitId: string \| null`, sin valor por defecto |
| Escritura a mano en el modelo de ocupación | Igual |
| `accommodationCalendarSync.model.ts` | Los métodos por ficha y proveedor pasan a recibir el id de la conexión o la unidad |
| Estado de OAuth (`calendar-oauth-state.ts`) | Lleva `unitId`. A la vuelta se verifica que la unidad exista, sea de esa ficha y del mismo dueño |
| `google-token.service.ts` | La renovación única se identifica por conexión, no por ficha |
| `calendar-export.service.ts`, `ical-feed.ts` | Token por unidad. El UID incluye la unidad; si la unidad nació de una ficha convertida, conserva la fórmula vieja para que los suscriptores no vean todo reemplazado |
| Crons | Recorren conexiones, con hasta 8 a la vez, un presupuesto de tiempo y las más atrasadas primero. Lo que no entra queda para la corrida siguiente |
| Revocar credenciales | `CalendarConnectionRevocationPort.revoke` recibe hoy ficha y proveedor: con dos unidades no sabe cuál cerrar. Pasa a recibir `connectionId`, y el adaptador lee la credencial **de esa fila**. Cambian juntos el puerto, `calendar-connection-revocation.adapter.ts`, `google-calendar-credential.repository.ts`, `accommodation.calendar-disconnect.ts`, `accommodation.calendar-cascade.ts`, `purge-ports.ts` y `remote-deletion-retry-ports.ts` |
| Emails de fallo | Nombran ficha y unidad y enlazan a su panel |

La fórmula vieja del UID se guarda en la propia fila de exportación: `uid_scope uuid NULL`, el id que entra en el hash. NULL significa el de la unidad, o el de la ficha si es común. La conversión le pone el id de la ficha de origen.

### Mismo calendario en dos unidades

1. Se normaliza la URL (esquema y dominio en minúscula, sin fragmento) y se calcula `feed_digest`.
2. Con un lock por dueño, se busca una conexión activa con el mismo valor en **cualquier** unidad o ficha del dueño. Si existe, 409.
3. Una URL de nuestra propia exportación responde 422 `CALENDAR_SELF_IMPORT`.
4. En Google el valor sale del id real del calendario (nunca el alias `primary`), al elegirlo. La cuenta no entra: un calendario compartido que se ve desde dos cuentas es el mismo calendario.

Las conexiones viejas de fichas comunes no se revisan hacia atrás.

### Desconectar

- `purgeFuture=true` borra las ocupaciones futuras de esa unidad y ese proveedor. Sin eso quedarían para siempre, porque el dueño no puede borrar a mano una sincronizada.
- Google: revocar en el proveedor anula todas las conexiones de esa cuenta. Se revoca solo si no queda otra activa con el mismo `provider_account_digest` para ese dueño. La regla vale igual al desconectar, borrar, purgar y reintentar; cuando se cierran varias conexiones de la misma cuenta juntas, revoca la última. La cuenta se identifica por el id del calendario principal, que ya se lee con los permisos actuales. Una conexión vieja sin ese dato no se revoca en Google: se borran sus credenciales locales.
- iCal (Airbnb, Booking): el proveedor no permite revocar. Se borra nuestra copia de la URL, y solo el dueño puede cambiarla allá.
- Una unidad guardada, oculta o en arreglo sigue sincronizando.
- Perder el permiso de sincronización sigue la regla actual.

**A comprobar a mano antes de construir**: exportaciones reales de una cuenta de Airbnb y una de Booking, y el texto vigente de la ayuda de Booking.

## 3. Búsqueda

La ficha entra si es `SINGLE` y pasa las condiciones de hoy, o si es múltiple y sus unidades **juntas** alcanzan:

1. **Grupos que cumplen**: los que pasan, cada uno por su cuenta, precio por noche, comodidades, dormitorios y baños.
2. **Unidades que cuentan**: las operativas de esos grupos. Con fechas, solo las libres toda la estadía.
3. **Condición**: la suma de sus capacidades es mayor o igual a la cantidad de personas.

Que una unidad sola alcance es un caso particular de la suma, así que no hace falta otra condición. Sin cantidad de personas vale 1: tiene que haber al menos una unidad que cumpla.

```sql
-- Multi-unit branch, combined with the SINGLE branch by OR
accommodations.family <> 'SINGLE'
AND (
  SELECT COALESCE(SUM(g.capacity * free.units), 0)
  FROM accommodation_unit_group g
  CROSS JOIN LATERAL (
    SELECT COUNT(*) AS units
    FROM accommodation_unit u
    WHERE u.unit_group_id = g.id AND u.deleted_at IS NULL
      AND u.status = 'PUBLISHED' AND u.out_of_service = false
      -- only with dates: the same unit is free for the whole stay
      AND NOT EXISTS (
        SELECT 1 FROM accommodation_occupancy ao
        WHERE ao.accommodation_id = u.accommodation_id AND ao.unit_id = u.id
          AND ao.is_blocked AND ao.date >= :checkIn AND ao.date < :checkOut)
  ) free
  WHERE g.accommodation_id = accommodations.id
    AND g.deleted_at IS NULL
    -- each filter below is added only when requested, and judges one group
    AND g.price_minor BETWEEN :minPriceMinor AND :maxPriceMinor
    AND g.currency = :currency
    AND g.bedrooms  >= :minBedrooms
    AND g.bathrooms >= :minBathrooms
    -- one block per required amenity: shared by the place, or own of this group
    AND ( EXISTS (SELECT 1 FROM r_accommodation_amenity a
                  WHERE a.accommodation_id = g.accommodation_id AND a.amenity_id = :amenity)
       OR EXISTS (SELECT 1 FROM r_accommodation_unit_group_amenity ga
                  WHERE ga.unit_group_id = g.id AND ga.amenity_id = :amenity) )
) >= :guests
```

**Reglas**

- `:guests` es `minGuests`. Los topes `maxGuests`, `maxBedrooms` y `maxBathrooms` se exigen a cada grupo, como los demás filtros.
- **Precio**: por unidad y noche, no por el total de la combinación. En un dormi, por cama (P-7). La moneda pedida se exige al mismo grupo.
- **Dormi**: `capacity` es la cantidad de camas. Libre aporta todas; completo, ninguna.
- Unidad libre es la **misma** todo el rango, nunca un conteo por día: 12 noches repartidas entre dos cabañas obligarían a mudarse.
- Todo va en un único `buildUnitGroupMatchClause` (nuevo, junto a `accommodation-search-filter-clauses.ts`). Las condiciones que hoy leen `price` y `extraInfo` se aplican solo a `SINGLE`. Sumar el OR filtro por filtro daría el falso positivo de AC-11.1.
- `buildAnyAmenityClause` y los grupos de "alguna de" siguen la misma unión. Las `features` son del establecimiento y no cambian.
- `includeNoPrice` no aplica: una ficha múltiple publicada siempre tiene precio.
- En las subconsultas las columnas se escriben con su nombre crudo, por el realiasado de Drizzle que ya documenta ese archivo.
- Filtro `family`: `SINGLE`, `MULTI` (complejos y hoteles) o ausente. Vale para listado, mapa, similares, por destino e IA. El orden por precio usa la columna `price`.
- La misma suma se devuelve como `matchedPlaces` solo para las fichas de la página, en la consulta que ya arma los resúmenes de grupos.

**Índices**: es una suma por ficha candidata, y siempre entra por la ficha.

| Paso | Índice |
|---|---|
| Elegir fichas candidatas | Los actuales de `accommodations` y el parcial de `family` |
| Grupos de la ficha | `accommodation_unit_group (accommodation_id, sort_order)`, parcial |
| Unidades operativas del grupo | `accommodation_unit (unit_group_id)`, parcial |
| Noches ocupadas de la unidad | El único nuevo `accommodation_occupancy (accommodation_id, unit_id, date, source)` |
| Comodidades | Las PK de `r_accommodation_amenity` y `r_accommodation_unit_group_amenity` |

Precio y capacidad se filtran sobre los pocos grupos de cada ficha: un índice propio no ayudaría. La hoja de búsqueda adjunta el `EXPLAIN (ANALYZE, BUFFERS)` con el volumen de AC-11.11.

**Acuerdo con la ficha**: con los mismos datos y de 1 a 100 personas, la suma alcanza si y solo si `combineUnitGroups` devuelve al menos una opción, porque el turista puede usar todas las unidades que cumplen. Por eso los dos parten de los mismos grupos y las mismas unidades libres. AC-11.14 lo prueba con casos al azar.

## 4. Combinaciones

Función pura `combineUnitGroups` en `packages/utils/src/combine-unit-groups.ts` (nuevo). La usan la web y el chat, así responden igual.

```ts
combineUnitGroups({
  groups: { id: string; capacity: number; priceMinor: number; currency: string; available: number; saleMode: 'UNIT' | 'BED' }[],
  currency: string,    // the listing's only currency; prices are never converted
  guests: number,      // 1..100
  maxResults: 3
}): {
  maxGuests: number;
  options: { items: { groupId: string; count: number }[]; totalMinor: number; places: number }[];
}
```

**Un dormi es un grupo de camas**: se convierte en piezas de capacidad 1, `available * capacity` piezas, al precio de la cama. Con eso el mismo cálculo sirve para hoteles, complejos y hostels.

Un grupo con otra moneda que `currency` es un error de quien llama: la función lo rechaza en vez de sumar importes distintos.

Condiciones: los lugares alcanzan; no se usan más unidades de las que hay; no sobra ninguna (quitar cualquiera deja a alguien afuera).

Orden: menor total, después menos lugares vacíos, después menos piezas, después el orden de los grupos.

Cálculo exacto, sin probar todas las combinaciones:

1. Ordenar los grupos por capacidad, de mayor a menor.
2. `best[t]`: las 3 mejores formas de juntar exactamente `t` lugares, con `t < guests`, usando los grupos ya vistos.
3. Para cada grupo de capacidad `c`, que será el de unidades más chicas de la opción: sumar `n >= 1` unidades a cada `best[t]`. Si `guests <= t + n*c < guests + c`, es una opción completa y no le sobra nada. Si `t + n*c < guests`, actualiza `best` para los grupos siguientes.
4. Ordenar las completas y devolver 3.

Costo: grupos × personas × unidades × 3. Con los máximos (50 grupos, 100 personas) está muy por debajo de los 50 ms de AC-9.10. Una prueba lo compara contra la fuerza bruta en casos chicos al azar.

Antes de llamarla se descartan los grupos que no pasan los filtros de la sección 3. Sin fechas, `available` son todas las operativas. Con fechas, solo las libres en todo el rango: la ficha las recibe de la búsqueda (`docs/04`, sección 5) y el chat, de la conversación.

`guests` llega a 100. Una búsqueda para más personas usa la misma suma y puede encontrar la ficha, pero ahí no se arman combinaciones: la ficha y el chat dicen el máximo de lugares y ofrecen consultar (AC-9.14).

## 5. Chat de IA

- `accommodation-ai-context.ts` agrega un bloque de unidades: por grupo, nombre, cuántas hay, personas, camas, baño, precio y comodidades propias; después, áreas comunes. Sale la línea de capacidad y precio únicos.
- Sin nombres de unidades individuales, notas, nombres de huéspedes ni títulos de eventos importados.
- Tamaño: hasta 50 grupos resumidos. Si se pasa del límite del contexto, se recortan las descripciones, después las comodidades, nunca precio ni capacidad.
- **Disponibilidad**: si la conversación trae fechas, se agrega por grupo "libres en esas fechas: 3 de 6". Sin fechas, el chat las pide. Nunca lista el calendario.
- **Grupos grandes**: el contexto trae las opciones de `combineUnitGroups` ya calculadas. El modelo no suma.
- `packages/ai-core/src/engine/listing-chat-rules.ts`: las reglas de capacidad cambian para una ficha múltiple: "no digas que no entran si combinando entran", "aclará siempre que la disponibilidad la confirma el dueño". La cifra única de precio se prohíbe.
- Cupo: el del plan, por cuenta. No cambia.
- Búsqueda por IA: mismos parámetros y misma consulta de la sección 3. Se agrega `family` a la intención ("un complejo con pileta").

## 6. Estadísticas por unidad

| Dato | De dónde sale |
|---|---|
| La abrieron | Interacción nueva `UNIT_GROUP_VIEW` con `unit_group_id`: abrir las fotos o "Consultar" de una tarjeta. Una por visitante, grupo y día |
| WhatsApp | `WHATSAPP_CLICK` con `unit_group_id` si salió de una tarjeta o de una consulta con unidad |
| Consultas | `conversations.requested_units`. Una combinación suma una en cada grupo y una en el total |
| Ocupación | Noches ocupadas sobre noches posibles, últimos 30 días. Posibles: por unidad, desde su `first_published_at`. Las unidades de grupos iguales se suman |

`capture.ts` valida que el grupo sea de esa ficha y descarta el dato si no lo es, sin perder la interacción. **Abrir las fotos no es un contacto.** Las consultas de `entity-interaction.model.ts` que arman totales y el gráfico diario excluyen hoy solo `EVENT_IMPRESSION`, así que `UNIT_GROUP_VIEW` entraría como contacto. Pasan a usar una lista de clases de contacto en lugar de una exclusión.

Sumar un valor al enum de interacciones rompe varios inventarios congelados: se actualizan en la misma hoja. Los resúmenes mensuales incluyen el grupo en su clave (`docs/01`, sección 5).

## 7. Alertas de precio

El problema: publicar u ocultar unidades mueve el "Desde" sin que nadie haya bajado un precio.

`recomputeUnitDerivedFields` recibe `cause`:

| `cause` | Alertas activas de la ficha |
|---|---|
| `PRICE_EDIT` | Nada. El evaluador compara como hoy y avisa si corresponde |
| `COMPOSITION` (publicar, ocultar, guardar, arreglo, alta, baja, conversión) | `base_price_snapshot` pasa al "Desde" nuevo, en la misma transacción. No avisa |

Un pedido que cambia precio y composición a la vez cuenta como `COMPOSITION`. El email (`PriceDropItem.tsx`) dice "Desde". Sin precio derivado, la alerta queda y no se evalúa.

La comparación de mercado promedia solo fichas de la misma categoría. Para una ficha múltiple, si no hay suficientes, muestra el estado actual de "faltan datos".

## 8. MCP, WhatsApp, app móvil e importación

En el MVP leen bien, no crean ni editan unidades y mandan a la web.

| Superficie | Cambio |
|---|---|
| MCP `get-listing.ts`, `get-listing-readiness.ts` | Categoría, grupos, uso del tope y lo que falta por unidad |
| MCP `create-listing-input.ts`, `create-listing-steps.ts`, `get-listing-creation-guide.ts` | Preguntan primero qué se publica. Complejo, hotel o hostel: explican y dan el enlace al alta |
| MCP `update-listing-basic.ts` | No escribe derivados. Sin cambios de forma |
| MCP `get-listing-amenities.ts`, `update-listing-amenities.ts` | Trabajan sobre las del establecimiento y lo dicen |
| MCP `set-listing-publication.ts` | Publica una ficha múltiple solo si entran todas las listas. Si no, manda a elegir a la web |
| MCP `get-inquiry.ts`, `list-inquiries.ts` | Muestran qué unidades se pidieron |
| WhatsApp `write-preview-builders.ts` y menús | En una ficha múltiple ocultan capacidad, dormitorios y precio, y enlazan a la web |
| `resolve-restriction.ts` y `listing-refusal-actions.ts` | Explican los códigos nuevos |
| App móvil | Lee la ficha. Hoy guarda contacto, redes y textos, no derivados: sigue igual. Una versión vieja ignora los campos que no conoce; se comprueba con sus esquemas |
| Importar desde un enlace | En una ficha múltiple aplica solo textos y fotos generales |

La regla de derivados vive en el servicio, no en cada superficie (`docs/02`, sección 6).
