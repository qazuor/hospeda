# Evidencia F1.1c: errores que no se ven (HOS-3883)

Panel, API y base locales del worktree `hospeda-adm-b`, el 26/12/2026. Cubre AC-F1-12.1.

## Cómo se probó

- Todo en el navegador, con una cuenta de prueba del seed a la que se le dio `SUPER_ADMIN` por SQL
  sólo en esta base. El rol se quitó al terminar y los registros de prueba se borraron.
- **API cortada**: se frenó el proceso de la API de este worktree con el panel abierto (casos 1 a 4).
- **Pedidos cortados**: con la API cortada, navegar lleva al login y no deja ver las pantallas. Para
  verlas se volvió a levantar la API y se hizo fallar, dentro de la pestaña, todo pedido a
  `/api/v1/admin/` con el mismo error de red, «Failed to fetch» (casos 5 a 22). La sesión seguía viva.
- En los dos modos no hay respuesta de la API, así que no hay status ni `error.code`.

## API cortada

| # | Pantalla | Pasos | Método y ruta | Status | `error.code` | Veredicto | Qué pasa de verdad | Arreglo |
|---|---|---|---|---|---|---|---|---|
| 1 | Ubicaciones | Borrar una fila y confirmar | `DELETE /api/v1/admin/event-locations/{id}` | sin respuesta | no hay | no se reproduce | Aparece un aviso de error que queda fijo, y la fila sigue. El detalle dice «Failed to fetch», en inglés. | F1.33 |
| 2 | Ubicaciones | Cambiar el estado de una fila | `PATCH /api/v1/admin/event-locations/{id}` | sin respuesta | no hay | no se reproduce | Aparece «Error al actualizar Ubicación» y el estado vuelve al anterior. | F1.33 |
| 3 | Ubicaciones | Ordenar la lista ya abierta | no sale pedido de la lista | sin respuesta | no hay | distinta | No se ve ningún error de lista: el panel manda a Iniciar sesión, aunque la sesión sigue siendo válida. | F1.47 no alcanza |
| 4 | Ficha de ubicación | Abrir la ficha | no sale pedido de la ficha | sin respuesta | no hay | distinta | Igual que el caso 3. | F1.37 no alcanza |

Los casos 3 y 4 salen de `fetchAuthSession`: si no puede leer la sesión, por cualquier motivo, la da por
cerrada. Pasa en cada navegación, también al ordenar o paginar. Al volver la API, la misma sesión
siguió funcionando sin ingresar de nuevo.

## Pedidos cortados: lista y ficha

| # | Pantalla | Método y ruta | Veredicto | Qué se ve | Arreglo |
|---|---|---|---|---|---|
| 5 | Lista de eventos | `GET /api/v1/admin/events` | no se reproduce | «No pudimos cargar la lista. No se pudo conectar al servidor.» y «Reintentar». Ya lo resolvió el trabajo mergeado de F1. | F1.46, F1.47 |
| 6 | Ficha de evento | `GET /api/v1/admin/events/{id}` | confirmada | «Error al cargar la página Event», «Failed to fetch» y «Go Back». Mezcla idiomas y no deja reintentar. | F1.37 |

## Pedidos cortados: pestañas y pantallas propias

Se abrió la ficha con todo andando, se cortaron los pedidos y se entró a cada pestaña.

| # | Pantalla | Veredicto | Qué se ve | Arreglo |
|---|---|---|---|---|
| 7 | Alojamiento, Amenidades | confirmada | «Este alojamiento no tiene amenidades asignadas» y el botón de agregar habilitado. | F1.54 |
| 8 | Alojamiento, Reseñas | confirmada | «Aún no hay reseñas para este alojamiento». | F1.54 |
| 9 | Alojamiento, Precios | confirmada | «No hay información de precios disponible». | F1.54 |
| 10 | Alojamiento, Galería | distinta | Avisa «No se pudo cargar la galería», sin botón para reintentar. | F1.54 |
| 11 | Alojamiento, Preguntas frecuentes | distinta | Avisa el error sin botón para reintentar, y «Agregar FAQ» queda habilitado. | F1.54 |
| 12 | Alojamiento, Ocupación | distinta | Avisa el error sin botón para reintentar. | F1.54 |
| 13 | Evento y local, Galería | distinta | Avisa el error sin botón para reintentar. | F1.55 |
| 14 | Post, Patrocinio | confirmada | «Esta publicación no tiene un patrocinador asignado aún». | F1.55 |
| 15 | Códigos QR | confirmada | «No se encontraron registros». | F1.56 |
| 16 | Conversaciones | confirmada | «No tenés mensajes de huéspedes todavía». | F1.56 |
| 17 | Análisis de negocio | confirmada | Todos los totales en 0, sin aviso. | F1.56 |
| 18 | Comentarios | distinta | Avisa el error sin botón para reintentar. | F1.56 |
| 19 | Aliado | confirmada | «No encontramos el partner», aunque existe. | F1.58 |
| 20 | Organizador, Contacto | confirmada | «Sin información de contacto disponible». | F1.58 |
| 21 | Promos y Patrocinios | distinta | Avisan el error, con «Failed to fetch» y sin botón para reintentar. | F1.59 |
| 22 | Suscripciones | no se reproduce | Avisa el error y ofrece «Reintentar». | F1.59 |

Permisos de un usuario (F1.58) muestra «Error al cargar el usuario. Failed to fetch», sin reintentar.

## Traducir y correo directo

| # | Pantalla | Pasos | Método y ruta | Status | `error.code` | Veredicto | Qué pasa de verdad | Arreglo |
|---|---|---|---|---|---|---|---|---|
| 23 | Editar evento, Traducciones | Tocar «Traducir ahora» sin credencial ni configuración de IA | `POST /api/v1/admin/ai/translate` | 200 | no hay | confirmada | Avisa «Traducción masiva completada. name translated successfully» y recarga. En la respuesta las traducciones vienen con `success: false`, y en la base no se guardó ninguna. No hubo llamada a un proveedor. | F1.76 |
| 24 | Nuevo correo directo | Cargar cinco direcciones de prueba y un mensaje, y escribir un asunto de 20 letras | `POST /api/v1/admin/direct-emails/preview` | 200 | no hay | no se reproduce | 20 renders del formulario para 20 letras, uno por letra. Ninguno en los 8 segundos siguientes. Salió un solo pedido de vista previa. No se envió nada. | F1.75 |

Los renders se contaron con el aviso de cada actualización que React da en modo desarrollo. F1.75 pide
hasta 3 por letra y ninguno después de la última, y eso ya se cumple.

## Una acción que sí falla en silencio

Con la API andando, aprobar un patrocinio o desactivar un paquete responde 404 y la pantalla no avisa
nada (casos 10 y 11 de `evidencia-F1-pantallas.md`). F1.33 sigue haciendo falta.

## Defectos nuevos

- **Si la API no responde, el panel manda al login.** Ver los casos 3 y 4. Tapa los errores de lista
  y de ficha, y si había un formulario con cambios lo puede dejar atrás. Esto último no se probó.
- **Si falla la lectura del tour, el panel saca al usuario de donde está.** Con todos los pedidos
  cortados, abrir una pestaña de un alojamiento llevó a `/dashboard` con el cartel de bienvenida,
  aunque ese tour ya estaba visto.

## Sin verificar

- Los selectores y diálogos de etiquetas (F1.57) y las preguntas frecuentes de un destino (F1.58).
- Que los errores lleguen a Sentry.
- Traducir con una credencial cargada, ni un fallo parcial: hubiera sido una llamada paga.
