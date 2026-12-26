# Evidencia F1.1b: pantallas y listas rotas (HOS-3873)

Panel, API y base locales del worktree `hospeda-adm-b`, el 26/12/2026. Cubre AC-F1-12.1.

## Cómo se probó

- Panel en `localhost:3100` y API en `localhost:3101`, levantados con `hops servers-up`.
- La cuenta es una de prueba del seed a la que se le dio `SUPER_ADMIN` por SQL sólo en esta base,
  porque la contraseña del super admin no está documentada. El rol se quitó al terminar.
- Los registros se crearon para la prueba y se borraron al final.
- «Sólo API» quiere decir que se mandó el pedido a mano. El resto se miró en el navegador.
- `{id}` reemplaza al identificador del registro de prueba.

## Casos

| # | Pantalla | Pasos | Método y ruta | Status | `error.code` | Veredicto | Qué pasa de verdad | Arreglo |
|---|---|---|---|---|---|---|---|---|
| 1 | Eventos | Ordenar por Fecha de inicio | `GET /api/v1/admin/events?sort=startDate:desc` | 400 | `VALIDATION_ERROR` | confirmada | La lista se cambia por «No pudimos cargar la lista», con el texto de la API en inglés y «Reintentar», que repite el mismo pedido. | F1.52 |
| 2 | Eventos | Ordenar por Precio (sólo API) | `GET /api/v1/admin/events?sort=ticketPrice:asc` | 400 | `VALIDATION_ERROR` | confirmada | La columna Precio ofrece orden y la API no lo conoce. | F1.52 |
| 3 | Ubicaciones | Ordenar por Ciudad | `GET /api/v1/admin/event-locations?sort=city:desc` | 400 | `VALIDATION_ERROR` | confirmada | Mismo cartel que en eventos. La columna Ciudad además se ve vacía en todas las filas. | F1.4 |
| 4 | Ubicaciones | Ordenar por departamento o país (sólo API) | `GET /api/v1/admin/event-locations?sort=department:asc` | 400 | `VALIDATION_ERROR` | confirmada | Igual que ciudad. Por `placeName` responde 200. | F1.4 |
| 5 | Tipos de cambio | Abrir Tasas Actuales | `GET /api/v1/admin/exchange-rates` | 404 | `NOT_FOUND` | confirmada | La ruta no existe. La tabla dice «No se encontraron registros» y hay cuatro cotizaciones en la base. | F1.60a, F1.60b, F1.61 |
| 6 | Tipos de cambio | Abrir Historial | `GET /api/v1/admin/exchange-rates/history` | 200 | no hay | confirmada | La API responde bien, pero la pantalla espera un arreglo y recibe `items` y `pagination`. Muestra «Los datos enviados no son válidos». | F1.61 |
| 7 | Conversaciones | Filtrar por estado Abierta | `GET /api/v1/admin/conversations?status=OPEN` | 400 | `VALIDATION_ERROR` | confirmada | La pantalla dice «No tenés mensajes de huéspedes todavía», sin error. Con `conversationStatus` responde 200. | F1.62, F1.56 |
| 8 | Conversaciones | Escribir un correo a medias en el filtro (sólo API) | `GET /api/v1/admin/conversations?guestEmail=f1` | 400 | `VALIDATION_ERROR` | confirmada | La API pide un correo completo. Con uno completo responde 200. | F1.62 |
| 9 | Mis etiquetas | Entrar con una etiqueta propia | `GET /api/v1/admin/tags/own` | 200 | no hay | confirmada | El contador dice «1 / 50» y la lista dice «Todavía no tenés tags personales». La API manda `tags` y la pantalla lee `items`. | F1.63 |
| 10 | Patrocinios | Aprobar un patrocinio pendiente | `PATCH /api/v1/admin/sponsorships/{id}` | 404 | `NOT_FOUND` | confirmada | Sigue en Pendiente y no aparece ningún aviso. La API sólo tiene `PUT`. | F1.64, F1.33 |
| 11 | Patrocinios, Paquetes | Desactivar un paquete | `PATCH /api/v1/admin/sponsorship-packages/{id}` | 404 | `NOT_FOUND` | confirmada | Sigue Activo y no aparece ningún aviso. | F1.64, F1.33 |
| 12 | Patrocinios, Niveles | Desactivar un nivel (sólo API) | `PATCH /api/v1/admin/sponsorship-levels/{id}` | 404 | `NOT_FOUND` | confirmada | Misma falla que en paquetes. | F1.64 |
| 13 | Patrocinios, Niveles y Paquetes | Mirar el precio | `GET /api/v1/admin/sponsorship-levels` | 200 | no hay | confirmada | La API manda centavos (500000) y se ve «$ 500.000,00» en lugar de «$ 5.000,00». En paquetes, 1500000 se ve «$ 1.500.000,00». | F1.65 |
| 14 | Diagnóstico | Abrir la pantalla | `GET /api/v1/health` y `GET /api/v1/health/db` | 404 | `NOT_FOUND` | confirmada | API y base figuran «unknown» en rojo aunque andan. `GET /api/v1/admin/system/health` responde 200 con los dos bien. | F1.66 |
| 15 | Diagnóstico | Pedir el estado con rol `ADMIN` (sólo API) | `GET /api/v1/admin/system/health` | 403 | `FORBIDDEN` | distinta | La ruta que sirve de reemplazo no es para `ADMIN`. F1.66 tiene que contarlo. | F1.66 |
| 16 | Promos para hosts | Abrir la lista | `GET /api/v1/admin/owner-promotions` | 200 | no hay | confirmada | Propietario y Alojamiento muestran identificadores. La respuesta no trae nombres. | F1.74 |
| 17 | Ubicaciones | Desde la lista, cambiar el nombre, guardar y volver | `PATCH /api/v1/admin/event-locations/{id}` | 200 | no hay | confirmada | La lista sigue con el nombre viejo después de 7 segundos. Al recargar aparece el nuevo. | F1.53 |
| 18 | Organizadores | Desde la lista, cambiar el nombre, guardar y volver | `PATCH /api/v1/admin/event-organizers/{id}` | 200 | no hay | confirmada | Igual que ubicaciones. | F1.53 |
| 19 | Moderación de tags | Borrar una etiqueta de usuario | `DELETE /api/v1/admin/tags/user/{id}` | no se anotó | no se anotó | confirmada | La fila se borra de la base y sigue a la vista 6 segundos después. | F1.53 |
| 20 | Aliados | Desde la lista, cambiar el nombre, guardar y volver | `PUT /api/v1/admin/partners/{id}` | 200 | no hay | no se reproduce | La lista muestra el nombre nuevo sin recargar. | F1.53 |

En aliados falta un caso: moderar la presencia no refresca la lista según el código, pero la lista no
tiene ninguna columna que lo muestre, así que no se vería. No se ejecutó.

## Defectos nuevos

- **Moderación de tags no abre.** `GET /api/v1/admin/tags/user` responde 200 pero trae también las
  etiquetas del sistema (60 filas, sólo 5 de usuarios). Esas filas no tienen dueño, el panel rechaza la
  respuesta y la pantalla muestra un cartel con decenas de errores técnicos. Sólo se puede usar
  buscando un texto que deje afuera las del sistema. La spec de F1 no lo nombra.
- **La tabla de patrocinios muestra identificadores** en Patrocinador, Objetivo y Nivel, igual que la
  de promos.
- **La lista de ubicaciones no muestra la ciudad** en ninguna fila.

## Sin verificar

- El filtro de conversaciones con conversaciones cargadas: la base no tiene ninguna.
- Con el rol `ADMIN` no se entró al panel. Por API, los casos 1, 5 y 10 dan el mismo status y código.
  `GET /api/v1/admin/tags/own` le responde 403 `FORBIDDEN`, así que Mis etiquetas no le sirve.
