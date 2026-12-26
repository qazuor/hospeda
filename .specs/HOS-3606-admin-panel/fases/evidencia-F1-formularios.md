# Evidencia F1.1a: formularios que fallan o pierden datos (HOS-3872)

Panel, API y base locales del worktree `hospeda-adm-b`, el 26/12/2026. Cubre AC-F1-12.1.

## Cómo se probó

- Panel en `localhost:3100` y API en `localhost:3101`, levantados con `hops servers-up`.
- La contraseña del super admin del seed no está documentada. Se usó una cuenta de prueba con
  contraseña documentada (la de turista) y se le dio `SUPER_ADMIN` por SQL sólo en esta base.
  El rol se quitó al terminar.
- Los registros se crearon para la prueba y se borraron al final.
- «Pantalla» quiere decir que se usó el formulario en el navegador y se miró el pedido que salió.
  «Sólo API» quiere decir que se mandó el pedido a mano con la misma sesión.
- `{id}` reemplaza al identificador del registro de prueba.

## Casos

| # | Pantalla | Pasos | Método y ruta | Status | `error.code` | Veredicto | Qué pasa de verdad | Arreglo |
|---|---|---|---|---|---|---|---|---|
| 1 | Crear ubicación | Completar todo, con ciudad y coordenadas, y guardar | `POST /api/v1/admin/event-locations` | 400 | `VALIDATION_ERROR` | confirmada | La API pide `coordinates.lat` y `long` como texto y no conoce `city`. Sin coordenadas falla igual, porque van vacías. Sin esas claves responde 201. | F1.3 |
| 2 | Editar ubicación | Cambiar sólo la ciudad y guardar | `PATCH /api/v1/admin/event-locations/{id}` | 400 | `VALIDATION_ERROR` | confirmada | `UNRECOGNIZED_KEYS` por `city`. El campo Ciudad abre vacío. | F1.3 |
| 3 | Editar ubicación | Cambiar la latitud y guardar | no sale pedido | sin pedido | no aplica | confirmada | El panel frena con «La latitud es obligatoria» aunque esté cargada. | F1.3 |
| 4 | Editar alojamiento, contacto | Cargar los siete campos y guardar | `PATCH /api/v1/admin/accommodations/{id}` | 200 | no hay | confirmada | Avisa «Guardado exitoso», pero `contact_info` y `social_networks` quedan vacíos en la base. Con la forma que espera la API sí guarda. | F1.5 |
| 5 | Editar alojamiento, contacto | Borrar un dato guardado | `PATCH /api/v1/admin/accommodations/{id}` | 200 | no hay | distinta | Desde el formulario no se puede probar: no muestra lo guardado. Sólo API: `website: null` borra bien. | F1.2, F1.5 |
| 6 | Editar local, contacto | Cambiar teléfono y correo y guardar | `PUT /api/v1/admin/venues/{id}` | 200 | no hay | confirmada | Avisa éxito y la base conserva los valores viejos. Los dos campos abren vacíos aunque haya dato. El sitio web sí se guarda. | F1.10 |
| 7 | Editar experiencia, contacto | Cambiar teléfono y correo y guardar | `PUT /api/v1/admin/experiences/{id}` | 200 | no hay | confirmada | Igual que el local. | F1.10 |
| 8 | Editar local | Vaciar sitio web y Facebook y guardar | no sale pedido | sin pedido | no aplica | confirmada | El panel frena con «no es válido». También pasa con las redes, no sólo con el contacto. Sólo API: `null` borra bien. | F1.2 |
| 9 | Editar experiencia | Vaciar Facebook y guardar | no sale pedido | sin pedido | no aplica | confirmada | Igual que el local. | F1.2 |
| 10 | Editar evento, contacto | Cargar contacto y guardar | `PATCH /api/v1/admin/events/{id}` | 400 | `VALIDATION_ERROR` | confirmada | Manda `contact` y la API espera `contactInfo` (`UNRECOGNIZED_KEYS`). | F1.7 |
| 11 | Editar evento, contacto | Mandar `contactInfo` (sólo API) | `PATCH /api/v1/admin/events/{id}` | 200 | no hay | confirmada | Responde bien pero la columna `contact` queda vacía y el detalle no trae el contacto. | F1.6 |
| 12 | Editar evento, destino | Elegir destino y guardar | `PATCH /api/v1/admin/events/{id}` | 400 | `VALIDATION_ERROR` | distinta | No es que el destino se pierda: `destinationId` es una clave desconocida y frena todo el guardado. | F1.8 |
| 13 | Editar usuario, contacto | Cargar sitio web y guardar | `PATCH /api/v1/admin/users/{id}` | 200 | no hay | confirmada | Avisa éxito y el perfil queda vacío. Manda `website` suelto; con `profile.website` se guarda. El formulario no tiene teléfono. | F1.9 |
| 14 | Editar local, comodidades | Abrir un local con cinco comodidades | `GET /api/v1/admin/venues/{id}` | 200 | no hay | confirmada | El detalle no trae `amenityIds` ni `featureIds`, y el formulario no muestra ninguna. | F1.11 |
| 15 | Editar local, comodidades | Elegir una y guardar | `PUT /api/v1/admin/venues/{id}` | 200 | no hay | confirmada | Manda `amenities` y avisa éxito. En la base siguen las cinco de antes. | F1.12 |
| 16 | Crear alojamiento | Completar todo lo que se ve y guardar | `POST /api/v1/admin/accommodations` | 400 | `VALIDATION_ERROR` | confirmada | Falta `description`, que el formulario no tiene. El resumen dice «description: Tipo de dato inválido». | F1.13 |
| 17 | Editar organizador | Vaciar la descripción y guardar | no sale pedido | sin pedido | no aplica | distinta | No llega a la API: el panel frena con «al menos 10 caracteres». | F1.17 |
| 18 | Editar organizador | Mandar la descripción vacía (sólo API) | `PATCH /api/v1/admin/event-organizers/{id}` | 400 con `""`, 200 con `null` | `VALIDATION_ERROR` con `""` | confirmada | Con `null` responde 200 pero la descripción vieja queda guardada. Hay que tocar el formulario y el servicio. | F1.17 |
| 19 | Editar post, patrocinio | Abrir el selector de patrocinio | `GET /api/v1/admin/post-sponsorships?pageSize=20` | 404 | `NOT_FOUND` | confirmada | La ruta no existe. El selector dice «No se encontraron resultados», así que no se puede elegir ninguno. | F1.19a |
| 20 | Editar post, patrocinio | Mandar el id de un patrocinio de `/sponsorships` (sólo API) | `PATCH /api/v1/admin/posts/{id}` | 400 | `VALIDATION_ERROR` | distinta | El post apunta a `post_sponsorships`, otra tabla. Un patrocinio de la pantalla Patrocinios no sirve. No se probó con una fila de `post_sponsorships`. | F1.19a, F1.19b |
| 21 | Editar evento, texto con formato | Dejar una descripción corta y tocar guardar dos veces | no sale pedido | sin pedido | no aplica | no se reproduce | En la edición el error queda a la vista las dos veces, en el campo y en el resumen. | F1.16 |
| 22 | Crear evento, texto con formato | Dejar una descripción corta y tocar guardar | `POST /api/v1/admin/events` | 400 | `VALIDATION_ERROR` | confirmada | La API devuelve tres errores, uno de `description`. Ese no se ve ni en el campo ni en el resumen. | F1.16 |
| 23 | Crear evento | Tocar guardar con obligatorios vacíos | `POST /api/v1/admin/events` | 400 | `VALIDATION_ERROR` | confirmada | El alta no valida nada antes de llamar a la API. | F1.24 |

## Dudas viejas

| # | Pantalla | Pasos | Método y ruta | Status | `error.code` | Veredicto | Qué pasa de verdad |
|---|---|---|---|---|---|---|---|
| 24 | Galería de alojamiento | Editar los textos de una foto | `PATCH /api/v1/admin/accommodations/{id}/media/{mediaId}` | 200 | no hay | no se reproduce | Guarda y cierra el diálogo. La foto se cargó por SQL. |
| 25 | Galería de alojamiento | Pasar la foto a portada | `PUT /api/v1/admin/accommodations/{id}/media/{mediaId}/featured` | 200 | no hay | no se reproduce | La foto pasa a portada en el momento. |
| 26 | Galería de alojamiento | Subir un archivo | no se probó | sin dato | sin dato | sin verificar | Subir manda el archivo a Cloudinary, que es un servicio externo real. |
| 27 | Configuración de IA (HOS-2800) | Prender una función con el mapa de proveedores vacío y las 13 funciones en `openai` | `PUT /api/v1/admin/ai/settings` | 200 | no hay | no se reproduce | HOS-2800 trata de esta pantalla, no de fotos. Con el mismo estado que describe el issue, guarda bien y el proveedor se ve como «no listado en credenciales». |
| 28 | Editar usuario (HOS-567) | Con el tour cerrado, cambiar el apellido y guardar | `PATCH /api/v1/admin/users/{id}` | 200 | no hay | no se reproduce | Guarda y la base cambia. Ver la nota de abajo. |

HOS-567 cuenta que un super admin recién promovido termina en `/dashboard` al abrir la edición de un
alojamiento. Con el tour ya cerrado la edición abre sin rebote. El rebote sí se vio cuando el panel no
pudo leer si el tour ya se había visto: sacó al usuario de la ficha y lo llevó a `/dashboard` con el
cartel de bienvenida. El código (`TourAutoTrigger.tsx`) hace lo mismo con quien nunca vio el tour, que
es el caso de un recién promovido. Es la causa probable, no una causa probada: falta correr el test que
quedó en `fixme`.

## Defectos nuevos

- Guardar un local o una experiencia manda `richDescription: ""` aunque nadie tocó ese campo: el
  formulario toma el paso de vacío a texto vacío como un cambio.
- El selector de dueño del alta de alojamiento ofrece todos los usuarios, empezando por el super
  admin. Es el caso de F1.23b.

## Sin verificar

- Con el rol `ADMIN` sólo se repitieron por API los casos 2, 12 y 19, con el mismo status y código.
  No se entró al panel con esa cuenta.
- No se borró el sitio web de un usuario desde el formulario, porque el formulario nunca lo guarda.
