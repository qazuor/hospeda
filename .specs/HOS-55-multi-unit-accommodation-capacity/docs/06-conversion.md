# 06. Conversión y unión de fichas existentes

La hace el equipo, caso por caso, con el OK del dueño. No hay conversión masiva ni automática.

## 1. Dos operaciones

| Operación | De | A |
|---|---|---|
| `CONVERT` | Una ficha común | La misma ficha, como complejo u hotel. Mismo id y misma URL |
| `MERGE` | Dos o más fichas comunes del mismo dueño | Una de ellas (la **destino**) como complejo u hotel. Las otras (**orígenes**) desaparecen y sus URLs redirigen |

La ficha destino siempre existe. No se crea una nueva: así conserva id, URL, reseñas y posición en buscadores. También se puede sumar una ficha común a un complejo que ya existe (AC-17.4): es un `MERGE` con reglas propias, en la sección 4.

Requisitos: mismo dueño, ninguna borrada, moderada ni archivada, ninguna en otra conversión abierta, orígenes `SINGLE`, hasta 50 fichas. Si falla alguno, 422 `CONVERSION_SOURCES_INVALID` con `details.reason`.

**Misma dirección.** Direcciones distintas son fichas comunes (D-1), así que la dirección verificada de cada origen tiene que ser la de la destino. Se compara calle, número y ciudad (`destinationId`) con la normalización de `buildLocationKey`, sin piso ni departamento: dos unidades del mismo edificio los tienen distintos.

- Si una está mal cargada, o no se puede comparar (`s/n`), el admin lo corrige como **paso explícito** de la preparación: escribe la dirección verificada de esa ficha y el motivo. Queda en el plan y el dueño la ve antes de aceptar. No se escribe en la ficha de origen, porque la regla de dirección repetida (HOS-1810) lo rechazaría.
- Si después de eso alguna no coincide, no se puede enviar ni aplicar: 422 `CONVERSION_ADDRESS_MISMATCH`.

**Misma moneda.** Una ficha múltiple tiene una sola. Si los precios vienen en monedas distintas, 422 `CONVERSION_CURRENCY_MISMATCH` al enviar o aplicar, hasta que el admin cargue en el plan un precio corregido en la moneda común. No se convierte solo. Un precio viejo sin moneda es ARS, como hoy.

## 2. Recorrido

```text
REQUESTED -> PREPARED -> SENT -> ACCEPTED -> APPLIED
     \___________\_________\________\-> CANCELLED
                            \-> DECLINED
```

| Estado | Quién llega | Qué se puede hacer |
|---|---|---|
| `REQUESTED` | El dueño, desde el rechazo por misma dirección o desde "Cambiar lo que elegí". El admin puede empezar directo en `PREPARED` | Preparar o cancelar |
| `PREPARED` | El admin guardó el plan de conversión | Editar, ver previa, enviar |
| `SENT` | El admin lo envió. El dueño recibe un email con enlace | Aceptar o rechazar |
| `ACCEPTED` | El dueño, con sesión, en la web | Aplicar |
| `APPLIED` | El admin | Nada. Es final |
| `DECLINED`, `CANCELLED` | Dueño o admin | Se puede empezar otra |

Editar el plan después de enviarlo lo vuelve a `PREPARED` y anula la aceptación.

**El OK del dueño** se registra solo en la web, con su sesión: fecha, usuario y `plan_hash` de lo que vio. Una sesión de soporte dentro de la cuenta no puede aceptar (`actAs: 'DENY'`).

## 3. Tablas

`accommodation_conversion`:

| Columna | Definición |
|---|---|
| `id` | `uuid PK` |
| `kind` | `varchar(8)`, CHECK `CONVERT, MERGE` |
| `status` | `varchar(12)`, CHECK con los estados de arriba |
| `owner_id` | `uuid NOT NULL`, FK `users` |
| `target_accommodation_id` | `uuid NOT NULL`, FK `accommodations` |
| `target_family` | `varchar(8)`, CHECK `COMPLEX, HOTEL` |
| `note` | `varchar(500) NULL`. Lo que escribió el dueño |
| `plan` | `jsonb NULL`. Validado con Zod |
| `plan_hash` | `varchar(64) NULL`. SHA-256 del plan y de la huella de las fichas |
| `accepted_at`, `accepted_by_id` | |
| `applied_at`, `applied_by_id` | |
| `snapshot` | `jsonb NULL`. Copia de lo anterior, se escribe al aplicar |
| `result` | `jsonb NULL`. Cuántas filas se movieron de cada cosa |
| auditoría | `created_at`, `updated_at`, `created_by_id`, `updated_by_id` |

Único parcial `(target_accommodation_id)` en estados abiertos.

`accommodation_conversion_source`: `conversion_id`, `accommodation_id`, `is_open boolean`. PK `(conversion_id, accommodation_id)`. Único parcial `(accommodation_id) WHERE is_open`: una ficha no está en dos conversiones a la vez. La destino también tiene fila, para que la regla la cubra.

**Huella de las fichas**: de cada ficha, los campos que el plan usa (id, dueño, estados de publicación y moderación, borrado, `family`, `unit_noun`, `type`, `slug`, nombre, textos, `price`, `extraInfo`, ciudad y dirección), más lo que el plan reparte: fotos y FAQ (id y `updated_at`), comodidades (ids), y grupos, unidades y áreas de una destino múltiple (id y `updated_at`). El `updated_at` de la ficha **no** entra: una reseña nueva, aun pendiente, lo cambia al recalcular el promedio, y subir una foto no lo cambia. Tampoco entran promedios ni contadores. Las reseñas, consultas y reservas nuevas **no** la cambian: se mueven igual, porque se leen al aplicar.

## 4. Plan de conversión

El admin arma, sobre una propuesta inicial:

- Categoría, clase y palabra para las unidades de la destino.
- Qué textos quedan. Por defecto, los de la destino.
- Grupos: uno por ficha, con su nombre, precio, capacidad, camas y baños. Puede juntar varias fichas en un grupo de iguales, y entonces elige de cuál toma los datos.
- Unidades: una por ficha, con nombre. Puede sumar más.
- Comodidades: cada una queda "de todos" o "de la unidad". Propuesta: las que están en todas las fichas son de todos.
- Fotos: cada una queda general o de un grupo. Propuesta: las de los orígenes van a su grupo; las de la destino quedan generales. **Cada foto se mueve, no se copia**: dos filas con el mismo archivo harían que borrar una rompa la otra. Para publicar, el grupo de la destino necesita al menos una; la previa lo pide.

- Portada: **una sola**, elegida entre las fotos generales y ya aprobada por moderación; si no, el plan se rechaza. Se vuelve a comprobar al aplicar. Propuesta: la de la destino, si está aprobada. También puede no haber ninguna. Las portadas de los orígenes pasan a ser fotos comunes y cuentan en el tope de su nuevo lugar.

Precio: `price.price` está en unidades enteras de la moneda, con decimales; pasa a `price_minor` multiplicando por 100 y redondeando a entero. Si la ficha no tiene precio, el grupo queda incompleto y esa unidad en borrador.

### Sumar a un complejo que ya existe

Si la destino ya es múltiple, sus valores de ficha son derivados y no describen una unidad. Entonces:

- **No se toca nada de lo suyo**: grupos, unidades, estados, fotos, portada, comodidades, áreas, calendarios y exportaciones conservan id y contenido. No se crea ninguna unidad para la destino.
- Se crea una unidad por **origen**: en un grupo nuevo con sus datos, o dentro de un grupo existente si es igual a las demás. En ese caso toma los datos del grupo, y sus fotos van a la galería general o se archivan.
- Solo se mueven las filas de los orígenes. Sus comodidades propias van a su grupo nuevo; ninguna pasa a ser "de todos".
- La categoría no cambia (`target_family` es la que ya tiene) y la moneda es la de la destino. Un nombre repetido se corrige en el plan. Valen los máximos de 50 grupos y 300 unidades.
- El tope se mira sobre toda la cuenta: lo ya publicado en cualquier ficha de la categoría no se guarda para hacer lugar. Las unidades nuevas usan los lugares libres y el resto queda guardado.

## 5. Vista previa

Función pura sobre datos leídos. No escribe. La ven el admin y, con otro texto, el dueño.

| Bloque | Contenido |
|---|---|
| Queda | Nombre, URL, textos, "Desde", unidades por grupo |
| Se mueve | Cantidad de reseñas, consultas, fotos, calendarios, favoritos |
| No se conserva | Lista de la sección 6, columna "No pasa" |
| Plan | Unidades que cubre su plan hoy, cuáles se guardarían y qué plan alcanza |
| Avisos | Direcciones y precios corregidos en la preparación, fotos que se archivan, reseñas repetidas, promociones que terminan |
| Impedimentos | Direcciones o monedas que no coinciden, complemento pago activo en un origen, dueños distintos, grupo sin datos para publicar |

Con impedimentos no se puede enviar. El complemento pago activo por ficha es impedimento porque moverlo o devolverlo es una decisión de dinero: la toma una persona (AC-18.13).

## 6. Qué pasa con cada cosa

En `CONVERT` casi todo queda donde está. La tabla vale para los orígenes de un `MERGE`; la última columna aclara la ficha destino cuando era común. Si ya era múltiple, todo lo suyo queda como está (sección 4).

| Dato | Orígenes | Destino |
|---|---|---|
| Precio, capacidad, camas, baños | Pasan a su grupo | Pasan a su grupo |
| Textos, SEO, videos, contacto, redes, políticas | No pasan. Quedan en la copia | Quedan |
| FAQ | Se suman si la pregunta no existe | Quedan |
| Fotos | Según el plan. Exceso del tope: archivadas | Según el plan |
| Comodidades | Según el plan | Según el plan |
| Ocupación | Pasa a su unidad | Pasa a su unidad |
| Calendario conectado | Pasa a su unidad, sin volver a conectar | Igual |
| Enlace de exportación | Pasa a su unidad. El token no cambia y `uid_scope` recibe el id de la ficha de origen, así lo pegado en Airbnb sigue igual | Igual, con su propio id |
| Reseñas y respuestas | Pasan. Repetida del mismo autor: queda la más reciente | Se recalcula el promedio |
| Consultas | Pasan. Si la persona ya tiene una con la destino, se unen los mensajes por fecha y se recalculan los contadores. La unidad de origen queda en `requested_units` | Quedan |
| Favoritos | Pasan sin repetir | Quedan |
| Alertas de precio | Pasan sin repetir, con la base en el "Desde" nuevo | Base en el "Desde" nuevo |
| QR impresos | Se reapuntan a la destino | Quedan |
| Notas de blog relacionadas | Se reapuntan | Quedan |
| Reputación externa | Pasa solo si la destino no tiene esa plataforma | Queda |
| Promociones | Terminan. Se avisa antes | Quedan |
| Excepción de dirección y pedidos | Se cierran | Queda |
| Estadísticas y vistas | No pasan (P-9) | Quedan. Por unidad empiezan de cero |
| Enlaces de vista previa, pedidos de corrección | Se cierran | Quedan |

Una prueba recorre todas las tablas con FK a `accommodations` y las polimórficas con `entity_id`, y falla si alguna no figura en el mapa de la conversión con "mueve", "termina" o "queda". Así una tabla futura no se olvida.

Dos conversaciones o reseñas del mismo autor chocan con índices únicos parciales: la unión va **antes** de reapuntar.

## 7. URLs viejas

No hace falta una tabla nueva. `entity_slug_history` guarda un slug viejo y **a qué entidad** lleva, y el resolvedor responde el slug actual de esa entidad. Entonces, por cada origen:

1. Las filas de historial que apuntan al origen pasan a apuntar a la destino.
2. El slug actual del origen cambia a uno interno (`accommodations.slug` es único).
3. El slug que tenía se registra como retirado de la destino con `recordRetiredSlug`.
4. El origen se borra en forma lógica.

La página ya consulta ese historial cuando no encuentra un slug y responde 301, en los tres idiomas. Una cadena A, B, C queda en un solo salto. El borrado usa la puerta de borrado existente (`check:listing-delete-doors`), sin correr los pasos que desconectan calendarios: ya se movieron.

## 8. Aplicar

`POST /api/v1/admin/accommodations/conversions/:conversionId/apply`, permiso `ACCOMMODATION_CONVERT`.

Una transacción con el lock de publicación del dueño, el de la portada de cada ficha y las filas de las fichas, tomados por orden de id:

1. Relee estado y huella. No aceptada: 409 `CONVERSION_NOT_ACCEPTED`. Cambió: 409 `CONVERSION_STALE` y vuelve a `PREPARED`. Ya aplicada: 409 `CONVERSION_ALREADY_APPLIED`. Vuelve a comprobar los impedimentos, con la dirección y la moneda.
2. Si alguna ficha está publicada, el tope de la categoría debe ser al menos 1. Si no, 409 `CONVERSION_PLAN_REQUIRED`.
3. Escribe `snapshot`.
4. Si la destino era común, cambia su categoría y crea su grupo y su unidad. Crea los grupos y unidades de los orígenes.
5. Mueve lo de la sección 6. Primero la categoría y las unidades, después ocupación y calendarios: el trigger `enforce_unit_scope` lo exige. En las fotos, primero quita `is_featured` de toda portada que no sea la elegida, después reasigna o archiva, y al final marca la elegida si cambió: la base no acepta dos portadas, ni una archivada, ni una en un grupo.
6. Aplica el slug y borra los orígenes.
7. Publica las unidades de las fichas que estaban publicadas, hasta el tope, con el orden de `docs/02`, sección 8. El resto queda guardado. En una destino que ya era múltiple, solo entran las nuevas, en los lugares libres de la cuenta. Las que venían de un borrador quedan en borrador.
8. Recalcula derivados y promedio de reseñas. `first_published_at` de cada unidad nueva es la de su ficha.
9. Marca `APPLIED`.

Después del commit: purga de caché de todas las fichas y listados, email al dueño y registro de auditoría. Si algo de esto falla, se reintenta y no deshace la conversión.

Las llamadas externas (Google, almacenamiento de fotos) no ocurren dentro de la transacción, y ninguna es necesaria.

### Plan del dueño

- Hasta aplicar, la ficha y el plan siguen iguales.
- Aceptar no cambia el plan. Si no cubre unidades, después de aceptar se le muestra qué planes alcanzan y sigue el cambio de plan normal.
- De cualquier plan común a Complejos u Hoteles es inmediato (D-45). La conversión queda en `ACCEPTED` hasta que el dueño autoriza el checkout; después el equipo aplica enseguida. Si lo abandona, sigue en `ACCEPTED` y nada cambia.
- Una prueba en curso cubre unidades: se puede aplicar.
- Una ficha en borrador se convierte sin plan.

## 9. Deshacer

Antes de aplicar, cancelar no deja rastros en las fichas.

Después, **no hay botón** (P-8). Entre aplicar y arrepentirse pueden entrar consultas, reservas y cobros, y no existe una regla automática correcta para repartirlos. Queda:

- `snapshot` con las fichas, sus relaciones y qué id se movió a dónde.
- Los orígenes borrados en forma lógica, sin purga por la conversión.
- Un procedimiento escrito para el equipo, que se prueba una vez en staging antes del lanzamiento (`docs/07`).

`snapshot` lleva ids y textos de la ficha. No copia mensajes, credenciales ni datos de huéspedes: esos se mueven, no se duplican.

## 10. Rutas de admin

| Método y ruta | Uso |
|---|---|
| `GET /api/v1/admin/accommodations/conversions` | Lista con `page`, `pageSize`, `status` |
| `POST /api/v1/admin/accommodations/conversions` | Empezar. `{ kind, targetId, sourceIds, targetFamily }` |
| `GET .../conversions/:conversionId` | Detalle y propuesta |
| `PUT .../conversions/:conversionId/plan` | Guardar el plan |
| `GET .../conversions/:conversionId/preview` | Vista previa |
| `POST .../conversions/:conversionId/send`, `/cancel`, `/apply` | |

Se registran antes que `/accommodations/:id`. Las del dueño están en `docs/02`, sección 2. Repetir un pedido abierto devuelve el que existe con 200 (AC-17.3).
