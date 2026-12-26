# 04. Web y admin

Referencia visual aprobada: https://claude.ai/artifact/CwPkH156Me8We1deQTLkTV. Este documento manda sobre el mockup en los textos y estados que siguen; el mockup manda en la disposición.

## 1. Reglas generales

- La web usa CSS Modules y los componentes de `apps/web/src/components/account/ui/`. El admin usa Tailwind y Shadcn.
- Textos en `packages/i18n` para es, en y pt. Los de esta página son los de español.
- **Las palabras de las unidades** salen de una tabla i18n por `unit_noun`: singular, plural y género. Una sola función, `unitNounLabel({ noun, count, locale })`, arma "1 cabaña", "12 cabañas", "todas las cabañas", "todos los departamentos".
- Nunca "tipo" para referirse a unidades. Una prueba de i18n lo controla en las claves nuevas.
- Los precios salen de la API. Ningún importe en el código ni en los textos.

| `unit_noun` | es | en | pt |
|---|---|---|---|
| `CABIN` | cabaña(s) | cabin(s) | cabana(s) |
| `APARTMENT` | departamento(s) | apartment(s) | apartamento(s) |
| `BUNGALOW` | bungalow(s) | bungalow(s) | bangalô(s) |
| `HOUSE` | casa(s) | house(s) | casa(s) |
| `ROOM` | habitación(es) | room(s) | quarto(s) |

## 2. Alta

`apps/web/src/pages/[lang]/publicar/nueva.astro` y `CreatePropertyMiniForm.client.tsx`. La elección va en una isla nueva que monta el formulario actual si es "Un alojamiento".

| Paso | Contenido | Componente |
|---|---|---|
| 1 | "¿Qué querés publicar?" | `ChoiceGroup` con `OptionCard` |
| | **Un alojamiento.** Una casa, un departamento o una cabaña que se alquila sola. | |
| | **Un complejo.** Varias cabañas, departamentos o bungalows en el mismo lugar. | |
| | **Un hotel o hostel.** Habitaciones o camas en un mismo establecimiento. | |
| | Ayuda: "¿Tenés varias propiedades en lugares distintos? Elegí «Un alojamiento» y cargalas de a una." | |
| 2, complejo | "¿Qué alquilás?" (Cabañas, Departamentos, Bungalows, Casas) y "¿Cuántas unidades tenés?" Ayuda: "Contá todas, también las que son iguales. Después cargás cada una y podés cambiar el número." | `ChoiceGroup`, `Stepper` |
| 2, hotel | "¿Qué es?" (Hotel, Hostel, Apart hotel, Motel, Resort) y "¿Cuántas habitaciones tenés?" Ayuda: "Un dormi cuenta como una habitación, no importa cuántas camas tenga." | igual |
| 3 | Nombre, ciudad, descripción corta. "Crear borrador y seguir" | `Field`, `TextInput`, `Textarea` |
| Listo | "Cargar las cabañas" y "Cambiar lo que elegí" | `Button`, `LinkButton` |

Estados: sin selección ("Elegí una opción para seguir"), enviando, error de red con lo escrito intacto. Con la función apagada no aparece el paso 1.

**Cambiar lo que elegí** está también en la sección de datos mientras la ficha nunca se publicó. Con unidades cargadas, `ConfirmDialog`: "Vas a borrar las 6 cabañas que cargaste. Los textos y las fotos generales quedan." Después de publicar, en su lugar: "Para pasar esta ficha a complejo, pedinos el cambio."

## 3. Editor

`apps/web/src/lib/editor/accommodation-editor-sections.ts` suma "Tus cabañas" (la palabra elegida) y "Áreas comunes" si la ficha es múltiple. "Capacidad y precio" pasa a "Estadía" y muestra solo mínima y máxima.

### 3.1 Lista de unidades

Página nueva `editar/unidades/index.astro`.

- Selector "Cómo las llamás" con la vista previa "En tu ficha dice: 12 cabañas". Ayuda: "Esa palabra aparece en tu ficha, en el calendario y en las estadísticas."
- Línea de uso: "Publicadas 6 de 8" con `CompletenessMeter`. Sin límite: "Publicadas 12". Durante la prueba: "En la prueba podés publicar todas."
- Una fila por grupo (`ListRow`): foto, nombre, "Tenés 6 iguales", "Hasta 4 personas, 2 camas", precio "por noche" o "por cama y por noche", estado, "Editar", mover arriba y abajo.
- "Agregar cabaña".

| Estado del grupo | `StatusPill` | Ayuda |
|---|---|---|
| Incompleto | Falta completar | Qué falta, con enlace al campo |
| Listo sin publicar | Sin publicar | "Publicar" |
| Publicado | Publicada, o "4 de 6 publicadas" | |
| Guardado | Guardada por tu plan | "Sigue acá con sus fotos y su calendario. Vuelve si subís de plan." |
| En arreglo | En arreglo | "No se muestra. Sigue ocupando un lugar de tu plan." |

Vacío: "Todavía no cargaste ninguna cabaña." Faltan según lo declarado: "Cargaste 4 de las 12 que nos dijiste."

### 3.2 Editor de un grupo

Página nueva `editar/unidades/[groupId].astro`. Al agregar, la misma página con id `nueva`.

| Bloque | Contenido |
|---|---|
| Datos | Nombre, precio por noche en la moneda de la ficha (ARS por defecto), personas máximo, dormitorios, baños, "¿El baño es propio o compartido?", camas (`Repeater`), superficie opcional, descripción opcional. En hotel: "¿Cómo la vendés?" La habitación entera / Por cama |
| Fotos | "Solo las de esta cabaña. Las iguales comparten estas fotos." La primera dice "Portada". "3 de 5 fotos" |
| Comodidades | "Marcá solo lo propio. Lo que es de todos ya está en Servicios y comodidades." Las del complejo figuran marcadas, sin edición, con "Ya está para todos" |
| Cuáles son | Una fila por unidad: nombre, estado del calendario ("Conectada con Airbnb", "Sin calendario conectado"), `Switch` "En arreglo", publicar u ocultar, borrar. Ayuda: "Poneles nombre para reconocerlas en el calendario. El turista no los ve." Botón "Agregar otra igual" |

Por cama, los rótulos cambian a "Precio por cama y por noche" y "Cantidad de camas".

`StickySaveBar`: "Cambios sin guardar", "Descartar", "Guardar". Las fotos, el arreglo y publicar se aplican en el acto y lo dicen con un `Toast`. Con `STALE_VERSION`: "Alguien cambió esta cabaña en otra pestaña. Actualizá para ver lo último." Lo escrito no se borra.


### 3.3 Áreas comunes

Página nueva `editar/areas-comunes.astro`. Lista y formulario en `Dialog`: qué es, nombre, descripción, horario, "Incluida" o "Con costo aparte", fotos elegidas de la galería general o subidas ahí. Ayuda: "El baño y la cocina compartidos van acá."

### 3.4 Publicar

`PublishReadyDialog.client.tsx` y `PublishButton.client.tsx` suman, en una ficha múltiple, la lista de unidades listas con `Checkbox`. Si entran todas, vienen marcadas.

| Situación | Texto |
|---|---|
| No entran todas | "Tu plan publica 2 cabañas. Elegí cuáles salen ahora. Las otras quedan sin publicar." Contador "2 de 2" |
| El plan no las incluye | "Para publicar un complejo necesitás un plan de complejos." Botón "Ver planes" |
| Tope al publicar una más | "Ya publicaste las 8 que incluye tu plan. No se apaga nada: para sumar otra, ocultá una o cambiá de plan." |
| Última a la vista | "Es la única que se ve. Si la ocultás, tu ficha queda vacía. ¿Querés despublicar la ficha?" |
| Misma dirección | "Ya tenés una ficha publicada en esta dirección." Botones "Convertir en complejo" y "Pedir una excepción" |

Los textos de rechazo van en `apps/web/src/lib/publish/publish-refusal-text.ts`.

### 3.5 Borrar

`ConfirmDialog`. Con ocupación futura: "«Coral» tiene fechas ocupadas: 10 al 14 de enero, 2 al 5 de febrero." y "Si la borrás, se desconecta de Airbnb. Esas reservas siguen en Airbnb: no las cancelamos." Botón "Borrar igual". Si entró otra reserva mientras decidía, el diálogo se actualiza con las fechas nuevas y vuelve a preguntar.

## 4. Calendario

`editar/calendario.astro`. Para una ficha múltiple se monta una isla nueva, `UnitCalendarSection.client.tsx`. La ficha común conserva `CalendarSection.client.tsx` sin cambios. Se reutilizan `CalendarMonthHeader`, `CalendarLegend` y las utilidades de fecha.

- **Siempre el mes completo**, también en el celular. No hay vista por semana.
- Filtro: "Todas las cabañas", cada grupo, cada unidad. Se recuerda durante la visita.
- Una barra por ocupación: tramo de noches seguidas de la misma unidad y origen (en sincronizadas, el mismo evento externo). La función pura `buildOccupancyBars({ rows, month })` las arma y reparte en filas estables por semana.
- Hasta 4 filas por día. Si hay más, 3 y "+N más", que abre el diálogo del día.
- "Completo": todas las operativas están ocupadas. En borrador, todas las que no están en arreglo. Con el filtro puesto, se evalúa sobre lo filtrado.
- Colores por origen, siempre con texto o ícono además del color. Leyenda: Cargada por vos, Airbnb, Booking.com, Google, Otro, Día completo.

| Diálogo | Contenido |
|---|---|
| Día | "11 ocupadas, 1 libre", lista con unidad, origen y fechas, "Marcar otra ocupada" |
| Ocupación a mano | Entran, Se van, nota, "Quitar, quedó libre" |
| Ocupación sincronizada | Entran, Se van, origen. "Para cambiarla, entrá a Airbnb. Acá se actualiza sola." |
| Marcar ocupada | Unidades (una o varias, "Elegir todas"), Entran, Se van, nota |

Errores: "La salida tiene que ser después de la entrada." "Coral ya está ocupada del 10 al 12."

En un dormi: "Completo" y "Con lugar" en lugar de ocupada y libre, con la ayuda "Marcalo completo cuando no quede ninguna cama."

**Conexiones**: panel por unidad (`CalendarSyncPanel`, `CalendarExportSection`) dentro de un `Drawer`, con un resumen de todas las unidades arriba. Aviso fijo sobre Booking: "Si en Booking tenés varias unidades cargadas como una sola habitación, Booking no da calendario para conectar. En ese caso marcá las fechas a mano." Al desconectar: "¿Qué hacemos con las fechas que vinieron de ahí?" Dejarlas / Quitar las futuras.

## 5. Ficha pública

`apps/web/src/pages/[lang]/alojamientos/[slug].astro`. Render en servidor, igual para todos.

| Parte | Ficha múltiple |
|---|---|
| Datos rápidos (`QuickFacts.astro`) | "12 cabañas" y "En el mismo predio". Hotel: "20 habitaciones". Hostel: "10 camas en dormis y 3 habitaciones privadas". Sin capacidad, dormitorios ni baños |
| Precio (`PricingSidebar.astro`, `MobileBookingSummary.astro`) | "Desde $ 70.000 / noche". Si el más barato es un dormi: "por cama" |
| Pestañas (`ListingSectionTabs`) | Una con la palabra elegida |
| Unidades | `UnitGroupSection.astro` (nuevo), tarjetas en el servidor |
| Selector | `UnitFinder.client.tsx` (nuevo), `client:visible`. Muestra, ordena y oculta tarjetas ya dibujadas |
| Galería (`fotos.astro` y visor) | `FilterChips`: Todas, El complejo, cada grupo, con cantidades |
| Comodidades (`AmenitiesGrid.astro`) | "En todo el complejo", "En todo el hotel", "En todo el hostel" |
| Áreas comunes | Después de comodidades: foto, nombre, horario, "Incluida" o "Con costo" |
| Versión Markdown | `lib/markdown-export/public-fields.ts` y `listing-markdown.ts`: suman categoría, grupos y áreas con los mismos campos públicos de `docs/02`. Cada grupo lleva su capacidad y su precio "por noche" o "por cama y por noche". Salen las líneas sueltas de capacidad, dormitorios, camas y baños, y el precio dice "Desde". La salida de una ficha común no cambia |
| Datos estructurados | `lodging-jsonld.ts`: `priceFrom`, `priceTo`, `numberOfRooms` con unidades reales |

**Tarjeta**: portada (botón "Ver sus fotos"), nombre, "Hay 6 iguales", "Hasta 4 personas", dormitorios, camas, "Baño privado" o "Baño compartido", m², comodidades propias, precio "por noche" y "Consultar".

**"Elegí tu cabaña"**:

- "¿Cuántos son?": de "Sin indicar" al máximo del complejo, con tope 100.
- "Que tenga": solo comodidades propias presentes en algún grupo, hasta 8.
- El resultado se anuncia con `aria-live="polite"`: "3 cabañas para 4 personas".

| Resultado | Pantalla |
|---|---|
| Alguna unidad sola alcanza | Solo las que alcanzan |
| Ninguna sola, sí combinadas | "Para 8 personas, combinando cabañas", hasta 3 opciones con unidades, "Lugar justo para 8" o "Lugar para 10", total "por noche en total", "Consultar". La primera agrega "la más económica". Debajo, "Una por una" con todas |
| Ni combinadas | "Entran hasta 24 personas." y "Consultar igual" |
| Los filtros no se cumplen juntos | "Ninguna cabaña tiene todo eso junto." y "Quitar filtros" |
| Llegó buscando para más de 100 | El máximo de lugares y "Consultar igual", sin combinaciones |
| Con filtros no entra el grupo | "No hay lugar para 10 personas con esos filtros." y "Quitar filtros" |

**Al llegar desde la búsqueda**, el enlace de la tarjeta lleva personas, precio, dormitorios, baños, comodidades y fechas en el fragmento de la URL (`#unidades?minGuests=8&...`). El fragmento no llega al servidor: la página sigue siendo una sola en caché. El selector los aplica como filtros quitables. Las comodidades de todo el complejo ya están cumplidas y no se muestran como filtro.

Con fechas pide `unit-availability` y arma todo con las libres. Muestra "Para tus fechas: 10 al 14 de enero" y "Quitar fechas". No es un selector: las fechas solo vienen de la búsqueda (D-12). Si la consulta falla: "No pudimos revisar esas fechas. Consultale al anfitrión." y se muestran todas. Si ya no hay lugar: "Para esas fechas no queda lugar para 8."

Sin JavaScript se ven todas las tarjetas y no el selector.

**Consulta** (`ContactHost.client.tsx`, `ContactHostShell.astro`): suma "¿Por cuál consultás?" con "Todavía no sé", las combinaciones vigentes y cada grupo. Texto inicial: "Hola, somos 8. Quiero consultar por: 2 Cabaña Coral. ¿Tienen lugar?" Se reescribe solo mientras la persona no lo editó. Debajo: "El anfitrión te confirma si hay lugar." La validación de capacidad de `build-inquiry-message.ts` no aplica en una ficha múltiple. El dueño ve lo pedido como un bloque arriba de la conversación.

## 6. Búsqueda, tarjetas y comparador

- `accommodations-filter-groups.ts`: grupo "Complejos" con "Mostrar todo", "Sin complejos", "Solo complejos". En la URL: `complejos=sin` o `complejos=solo`; sin parámetro es todo.
- `transforms.ts` es el único lugar que arma "Desde" y la insignia. `AccommodationCard.astro` muestra "Complejo, 12 cabañas", "Hotel, 20 habitaciones" o "Hostel, 5 habitaciones", y hasta 3 grupos con su precio. Si buscaron para más personas que la unidad más grande, agrega "Hasta 48 personas combinando cabañas": sale de `matchedPlaces`, la suma que calculó la búsqueda.
- Mapa y favoritos usan la misma transformación.
- Comparador: en capacidad dice "Hasta 6 por cabaña". `computeBestValue` no marca mejor precio si hay un "Desde" y un precio fijo.
- La página por clase (`tipo/[type]`) sigue por `type` y no cambia.

## 7. Estadísticas

`AnalyticsSection.client.tsx`. Selector: "Todo el complejo" y cada grupo. `StatCard`: visitas a la ficha, consultas, clics en WhatsApp, noches ocupadas. Tabla "Qué cabaña interesa más": La abrieron, Consultas, WhatsApp, Ocupación. Pie: "Otras 4 consultas fueron por el complejo en general." y "Últimos 30 días." Sin el permiso: `LockedState` con el motivo y "Ver planes". Las visitas son de la ficha: al elegir un grupo, la tarjeta pasa a "La abrieron".

## 8. Planes

`planes/anfitriones/precios` y la elección en `mi-cuenta/suscripcion`.

- `Tabs`: Alojamientos, Complejos, Hoteles y hostels, cada una con una línea de descripción. Sin JavaScript, los tres grupos uno debajo del otro. La pestaña inicial en la cuenta es la de su ficha.
- En la cuenta: "Elegí el plan de Cabañas del Río. Cargaste 6 cabañas. Tu prueba termina en 6 días. Si no elegís un plan, la ficha deja de mostrarse. No se borra nada."
- Cada plan: "Alcanza para tus 6 cabañas" o "No alcanza: cargaste 6 cabañas". Al elegir uno que no alcanza: "Van a quedar publicadas 2. Las otras 4 se guardan y vuelven si subís de plan."
- Filas nuevas en la comparación: unidades de complejo, habitaciones, fotos por unidad, estadísticas por unidad.
- **Bajar**: lista con `Checkbox`, contador y fecha. Sin elegir: "Si no elegís, quedan las más antiguas." Se puede cambiar hasta el día en que se aplica.
- **De común a Complejos u Hoteles (H1)**: "El cambio es inmediato: publicás tus cabañas apenas autorizás el pago." Si sobran fichas comunes, la lista va antes de pedir el cambio: "Complejo Básico incluye 1 ficha común y tenés 3 publicadas. Elegí cuál sigue." Después, y antes de salir a Mercado Pago: "Te quedan 214 días a favor. El primer cobro es el 28 de julio." Con el botón "Ir a Mercado Pago". Hasta autorizar no cambia nada.

## 9. Admin

| Pantalla | Cambio |
|---|---|
| `accommodations/index.tsx` | Columnas "Categoría" y "Unidades", filtro por categoría |
| `accommodations/$id_.units.tsx` (nueva) | Grupos y unidades: ver, editar, publicar, ocultar. Mismo servicio que la web |
| `accommodations/$id_.common-areas.tsx` (nueva) | Áreas comunes |
| `$id_.pricing.tsx`, sección de capacidad | Valores calculados sin edición y enlace a las unidades |
| `$id_.gallery.tsx` | Filtro por dueño de la foto |
| `$id_.occupancy.tsx` | Filtro por unidad |
| `$id_.edit.tsx`, `new.tsx` | Categoría y palabra de unidades. En una existente, la categoría se lee y enlaza a la conversión |
| `platform/accommodation-conversions` (nueva) | Pedidos, preparación, vista previa y aplicación (`docs/06`) |
| Catálogo de planes | `docs/03`, sección 10 |

El puntaje de completitud (`score-signals.ts`) usa los requisitos por categoría. Ninguna ruta nueva se muestra sin su permiso (`check:admin-route-permissions`).

### Coordinación con HOS-3606

HOS-3606 rehace el panel y sus PRs van directo a `staging`. Para las hojas de admin de HOS-55:

- **Idioma**: el panel va a quedar solo en español. Hasta que ese cambio esté en `staging` valen los guards actuales y los textos de admin llevan es, en y pt. Después alcanza con es. La web pública y la del dueño no cambian.
- **URLs**: van a cambiar junto con el menú. Las rutas de la tabla son las de hoy. Los enlaces se arman con los helpers de rutas donde existan, nunca a mano, y el mapa `.specs/HOS-3606-admin-panel/fases/F6.md` se vuelve a mirar cada vez que se trae `staging`.
- **Orden**: se trae `staging` a la rama de la épica antes de cada hoja de admin y de cada hoja con migración.

## 10. Accesibilidad y celular

- Calendario: tabla con encabezados de día. Cada día es un botón con nombre completo: "10 de enero, 6 ocupadas, 6 libres". Flechas para moverse, Enter abre el diálogo.
- Las barras no son el único acceso: todo lo que muestran está en el diálogo del día.
- Los diálogos atrapan el foco y lo devuelven al cerrar. "+3 más" se anuncia como "Ver las 6 ocupaciones del 10 de enero".
- El selector de personas es un `spinbutton` con valor en texto.
- Ordenar unidades y fotos funciona con botones además de arrastrar.
- Zonas táctiles de 44 px. A 360 px las barras muestran la inicial de la unidad y el nombre completo está en el diálogo. La tabla de estadísticas pasa a tarjetas.
- Contraste AA para las barras en modo claro y oscuro.
