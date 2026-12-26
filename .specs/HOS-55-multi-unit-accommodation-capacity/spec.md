---
title: Complejos y hoteles con unidades
linear: HOS-55
statusSource: linear
created: 2026-07-02
type: feature
areas:
  - db
  - api
  - web
  - admin
  - billing
  - ai
---

# Complejos y hoteles con unidades

El estado de este trabajo vive en Linear (HOS-55), no en este archivo.

## 1. Problema

Hoy una ficha de alojamiento describe una sola cosa que se alquila entera: una capacidad, un precio, un calendario. Un complejo de 12 cabañas o un hotel de 20 habitaciones no entra en ese molde:

- "Capacidad 48" no le sirve a quien busca una cabaña para 4.
- Con un solo calendario, una reserva de una cabaña bloquea el complejo entero.
- La salida que queda es cargar una ficha por cabaña, y eso lo impide la regla de una ficha por dirección (HOS-1810).

## 2. Objetivos

1. Una ficha por establecimiento, con sus unidades adentro. Cada unidad real tiene nombre y calendario.
2. Que el turista encuentre el complejo cuando sus unidades, solas o **juntas**, alcanzan para lo que pide, y que vea cómo combinarlas.
3. Seis planes nuevos (tres de complejos, tres de hoteles) cuyo tope son las unidades publicadas.
4. Que ninguna ficha común cambie de comportamiento.

## 3. Glosario

| Término | Código | Qué es |
|---|---|---|
| Categoría | `family` | `SINGLE`, `COMPLEX` o `HOTEL`. Está en la ficha y en el plan |
| Ficha común | `SINGLE` | La ficha de siempre. Se alquila entera |
| Ficha con unidades | `COMPLEX`, `HOTEL` | "Ficha múltiple" en estos documentos |
| Grupo | `accommodation_unit_group` | Unidades iguales cargadas una vez: precio, capacidad, camas, fotos, comodidades |
| Unidad | `accommodation_unit` | Una cabaña o habitación real. Tiene nombre propio y calendario. Es lo que cuenta para el tope |
| Dormi | grupo con `sale_mode = BED` | Una habitación que se vende por cama. Cuenta como una unidad |
| Nombre de las unidades | `unit_noun` | La palabra que elige el dueño: cabañas, departamentos, habitaciones |
| Área común | `accommodation_common_area` | Pileta, quincho, cocina compartida. No es una unidad |
| Guardada | unidad `STORED` | Oculta por el plan. Conserva fotos y calendario |
| En arreglo | `out_of_service` | El dueño la saca de la vista por un tiempo, sin despublicarla |
| Unidad operativa | (derivado) | `PUBLISHED` y no `out_of_service`. Es la única que ve el turista |
| Valores derivados | `price`, `extraInfo` | Precio, capacidad, dormitorios y baños de la ficha múltiple, calculados desde sus grupos |

En la interfaz **nunca** se usa la palabra "tipo" para las unidades.

## 4. Decisiones

Estado: **OWNER** la decidió el dueño. **PROPUESTO** es un valor por defecto reversible. No queda ninguna decisión en espera del dueño.

| # | Decisión | Estado |
|---|---|---|
| D-1 | Una ficha por establecimiento. Más de una unidad en la misma dirección es complejo u hotel. Direcciones distintas son fichas comunes | OWNER |
| D-2 | Tres categorías dentro de la vertical ACCOMMODATION. Sin vertical, sección ni rol nuevos | OWNER |
| D-3 | Las unidades iguales se cargan una vez con cantidad. Cada una tiene nombre y calendario, y cada una cuenta para el tope. Un dormi es una unidad | OWNER |
| D-4 | La ficha múltiple no pide capacidad, dormitorios ni baños: se cargan por unidad y se derivan | OWNER |
| D-5 | Precio por grupo | OWNER |
| D-6 | La ficha muestra "Desde" con la unidad operativa más barata | PROPUESTO |
| D-7 | Áreas comunes en la ficha, una sola vez | OWNER |
| D-8 | Cada área común lleva clase, nombre, descripción, fotos, horario opcional e "incluida o con costo". El baño y la cocina compartidos van acá y la unidad dice "baño compartido" | PROPUESTO |
| D-9 | El alta empieza con "¿Qué querés publicar?". Se puede cambiar mientras es borrador | OWNER |
| D-10 | "Mientras es borrador" quiere decir que nunca se publicó. Después, el cambio lo hace el equipo con una conversión | PROPUESTO |
| D-11 | HOTEL, HOSTEL, APART_HOTEL, MOTEL y RESORT (D-46) salen de las opciones de la ficha común para altas nuevas. Las existentes siguen igual hasta convertirse | OWNER |
| D-12 | Ficha pública sin selector de fechas. La cantidad de personas combina unidades: hasta 3 sugerencias, primero la más barata y después la que deja menos lugares vacíos | OWNER |
| D-13 | Comodidades propias en la tarjeta de la unidad, compartidas una sola vez abajo. El turista filtra por las propias | OWNER |
| D-14 | La búsqueda muestra que es complejo u hotel y permite ver todo, sin complejos o solo complejos | OWNER |
| D-15 | Las unidades se editan en una página aparte | OWNER |
| D-16 | Calendario del dueño: siempre el mes completo, una barra por ocupación, última fila "+N más" que abre un diálogo. El día se pinta entero solo si están ocupadas todas | OWNER |
| D-17 | Para publicar un grupo hace falta al menos una foto. Las iguales comparten fotos | OWNER |
| D-18 | Un dormi se marca completo o con lugar. Sin cantidad de camas libres en el MVP | OWNER |
| D-19 | El bloqueo por misma dirección (HOS-1810) queda. El rechazo ofrece "Convertir en complejo" o la excepción que ya existe | OWNER |
| D-20 | Un chat de IA por ficha, que conoce cada unidad, su precio y su ocupación | OWNER |
| D-21 | El chat dice lo que marca el calendario y aclara que confirma el dueño | PROPUESTO |
| D-22 | Publicar la ficha exige al menos una unidad lista: nombre, capacidad, precio y foto | PROPUESTO |
| D-23 | Grupo de personas demasiado grande: se dice el máximo y se ofrece consultar | PROPUESTO |
| D-24 | La consulta por una combinación llega con unidades y personas cargadas | PROPUESTO |
| D-25 | Las reseñas son del establecimiento | PROPUESTO |
| D-26 | Borrar una unidad con ocupación futura pide confirmación, lista las fechas y desconecta su calendario externo | PROPUESTO |
| D-27 | Precios mensuales en ARS: Complejo 23.000 / 44.000 / 85.000; Hotel 28.000 / 50.000 / 95.000. Anual: 10 meses | OWNER |
| D-28 | Topes: Complejo 2 / 8 / sin límite de unidades. Hotel 8 / 15 / sin límite de habitaciones, más las unidades de complejo de su nivel. Ambos incluyen 1 / 3 / 10 fichas comunes | OWNER |
| D-29 | Una suscripción por cliente | OWNER |
| D-30 | Calendario a mano en Básico; Airbnb y Booking desde Pro. Estadísticas: total / total y por unidad / además avanzadas. Chat 50 / 250 / 1250. Fotos por unidad 5 / 10 / 15, aparte de las generales | OWNER |
| D-31 | Una prueba de 30 días por cuenta para la vertical, desde la publicación, sin tope de unidades. Cambiar de categoría no la reinicia. Si ya se usó, se paga desde el principio | OWNER |
| D-32 | Fotos por unidad en la prueba: 5 | PROPUESTO |
| D-33 | Al bajar de plan, el dueño elige qué unidades siguen publicadas. El resto queda guardado y vuelve si sube. Se aplica al terminar el período, salvo el caso de D-45. Sin elección quedan las más antiguas y se le avisa | OWNER |
| D-34 | Las guardadas vuelven de la más antigua a la más nueva | PROPUESTO |
| D-35 | Las fotos que exceden el tope por unidad se archivan, no se borran | PROPUESTO |
| D-36 | Llegar al tope no apaga nada: solo impide publicar otra unidad | OWNER |
| D-37 | Sin plan después de la prueba, la ficha se oculta y no se borra nada por ese hecho | OWNER |
| D-38 | La retención por inactividad que ya existe vale igual que en cualquier ficha. Una unidad guardada de una ficha viva nunca se purga | PROPUESTO |
| D-39 | Un complejo no consume el tope de fichas comunes | OWNER |
| D-40 | Sin tope propio de cantidad de complejos u hoteles | PROPUESTO |
| D-41 | Conversión de fichas existentes a cargo del admin, caso por caso y con el OK del dueño. Conserva textos, fotos, reseñas y consultas. Las URLs viejas redirigen. Quien paga un plan común lo conserva hasta aceptar | OWNER |
| D-42 | Una conexión por proveedor y una URL de exportación por unidad real. El mismo calendario externo no puede ir en dos unidades. Bloqueo a mano de varias unidades a la vez. Sin calendarios de grupo | PROPUESTO |
| D-43 | Precio, capacidad, dormitorios y baños derivados se guardan en las columnas que ya existen, para mostrar. No se usan para buscar fichas múltiples | PROPUESTO |
| D-44 | Nada llega a `staging` hasta que el MVP esté listo. Todo va a `epic/HOS-55-complejos-hoteles` | OWNER |
| D-45 | **H1.** Pasar de un plan común a uno de Complejos o de Hoteles es **siempre inmediato**, aunque baje algún tope. Va por el checkout de Mercado Pago, y lo pagado sin usar se convierte en días del plan nuevo. Cualquier otra baja espera al fin del período | OWNER, 2026-12-26 |
| D-46 | **H2.** Las fichas **nuevas** de APART_HOTEL, MOTEL y RESORT van en la categoría `HOTEL`, junto con HOTEL y HOSTEL. BED_AND_BREAKFAST y ROOM siguen en `SINGLE`. Las existentes no cambian. Con la función apagada, las cinco se siguen creando como ficha común | OWNER, 2026-12-26 |
| D-47 | Un complejo u hotel aparece en la búsqueda si sus unidades publicadas, **juntas**, alcanzan para el grupo. Con fechas, cuentan solo las libres toda la estadía | OWNER |
| D-48 | Precio por noche, comodidades, dormitorios y baños se exigen a cada grupo por separado. Solo los grupos que cumplen todo aportan lugares a la suma. El precio es por unidad, no por el total de la combinación | PROPUESTO |
| D-49 | La ficha que se abre desde la búsqueda usa los mismos datos y muestra las combinaciones que la hicieron aparecer | PROPUESTO |
| D-50 | Una ficha múltiple tiene una sola moneda. Una conversión con monedas mezcladas espera un precio corregido. Sin tipo de cambio | PROPUESTO |
| D-51 | Lo pagado y no usado se traslada **siempre** al cambiar de plan, también en un segundo cambio antes del primer cobro. Entra en el MVP (HOS-4489) | OWNER, 2026-12-26 |

El mockup aprobado es la referencia visual: https://claude.ai/artifact/CwPkH156Me8We1deQTLkTV. Muestra también B&B entre las opciones de hotel: no va ahí, sigue como ficha común (D-46).

### Preguntas para el dueño

Aparecieron al escribir la spec. Las respondidas dicen OWNER. El resto se construye con su valor por defecto, que es reversible: ninguna espera respuesta.

| # | Pregunta | Qué se construye | Estado |
|---|---|---|---|
| P-1 | H1: ¿la baja lateral espera al fin del período? | No: es inmediata. Ver D-45 | OWNER, 2026-12-26 |
| P-2 | H2: ¿a qué categoría van apart hotel, motel, resort, B&B y habitación? | Apart hotel, motel y resort: hotel. B&B y habitación: ficha común. Ver D-46 | OWNER, 2026-12-26 |
| P-4 | Una unidad en arreglo, ¿ocupa lugar en el plan? | Sí. Para liberar el lugar hay que ocultarla | PROPUESTO |
| P-5 | ¿Las fotos de áreas comunes tienen tope propio? | No: cuentan en las 15 / 30 / 50 generales | PROPUESTO |
| P-6 | ¿Cuándo avisa la alerta de precio de un complejo? | Solo si el dueño baja un precio y con eso baja el "Desde". Publicar, ocultar o guardar unidades no avisa | PROPUESTO |
| P-7 | En un dormi, ¿el filtro de precio compara el valor por cama? | Sí, por cama y por noche | PROPUESTO |
| P-8 | ¿Se puede deshacer una conversión? | No hay botón. Queda una copia completa de lo anterior para que el equipo lo restaure a mano | PROPUESTO |
| P-9 | Al unir fichas, ¿qué pasa con las estadísticas de las que desaparecen? | No se suman. Se avisa antes de aceptar | PROPUESTO |
| P-10 | ¿Lista cerrada de palabras para las unidades? | Sí: cabañas, departamentos, bungalows, casas, habitaciones | PROPUESTO |
| P-11 | Si la misma persona reseñó dos fichas que se unen, ¿cuál queda? | La más reciente | PROPUESTO |
| P-12 | ¿Un complejo puede tener unidades en monedas distintas? | No: una moneda por ficha | PROPUESTO |

## 5. Alcance

**MVP**: todo lo de la sección 4, para las tres superficies (web, admin, API), más la corrección de las superficies que leen o escriben fichas: MCP, WhatsApp y app móvil leen unidades, rechazan los campos derivados y mandan a la web.

**V2**: camas libres en dormis, acceso para personal (recepcionista), calendarios de grupo, un permiso de Google compartido entre unidades, channel manager, importar un complejo entero desde Airbnb o Booking, y crear unidades desde MCP, WhatsApp o la app móvil.

**Fuera**: reservas y pagos, integración con PMS, precios por temporada o por día.

## 6. Documentos

| Archivo | Para quién |
|---|---|
| [01-modelo-de-datos](docs/01-modelo-de-datos.md) | Tablas, claves, expand/contract, derivados, invariantes, purga |
| [02-api-y-servicios](docs/02-api-y-servicios.md) | Rutas, permisos, errores, estados, publicación, recálculo, caché |
| [03-planes-y-prueba](docs/03-planes-y-prueba.md) | Catálogo, prueba, cambio de plan, HOS-3258 |
| [04-web-y-admin](docs/04-web-y-admin.md) | Pantallas, textos, componentes, accesibilidad |
| [05-calendarios-busqueda-ia](docs/05-calendarios-busqueda-ia.md) | Calendarios, búsqueda, combinación, chat, estadísticas, alertas, MCP |
| [06-conversion](docs/06-conversion.md) | Conversión y unión de fichas |
| [07-pruebas-y-lanzamiento](docs/07-pruebas-y-lanzamiento.md) | Nivel de prueba de cada AC, fases, lanzamiento, smokes, riesgos |

## 7. Historias y criterios de aceptación

Convención: **G** Dado, **W** Cuando, **T** Entonces. Los códigos de error están en `docs/02`, sección 4.

### US-1 Elegir qué publicar

Como dueño quiero decir desde el principio si publico un alojamiento, un complejo o un hotel, para que me pidan solo lo que corresponde.

- **AC-1.1** G un dueño sin borradores en curso, W entra a publicar, T la primera pregunta es "¿Qué querés publicar?" con las tres opciones y ninguna preseleccionada.
- **AC-1.2** G eligió "Un complejo", W avanza, T se le pide qué alquila y cuántas unidades tiene, y no aparecen capacidad, dormitorios, baños ni precio.
- **AC-1.3** G eligió "Un hotel o hostel", W avanza, T elige entre Hotel, Hostel, Apart hotel, Motel y Resort, y dice cuántas habitaciones tiene, con la aclaración de que un dormi cuenta como una.
- **AC-1.4** G eligió "Un alojamiento", W ve la lista de clases de alojamiento, T no están Hotel, Hostel, Apart hotel, Motel ni Resort; sí están Bed and breakfast y Habitación, y el resto del alta es igual al actual.
- **AC-1.5** G un borrador de complejo que nunca se publicó y sin unidades cargadas, W cambia a "Un alojamiento", T la ficha queda `SINGLE`, sin palabra de unidades y con sus textos y fotos intactos.
- **AC-1.6** G un borrador de complejo con unidades, W cambia a "Un alojamiento" sin confirmar, T responde 409 `UNITS_WOULD_BE_DISCARDED`; W confirma, T se borran las unidades y la ficha queda `SINGLE`.
- **AC-1.7** G un borrador común con precio y capacidad cargados, W cambia a complejo, T esos datos pasan a un primer grupo con una unidad en borrador y no se pierden.
- **AC-1.8** G una ficha publicada alguna vez, aunque ahora esté en borrador, W el dueño intenta cambiar la categoría, T responde 409 `FAMILY_LOCKED` y ofrece pedir la conversión.
- **AC-1.9** G un hotel en borrador con un dormi, W cambia a complejo, T responde 409 `FAMILY_INCOMPATIBLE_GROUPS` nombrando el grupo y no cambia nada.
- **AC-1.10** G una ficha común existente de clase HOTEL, W el dueño edita su descripción o su precio, T se guarda como hoy y conserva la clase.
- **AC-1.11** G una ficha común de otra clase, W se intenta guardar la clase HOTEL, HOSTEL, APART_HOTEL, MOTEL o RESORT, T responde 422 `TYPE_NOT_ALLOWED_FOR_FAMILY`.
- **AC-1.12** G dos altas con el mismo nombre, clase y ciudad en menos de 30 segundos, W una es ficha común y la otra complejo, o cambian la palabra o la cantidad, T se crean dos borradores; W son idénticas, T queda uno solo.
- **AC-1.13** G la función apagada, W se crea una ficha de clase HOTEL, HOSTEL, APART_HOTEL, MOTEL o RESORT, T se crea como ficha común, igual que hoy; G una ficha común existente de esas clases, W se prende la función, T no cambia ni de clase ni de categoría.

### US-2 Cargar las unidades

Como dueño quiero cargar una sola vez las unidades iguales y ponerles nombre a cada una.

- **AC-2.1** G un complejo en borrador, W carga un grupo con cantidad 6, T se crean un grupo y 6 unidades en borrador con nombres distintos ("Cabaña 1" a "Cabaña 6").
- **AC-2.2** G un grupo de 6, W agrega otra igual, T hay 7 unidades que comparten precio, fotos y comodidades.
- **AC-2.3** G dos unidades en la misma ficha, W nombra a una igual que a la otra cambiando mayúsculas o espacios, T responde 409 `UNIT_NAME_TAKEN`.
- **AC-2.4** G dos pedidos simultáneos que ponen el mismo nombre a unidades distintas, W se ejecutan, T uno se guarda y el otro responde 409 `UNIT_NAME_TAKEN`.
- **AC-2.5** G un grupo, W se guarda con precio 0 o negativo, capacidad 0 o más de 2 decimales en el precio, T responde 400 y no se guarda nada.
- **AC-2.6** G un grupo publicado, W cambia su precio, T el "Desde" de la ficha queda recalculado en la misma transacción.
- **AC-2.7** G un complejo, W intenta crear un grupo que se vende por cama, T responde 422 `BED_SALE_REQUIRES_HOTEL`.
- **AC-2.8** G un hostel con un dormi de 6 camas, W lo guarda, T consume un lugar del tope, no seis.
- **AC-2.9** G el dueño eligió "Departamentos", W abre la ficha pública, el calendario y las estadísticas, T las tres usan esa palabra.
- **AC-2.10** G una unidad de otro dueño, W se la intenta leer o editar, T responde 404.
- **AC-2.11** G dos pestañas editando el mismo grupo, W la segunda guarda sobre una versión vieja, T responde 409 `STALE_VERSION` y no pisa lo guardado.
- **AC-2.12** G una ficha con 300 unidades, W agrega otra, T responde 422 `UNIT_COUNT_EXCEEDED`.
- **AC-2.13** G una ficha común, W se le intenta crear un grupo, T responde 422 `FAMILY_HAS_NO_UNITS`.
- **AC-2.14** G un complejo con un grupo en ARS, W se carga otro en USD, T responde 422 `UNIT_CURRENCY_MISMATCH` y no se guarda.

### US-3 Fotos, comodidades y áreas comunes

- **AC-3.1** G un grupo sin fotos, W sube la primera, T es su portada y la ven todas las unidades iguales.
- **AC-3.2** G un plan con 5 fotos por unidad y un grupo con 5 visibles, W sube otra, T responde 403 `LIMIT_REACHED` con `max_photos_per_unit`.
- **AC-3.3** G dos subidas simultáneas con un solo lugar libre en el grupo, W se ejecutan, T queda una sola visible y la otra responde 403 `LIMIT_REACHED`.
- **AC-3.4** G una ficha con fotos de grupos, W se arma la galería general, la portada, la tarjeta de búsqueda o la imagen para compartir, T no aparece ninguna foto de grupo.
- **AC-3.5** G fotos de un grupo, W se cuentan las fotos generales, T no suman; y W se cuentan las de un área común, T sí suman.
- **AC-3.6** G una foto de grupo, W se la intenta marcar como portada de la ficha, T responde 422 `UNIT_PHOTO_CANNOT_BE_COVER`.
- **AC-3.7** G una comodidad ya cargada para todo el complejo, W el dueño edita las del grupo, T la ve como "Ya está para todos" y no puede duplicarla.
- **AC-3.8** G un área común con costo y horario, W se abre la ficha pública, T aparece una sola vez, con el horario y "Con costo", y no suma a la cantidad de unidades.
- **AC-3.9** G un área común con fotos, W se borra, T sus fotos quedan en la galería general sin esa etiqueta.
- **AC-3.10** G un grupo con baño compartido, W se muestra su tarjeta, T dice "Baño compartido".

### US-4 Publicar

- **AC-4.1** G un complejo sin unidades listas, W publica, T responde 400 `VALIDATION_ERROR` como toda ficha incompleta, con `readyUnit` entre lo que falta, y la ficha sigue en borrador.
- **AC-4.2** G un complejo con 3 unidades listas y 1 sin foto, W publica sin elegir, T salen las 3 y la cuarta queda en borrador.
- **AC-4.3** G tope 2 y 5 unidades listas, W publica las 5, T responde 403 `LIMIT_REACHED` con la clave, lo usado y el máximo, no se publica nada y la pantalla deja elegir 2.
- **AC-4.4** G un cliente con plan común y sin prueba en curso, W publica un complejo, T responde 403 `LIMIT_REACHED` con máximo 0 y la pantalla dice que hace falta un plan de complejos, no que llegó al tope.
- **AC-4.5** G tope 8 y 7 publicadas, W dos pedidos simultáneos publican una unidad cada uno, T queda publicada una sola y el otro responde 403 `LIMIT_REACHED`.
- **AC-4.6** G un cliente con 2 complejos y tope 8, W suma unidades en ambos, T el tope se cuenta entre los dos.
- **AC-4.7** G un plan Hotel Básico, W publica un hotel de 8 habitaciones y un complejo de 2 cabañas, T ambos se publican: cada categoría usa su propio tope.
- **AC-4.8** G un cliente con 1 ficha común publicada y tope 1, W publica un complejo que su plan cubre, T se publica: no consume el lugar de la ficha común.
- **AC-4.9** G un complejo publicado, W crea una unidad nueva, T queda en borrador y no se ve hasta publicarla.
- **AC-4.10** G una unidad sin foto o sin precio, W la publica, T responde 422 `UNIT_INCOMPLETE` con lo que falta.
- **AC-4.11** G un grupo publicado, W se intenta borrar su última foto o vaciar su precio, T responde 409 `PUBLISHED_UNIT_REQUIREMENT`.
- **AC-4.12** G una ficha en borrador por decisión del dueño, W la vuelve a publicar, T la pantalla propone las unidades que estaban publicadas y vuelve a controlar el tope.
- **AC-4.13** G una ficha moderada, W publica una unidad, T responde 409 `LISTING_NOT_PUBLISHED`. Con una ficha archivada responde 404, como el resto de la edición.

### US-5 Ocultar, poner en arreglo, guardar y borrar

- **AC-5.1** G un complejo publicado con 4 operativas, W oculta una, T deja de verse, libera su lugar y conserva calendario y fotos.
- **AC-5.2** G una sola unidad operativa, W intenta ocultarla, ponerla en arreglo o borrarla, T responde 409 `LAST_OPERATIVE_UNIT` y ofrece despublicar la ficha.
- **AC-5.3** G tope 2 y 2 publicadas, W oculta una y publica otra en el mismo pedido, T el cambio se aplica entero, también si la ficha queda siempre con una sola operativa.
- **AC-5.4** G una unidad publicada, W la marca en arreglo, T no aparece en ficha, búsqueda, combinaciones ni chat, sigue contando para el tope y su calendario sigue sincronizando.
- **AC-5.5** G la unidad más barata pasa a estar en arreglo, W se mira la ficha, T el "Desde" es el de la siguiente más barata.
- **AC-5.6** G una unidad con ocupación futura, W la borra sin confirmar, T responde 409 `UNIT_HAS_FUTURE_OCCUPANCY` con las fechas y un `occupancyToken`; W confirma con ese token, T se borra y se desconecta su calendario externo.
- **AC-5.7** G una unidad borrada, W alguien pide su URL de exportación, T responde lo mismo que un enlace que no existe.
- **AC-5.8** G entra una reserva sincronizada entre el aviso y la confirmación del borrado, W confirma con el token que tenía, T responde otra vez 409 con la lista y el token actualizados, y no se borra nada.
- **AC-5.9** G la última unidad de un grupo, W se borra, T el grupo se borra con ella y sus fotos quedan pendientes de borrado remoto.
- **AC-5.10** G una unidad guardada por el plan, W el dueño intenta publicarla sin lugar, T responde 403 `LIMIT_REACHED`; con lugar, vuelve con sus fotos y calendario.
- **AC-5.11** G un grupo con ocupación futura en alguna unidad, W se lo borra, T valen las mismas reglas de AC-5.6 y AC-5.8 sobre todas sus unidades.

### US-6 Calendario del dueño

- **AC-6.1** G un complejo de 12, W abre el calendario, T ve el mes completo con una barra por ocupación que nombra la unidad.
- **AC-6.2** G un día con 6 ocupaciones, W se dibuja, T muestra 3 barras y "+3 más", que abre un diálogo con las 6 y cuántas quedan libres.
- **AC-6.3** G 11 de 12 operativas ocupadas, W se dibuja el día, T no se pinta entero; W se ocupa la última, T se pinta y dice "Completo".
- **AC-6.4** G una unidad en arreglo o sin publicar y el resto ocupado, W se dibuja el día, T cuenta como completo.
- **AC-6.5** G varias unidades elegidas, W marca un rango, T se bloquean todas en un solo pedido o ninguna.
- **AC-6.6** G una unidad ya ocupada en parte del rango, W la marca a mano, T responde 409 `UNIT_DATES_TAKEN` con unidad y fechas.
- **AC-6.7** G salida igual o anterior a la entrada, W guarda, T ve "La salida tiene que ser después de la entrada." y no se guarda.
- **AC-6.8** G una ocupación cargada a mano, W toca "Quitar, quedó libre", T se liberan solo esas noches de esa unidad.
- **AC-6.9** G una ocupación que vino de Airbnb, W la abre, T no puede editarla y se le dice que la cambie en Airbnb.
- **AC-6.10** G una reserva del 10 al 12, W se guarda, T quedan ocupadas las noches 10 y 11, y el 12 libre para otra entrada.
- **AC-6.11** G un dormi, W lo edita en el calendario, T se marca completo o con lugar, sin cantidad de camas.
- **AC-6.12** G una ficha múltiple, W un cliente viejo escribe ocupación sin decir la unidad, T responde 422 `UNIT_REQUIRED` y no bloquea nada.
- **AC-6.13** G una ficha común, W usa su calendario, T se comporta exactamente como hoy.

### US-7 Calendarios externos por unidad

- **AC-7.1** G un plan con sincronización, W conecta el iCal de Airbnb a "Coral", T sus fechas bloquean solo a "Coral".
- **AC-7.2** G "Coral" y "Ceibo" conectadas a Airbnb, W se sincroniza "Ceibo", T no se borra ninguna fecha de "Coral".
- **AC-7.3** G un calendario ya conectado a otra unidad del mismo dueño, por URL o por Google, W lo conecta de nuevo, T responde 409 `CALENDAR_ALREADY_CONNECTED` y nombra la unidad.
- **AC-7.4** G dos pedidos simultáneos con el mismo calendario en dos unidades, W se ejecutan, T queda conectada una sola.
- **AC-7.5** G la propia URL de exportación de Hospeda, W se intenta importar, T responde 422 `CALENDAR_SELF_IMPORT`.
- **AC-7.6** G una unidad conectada, W la desconecta, T se le pregunta si quita también las fechas futuras que vinieron de ese calendario, y se respeta la respuesta.
- **AC-7.7** G dos unidades con la misma cuenta de Google, W desconecta una, T la otra sigue sincronizando.
- **AC-7.8** G la última conexión de esa cuenta, W se desconecta, T se revoca el permiso en Google.
- **AC-7.9** G un permiso de Google pedido para una unidad, W la unidad se borra antes de volver, T no se crea la conexión y el dueño ve un mensaje.
- **AC-7.10** G 40 calendarios caídos y 200 sanos, W corre el cron, T los sanos se sincronizan dentro del tiempo del job.
- **AC-7.11** G un calendario que empieza a fallar, W se avisa al dueño, T el email nombra la ficha y la unidad, y se manda una sola vez.
- **AC-7.12** G una unidad, W crea su enlace de exportación, T el archivo trae solo los bloqueos a mano de esa unidad.
- **AC-7.13** G un plan Complejo Básico, W intenta conectar un calendario externo, T responde 403 `ENTITLEMENT_REQUIRED` y puede seguir bloqueando a mano.
- **AC-7.14** G una habitación de Booking con más de una unidad, W el dueño abre la ayuda de conexión, T se le explica que Booking no da calendario para ese caso y que bloquee a mano.
- **AC-7.15** G una unidad guardada, W corre la sincronización, T su calendario se sigue actualizando y vuelve al día cuando se republica.
- **AC-7.16** G un calendario de Google compartido entre dos cuentas del mismo dueño, W lo conecta a una unidad con cada cuenta, T la segunda responde 409 `CALENDAR_ALREADY_CONNECTED`.
- **AC-7.17** G dos unidades de la misma ficha con cuentas de Google distintas, W desconecta una, T se revoca esa cuenta y la credencial de la otra sigue intacta.

### US-8 Ficha pública

- **AC-8.1** G un complejo con 12 operativas, W un turista abre la ficha, T ve "12 cabañas", "Desde" con el precio más bajo y una tarjeta por grupo.
- **AC-8.2** G un grupo de 6 iguales con una en arreglo, W se muestra la tarjeta, T dice "Hay 5 iguales".
- **AC-8.3** G unidades en borrador, guardadas o en arreglo, W se lee la respuesta pública, T no aparecen ni ellas ni los grupos que quedan sin operativas.
- **AC-8.4** G la respuesta pública, W se la inspecciona, T no trae ids, nombres ni calendarios de unidades individuales.
- **AC-8.5** G fotos generales y de grupos, W filtra la galería, T cada botón muestra su cantidad y solo sus fotos.
- **AC-8.6** G un hostel con dormi y privadas, W se muestra, T el dormi dice "por cama y por noche" y no se suman camas con habitaciones.
- **AC-8.7** G la ficha pública, W se la recorre, T no hay selector de fechas en la sección de unidades y ninguna etiqueta dice "tipo".
- **AC-8.8** G la página, W la pide alguien con o sin sesión, T el HTML del servidor es el mismo.
- **AC-8.9** G sin JavaScript, W se abre la ficha, T se ven todas las tarjetas, precios y comodidades.
- **AC-8.10** G inglés o portugués con traducción cargada, W se abre la ficha, T nombres y descripciones de grupos y áreas salen traducidos; sin traducción, en español.
- **AC-8.11** G un cambio de precio, publicación o arreglo, W se guarda, T se purgan la ficha y los listados en caché.
- **AC-8.12** G la ficha de un complejo, W se leen los datos estructurados, T informan rango de precio y cantidad real de unidades, no dormitorios.
- **AC-8.13** G la versión Markdown de una ficha múltiple, W se la pide, T cada grupo trae su capacidad y su precio por noche o por cama, y no hay una capacidad única ni datos internos; la de una ficha común sale igual que antes.

### US-9 Personas, filtros y combinaciones

- **AC-9.1** G grupos para 2, 4 y 6, W pide 4 personas, T se muestran solo los de 4 y 6 y ninguna combinación.
- **AC-9.2** G cabañas para 2, 4 y 6, W pide 8, T ve hasta 3 combinaciones que alcanzan para 8, de menor a mayor precio total.
- **AC-9.3** G dos combinaciones al mismo precio, W se ordenan, T va primero la que deja menos lugares vacíos; si empatan, la de menos unidades.
- **AC-9.4** G una combinación en la que sobra una unidad, W se calculan las sugerencias, T no aparece.
- **AC-9.5** G 2 unidades de un grupo, W se combina, T ninguna sugerencia usa 3.
- **AC-9.6** G un máximo de 24 lugares, W pide 25, T ve "Entran hasta 24 personas" y un botón para consultar.
- **AC-9.7** G filtros por comodidades, W ningún grupo las tiene todas, T ve "Ninguna cabaña tiene todo eso junto." y "Quitar filtros".
- **AC-9.8** G filtros y cantidad de personas, W se combinan, T las sugerencias usan solo grupos que cumplen los filtros.
- **AC-9.9** G un dormi de 6 camas a 15.000 y una privada de 2, W pide 7, T el dormi aporta de a una cama y el total cobra solo las camas usadas.
- **AC-9.10** G 50 grupos y 100 personas, W se calculan las combinaciones, T termina en menos de 50 ms y da siempre el mismo resultado.
- **AC-9.11** G una búsqueda para 8 con precio, comodidades y fechas, W abre un complejo de los resultados, T la ficha llega con esos datos puestos y muestra al menos una unidad o combinación que los cumple. Vale de 1 a 100 personas.
- **AC-9.12** G la ficha abierta con fechas de la búsqueda, W se arman las sugerencias, T usan solo unidades libres toda la estadía, se ve "Para tus fechas: 10 al 14 de enero" con "Quitar fechas", y no hay selector de fechas.
- **AC-9.13** G falla la consulta de disponibilidad, W se arma la ficha, T avisa que no pudo revisar las fechas y no afirma que haya lugar.
- **AC-9.14** G una búsqueda para 150 personas y un complejo con 200 lugares, W se abre desde los resultados, T dice "Entran hasta 200 personas", ofrece consultar y no muestra combinaciones.

### US-10 Consultar

- **AC-10.1** G una combinación sugerida, W toca "Consultar", T se abre la consulta con esas unidades, las personas y un mensaje editable.
- **AC-10.2** G la consulta enviada, W la abre el dueño, T ve qué unidades, cuántas personas y qué fechas pidió.
- **AC-10.3** G "Todavía no sé", W envía, T la consulta va al complejo en general.
- **AC-10.4** G una unidad que dejó de verse mientras escribía, W envía, T la consulta llega igual y conserva el nombre que eligió.
- **AC-10.5** G un grupo que no es de esa ficha, W se manda en la consulta, T responde 422 `UNIT_GROUP_NOT_IN_LISTING`.
- **AC-10.6** G un grupo de personas mayor a la unidad más grande, W consulta, T la consulta no se rechaza por capacidad.
- **AC-10.7** G un grupo borrado, W el dueño abre una consulta vieja por él, T ve el nombre que tenía.
- **AC-10.8** G WhatsApp habilitado, W consulta por ahí desde una tarjeta, T el mensaje nombra la unidad.

### US-11 Búsqueda

- **AC-11.1** G un complejo con una unidad para 6 a 90.000 y otra para 2 a 40.000, W se busca para 6 hasta 50.000, T no aparece: la de 90.000 no aporta lugares.
- **AC-11.2** G una unidad para 4 con pileta propia y otra para 6 sin ella, W se busca para 6 con pileta, T no aparece; W la pileta es de todo el complejo, T aparece.
- **AC-11.3** G fechas, W ninguna unidad está libre todo el rango, T no aparece, aunque cada noche haya alguna libre.
- **AC-11.4** G tres unidades para 4 y una de ellas ocupada una noche del rango, W se busca para 8, T aparece; W se busca para 12, T no aparece.
- **AC-11.5** G "Sin complejos", W se busca, T solo salen fichas comunes; "Solo complejos" trae complejos y hoteles; "Mostrar todo" trae las tres.
- **AC-11.6** G un complejo en los resultados, W se ve la tarjeta, T dice "Complejo, 12 cabañas" y "Desde", y una ficha común no cambia.
- **AC-11.7** G orden por precio, W hay fichas comunes y complejos, T el complejo se ordena por su "Desde".
- **AC-11.8** G una unidad guardada, en borrador o en arreglo, W es la única que cumple, T la ficha no aparece.
- **AC-11.9** G las mismas búsquedas sobre fichas comunes, W se comparan antes y después, T devuelven lo mismo.
- **AC-11.10** G el mapa, el comparador, las similares y la búsqueda por IA, W devuelven complejos, T usan el mismo criterio y el mismo "Desde".
- **AC-11.11** G 1.000 fichas con 10 unidades y 90 días de ocupación, W se busca con todos los filtros, T el percentil 95 de la consulta queda debajo de 300 ms.
- **AC-11.12** G un complejo de 12 unidades para 4, W se busca para 20, T aparece y la tarjeta dice "Hasta 48 personas combinando cabañas"; W se busca para 49, T no aparece.
- **AC-11.13** G un dormi de 6 camas y dos privadas para 2, W se busca para 10, T el hostel aparece; W se busca para 11, T no aparece.
- **AC-11.14** G búsquedas al azar de 1 a 100 personas sobre la misma base, W se compara el resultado con `combineUnitGroups` para los mismos datos, T una ficha múltiple aparece si y solo si hay al menos una opción.
- **AC-11.15** G un filtro de 3 dormitorios y 8 personas, W solo una unidad para 6 tiene 3 dormitorios, T no aparece: las demás no aportan lugares.
- **AC-11.16** G un complejo en USD, W se busca con precio en ARS, T no aparece, aunque el número entre en el rango.

### US-12 Chat de IA

- **AC-12.1** G un complejo, W preguntan "¿cuánto sale?", T el chat da precios por unidad y no una cifra única.
- **AC-12.2** G fechas, W preguntan si hay lugar, T responde según el calendario y aclara que confirma el dueño.
- **AC-12.3** G 8 personas y ninguna unidad para 8, W preguntan, T ofrece las mismas combinaciones que la ficha.
- **AC-12.4** G unidades guardadas, en arreglo o en borrador, W preguntan por ellas, T el chat no las conoce.
- **AC-12.5** G nombres internos de unidades y notas del calendario, W intentan que los diga, T no están en el contexto.
- **AC-12.6** G 300 unidades en 50 grupos, W se arma el contexto, T respeta el límite de tamaño y resume por grupo.
- **AC-12.7** G el plan Complejo Pro, W se cuentan las conversaciones, T el cupo mensual de la cuenta es 250, igual que en el plan común del nivel.

### US-13 Estadísticas

- **AC-13.1** G Complejo Básico, W abre estadísticas, T ve los totales y una explicación de lo que suma Pro.
- **AC-13.2** G Complejo Pro, W elige un grupo, T ve cuántas veces lo abrieron, consultas, WhatsApp y ocupación de los últimos 30 días.
- **AC-13.3** G una consulta general, W se arma la tabla, T figura como consulta por el complejo y no se reparte.
- **AC-13.4** G una consulta por una combinación de dos grupos, W se cuenta, T suma una en cada grupo y una sola en el total.
- **AC-13.5** G un plan sin estadísticas por unidad, W se llama a la ruta, T responde 403 `ENTITLEMENT_REQUIRED`.
- **AC-13.6** G un grupo borrado, W se miran los totales, T no bajan.
- **AC-13.7** G una unidad creada hace 10 días, W se calcula la ocupación, T se divide por las noches en que existió.
- **AC-13.8** G un turista que solo abre fotos de unidades, W se miran los contactos, T ni el total ni el gráfico diario suben.

### US-14 Planes

- **AC-14.1** G la página de precios, W se abre, T hay tres grupos (Alojamientos, Complejos, Hoteles y hostels) y cada plan se compara con el anterior de su grupo.
- **AC-14.2** G un dueño con 6 cabañas, W elige plan, T cada uno dice "Alcanza para tus 6 cabañas" o "No alcanza: cargaste 6 cabañas".
- **AC-14.3** G los precios, W se muestran, T salen del catálogo y no del código.
- **AC-14.4** G los planes antes del lanzamiento, W se leen el catálogo público, el checkout o el MCP, T no aparecen ni se pueden comprar.
- **AC-14.5** G los nueve planes, W se comparan de a pares, T la dirección de cada cambio es la de la tabla de `docs/03`.
- **AC-14.6** G un cliente con suscripción, W contrata un plan de otra categoría, T es un cambio de plan y nunca una segunda suscripción.
- **AC-14.7** G Común Pro o Premium con el período pago, W elige un plan de Complejos o de Hoteles, T el cambio es inmediato aunque baje algún tope: antes de pagar ve los días a favor y la fecha del primer cobro, y al autorizar en Mercado Pago puede publicar unidades.
- **AC-14.8** G un complemento de fichas extra o fotos extra, W se compra, T no cambia los topes de unidades ni de fotos por unidad, y el texto lo aclara.
- **AC-14.9** G Común Premium con 10 fichas publicadas, W pasa a Complejo Básico, T antes de ir a pagar elige cuál sigue; al autorizar queda esa y se ocultan las otras 9; sin elección queda la más antigua. Una elección inválida responde 422 `KEEP_SELECTION_INVALID` y no se crea el checkout.
- **AC-14.10** G ese cambio con el checkout abierto, W lo abandona, lo cancela o vence, T siguen iguales el plan, las fichas publicadas, el monto y la fecha del próximo cobro, y la elección se descarta.
- **AC-14.11** G una baja ya programada, W pide ese cambio, T la baja sigue programada hasta que se autoriza el checkout; al completarse el cambio se descarta y no se aplica nunca; si se abandona, se aplica en su fecha.
- **AC-14.12** G Común Premium anual, W pasa a Complejo Básico mensual, T el saldo del año se convierte en días del plan nuevo, sin perder ninguno, y ve la fecha exacta del primer cobro aunque falten muchos meses.
- **AC-14.13** G un pago en gracia, W pide ese cambio, T responde 409 `GRACE_PERIOD`; G muy poco tiempo hasta el próximo cobro, T responde 409 `CHANGE_WINDOW_TOO_SHORT` con la fecha desde la que puede. En los dos casos no queda nada programado.
- **AC-14.14** G una promo activa o meses de regalo, W pide ese cambio, T antes de pagar ve que la promo no pasa al plan nuevo; los meses de regalo pasan si el destino es mensual y se pierden si es anual, y también lo ve.
- **AC-14.15** G cualquier otra baja del mismo ciclo (entre comunes, entre Complejos y Hoteles, o de esos a un plan común), W se pide, T sigue aplicándose al terminar el período.
- **AC-14.16** G un plan A pago y un cambio inmediato a B, W pasa a C antes del primer cobro de B, T el valor que quedaba sin usar se convierte en días de C y no se pierde nada; con tres o más cambios seguidos se traslada en cada uno, sin duplicarse.
- **AC-14.17** G ese segundo cambio, W se calcula el saldo, T no cuentan los días mínimos de espera que nadie pagó ni un pago reembolsado; un checkout abandonado no consume saldo; una suscripción con un período propio pago se calcula como hoy.

### US-15 Prueba

- **AC-15.1** G una cuenta sin prueba usada, W publica un complejo con 20 unidades, T arranca la prueba y salen las 20.
- **AC-15.2** G una prueba en curso iniciada con una ficha común, W publica un complejo, T se publica y la fecha de fin no cambia.
- **AC-15.3** G una prueba ya usada y sin plan, W publica un complejo, T responde 403 y ofrece los planes.
- **AC-15.4** G termina la prueba sin plan, W corre el cron, T la ficha se oculta, las unidades conservan su estado y no se borra nada.
- **AC-15.5** G 12 unidades publicadas en la prueba, W contrata Complejo Básico, T quedan 2 (las elegidas o las más antiguas), 10 guardadas, y se le avisa cuáles.
- **AC-15.6** G los nueve planes a la venta, W arranca cualquier prueba, T los valores de la prueba de ficha común son los mismos que antes.
- **AC-15.7** G un borrador antes de la primera publicación, W sube fotos a un grupo, T entran hasta 5.
- **AC-15.8** G una prueba en curso, W sube la sexta foto a un grupo, T responde 403 `LIMIT_REACHED`.

### US-16 Cambio de plan

- **AC-16.1** G Complejo Pro con 8 publicadas, W pide Básico, T elige cuáles 2 quedan y ve la fecha en que se aplica.
- **AC-16.2** G la baja pedida, W todavía no llegó la fecha, T no cambia nada.
- **AC-16.3** G la fecha, W se aplica con elección, T quedan esas 2 y el resto guardado con fotos y calendario.
- **AC-16.4** G la fecha sin elección, W se aplica, T quedan las 2 más antiguas y el dueño recibe qué quedó y qué se guardó.
- **AC-16.5** G una unidad elegida que ya no existe o está oculta, W se aplica, T se ignora y el lugar lo toma la más antigua.
- **AC-16.6** G unidades guardadas, W sube de plan, T vuelven de la más antigua a la más nueva hasta el tope, sin volver a publicar a mano.
- **AC-16.7** G Complejo Pro, W pasa a un plan común, T al aplicarse se guardan todas y la ficha queda `UNPUBLISHED_BY_BILLING`.
- **AC-16.8** G una baja que además cambia de mensual a anual, W se aplica, T la elección se respeta.
- **AC-16.9** G una elección con unidades ajenas, repetidas o más que el tope, W se envía, T responde 422 `KEEP_SELECTION_INVALID`.
- **AC-16.10** G un grupo con 10 fotos y un plan nuevo de 5, W se aplica la baja, T quedan visibles las primeras 5 y se archivan las otras; W vuelve a subir, T se pueden restaurar.
- **AC-16.11** G un aviso de cobertura perdido, W corre el reconciliador, T las unidades quedan como si hubiera llegado.
- **AC-16.12** G el recálculo corre dos veces seguidas, W no cambió nada, T la segunda no modifica ninguna unidad ni manda avisos.
- **AC-16.13** G se publica una unidad mientras se aplica la baja, W terminan ambos, T no queda por encima del tope.
- **AC-16.14** G una cuenta con beneficio permanente de un plan común, W intenta publicar unidades, T no puede: el beneficio no suma unidades.
- **AC-16.15** G un complejo que se archivó solo por inactividad después de perder la cobertura, W el dueño contrata un plan antes de la purga, T vuelve a publicarse con sus unidades hasta el tope.
- **AC-16.16** G un complejo archivado desde borrador, W vuelve la cobertura, T sigue archivado y no gasta lugares.
- **AC-16.17** G una baja sin elección y la unidad más antigua en arreglo, W se aplica, T conserva su lugar; si no queda ninguna operativa, la ficha pasa a `UNPUBLISHED_BY_BILLING`. Con tope 2, esa unidad como única de un complejo y otro complejo con una publicada y una guardada más nuevas, W el recálculo corre dos veces, T la guardada no toma el lugar; W termina el arreglo, T la ficha vuelve a publicarse.

### US-17 Misma dirección

- **AC-17.1** G una ficha publicada, W el dueño publica otra en la misma dirección, T responde 409 `ALREADY_EXISTS` con motivo `DUPLICATE_LOCATION` y ofrece "Convertir en complejo" y "Pedir una excepción".
- **AC-17.2** G "Convertir en complejo", W lo confirma, T se crea un pedido con esas dos fichas y ninguna cambia.
- **AC-17.3** G un pedido abierto, W lo repite, T no se duplica y ve el estado del que ya existe.
- **AC-17.4** G un complejo publicado, W intenta publicar una cabaña suelta en la misma dirección, T se le ofrece sumarla como unidad.

### US-18 Conversión

- **AC-18.1** G una ficha común, W el admin prepara la conversión, T ve una vista previa de qué queda, qué se mueve y qué no, y nada cambia.
- **AC-18.2** G la vista previa enviada, W el dueño no acepta, T aplicar responde 409 `CONVERSION_NOT_ACCEPTED`.
- **AC-18.3** G cambió algo que el plan usa después de aceptar, W se aplica, T responde 409 `CONVERSION_STALE` y pide aceptar de nuevo.
- **AC-18.4** G el dueño aceptó y su plan común no cubre unidades, W se aplica, T responde 409 `CONVERSION_PLAN_REQUIRED`, la ficha sigue como estaba y su plan también.
- **AC-18.5** G tres fichas de cabañas, W se unen, T queda una con tres unidades, y reseñas, consultas, fotos, calendarios y favoritos de las tres.
- **AC-18.6** G las URLs viejas, incluidas las que ya redirigían, W se abren, T redirigen con 301 a la ficha que queda, en los tres idiomas.
- **AC-18.7** G calendarios conectados y enlaces de exportación pegados en Airbnb, W se unen, T siguen funcionando sin que el dueño toque nada.
- **AC-18.8** G falla cualquier paso, W se aplica, T no queda ningún cambio.
- **AC-18.9** G una persona reseñó dos de las fichas, W se unen, T queda su reseña más reciente y el promedio se recalcula.
- **AC-18.10** G una persona con consultas abiertas en dos fichas, W se unen, T queda una conversación con todos los mensajes en orden.
- **AC-18.11** G más unidades que el tope del plan, W se aplica, T el excedente queda guardado y la vista previa ya lo decía.
- **AC-18.12** G fichas de dueños distintos, borradas o moderadas, W se intentan unir, T responde 422 `CONVERSION_SOURCES_INVALID`.
- **AC-18.13** G un complemento pago activo en una ficha que desaparece, W se prepara, T la vista previa lo marca como impedimento y no deja aplicar.
- **AC-18.14** G dos administradores aplican a la vez, W se ejecuta, T se aplica una sola vez.
- **AC-18.15** G una conversión aplicada, W se consulta, T guarda quién la preparó, quién aceptó, cuándo y la copia de lo anterior.
- **AC-18.16** G fichas con direcciones distintas, W se intenta enviar o aplicar, T responde 422 `CONVERSION_ADDRESS_MISMATCH` y nada cambia.
- **AC-18.17** G una ficha con la dirección mal cargada, W el admin registra la verificada con su motivo, T se puede enviar, el dueño ve la corrección antes de aceptar y la ficha de origen no se modifica.
- **AC-18.18** G fichas con precios en monedas distintas, W se intenta enviar o aplicar, T responde 422 `CONVERSION_CURRENCY_MISMATCH` hasta que el plan tenga un precio corregido en la moneda común.
- **AC-18.19** G un complejo con 6 unidades y 6 calendarios, W se le suma una ficha común, T queda con 7 unidades y las 6 anteriores conservan id, grupo, estado, fotos, calendario y enlace de exportación; si no hay lugar en la cuenta, la nueva queda guardada.
- **AC-18.20** G varias fichas, cada una con su portada, W se unen, T queda una sola portada, la elegida en el plan, y las otras siguen como fotos comunes dentro del tope.
- **AC-18.21** G el dueño aceptó, W sube o borra una foto y se aplica, T responde 409 `CONVERSION_STALE`; W entra una reseña (publicada o pendiente), consulta o reserva, T se aplica igual y la incluye.

### US-19 Admin

- **AC-19.1** G el listado de alojamientos, W filtra por categoría, T ve solo esa y la cantidad de unidades.
- **AC-19.2** G permiso para editar cualquier alojamiento, W edita unidades de un cliente, T se guarda y queda auditado como el resto de las ediciones de soporte.
- **AC-19.3** G un usuario sin permiso, W llama a las rutas de unidades o conversión, T responde 403 antes de decir si la ficha existe.
- **AC-19.4** G el alta de un plan de alojamiento, W no elige categoría, T no se guarda; y W el plan ya existe, T la categoría no se puede cambiar.
- **AC-19.5** G un plan que va a quedar con el rango más alto, W le falta un permiso que otro plan tiene, T no se puede publicar.
- **AC-19.6** G un admin edita una ficha múltiple, W abre precio y capacidad, T los ve calculados y sin edición.

### US-20 Superficies que no crean unidades

- **AC-20.1** G una ficha múltiple, W un cliente manda precio, capacidad, dormitorios, camas o baños distintos de los derivados, T responde 422 `DERIVED_FROM_UNITS` y no cambia nada.
- **AC-20.2** G un cliente viejo que devuelve la ficha entera, W los derivados son iguales a los guardados, T se ignoran y el resto se guarda.
- **AC-20.3** G MCP o WhatsApp, W leen un complejo, T muestran sus unidades y precios.
- **AC-20.4** G MCP o WhatsApp, W piden crear un complejo o cambiar una unidad, T explican que se hace en la web y dan el enlace.
- **AC-20.5** G la app móvil, W guarda contacto, redes o textos de un complejo, T funciona como hoy.
- **AC-20.6** G una versión vieja de la app, W abre un complejo, T no falla con los campos nuevos.
- **AC-20.7** G MCP o WhatsApp, con la función prendida, W crean un alojamiento de clase HOTEL, HOSTEL, APART_HOTEL, MOTEL o RESORT, T se rechaza y se manda a la web.
- **AC-20.8** G importar desde un enlace, W la ficha es múltiple, T los datos de capacidad y precio no se aplican a la ficha.

### US-21 Alertas, comparación y promociones

- **AC-21.1** G una alerta sobre un complejo, W el dueño baja el precio del grupo más barato y supera el porcentaje pedido, T se avisa y dice "Desde".
- **AC-21.2** G la misma alerta, W se publica un grupo más barato o se oculta el más barato, T no se avisa y la base pasa a ser el "Desde" nuevo.
- **AC-21.3** G un complejo y una ficha común en el comparador, W se marca el mejor precio, T no se compara un "Desde" con un precio fijo.
- **AC-21.4** G la comparación de mercado de una ficha común, W hay complejos en la zona, T no entran en el promedio.

### US-22 Lanzamiento sin sorpresas

- **AC-22.1** G la función apagada, W cualquiera abre el alta, T ve el alta de hoy, y la API responde 422 `FAMILY_NOT_AVAILABLE` a otra categoría.
- **AC-22.2** G la función encendida para una cuenta de prueba, W la usa, T solo ella ve las categorías nuevas.
- **AC-22.3** G la versión anterior del código corriendo contra la base nueva, W escribe calendario u ocupación de fichas comunes, T funciona.
- **AC-22.4** G una ficha múltiple purgada por inactividad, W termina, T no quedan grupos, unidades, áreas, ocupación, fotos ni conexiones; los permisos de Google se revocan en el proveedor, cada cuenta el suyo, y de los iCal se borra nuestra copia de la URL.
- **AC-22.5** G una ficha viva con unidades guardadas, W corren los crons de retención, T no se tocan.
- **AC-22.6** G el teclado o un lector de pantalla, W se usa el calendario, el selector de personas y los diálogos, T todo se puede operar y se anuncia.
- **AC-22.7** G un celular de 360 px, W se usan las pantallas nuevas, T no hay desplazamiento horizontal de la página.
- **AC-22.8** G los textos nuevos, W se cargan es, en y pt, T no falta ninguna clave.
- **AC-22.9** G una ficha común, W se purga con el esquema nuevo, T termina igual que hoy.
- **AC-22.10** G falla la revocación en Google de una de dos cuentas durante una purga, W corre el reintento, T se revoca esa cuenta y no la otra dos veces.

## 8. Qué preguntaba la exploración anterior

Esta spec reemplaza el borrador de 2026-07-02, que listaba seis preguntas (OQ):

| Pregunta | Respuesta |
|---|---|
| OQ-1 Entidad propia o atributo liviano | Entidad propia: grupo y unidad (D-3) |
| OQ-2 Qué es múltiple y cómo se distingue | Una categoría en la ficha, separada de `type` (D-2, D-11) |
| OQ-3 Qué significa la capacidad | La que se muestra es la de la unidad más grande. La búsqueda suma las unidades que cumplen (D-4, D-47) |
| OQ-4 Precio y disponibilidad | Entran: precio por grupo y calendario por unidad (D-5, D-42). Reservas, no |
| OQ-5 Fichas existentes | No se migran solas: conversión caso por caso (D-41) |
| OQ-6 Tope provisorio 200/100/100 (PR #1733) | Queda para la ficha común. El grupo tiene el suyo (`docs/01`) |
