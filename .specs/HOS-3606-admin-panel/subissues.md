# Índice de subissues

Generado desde Linear el 26/12/2026. El estado vive en Linear, no acá.

## F0. Arreglos urgentes

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-3613 | F0.1: el acceso a datos puede leer todas las filas o fallar, nunca cortar en silencio | MVP | 2 | - |
| HOS-3610 | F0.2: el rol ADMIN recibe todos sus permisos y no solo 200 | MVP | 2 | F0.1 |
| HOS-3609 | F0.3: la pantalla de permisos de una persona muestra todos los que hereda | MVP | 2 | F0.1 |
| HOS-3620 | F0.4: guardar una carta de más de 200 platos ya no borra los que no se leyeron | MVP | 2 | F0.1 |
| HOS-3614 | F0.5: la calificación de locales y experiencias cuenta todas las reseñas aprobadas | MVP | 2 | F0.1 |
| HOS-3608 | F0.6: la cotización usa la manual vigente o la más nueva, no una de 20 filas al azar | MVP | 2 | - |
| HOS-3619 | F0.7: un destino muestra todos sus puntos de interés y atracciones, no solo 20 | MVP | 2 | F0.1 |
| HOS-3611 | F0.8a: las lecturas que piden más de 200 filas dejan de prometer lo que no cumplen | MVP | 2 | F0.1 |
| HOS-3612 | F0.8b: el CI rechaza una lectura que pide más de 200 filas | MVP | 2 | F0.2, F0.4, F0.5, F0.8a |
| HOS-3615 | F0.9: los avisos a Sentry no llevan datos personales de las consultas | MVP | 2 | - |
| HOS-3617 | F0.10: todo error 5xx del API llega a Sentry una sola vez | MVP | 3 | F0.9 |
| HOS-3616 | F0.11: nadie puede cambiar los campos internos de su cuenta desde el login | MVP | 2 | - |
| HOS-3618 | F0.12: seroval queda en una versión sin avisos de seguridad | MVP | 1 | - |
| HOS-3870 | F0.14: Los tramos de rendimiento que van a Sentry no llevan claves de la dirección | MVP | 2 | F0.10 |

## F1. Que lo que hay funcione

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-3872 | F1.1a: Confirmar en el panel local los formularios que fallan o pierden datos | MVP | 2 | - |
| HOS-3873 | F1.1b: Confirmar en el panel local las pantallas y listas rotas | MVP | 2 | - |
| HOS-3883 | F1.1c: Confirmar en el panel local los errores que no se ven | MVP | 2 | - |
| HOS-3874 | F1.2: Vaciar un dato de contacto y guardar lo borra de verdad | MVP | 2 | F1.1a |
| HOS-3875 | F1.3: Crear y editar ubicaciones de evento funciona, con la ciudad del destino | MVP | 2 | F1.1a |
| HOS-3876 | F1.4: La lista de ubicaciones de evento muestra la ciudad y no se rompe al ordenar | MVP | 1 | F1.1b |
| HOS-3878 | F1.5: El contacto y las redes de un alojamiento se guardan | MVP | 2 | F1.2 |
| HOS-3877 | F1.6: La base guarda el contacto de los eventos sin pisar lo que no se tocó | MVP | 2 | F1.2 |
| HOS-3880 | F1.7: El contacto de un evento se guarda y se puede editar | MVP | 1 | F1.6 |
| HOS-3879 | F1.8: El formulario de eventos deja de pedir un destino que no se guarda | MVP | 1 | F1.1a |
| HOS-3882 | F1.9: El sitio web de un usuario se guarda | MVP | 1 | F1.2 |
| HOS-3881 | F1.10: Teléfono y email de gastronomía y experiencias se guardan | MVP | 1 | F1.2 |
| HOS-3889 | F1.11: La ficha admin de locales y experiencias trae sus comodidades | MVP | 2 | F1.1a |
| HOS-3884 | F1.12: Comodidades y características de locales y experiencias se guardan | MVP | 2 | F1.11 |
| HOS-3886 | F1.13: Crear un alojamiento desde el panel funciona: pide la descripción | MVP | 2 | F1.24, F1.1a |
| HOS-3885 | F1.14: Importar un alojamiento desde un link completa también destino y descripción | MVP | 2 | F1.13 |
| HOS-3887 | F1.15: El importador guarda también contacto, precio y capacidad | V2 | 3 | F1.14, F1.5 |
| HOS-3890 | F1.16: Tocar guardar no borra el error del texto con formato | MVP | 1 | F1.1a |
| HOS-3888 | F1.17: Se puede vaciar la descripción de un organizador | MVP | 1 | F1.2 |
| HOS-3899 | F1.18: La categoría de un evento se ve en español | MVP | 1 | - |
| HOS-3891 | F1.19a: El formulario de posts deja de ofrecer un selector que no carga | MVP | 1 | F1.1a |
| HOS-3903 | F1.19b: Se borra el selector de patrocinio que quedó sin uso | MVP | 1 | F1.19a |
| HOS-3892 | F1.20: Un error general del formulario se ve en vez de perderse | MVP | 2 | - |
| HOS-3894 | F1.21: Si la validación del formulario se rompe, no se guarda | MVP | 1 | F1.20 |
| HOS-3893 | F1.22: La API busca usuarios por rol de dueño | MVP | 2 | - |
| HOS-3896 | F1.23a: El selector de usuarios filtra por rol y puede mostrar a todos | MVP | 3 | F1.22 |
| HOS-3897 | F1.23b: Elegir dueño muestra sólo a los dueños de esa vertical | MVP | 1 | F1.23a, F1.13 |
| HOS-3895 | F1.24: El alta avisa qué falta antes de llamar a la API | MVP | 2 | F1.20 |
| HOS-3898 | F1.25: Los errores de la API que no son de un campo visible también se muestran | MVP | 2 | F1.20 |
| HOS-3900 | F1.26: Tocar un error del resumen te lleva al campo | MVP | 2 | F1.25 |
| HOS-3904 | F1.27: Los mensajes de error se entienden y no salen en inglés | MVP | 2 | F1.25 |
| HOS-3902 | F1.28: Soporte puede cambiar los destinos de una ficha con dueño | MVP | 2 | F1.27 |
| HOS-3901 | F1.29: Los avisos del panel pasan a sonner sin tocar las pantallas | MVP | 2 | - |
| HOS-3913 | F1.30: Las pantallas de Mi cuenta usan el mismo aviso que el resto | MVP | 1 | F1.29 |
| HOS-3905 | F1.31: Las pantallas de anuncios usan el mismo aviso que el resto | MVP | 1 | F1.29 |
| HOS-3910 | F1.32: Se elimina la librería de avisos vieja | MVP | 1 | F1.30, F1.31 |
| HOS-3907 | F1.33: Ninguna acción falla en silencio: aviso global de error | MVP | 2 | F1.29, F1.27, F1.34e |
| HOS-3906 | F1.34a: Las fichas y etiquetas declaran que ya muestran su error | MVP | 1 | - |
| HOS-3912 | F1.34b: Los interruptores de plataforma y la moderación de respuestas declaran su error | MVP | 1 | F1.34a |
| HOS-3909 | F1.34c: Conversaciones, importación, leads e IA declaran su error | MVP | 1 | F1.34a |
| HOS-3908 | F1.34d: Cobros e integraciones declaran su error | MVP | 1 | F1.34a |
| HOS-3916 | F1.34e: Los últimos casos declaran su error y la lista de pendientes queda vacía | MVP | 2 | F1.34b, F1.34c, F1.34d, F1.34f, F1.34g, F1.34h, F1.34i, F1.34j, F1.66 |
| HOS-3911 | F1.34f: Suscripciones, bajas y cuentas declaran que ya avisan su error | MVP | 1 | F1.34a |
| HOS-3914 | F1.34g: Roles, permisos, cotizaciones y patrocinios declaran que ya avisan su error | MVP | 1 | F1.34a |
| HOS-3915 | F1.34h: Puntos de interés, QR y catálogos declaran que ya avisan su error | MVP | 1 | F1.34a |
| HOS-3922 | F1.34i: Correos, boletín y usos de beneficios declaran que ya avisan su error | MVP | 1 | F1.34a |
| HOS-3917 | F1.34j: Listas de fichas y refresco del sitio declaran que ya avisan su error | MVP | 1 | F1.34a |
| HOS-3919 | F1.35: Los errores de la API que son culpa nuestra llegan a Sentry | MVP | 2 | F1.33, F1.35a |
| HOS-3918 | F1.35a: Lo que sale hacia Sentry no lleva datos de personas | MVP | 3 | F1.38 |
| HOS-3920 | F1.36: Un error que rompe una pantalla se reporta | MVP | 2 | F1.35a |
| HOS-3921 | F1.37: La pantalla de error habla en español, deja reintentar y se reporta | MVP | 2 | F1.27, F1.35 |
| HOS-3925 | F1.38: Desde un error del panel se llega al pedido de la API | MVP | 2 | - |
| HOS-3923 | F1.39: Los umbrales cruzados dejan de contar como errores en Sentry | V2 | 2 | - |
| HOS-3924 | F1.40: Aviso único de cambios sin guardar, también al cerrar la pestaña | MVP | 2 | - |
| HOS-3926 | F1.41: Salir de una edición con cambios pide confirmación | MVP | 2 | F1.40 |
| HOS-3933 | F1.42: Salir de un alta con datos cargados pide confirmación | MVP | 2 | F1.40, F1.24 |
| HOS-3930 | F1.43: Las altas y ediciones con formulario propio también avisan | MVP | 2 | F1.40 |
| HOS-3928 | F1.44: Cerrar un diálogo largo con datos cargados pide confirmación | MVP | 3 | F1.40 |
| HOS-3932 | F1.45a: Los diálogos de patrocinios, cotizaciones y catálogos preguntan al cerrar | MVP | 2 | F1.44 |
| HOS-3927 | F1.45b: Los diálogos de leads, credenciales, QR y fotos preguntan al cerrar | MVP | 2 | F1.45a |
| HOS-3942 | F1.45c: Los diálogos con motivo o traducción preguntan al cerrar | MVP | 2 | F1.45a |
| HOS-3929 | F1.45d: Los diálogos de envío y suspensión preguntan al cerrar, y el control queda completo | MVP | 2 | F1.45b, F1.45c |
| HOS-3931 | F1.46: La tabla distingue cargando, vacío, sin resultados y error | MVP | 2 | - |
| HOS-3935 | F1.47: Todas las listas del panel muestran el error y dejan reintentar | MVP | 2 | F1.46 |
| HOS-3934 | F1.48: Cambiar de página no deja la lista en blanco | MVP | 1 | F1.47 |
| HOS-3945 | F1.49: Elegir cuántas filas ver funciona en todas las listas | MVP | 2 | F1.47 |
| HOS-3943 | F1.50: Las listas muestran cuántos resultados hay y buscan desde 3 letras | MVP | 2 | F1.49 |
| HOS-3936 | F1.51: Ordenar una lista vuelve a la primera página | MVP | 1 | F1.47 |
| HOS-3939 | F1.52: Ordenar eventos por fecha funciona | MVP | 2 | F1.1b |
| HOS-3937 | F1.53: Después de guardar, la lista se actualiza sola | MVP | 2 | F1.1b |
| HOS-3938 | F1.54: Las pestañas de un alojamiento avisan si no cargaron | MVP | 2 | F1.46 |
| HOS-3950 | F1.55: Las galerías de locales, experiencias, eventos y posts avisan si no cargaron | MVP | 2 | F1.46 |
| HOS-3940 | F1.56: QR, comentarios, conversaciones y análisis avisan si no cargaron | MVP | 2 | F1.46 |
| HOS-3941 | F1.57: Selectores y diálogos de etiquetas avisan si no cargaron | MVP | 2 | F1.46 |
| HOS-3944 | F1.58: Aliados, preguntas frecuentes y contacto de organizador avisan si no cargaron | MVP | 2 | F1.46 |
| HOS-3946 | F1.59: Las tablas propias de cobros usan el mismo estado de error | MVP | 2 | F1.46 |
| HOS-3947 | F1.60a: Se puede pedir la lista de cotizaciones vigentes | MVP | 3 | F0.6 |
| HOS-3955 | F1.60b: La API del panel lista las cotizaciones vigentes | MVP | 1 | F1.60a |
| HOS-3948 | F1.61: La pantalla de tipos de cambio carga cotizaciones e historial | MVP | 2 | F1.60b, F1.46 |
| HOS-3951 | F1.62: Los filtros de conversaciones funcionan | MVP | 2 | F1.1b |
| HOS-3949 | F1.63: «Mis etiquetas» muestra tus etiquetas | MVP | 1 | F1.1b |
| HOS-3954 | F1.64: Aprobar, cancelar y activar patrocinios funciona | MVP | 1 | F1.1b |
| HOS-3957 | F1.65: Los precios de patrocinios se ven bien | MVP | 1 | F1.1b |
| HOS-3953 | F1.66: La página de diagnóstico muestra el estado real | MVP | 2 | F1.1b |
| HOS-3952 | F1.68: La API filtra eventos por destino | MVP | 2 | - |
| HOS-3961 | F1.74: Las promos muestran nombres y no códigos | MVP | 2 | F1.1b |
| HOS-3960 | F1.75: Escribir un correo directo no cuelga la pantalla | MVP | 3 | F1.1c |
| HOS-3959 | F1.76: Traducir con IA avisa cuando falló | MVP | 2 | F1.1c |
| HOS-3956 | F1.77: Traducir muestra que está trabajando y se puede seguir editando | V2 | 2 | F1.76 |
| HOS-3958 | F1.78: Rechazar los datos de un aliado no le borra lo que escribió | V2 | 2 | F1.1c |
| HOS-3969 | F1.79a: Los alojamientos de un dueño o un destino no se cortan en 20 | MVP | 2 | F0.1 |
| HOS-3963 | F1.79b: Las lecturas de proveedores no se cortan en 20 | MVP | 2 | F0.1 |
| HOS-3962 | F1.80a: Las búsquedas de proveedores respetan la página pedida | V2 | 2 | F1.79b |
| HOS-3964 | F1.80b: Las lecturas sin tamaño de promos y patrocinios quedan resueltas | V2 | 2 | F0.1 |
| HOS-3966 | F1.81: El control de llamadas también mira el método | MVP | 3 | F1.64, F1.60b, F1.66, F1.19b |
| HOS-3967 | F1.82a: Se puede extraer el contrato de cada ruta del panel | MVP | 3 | - |
| HOS-3965 | F1.82b: La API publica qué acepta y qué devuelve cada ruta del panel | MVP | 1 | F1.82a, F1.60b |
| HOS-3980 | F1.83: El control avisa si una pantalla manda un filtro que la API no conoce | MVP | 2 | F1.81, F1.82b, F1.62 |
| HOS-3978 | F1.84a: El control compara la respuesta que la pantalla declara | MVP | 3 | F1.83, F1.61 |
| HOS-3968 | F1.84b: El control también mira cómo se lee la respuesta después del pedido | MVP | 3 | F1.84a, F1.63 |
| HOS-3970 | F1.85a: El control compara los envíos que se pueden leer | MVP | 3 | F1.83 |
| HOS-3971 | F1.85b: Los envíos que no se pueden comparar quedan publicados en una lista | MVP | 2 | F1.85a |
| HOS-3974 | F1.85c: Las listas de llamadas sin comparar sólo pueden achicarse | MVP | 2 | F1.85b, F1.84b |
| HOS-3972 | F1.86a: Se puede comparar un formulario con lo que la API acepta | MVP | 3 | F1.82b |
| HOS-3976 | F1.86b: Un campo que la API no conoce rompe el CI en fichas y usuarios | MVP | 2 | F1.86a, F1.5, F1.10, F1.12, F1.13, F1.9 |
| HOS-3973 | F1.86c: Un campo que la API no conoce rompe el CI en eventos y posts | MVP | 2 | F1.86b, F1.3, F1.7, F1.8, F1.19a, F1.17 |
| HOS-3977 | F1.86d: Un campo que la API no conoce rompe el CI en todas las altas comunes | MVP | 2 | F1.86c |
| HOS-3975 | F1.87a: Comparar los envíos del catálogo de cobros con la API | V2 | 2 | F1.85b |
| HOS-3981 | F1.87b: Comparar los envíos sobre suscripciones y conciliación con la API | V2 | 2 | F1.85b |
| HOS-3996 | F1.87c: Comparar los envíos de referidos, devoluciones y vigilancia con la API | V2 | 2 | F1.85b |
| HOS-3979 | F1.88a: Comparar los envíos de alojamientos y fotos con la API | V2 | 2 | F1.85b |
| HOS-3990 | F1.88b: Comparar los envíos de locales, preguntas y fábricas con la API | V2 | 2 | F1.85b |
| HOS-3982 | F1.88c: Comparar los envíos de etiquetas con la API | V2 | 2 | F1.85b |
| HOS-3983 | F1.88d: Comparar los envíos de moderación con la API | V2 | 2 | F1.85b |
| HOS-3984 | F1.89a: Comparar los envíos de correo y boletín con la API | V2 | 2 | F1.85b |
| HOS-3986 | F1.89b: Comparar los envíos de aliados, QR y estadísticas con la API | V2 | 2 | F1.85b |
| HOS-3985 | F1.90a: Comparar los envíos de usuarios e integraciones con la API | V2 | 2 | F1.85b |
| HOS-3987 | F1.90b: Comparar los envíos de flags, tours y novedades con la API | V2 | 2 | F1.85b |
| HOS-3988 | F1.91: No se usan los carteles nativos del navegador | V2 | 2 | - |
| HOS-3992 | F1.92: El CLAUDE.md del panel dice cómo se trabaja de verdad | MVP | 2 | F1.33, F1.42, F1.47, F1.86d |
| HOS-3989 | F1.93a: Cierre: alta y edición de fichas y usuarios guardan todo | MVP | 2 | F1.86b, F1.23b, F1.14, F1.28, F1.2 |
| HOS-3991 | F1.93b: Cierre: alta y edición de eventos y posts guardan todo | MVP | 2 | F1.86c, F1.18, F1.4 |
| HOS-3994 | F1.93c: Cierre: alta y edición de catálogos guardan todo | MVP | 2 | F1.86d |
| HOS-3993 | F1.93d: Cierre: pantallas y listas que estaban rotas funcionan | MVP | 2 | F1.48, F1.50, F1.51, F1.52, F1.53, F1.61, F1.62, F1.63, F1.64, F1.65, F1.66, F1.68, F1.74, F1.79a, F1.79b, F1.19b |
| HOS-3995 | F1.93e: Cierre de la fase: los errores se ven y la evidencia está completa | MVP | 2 | F1.93a, F1.93b, F1.93c, F1.93d, F1.16, F1.21, F1.26, F1.32, F1.36, F1.37, F1.38, F1.41, F1.42, F1.43, F1.45d, F1.54, F1.55, F1.56, F1.57, F1.58, F1.59, F1.75, F1.76, F1.84b, F1.85b, F1.81, F1.92, F1.85c |

## F2. Moderación

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-4141 | F2.1a: una reseña de destino ya resuelta por otro no se pisa en silencio | MVP | 3 | - |
| HOS-4137 | F2.1b: una reseña de alojamiento ya resuelta por otro no se pisa en silencio | MVP | 2 | F2.1a |
| HOS-4135 | F2.1c: una reseña de locales ya resuelta por otro no se pisa en silencio | MVP | 2 | F2.1d |
| HOS-4136 | F2.1d: la moderación común de locales y experiencias sabe avisar que otro ya resolvió | MVP | 2 | F2.1a |
| HOS-4139 | F2.1e: una reseña de experiencias ya resuelta por otro no se pisa en silencio | MVP | 2 | F2.1d |
| HOS-4138 | F2.2: la API no acepta rechazar una reseña o una respuesta sin motivo | MVP | 1 | F2.1a, F2.2a, F2.2b |
| HOS-4142 | F2.2a: rechazar la respuesta de un dueño en un alojamiento pide el motivo | MVP | 2 | F3.55a |
| HOS-4140 | F2.2b: rechazar reseñas y respuestas de locales y experiencias pide el motivo | MVP | 2 | F3.55a |
| HOS-4148 | F2.2c: rechazar una reseña de oficio pide el motivo | MVP | 2 | F3.55a |
| HOS-4143 | F2.3a: un video ya resuelto por otro avisa en vez de pisarse | MVP | 3 | F2.1a |
| HOS-4151 | F2.3b: la cola de videos dice de qué ficha es cada uno y cuántos hay | MVP | 3 | - |
| HOS-4145 | F2.4: cada foto guarda quién la cargó, quién la revisó y por qué se rechazó | MVP | 2 | - |
| HOS-4144 | F2.5: al cargar una foto queda registrado quién la cargó | MVP | 2 | F2.4 |
| HOS-4146 | F2.6: la API lista las fotos que esperan aprobación en las tres verticales | MVP | 3 | F2.4 |
| HOS-4147 | F2.7: la API permite aprobar o rechazar una foto y actualiza la ficha pública | MVP | 3 | F2.5, F2.6, F2.1a, F2.21a |
| HOS-4149 | F2.8: queda definido si quien cargó una foto puede aprobarla | MVP | 1 | F2.11 |
| HOS-4154 | F2.9: existe una pieza única para decidir sobre algo pendiente | MVP | 3 | F3.55a |
| HOS-4152 | F2.10: los videos pendientes se ven, se aprueban y se rechazan desde el panel | MVP | 3 | F2.3a, F2.3b, F2.9, F2.21c |
| HOS-4150 | F2.11: las fotos pendientes se ven, se aprueban y se rechazan desde el panel | MVP | 3 | F2.7, F2.9 |
| HOS-4153 | F2.12a: las reseñas de destinos y alojamientos pendientes se resuelven en una cola | MVP | 3 | F2.1b, F2.2, F2.9, F2.21b |
| HOS-4155 | F2.12b: las reseñas de locales y experiencias entran en la misma cola | MVP | 2 | F2.12a, F2.12c, F2.1c, F2.1e |
| HOS-4156 | F2.12c: las reseñas de locales y experiencias se listan de la más vieja a la más nueva | MVP | 2 | - |
| HOS-4158 | F2.13: la solapa de reseñas de un alojamiento muestra sólo datos reales | MVP | 2 | F3.55a |
| HOS-4159 | F2.14: desde un destino se llega a sus reseñas | MVP | 1 | F2.12a |
| HOS-4162 | F2.14b: desde un alojamiento se ven y se corrigen sus reseñas | MVP | 1 | F2.12a, F2.13 |
| HOS-4157 | F2.15: el número de cosas por moderar deja de contar todos los alojamientos | MVP | 2 | - |
| HOS-4161 | F2.16: las pantallas sin entrada se alcanzan desde el menú de hoy | MVP | 1 | F3.55a |
| HOS-4171 | F2.17: desaparece la pantalla de atribución de tags, que siempre está vacía | MVP | 1 | - |
| HOS-4160 | F2.18a: se puede bloquear una cuenta con motivo y se cierran sus sesiones | MVP | 3 | F3.55a, F2.9, F2.21a |
| HOS-4172 | F2.18b: se puede desbloquear una cuenta desde la ficha | MVP | 1 | F2.18a |
| HOS-4170 | F2.19: los filtros de suscripciones quedan en la dirección | MVP | 2 | - |
| HOS-4163 | F2.20: la ficha de un usuario enlaza a todo lo suyo, ya filtrado | MVP | 2 | F2.20a, F2.20b, F2.20c |
| HOS-4164 | F2.20a: la lista de alojamientos se puede abrir con los de un solo dueño | MVP | 1 | F3.55a |
| HOS-4165 | F2.20b: las suscripciones se pueden filtrar por una persona exacta | MVP | 2 | F2.19 |
| HOS-4169 | F2.20c: las conversaciones se pueden filtrar por un huésped registrado | MVP | 2 | F1.62 |
| HOS-4166 | F2.21a: al bloquear una cuenta queda registrado qué cambió de verdad | MVP | 2 | F7.56 |
| HOS-4167 | F2.21b: al decidir sobre una reseña queda registrado qué cambió de verdad | MVP | 2 | F2.21a, F2.1a, F2.1b, F2.1c, F2.1e |
| HOS-4168 | F2.21c: al decidir sobre un video queda registrado qué cambió de verdad | MVP | 1 | F2.21a, F2.3a |

## F3. Limpieza, un solo idioma y funciones

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-3626 | F3.1: El menú y la portada de Marketing ya no muestran Redes | MVP | 1 | - |
| HOS-3630 | F3.2: Se borran del panel el tablero y los posts de redes | MVP | 2 | F3.1 |
| HOS-3627 | F3.3: Se borran del panel los catálogos, credenciales y ajustes de redes | MVP | 2 | F3.2 |
| HOS-3624 | F3.4: La API ya no acepta borradores del GPT de redes | MVP | 2 | - |
| HOS-3623 | F3.5: Se apaga y se borra el cron que publicaba en redes | MVP | 2 | - |
| HOS-3625 | F3.6: Se borran las rutas admin de redes de la API | MVP | 2 | F3.3, F3.4 |
| HOS-3631 | F3.7: Se borran la bóveda de claves de redes y su variable de entorno | MVP | 3 | F3.5, F3.6 |
| HOS-3635 | F3.8: Las migraciones de datos viejas de redes quedan como historial inerte | MVP | 2 | - |
| HOS-3628 | F3.9: El seed ya no carga el catálogo de redes | MVP | 1 | F3.8 |
| HOS-3629 | F3.10: Se borran los servicios de redes | MVP | 2 | F3.7 |
| HOS-3633 | F3.11: Se borran los modelos de base de datos de redes | MVP | 1 | F3.9, F3.10 |
| HOS-3632 | F3.12: Se borran los contratos de datos de redes | MVP | 2 | F3.11 |
| HOS-3636 | F3.13: Se borran los textos de redes en los tres idiomas | MVP | 2 | F3.12 |
| HOS-3634 | F3.14: Se retiran los 24 permisos de redes | MVP | 3 | F3.10 |
| HOS-3637 | F3.15: Se borran la documentación y el GPT de redes y se comprueba que no quede nada | MVP | 1 | F3.13, F3.14 |
| HOS-3638 | F3.17: Se eliminan de la base las 20 tablas de redes | V2 | 3 | F3.15 |
| HOS-3639 | F3.19: El acceso al panel se pierde al perder el rol | MVP | 2 | - |
| HOS-3640 | F3.20: Ningún otro rol conserva el permiso de entrar al panel | MVP | 2 | F3.19 |
| HOS-3642 | F3.21: El panel no deja dar acceso administrativo a otros roles | MVP | 2 | F3.19, F3.55a |
| HOS-3643 | F3.22: El panel sólo conoce dos roles | MVP | 2 | F3.19, F3.27 |
| HOS-3641 | F3.23: Se borran los tableros de anfitrión y editor | MVP | 2 | F3.22 |
| HOS-3650 | F3.24: Se borran las tarjetas que sólo usaban anfitriones y editores | MVP | 2 | F3.23 |
| HOS-3644 | F3.25: Se borran las consultas de datos de anfitrión y editor | MVP | 1 | F3.24 |
| HOS-3646 | F3.26: Se borra Mis alojamientos y la lista deja de redirigir | MVP | 2 | F3.23 |
| HOS-3647 | F3.27: Se borran las recorridas guiadas de anfitrión y editor | MVP | 2 | - |
| HOS-3645 | F3.28: Se borra el panel del patrocinador | MVP | 1 | - |
| HOS-3651 | F3.29: Se borra la configuración de pestañas que nadie lee y la regla de plan del alta | MVP | 2 | F3.22 |
| HOS-3649 | F3.30a: Se borran las listas y tablas virtualizadas | MVP | 2 | - |
| HOS-3656 | F3.30b: Se borran las acciones masivas sin uso, los ejemplos y la tabla persistente | MVP | 2 | F3.30a |
| HOS-3648 | F3.31: Se borra el segundo sistema de validación de formularios | MVP | 2 | - |
| HOS-3653 | F3.32: Se borra la caché "inteligente" y su monitor | MVP | 1 | - |
| HOS-3654 | F3.33: Se borran los mapas y las funciones viejas de alojamientos | MVP | 2 | - |
| HOS-3657 | F3.34: Se borran las utilidades sueltas sin uso | MVP | 1 | - |
| HOS-3652 | F3.35a: Se borran los diseños de formulario reemplazados | MVP | 2 | - |
| HOS-3665 | F3.35b: Se borra la vista de ficha reemplazada | MVP | 1 | - |
| HOS-3655 | F3.35c: Se borran campos y utilidades sueltas de formulario | MVP | 1 | - |
| HOS-3661 | F3.36: Se borran las fábricas sin uso y las llamadas a rutas que no existen | MVP | 2 | F3.30b |
| HOS-3660 | F3.37: Se borran el formulario y las tarjetas de gastronomía que nadie muestra | MVP | 1 | - |
| HOS-3668 | F3.38: Se borran los manejadores de error y las piezas de diseño duplicadas | MVP | 2 | - |
| HOS-3658 | F3.39a: Se borran las piezas de etiquetas que nadie muestra | MVP | 2 | - |
| HOS-3659 | F3.39b: Se borran piezas sueltas de conversaciones, usuarios, destinos y cobros | MVP | 2 | - |
| HOS-3663 | F3.40: Se borran los tests que prueban una copia de la pantalla | MVP | 1 | F3.30b |
| HOS-3662 | F3.41: El admin declara sólo las dependencias que usa | MVP | 2 | F3.30b, F3.33, F3.35a, F3.35b, F3.35c, F3.38 |
| HOS-3664 | F3.42: Se sacan las pestañas de eventos que llevan a pantallas vacías | MVP | 2 | - |
| HOS-3670 | F3.43a: Sale la variable que simulaba un actor | MVP | 1 | - |
| HOS-3667 | F3.43b: Se borran los índices que nadie importa | MVP | 2 | F3.31, F3.32, F3.33, F3.34, F3.35a, F3.35b, F3.35c, F3.36, F3.37, F3.38, F3.39a, F3.39b |
| HOS-3676 | F3.44: La documentación del panel describe el panel que existe | MVP | 2 | F3.36, F1.92 |
| HOS-3666 | F3.50: El panel se abre siempre en castellano y no ofrece otro idioma | MVP | 2 | - |
| HOS-3671 | F3.51: Se borran el proveedor de idioma y la espera de las pantallas de cobros | MVP | 2 | F3.50 |
| HOS-3669 | F3.52: Salen las variables de idioma del build del panel | MVP | 2 | F3.51 |
| HOS-3672 | F3.53a: Cuatro tarjetas de cobros dejan de cargar inglés y portugués | MVP | 2 | F3.51 |
| HOS-3673 | F3.53b: Estadísticas públicas, grabación y seguimiento cargan sólo castellano | MVP | 2 | F3.51 |
| HOS-3679 | F3.53c: Los tests del panel dejan de leer textos en inglés y portugués | MVP | 2 | F3.53a, F3.53b |
| HOS-3674 | F3.55a: Los controles aceptan textos del panel sólo en castellano | MVP | 2 | - |
| HOS-3677 | F3.55b: Se borran los textos del panel en inglés y portugués | MVP | 2 | F3.1, F3.53c, F3.55a |
| HOS-3675 | F3.56a: Existe una entrada de textos sólo en castellano para el panel | MVP | 3 | F3.55b |
| HOS-3682 | F3.56b: Los componentes y utilidades del panel usan la entrada en castellano | MVP | 2 | F3.56a |
| HOS-3683 | F3.56c: Las pantallas del panel usan la entrada en castellano y nada vuelve atrás | MVP | 2 | F3.56b |
| HOS-3680 | F3.57a: El panel acepta etiquetas de una sola cadena | MVP | 3 | F3.24 |
| HOS-3678 | F3.57b: El menú, las secciones y las acciones se escriben una sola vez | MVP | 2 | F3.1, F3.26, F3.29, F3.57a |
| HOS-3681 | F3.58a: Los tableros se escriben sólo en castellano | MVP | 2 | F3.25, F3.57a |
| HOS-3684 | F3.58b: Las recorridas se escriben sólo en castellano | MVP | 2 | F3.57a |
| HOS-3685 | F3.58c: Desaparece la forma de tres idiomas de las etiquetas | MVP | 2 | F3.57b, F3.58a, F3.58b |
| HOS-3694 | F3.60: Un flag borrado deja de estar prendido y su clave se puede reusar | MVP | 2 | - |
| HOS-3686 | F3.61: Los flags se evalúan bien por usuario y por rol, con valor por defecto | MVP | 3 | F3.60 |
| HOS-3687 | F3.62: El historial de un flag se puede leer y no muestra valores | MVP | 2 | F3.60 |
| HOS-3688 | F3.72: Cada cambio de un flag queda registrado con quién y qué campos | MVP | 2 | F3.62 |
| HOS-3690 | F3.63: Existe el primer flag real: el botón de reportar un problema | MVP | 2 | F3.61 |
| HOS-3696 | F3.64: El panel puede preguntar qué flags están prendidos | MVP | 2 | F3.61 |
| HOS-3692 | F3.65: La lista de funciones funciona, en castellano y desde el menú | MVP | 3 | F3.55a, F3.61, F3.72 |
| HOS-3689 | F3.66: Se puede crear y editar una función viendo los errores | MVP | 3 | F3.65 |
| HOS-3693 | F3.67: La ficha de una función muestra su historial y permite borrarla | MVP | 2 | F3.65 |
| HOS-3691 | F3.68: La API deja de aceptar reportes cuando la función está apagada | MVP | 1 | F3.63 |
| HOS-3700 | F3.69a: La web avisa que los reportes están pausados en lugar de abrir el formulario | MVP | 2 | F3.63 |
| HOS-3698 | F3.69b: La página de reportes también se pausa | MVP | 2 | F3.69a |
| HOS-3695 | F3.70: El panel deja de mostrar el reporte cuando la función está apagada | MVP | 2 | F3.63, F3.64, F3.65 |
| HOS-3699 | F3.71: La guía explica cómo agregar y retirar una función | MVP | 1 | F3.66, F3.67, F3.68, F3.69b, F3.70 |
| HOS-3697 | F3.73: Se eligen más funciones para manejar desde el panel | V2 | 2 | F3.71 |
| HOS-3705 | F3.80a: Se puede listar qué archivos del panel no usa nadie | MVP | 3 | - |
| HOS-3702 | F3.80b: Se puede listar qué dependencias del panel no usa nadie | MVP | 2 | F3.80a |
| HOS-3704 | F3.80c: CI rechaza archivos y dependencias sin uso en el panel | MVP | 2 | F3.3, F3.25, F3.26, F3.28, F3.29, F3.41, F3.43b, F3.70, F3.80b |
| HOS-3701 | F3.82: El control también mira las exportaciones sin uso | V2 | 3 | F3.80c, F5.89 |
| HOS-3703 | F3.83: Los tests nuevos van en `test/` y CI lo exige | MVP | 2 | - |

## F4. TanStack al día

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-4273 | F4.1: El formulario de entidad queda cubierto por un test que guarda, cancela y reinicia | MVP | 2 | F1.21 |
| HOS-4269 | F4.2: Las tablas respetan el orden que manda el servidor | MVP | 2 | - |
| HOS-4272 | F4.3: Las pruebas corren en la versión que el código declara | MVP | 1 | - |
| HOS-4270 | F4.4: Query queda en la última versión estable, igual en admin y mobile | MVP | 2 | F4.3 |
| HOS-4271 | F4.5: El panel corre sobre Start y Router estables | MVP | 3 | F4.4, F3.41 |
| HOS-4274 | F4.6: Otro sitio no puede disparar funciones del panel con tu sesión | MVP | 2 | F4.5 |
| HOS-4275 | F4.7: Los comentarios del arranque dicen la verdad y las devtools muestran algo | MVP | 2 | F4.6 |
| HOS-4276 | F4.8: Los formularios dejan de depender de detalles internos de la librería | MVP | 2 | F4.1 |
| HOS-4277 | F4.9: Los puntajes de calidad leen el formulario por la puerta común | MVP | 1 | F4.8 |
| HOS-4281 | F4.10a: Los errores de campo se leen igual en contenido, campañas y cuenta | MVP | 2 | F4.8 |
| HOS-4278 | F4.10b: Los errores de campo se leen igual en bloqueos, cotizaciones y partners | MVP | 1 | F4.8 |
| HOS-4279 | F4.10c: Los formularios de códigos promocionales no dependen de tipos internos de la librería | MVP | 2 | F4.1 |
| HOS-4280 | F4.10d: Los formularios de planes y complementos no dependen de tipos internos de la librería | MVP | 2 | F4.1 |
| HOS-4282 | F4.10e: Los formularios de etiquetas, partners, referidos y avisos de pago quedan listos para subir | MVP | 2 | F4.10b |
| HOS-4290 | F4.10f: Un motivo o una respuesta que no se pudo enviar no se pierde | MVP | 2 | F4.8, F4.10b |
| HOS-4285 | F4.10g: Códigos QR, moderación de textos y campañas no pierden lo cargado si falla el guardado | MVP | 1 | F4.10a |
| HOS-4289 | F4.11: Los formularios de todo el panel corren sobre Form 1.x | MVP | 3 | F4.7, F4.9, F4.10a, F4.10b, F4.10c, F4.10d, F4.10e, F4.10f, F4.10g, F1.86d, F1.21, F1.41, F1.42, F1.44, F3.3, F3.37 |
| HOS-4283 | F4.12: Apretar Guardar con un dato inválido siempre avisa y lleva al campo | MVP | 3 | F4.11, F4.10f, F1.26, F1.27, F1.44, F1.45c |
| HOS-4286 | F4.12b: Regalar días de prueba dice qué dato está mal y no pierde el motivo | MVP | 2 | F4.12 |
| HOS-4284 | F4.13a: Los formularios de planes y precios avisan qué dato falta | MVP | 2 | F4.12b, F1.43, F1.45d |
| HOS-4296 | F4.13i: El editor de precio de un plan avisa qué falta y nunca escribe sin confirmar | MVP | 1 | F4.12b, F1.43, F1.45d |
| HOS-4287 | F4.13b: Los formularios de códigos promocionales y referidos avisan qué dato falta | MVP | 2 | F4.12b, F1.43, F1.45d |
| HOS-4291 | F4.13c: Los formularios de plazos, migraciones, avisos de pago y cotizaciones avisan qué falta | MVP | 2 | F4.12b, F1.43, F1.45d |
| HOS-4288 | F4.13d: Los formularios de conversaciones y solicitudes de partners avisan qué dato falta | MVP | 1 | F4.12b, F1.43, F1.45d |
| HOS-4295 | F4.13k: Los formularios de moderación y ubicación avisan qué falta y no pierden el motivo | MVP | 2 | F4.12b, F1.43, F1.45d, F4.10f |
| HOS-4300 | F4.13e: Los formularios de categorías de proveedores y tipos de partner avisan qué dato falta | MVP | 2 | F4.12b, F1.43, F1.45d |
| HOS-4292 | F4.13l: Los formularios de etiquetas avisan qué dato falta | MVP | 1 | F4.12b, F1.43, F1.45d |
| HOS-4294 | F4.13f: Los formularios de integraciones, partners y códigos QR avisan qué dato falta | MVP | 2 | F4.12b, F1.43, F1.45d |
| HOS-4293 | F4.13j: El formulario de envíos programados avisa qué falta y respeta la hora elegida | MVP | 1 | F4.12b, F1.43, F1.45d |
| HOS-4297 | F4.13g: Los formularios de bloques, estadísticas públicas y WhatsApp avisan qué falta | MVP | 2 | F4.12b, F1.43, F1.45d |
| HOS-4305 | F4.13h: Los formularios de IA, moderación de textos, campañas y perfil avisan qué falta | MVP | 2 | F4.12b, F1.43, F1.45d |
| HOS-4298 | F4.14: Nadie puede volver a esquivar la puerta común de formularios | MVP | 1 | F4.13a, F4.13b, F4.13c, F4.13d, F4.13e, F4.13f, F4.13g, F4.13h, F4.13i, F4.13j, F4.13k, F4.13l |
| HOS-4304 | F4.15: Las tablas de sponsoreos dejan de ofrecer un orden que no funciona | MVP | 2 | F4.2 |
| HOS-4299 | F4.16: Promociones, cotizaciones, flags y códigos QR dejan de ofrecer un orden falso | MVP | 1 | F4.15, F3.28, F3.65 |
| HOS-4309 | F4.17: El servidor del panel corre sobre Nitro estable | MVP | 3 | F4.7, F4.11 |
| HOS-4301 | F4.20: Las tablas del panel tienen una sola puerta a la librería | V2 | 2 | F4.15, F3.30a, F3.30b |
| HOS-4302 | F4.21a: Las tablas de conversaciones, ubicaciones y WhatsApp usan la puerta común | V2 | 2 | F4.20 |
| HOS-4303 | F4.21b: Las tablas de integraciones usan la puerta común | V2 | 2 | F4.20 |
| HOS-4308 | F4.21c: Las tablas de catálogos usan la puerta común | V2 | 1 | F4.20 |
| HOS-4307 | F4.22: El panel corre sobre Table 9 | V2 | 3 | F4.21a, F4.21b, F4.21c, F4.17 |
| HOS-4310 | F4.24: Los datos de una pantalla se pueden cargar en el servidor sin mezclar sesiones | V2 | 3 | F4.5, F6.9d |
| HOS-4306 | F4.23: Prueba medida: cargar datos en el servidor en una pantalla | V2 | 2 | F4.24 |

## F5. Unificar pantallas, datos y seguridad

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-4321 | F5.1: Se sabe cuánto pesa abrir el panel, con el número guardado en el repo | MVP | 2 | F4.5 |
| HOS-4315 | F5.2: Se sabe cuántos pedidos hace cada pantalla importante | MVP | 2 | - |
| HOS-4312 | F5.3: Se sabe cuánto código casi igual hay y ya no puede crecer | MVP | 2 | F3.80c |
| HOS-4318 | F5.4: El panel detecta cuando la API responde algo distinto de lo esperado | MVP | 3 | - |
| HOS-4317 | F5.5: Una respuesta con formato inesperado llega a Sentry una sola vez | MVP | 3 | F5.4, F4.4, F1.35 |
| HOS-4313 | F5.6: Si la sesión vence mientras cargabas datos, el panel lo dice y no los pierde | MVP | 2 | F5.5 |
| HOS-4314 | F5.9: Ninguna llamada nueva a la API puede quedar sin validar | MVP | 2 | F5.4, F1.81 |
| HOS-4316 | F5.10a: Las devoluciones validan lo que responde la API | MVP | 3 | F5.9, F5.5 |
| HOS-4319 | F5.10l: Las listas de devoluciones validan lo que responde la API | MVP | 1 | F5.9, F5.5 |
| HOS-4320 | F5.10b: La conciliación valida lo que responde la API y avisa si no se pudo leer | MVP | 3 | F5.9, F5.5 |
| HOS-4322 | F5.10q: Los plazos de cobro y de verticales validan lo que responde la API | MVP | 2 | F5.9, F5.5 |
| HOS-4323 | F5.10u: La vigilancia del proveedor y las listas de conciliación validan lo que responde la API | MVP | 2 | F5.9, F5.5 |
| HOS-4325 | F5.10c: Cancelar o pausar una suscripción valida la respuesta y avisa si no se pudo leer | MVP | 2 | F5.9, F5.5 |
| HOS-4324 | F5.10r: Cambiar de plan o revocar valida la respuesta y avisa si no se pudo leer | MVP | 3 | F5.9, F5.5 |
| HOS-4326 | F5.10d: Los accesos regalados validan la respuesta y avisan si no se pudo leer | MVP | 3 | F5.9, F5.5 |
| HOS-4335 | F5.10s: Los códigos promocionales validan la respuesta y avisan si no se pudo leer | MVP | 1 | F5.9, F5.5 |
| HOS-4327 | F5.10t: Los referidos validan la respuesta y avisan si no se pudo leer | MVP | 2 | F5.9, F5.5 |
| HOS-4330 | F5.10e: Las acciones sobre usuarios validan lo que responde la API | MVP | 2 | F5.9, F5.5 |
| HOS-4329 | F5.10f: Las lecturas de conversaciones validan lo que responde la API | MVP | 1 | F5.9, F5.5 |
| HOS-4331 | F5.10x: Responder, archivar o borrar una conversación valida lo que responde la API | MVP | 2 | F5.9, F5.5, F5.10f |
| HOS-4328 | F5.10g: La gestión de partners valida lo que responde la API | MVP | 2 | F5.9, F5.5 |
| HOS-4334 | F5.10v: Las menciones de partners validan lo que responde la API | MVP | 1 | F5.9, F5.5 |
| HOS-4337 | F5.10h: La administración de funciones valida lo que responde la API | MVP | 1 | F5.9, F5.5, F3.64, F3.65 |
| HOS-4333 | F5.10m: La configuración y el uso de IA validan lo que responde la API | MVP | 2 | F5.9, F5.5 |
| HOS-4332 | F5.10n: Las claves, modelos y textos de IA validan lo que responde la API | MVP | 2 | F5.9, F5.5, F5.10m |
| HOS-4356 | F5.10o: Las tareas programadas validan la respuesta y no se disparan dos veces | MVP | 2 | F5.9, F5.5 |
| HOS-4342 | F5.10p: Las cotizaciones validan lo que responde la API | MVP | 2 | F5.9, F5.5, F1.61 |
| HOS-4336 | F5.10i: El catálogo de planes y complementos usa la misma puerta | V2 | 3 | F5.9, F5.5 |
| HOS-4340 | F5.10w: Las migraciones de plan y los pagos tardíos usan la misma puerta | V2 | 2 | F5.9, F5.5 |
| HOS-4338 | F5.10j: Alojamientos, venues y experiencias validan sus acciones propias | V2 | 2 | F5.9, F5.5, F5.37, F5.32a, F5.33a |
| HOS-4339 | F5.10k: Integraciones, QR, estadísticas y comunicación validan sus respuestas | V2 | 3 | F5.9, F5.5 |
| HOS-4343 | F5.11: Una entidad se define en un solo archivo y de ahí salen sus consultas (caso: comodidades) | MVP | 3 | F5.5 |
| HOS-4341 | F5.12: El estado de las páginas de entidad sale de la definición (caso: comodidades) | MVP | 2 | F5.11 |
| HOS-4344 | F5.13: Alta, ficha y edición salen de un molde único (caso: comodidades) | MVP | 3 | F5.12, F1.26, F1.27, F1.41, F1.42 |
| HOS-4350 | F5.14: La lista y el borrado de una entidad salen de la definición (caso: comodidades) | MVP | 2 | F5.12, F1.48 |
| HOS-4349 | F5.15: El alta usa el mismo formulario que la edición | MVP | 3 | F5.13, F4.11 |
| HOS-4345 | F5.16a: Las consultas de características salen de su definición | MVP | 2 | F5.12 |
| HOS-4352 | F5.16b: Las pantallas de características usan el molde común | MVP | 2 | F5.16a, F5.13, F5.14 |
| HOS-4346 | F5.17a: Las consultas de atracciones salen de su definición | MVP | 2 | F5.12 |
| HOS-4347 | F5.17b: Las pantallas de atracciones usan el molde común | MVP | 2 | F5.17a, F5.13, F5.14 |
| HOS-4348 | F5.18a: Las consultas de lugares de eventos salen de su definición | MVP | 2 | F5.12 |
| HOS-4354 | F5.18b: Las pantallas de lugares de eventos usan el molde común | MVP | 2 | F5.18a, F5.13, F5.14, F1.3 |
| HOS-4351 | F5.19a: Las consultas de organizadores de eventos salen de su definición | MVP | 2 | F5.12 |
| HOS-4353 | F5.19b: Las pantallas de organizadores de eventos usan el molde común | MVP | 2 | F5.19a, F5.13, F5.14 |
| HOS-4363 | F5.20a: Las consultas de sponsors salen de su definición | MVP | 2 | F5.12 |
| HOS-4358 | F5.20b: Las pantallas de sponsors usan el molde común | MVP | 2 | F5.20a, F5.13, F5.14 |
| HOS-4355 | F5.21a: Las consultas de puntos de interés salen de su definición | MVP | 3 | F5.12 |
| HOS-4360 | F5.21b: Las pantallas de puntos de interés usan el molde común | MVP | 2 | F5.21a, F5.13, F5.14 |
| HOS-4357 | F5.22a: Las consultas de posts salen de su definición | MVP | 2 | F5.12 |
| HOS-4359 | F5.22b: Las pantallas de posts usan el molde común | MVP | 2 | F5.22a, F5.13, F5.14 |
| HOS-4361 | F5.23a: Las consultas de eventos salen de su definición | MVP | 2 | F5.12 |
| HOS-4364 | F5.23b: Las pantallas de eventos usan el molde común | MVP | 2 | F5.23a, F5.13, F5.14 |
| HOS-4368 | F5.24a: Las consultas de destinos salen de su definición | MVP | 2 | F5.12 |
| HOS-4362 | F5.24b: Las pantallas de destinos usan el molde común | MVP | 2 | F5.24a, F5.13, F5.14 |
| HOS-4365 | F5.29a: Las consultas de usuarios salen de su definición | MVP | 2 | F5.12 |
| HOS-4378 | F5.29b: Las pantallas de usuarios usan el molde común | MVP | 3 | F5.29a, F5.13, F5.14 |
| HOS-4367 | F5.30a: Las consultas de proveedores salen de su definición | MVP | 2 | F5.12 |
| HOS-4370 | F5.30b: Las pantallas de proveedores usan el molde común | MVP | 2 | F5.30a, F5.13, F5.14 |
| HOS-4366 | F5.31a: Las consultas de partners salen de su definición | MVP | 2 | F5.12 |
| HOS-4369 | F5.31b: Las pantallas de partners usan el molde común | MVP | 3 | F5.31a, F5.13, F5.14 |
| HOS-4371 | F5.37: La fábrica de alojamientos, locales y experiencias recibe la definición de entidad | MVP | 2 | F5.12 |
| HOS-4373 | F5.32a: Las consultas de venues salen de su definición | MVP | 2 | F5.37 |
| HOS-4375 | F5.32b: Las pantallas de venues usan el molde común | MVP | 3 | F5.32a, F5.13, F5.14 |
| HOS-4376 | F5.33a: Las consultas de experiencias salen de su definición | MVP | 2 | F5.37, F5.32a |
| HOS-4372 | F5.33b: Las pantallas de experiencias usan el molde común | MVP | 3 | F5.33a, F5.13, F5.14, F5.32b |
| HOS-4377 | F5.34a: Las consultas de alojamientos salen de su definición | MVP | 3 | F5.12 |
| HOS-4374 | F5.34b: Las pantallas de alojamientos usan el molde común | MVP | 3 | F5.34a, F5.13, F5.14, F5.15, F1.14, F1.23b, F1.28, F3.29 |
| HOS-4379 | F5.35: Nadie puede volver a copiar los hooks de una entidad | MVP | 2 | F5.16a, F5.17a, F5.18a, F5.19a, F5.20a, F5.21a, F5.22a, F5.23a, F5.24a, F5.29a, F5.30a, F5.31a, F5.32a, F5.33a, F5.34a |
| HOS-4385 | F5.36: Hay una guía corta para sumar una página al panel | MVP | 1 | F5.13, F5.14, F5.40, F5.44 |
| HOS-4382 | F5.40: Los catálogos simples tienen un molde: tabla y diálogo (caso: tipos de partner) | MVP | 3 | F5.11, F4.13e, F1.44, F1.46 |
| HOS-4384 | F5.41: Las categorías de proveedores usan el molde de catálogo | MVP | 2 | F5.40 |
| HOS-4381 | F5.42d: Los contratos de etiquetas del sistema e internas se comparten con el panel | MVP | 1 | F5.5 |
| HOS-4380 | F5.42e: Los contratos de etiquetas de posts y términos de moderación se comparten con el panel | MVP | 1 | F5.42d |
| HOS-4383 | F5.42a: Las etiquetas del sistema se cargan y editan en un diálogo | MVP | 2 | F5.40, F4.13l, F5.42d |
| HOS-4389 | F5.42b: Las etiquetas internas se cargan y editan en un diálogo | MVP | 2 | F5.40, F4.13l, F5.42d |
| HOS-4388 | F5.42c: Las etiquetas de posts se cargan y editan en un diálogo | MVP | 2 | F5.40, F4.13l, F5.42e |
| HOS-4387 | F5.43: Los términos de moderación se cargan y editan en un diálogo | MVP | 2 | F5.40, F5.42e |
| HOS-4386 | F5.44: Las pantallas a medida muestran carga, vacío y error de la misma manera | MVP | 2 | F5.5, F1.46 |
| HOS-4390 | F5.50a: Los selectores de evento, alojamiento y lugar salen de una sola pieza | MVP | 2 | - |
| HOS-4393 | F5.50b: Los selectores de destino, sponsoreo y organizador usan la misma pieza | MVP | 1 | F5.50a |
| HOS-4391 | F5.50c: Los selectores de comodidades, características y categorías cargan de una vez | MVP | 2 | F5.50a |
| HOS-4412 | F5.51: Las cuatro tablas de uso de IA son una sola | MVP | 2 | - |
| HOS-4394 | F5.52: La portada de la galería es una sola pieza en las tres pantallas | MVP | 2 | F2.11, F1.55 |
| HOS-4392 | F5.53: La moderación de respuestas a reseñas es una sola pieza | MVP | 2 | F2.12b, F2.13 |
| HOS-4396 | F5.54: Las secciones de contacto y redes de los formularios son una sola | MVP | 2 | - |
| HOS-4395 | F5.55: Los pares restantes de archivos casi iguales quedan unificados | V2 | 3 | F5.3 |
| HOS-4397 | F5.56a: Los importes de devoluciones se muestran y se cargan con el mismo formato | MVP | 3 | - |
| HOS-4398 | F5.56b: El resto de billing muestra los importes con el mismo formato | MVP | 2 | F5.56a |
| HOS-4400 | F5.56c: Las fechas del panel se muestran con un formato común | V2 | 2 | - |
| HOS-4413 | F5.60: El peso del panel no puede crecer sin que alguien se entere | MVP | 2 | F5.1 |
| HOS-4403 | F5.61: Navegar por el panel no espera dos consultas de sesión cada vez | MVP | 3 | F5.2 |
| HOS-4399 | F5.62: La columna de vistas hace un pedido por lista y no uno por fila | MVP | 2 | F5.2 |
| HOS-4401 | F5.63: La lista de conversaciones lee los alojamientos en una consulta | MVP | 2 | F5.2 |
| HOS-4406 | F5.64: Las listas a medida guardan los filtros en la dirección y no parpadean al paginar | MVP | 2 | F5.44, F1.48 |
| HOS-4402 | F5.65: Las librerías pesadas dejan de viajar todas juntas al abrir el panel | MVP | 3 | F5.60 |
| HOS-4405 | F5.66: El código de cada sección se descarga cuando se entra a esa sección | MVP | 2 | F5.65 |
| HOS-4404 | F5.67: Las novedades cargan su editor sólo cuando se abren | MVP | 2 | F5.60 |
| HOS-4409 | F5.68: Los gráficos cargan sólo en las pantallas que los muestran | MVP | 2 | F5.60 |
| HOS-4407 | F5.69: Sentry graba la pantalla sólo cuando hay un error | MVP | 2 | F5.60 |
| HOS-4408 | F5.70a: Los filtros de cinco listas no arrastran la pantalla entera a la carga inicial | MVP | 2 | F5.60 |
| HOS-4411 | F5.70b: Cinco pantallas vuelven a separarse de la carga inicial | MVP | 1 | F5.60 |
| HOS-4410 | F5.71: Se mide si escribir en formularios largos es lento, y se corrige si lo es | V2 | 2 | F5.15 |
| HOS-4423 | F5.72: El tablero pide las estadísticas de usuarios una sola vez | MVP | 1 | F5.2 |
| HOS-4425 | F5.73: El panel consulta menos seguido los mensajes sin leer | MVP | 1 | F5.9 |
| HOS-4414 | F5.74: El alta de sponsoreos y el selector de destinos encuentran cualquier opción | MVP | 2 | F5.50b |
| HOS-4418 | F5.75: Las tipografías se sirven desde el panel | V2 | 1 | F5.60 |
| HOS-4415 | F5.76: Logs y ficha de usuario tienen los índices que les faltan | V2 | 1 | - |
| HOS-4419 | F5.80: Cambiar la contraseña cierra las demás sesiones | MVP | 2 | F5.82 |
| HOS-4416 | F5.81: Restablecer la contraseña por mail cierra todas las sesiones | MVP | 1 | - |
| HOS-4417 | F5.82: La sesión del panel dura 12 horas y no se renueva sola | MVP | 2 | - |
| HOS-4420 | F5.83: El panel puede pedir que se cierren las demás sesiones propias | MVP | 2 | F5.80, F5.82 |
| HOS-4422 | F5.84: En Seguridad hay un botón para cerrar las demás sesiones | MVP | 2 | F5.83, F5.61 |
| HOS-4421 | F5.88: Ninguna lista de entidad hace un pedido por fila | MVP | 3 | F5.16b, F5.17b, F5.18b, F5.19b, F5.20b, F5.21b, F5.22b, F5.23b, F5.24b, F5.29b, F5.30b, F5.31b, F5.32b, F5.33b, F5.34b, F5.15, F5.35, F5.62 |
| HOS-4426 | F5.89: Cierre de la fase: entidades, peso, pedidos, duplicados y sesiones comprobados | MVP | 2 | F5.3, F5.88, F5.35, F5.36, F5.15, F5.40, F5.41, F5.42a, F5.42b, F5.42c, F5.43, F5.50c, F5.51, F5.52, F5.53, F5.54, F5.61, F5.62, F5.63, F5.64, F5.66, F5.67, F5.68, F5.69, F5.70a, F5.70b, F5.72, F5.73, F5.80, F5.81, F5.82, F5.84, F5.16b, F5.17b, F5.18b, F5.19b, F5.20b, F5.21b, F5.22b, F5.23b, F5.24b, F5.29b, F5.30b, F5.31b, F5.32b, F5.33b, F5.34b |
| HOS-4424 | F5.120: Nadie puede trabar el ingreso del dueño fallando con su email | MVP | 2 | - |
| HOS-4428 | F5.121: Ninguna otra página puede mostrar el panel adentro | MVP | 1 | - |
| HOS-4431 | F5.122a: Hay una sola marca de "tenés que cambiar la contraseña" | MVP | 2 | - |
| HOS-4427 | F5.122b: La API admin también exige cambiar la contraseña | MVP | 1 | F5.122a |
| HOS-4429 | F5.123: Poder leer usuarios ya no alcanza para editarlos | MVP | 1 | - |
| HOS-4437 | F5.124: Un administrador no puede borrar al dueño ni dejar el panel sin SUPER_ADMIN | MVP | 2 | F5.123 |
| HOS-4430 | F5.125d: Se puede comprobar que una dirección es pública sin pedirla | MVP | 2 | - |
| HOS-4435 | F5.125a: Cambiar el servidor de un proveedor de IA exige volver a cargar la clave | MVP | 3 | F5.125d |
| HOS-4432 | F5.125b: La consulta de modelos de IA no puede llegar a la red interna | MVP | 2 | F5.125a |
| HOS-4433 | F5.125c: El panel pide la clave cuando cambiás el servidor del proveedor | MVP | 1 | F5.125a |
| HOS-4436 | F5.130: La política de contenido del panel bloquea y no sólo informa | V2 | 2 | F5.121, F5.89 |
| HOS-4438 | F5.131a: Una pantalla nueva sin permiso declarado no pasa el CI | V2 | 2 | F5.89 |
| HOS-4434 | F5.131b: Las pantallas de accesos e IA muestran "sin permiso" en vez de fallar | V2 | 2 | F5.131a |
| HOS-4455 | F5.132: La cookie del panel de producción no viaja a staging | V2 | 2 | F5.82 |
| HOS-4439 | F5.133: Un registro de auditoría que no se guardó se ve en Sentry | V2 | 1 | - |
| HOS-4441 | F5.134: El anfitrión que da de alta el equipo elige su contraseña al entrar | V2 | 1 | F5.122b |
| HOS-4440 | F5.135: Las acciones irreversibles tienen un tope propio | V2 | 2 | F7.57 |
| HOS-4443 | F5.136: Los enlaces guardados se abren sólo si son http o https | V2 | 2 | F6.8 |
| HOS-4445 | F5.90: Las listas paginadas hechas a mano pasan a la tabla común | V2 | 3 | F5.44 |
| HOS-4447 | F5.91: El buscador de alojamientos del chat de prueba avisa cuando falla | V2 | 2 | - |
| HOS-4442 | F5.100: La base puede guardar el segundo factor de una cuenta | V2 | 2 | F5.76 |
| HOS-4444 | F5.101: El ingreso al panel acepta un segundo factor | V2 | 3 | F5.100 |
| HOS-4451 | F5.102: Se puede activar el segundo factor desde Seguridad | V2 | 3 | F5.101, F5.104 |
| HOS-4446 | F5.103: Al ingresar, el panel pide el código | V2 | 2 | F5.101 |
| HOS-4448 | F5.104: Hay códigos de recuperación de un solo uso | V2 | 2 | F5.101 |
| HOS-4450 | F5.105: El dueño puede recuperar el acceso si pierde el teléfono y los códigos | V2 | 2 | F5.101 |
| HOS-4449 | F5.106: Todas las cuentas del panel tienen que usar segundo factor | V2 | 2 | F5.102, F5.103, F5.104, F5.105, F5.107 |
| HOS-4456 | F5.107: Cada cambio del segundo factor queda registrado y avisa por mail | V2 | 2 | F5.101, F5.104, F5.105, F7.56 |
| HOS-4457 | F5.114: La sesión guarda cuándo se confirmó la identidad | V2 | 1 | F5.100 |
| HOS-4453 | F5.115: El operador puede confirmar que es él sin volver a ingresar | V2 | 3 | F5.114, F5.101, F5.83, F7.57 |
| HOS-4452 | F5.110: La API puede exigir una confirmación reciente | V2 | 2 | F5.114, F5.115 |
| HOS-4454 | F5.111: El panel pide confirmar y sigue con lo que estabas haciendo | V2 | 3 | F5.110 |
| HOS-4458 | F5.112a: Devolver plata pide confirmar la identidad | V2 | 2 | F5.111 |
| HOS-4461 | F5.112b: Cambiar roles, permisos o borrar una cuenta pide confirmar la identidad | V2 | 2 | F5.111 |
| HOS-4460 | F5.112c: Tocar credenciales de IA o de integraciones pide confirmar la identidad | V2 | 2 | F5.111 |
| HOS-4462 | F5.112d: Borrar una publicación para siempre pide confirmar la identidad | V2 | 2 | F5.111 |
| HOS-4459 | F5.113: Un candado delante del panel mientras no haya segundo factor | V2 | 1 | - |

## F6. Menú, bandeja y direcciones

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-4176 | F6.1a: las direcciones del panel que usan correos y alertas salen de un solo lugar | MVP | 2 | - |
| HOS-4177 | F6.1b: el CI rechaza un enlace a una pantalla del panel que no existe | MVP | 3 | F6.1a, F6.1d |
| HOS-4181 | F6.1c: las tres solapas vacías de un destino pasan a ser enlaces a listas filtradas | MVP | 2 | F3.42, F1.68 |
| HOS-4175 | F6.1d: los correos internos de cobros toman su enlace y su texto de menú del mapa | MVP | 2 | F6.1a |
| HOS-4178 | F6.1e: se van «Actividad» del usuario y las pantallas «próximamente» de Mi cuenta | MVP | 2 | F3.55a |
| HOS-4174 | F6.1f: desde un lugar o un organizador se abre la lista de sus eventos | MVP | 1 | F3.42, F6.1c |
| HOS-4179 | F6.1g: el CI rechaza una dirección retirada en las guías, la web y los e2e | MVP | 2 | F6.1b |
| HOS-4183 | F6.2a: el menú tiene las secciones Catálogo y Contenido definitivas | MVP | 3 | F2.16, F3.28, F3.57b, F6.2e, F6.4a |
| HOS-4182 | F6.2b: el menú tiene las secciones Comunicación e IA definitivas | MVP | 2 | F6.2a, F6.1a |
| HOS-4180 | F6.2c: el menú tiene la sección Clientes y cobros definitiva | MVP | 3 | F6.2b, F6.1a |
| HOS-4188 | F6.2d: el menú queda en siete secciones con Pendientes primero y Plataforma al final | MVP | 3 | F6.2c, F6.1c, F6.1e, F6.1a, F6.3g |
| HOS-4187 | F6.2e: el menú marca una sola entrada, la correcta, también en páginas hijas | MVP | 3 | - |
| HOS-4186 | F6.3a: la API sabe leer colas en paralelo, aislando la que falla o tarda | MVP | 2 | - |
| HOS-4185 | F6.3b: la bandeja cuenta reseñas y respuestas por moderar | MVP | 3 | F6.3g, F2.12b, F6.3p, F6.3l |
| HOS-4184 | F6.3c: la bandeja cuenta fotos y videos por moderar | MVP | 2 | F6.3g, F2.6, F2.10, F2.11 |
| HOS-4201 | F6.3d: la bandeja cuenta las marcas de conciliación abiertas | MVP | 2 | F6.3g |
| HOS-4191 | F6.3e: la bandeja cuenta comentarios, postulaciones y contenido de aliados | MVP | 3 | F6.3g, F6.3l, F6.3s |
| HOS-4192 | F6.3f: la bandeja cuenta consultas sin responder y tareas con fallas | MVP | 3 | F6.3g, F1.62 |
| HOS-4190 | F6.3g: la bandeja Pendientes muestra qué atender, por urgencia | MVP | 3 | F6.3m, F6.3k, F3.55a, F5.4 |
| HOS-4189 | F6.3h: la campana muestra cuántas cosas esperan | MVP | 2 | F6.3g, F6.3x |
| HOS-4193 | F6.3i: al entrar al panel se abre Pendientes | MVP | 2 | F6.3y, F6.3h, F6.3b, F6.3c, F6.3d, F6.3e, F6.3f, F6.3n, F6.3q, F6.3r, F6.3u, F6.3v |
| HOS-4194 | F6.3j: se borra el código del tablero viejo | MVP | 2 | F6.3i, F7.22, F3.25 |
| HOS-4195 | F6.3k: destinos, notas y eventos se pueden filtrar por «sin moderar» | MVP | 3 | - |
| HOS-4198 | F6.3l: comentarios, arreglos y moderación de oficios se abren ya filtrados | MVP | 2 | - |
| HOS-4196 | F6.3m: la API de la bandeja cuenta destinos, notas y eventos sin moderar | MVP | 3 | F6.3a, F6.3k, F3.19 |
| HOS-4203 | F6.3n: la bandeja cuenta arreglos, excepciones de ubicación y direcciones repetidas | MVP | 3 | F6.3g, F6.3l |
| HOS-4197 | F6.3p: las respuestas de los dueños por moderar se ven todas juntas | MVP | 2 | F2.12b |
| HOS-4200 | F6.3q: la bandeja cuenta devoluciones propuestas y trabadas | MVP | 2 | F6.3g |
| HOS-4212 | F6.3r: la bandeja cuenta contactos de aliados sin resolver | MVP | 1 | F6.3g, F6.3t |
| HOS-4199 | F6.3s: los aliados se filtran por contenido por revisar | MVP | 2 | F3.55a |
| HOS-4202 | F6.3t: los contactos de aliados se filtran por «sin resolver» | MVP | 2 | F3.55a |
| HOS-4204 | F6.3u: la bandeja cuenta pedidos de revisión de vínculos de WhatsApp sin escribir nada | MVP | 2 | F6.3g |
| HOS-4207 | F6.3v: la bandeja cuenta entregas de integraciones que ya no se reintentan | MVP | 1 | F6.3g, F6.3w |
| HOS-4205 | F6.3w: las entregas fallidas de todas las integraciones se ven en un solo lugar | MVP | 2 | F3.55a |
| HOS-4209 | F6.3x: logo, permisos y encabezado toman la página de inicio de un solo lugar | MVP | 1 | - |
| HOS-4206 | F6.3y: ingreso y recorridos toman la página de inicio de un solo lugar | MVP | 1 | F6.3x |
| HOS-4208 | F6.4a: Ctrl+K encuentra cualquier pantalla o acción, también por su nombre viejo | MVP | 3 | F3.57b |
| HOS-4211 | F6.4b: Ctrl+K encuentra usuarios, alojamientos, locales y experiencias | MVP | 3 | F6.4a, F6.4d, F5.4 |
| HOS-4213 | F6.4c: Ctrl+K encuentra suscripciones, aliados, notas y eventos | V2 | 2 | F6.4b |
| HOS-4222 | F6.4d: lo que se busca no queda escrito en los registros | MVP | 2 | - |
| HOS-4210 | F6.5a: Alojamientos vive en /catalogo/alojamientos | MVP | 2 | F6.1b, F6.2a, F6.15a, F6.15b, F6.15c, F6.15f, F6.15k, F2.14b |
| HOS-4220 | F6.5b: Comer y salir vive en /catalogo/comer-y-salir | MVP | 2 | F6.1b, F6.2a, F6.15d, F6.15f |
| HOS-4214 | F6.5c: Destinos vive en /catalogo/destinos | MVP | 2 | F6.1b, F6.2a, F6.1c, F6.15a, F6.15c, F6.15g, F6.15k |
| HOS-4215 | F6.5d: Amenidades y características viven en /catalogo | MVP | 2 | F6.1b, F6.2a, F6.15a, F6.15i, F6.15j |
| HOS-4216 | F6.5e: Atracciones y puntos de interés viven en /catalogo | MVP | 2 | F6.1b, F6.2a, F6.15a, F6.15e, F6.15h |
| HOS-4218 | F6.5f: Experiencias vive en /catalogo/experiencias | MVP | 2 | F6.1b, F6.2a, F6.15e, F6.15f |
| HOS-4217 | F6.6a: Las notas del blog viven en /contenido/blog | MVP | 2 | F6.1b, F6.2a, F6.15a, F6.15b, F6.15f, F6.15k, F6.15l |
| HOS-4226 | F6.6b: Eventos vive en /contenido/eventos | MVP | 2 | F6.1b, F6.2a, F6.6e, F6.15a, F6.15f, F6.15k, F6.15l, F6.15q |
| HOS-4224 | F6.6c: Comentarios y códigos QR viven en /contenido | MVP | 2 | F6.1b, F6.2a, F6.3l, F6.15l |
| HOS-4219 | F6.6d: Las cuatro pantallas de etiquetas quedan juntas en /contenido/etiquetas | MVP | 2 | F6.1b, F6.2a, F2.17, F6.15a, F6.15o |
| HOS-4221 | F6.6e: Lugares y Organizadores dejan de colgar de Eventos | MVP | 2 | F6.1b, F6.2a, F6.1f, F6.15a, F6.15l, F6.15m, F6.15n |
| HOS-4252 | F6.7a: El newsletter vive en /comunicacion/newsletter | MVP | 2 | F6.1b, F6.2b, F6.15a |
| HOS-4223 | F6.7b: Los correos directos viven en /comunicacion/correos | MVP | 2 | F6.1b, F6.2b, F6.15a |
| HOS-4225 | F6.7c: Los avisos globales y la vista previa de correos viven en /comunicacion | MVP | 2 | F6.1b, F6.2b, F6.15a |
| HOS-4227 | F6.8: Todo lo de IA vive en /ia | MVP | 2 | F6.1b, F6.2b, F6.15u, F6.1d |
| HOS-4228 | F6.9a: Los usuarios viven en /clientes/usuarios | MVP | 2 | F6.1b, F6.2c, F6.1e, F2.18b, F2.20, F6.15a, F6.15b, F6.15c, F6.15k, F6.15l, F6.15p |
| HOS-4236 | F6.9b: Las suscripciones viven en /clientes/suscripciones | MVP | 3 | F6.1b, F6.2c, F6.1d, F2.19, F6.15q, F2.20b |
| HOS-4231 | F6.9c: Conciliación y devoluciones viven en /clientes | MVP | 2 | F6.1b, F6.2c, F6.1d, F6.15q |
| HOS-4229 | F6.9d: Planes, complementos, plazos y ajustes de cobro viven en /clientes | MVP | 2 | F6.1b, F6.2c, F6.1d, F6.15q |
| HOS-4230 | F6.9e: Accesos permanentes, promos, referidos y cotizaciones viven en /clientes | MVP | 2 | F6.1b, F6.2c, F2.20, F6.15a, F6.15b |
| HOS-4233 | F6.9f: Aliados, contactos y postulaciones quedan juntos en /clientes/aliados | MVP | 3 | F6.1b, F6.2c, F6.3t, F6.15a, F6.15r, F6.1d |
| HOS-4238 | F6.9g: Oficios, su moderación, usos y categorías viven en /clientes/oficios | MVP | 2 | F6.1b, F6.2c, F6.15r, F6.3l, F2.2c |
| HOS-4232 | F6.9h: Patrocinadores y patrocinios viven en /clientes | MVP | 2 | F6.1b, F6.2c, F3.28, F6.15a, F6.15k, F6.15s |
| HOS-4234 | F6.10a: Tareas, logs, auditoría e integraciones viven en /plataforma | MVP | 2 | F6.1b, F6.2d, F6.15t, F6.1d, F6.3w, F6.3f |
| HOS-4235 | F6.10b: Flags, SEO, caché y ajustes críticos viven en /plataforma | MVP | 2 | F6.1b, F6.2d, F6.7c, F6.15b |
| HOS-4239 | F6.10c: Métricas y estadísticas públicas viven en /plataforma | MVP | 2 | F6.1b, F6.2d, F6.15b, F6.15t, F6.15u |
| HOS-4237 | F6.10d: Roles, permisos y reglas de moderación viven en /plataforma | MVP | 2 | F6.1b, F6.2d, F6.15u |
| HOS-4248 | F6.11a: Las consultas de huéspedes viven en /pendientes/consultas | MVP | 2 | F6.1b, F6.2d, F2.20, F1.62, F6.15b, F6.15s |
| HOS-4244 | F6.11b: Arreglos, ubicaciones y vínculos de WhatsApp viven en /pendientes | MVP | 2 | F6.1b, F6.2d, F6.3l, F6.15a |
| HOS-4242 | F6.11c: Mi cuenta vive en /cuenta | MVP | 2 | F6.1b, F6.2d, F6.1e, F6.15b |
| HOS-4240 | F6.12: en el teléfono, la barra de abajo lleva a lo de todos los días | MVP | 2 | F6.4a, F6.3i, F6.2d |
| HOS-4241 | F6.13: las migas salen del menú y nunca muestran una dirección en crudo | MVP | 3 | F3.29, F3.57b |
| HOS-4243 | F6.14: el CI rechaza una página del panel a la que no se puede llegar | MVP | 3 | F6.13, F6.5a, F6.5b, F6.5c, F6.5d, F6.5e, F6.5f, F6.6a, F6.6b, F6.6c, F6.6d, F6.7a, F6.7b, F6.7c, F6.8, F6.9a, F6.9b, F6.9c, F6.9d, F6.9e, F6.9f, F6.9g, F6.9h, F6.10a, F6.10b, F6.10c, F6.10d, F6.11a, F6.11b, F6.11c, F6.3h, F6.3i, F6.6e, F6.1g, F6.4a, F6.12, F6.3j |
| HOS-4249 | F6.15a: las piezas comunes toman las direcciones del panel de un solo archivo | MVP | 2 | - |
| HOS-4245 | F6.15b: secciones, recorridos y control de acceso toman las direcciones de un solo archivo | MVP | 1 | F6.15a |
| HOS-4246 | F6.15c: los enlaces de Alojamientos salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4247 | F6.15d: los enlaces de Comer y salir salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4251 | F6.15e: los enlaces de Experiencias y Atracciones salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4254 | F6.15f: los enlaces desde arreglos, ubicaciones y usuarios salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4256 | F6.15g: los enlaces de Destinos salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4250 | F6.15h: los enlaces de Puntos de interés salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4253 | F6.15i: los enlaces de Amenidades salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4257 | F6.15j: los enlaces de Características salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4255 | F6.15k: los enlaces de Blog salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4259 | F6.15l: los enlaces de Eventos y Comentarios salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4258 | F6.15m: los enlaces de Lugares salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4266 | F6.15n: los enlaces de Organizadores salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4263 | F6.15o: los enlaces de Etiquetas salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4267 | F6.15p: los enlaces de Usuarios salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4261 | F6.15q: los enlaces de las pantallas de cobros salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4260 | F6.15r: los enlaces de Aliados y Oficios salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4262 | F6.15s: los enlaces de Patrocinadores y Consultas salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4264 | F6.15t: los enlaces de registros e integraciones salen de un solo archivo | MVP | 1 | F6.15a |
| HOS-4265 | F6.15u: los enlaces de métricas, reglas de moderación e IA salen de un solo archivo | MVP | 1 | F6.15a |

## F7a. Suscriptores y cobros

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-3714 | F7.1: El monto que paga cada suscripción se calcula en un solo lugar y por lote | MVP | 3 | - |
| HOS-3713 | F7.2: Los totales miran la misma población: sin cuentas internas ni sucesiones dobles | MVP | 2 | F7.1 |
| HOS-3707 | F7.3a: Cada cuota manual tiene un monto, aunque la tabla no lo guarde | MVP | 2 | - |
| HOS-3711 | F7.3b: Todos los pagos se leen con la misma regla: cuándo entró, de quién es y si está en revisión | MVP | 3 | F7.2, F7.3a |
| HOS-3712 | F7.4: El MRR se calcula con una regla escrita y exacta | MVP | 2 | F7.2 |
| HOS-3708 | F7.5: Una sola definición de en qué situación está cada suscriptor | MVP | 3 | F7.2 |
| HOS-3709 | F7.6: La lista de suscriptores filtra, ordena y suma con los mismos valores que muestra | MVP | 3 | F7.5, F7.3b |
| HOS-3710 | F7.7: La API ofrece los suscriptores y el conteo por situación | MVP | 2 | F7.6, F7.26 |
| HOS-3717 | F7.8: Suscriptores: quién paga, cuánto, cuándo fue el último cobro y cuándo es el próximo | MVP | 3 | F7.7, F6.9a, F6.9b, F5.44, F6.2d |
| HOS-3721 | F7.9: Suscriptores: arriba de la lista, cuántos hay en cada situación | MVP | 2 | F7.8 |
| HOS-3715 | F7.10a: La API de la ficha dice el descuento vigente, el próximo monto y el último cobro | MVP | 3 | F7.6, F7.26 |
| HOS-3716 | F7.10b: La ficha de la suscripción muestra el descuento, el próximo monto y el último cobro | MVP | 2 | F7.10a, F6.9b, F5.4 |
| HOS-3718 | F7.11a: Cuánto entró en un mes, con devoluciones y contracargos aparte | MVP | 2 | F7.3b |
| HOS-3720 | F7.11b: La API ofrece lo cobrado de un mes | MVP | 2 | F7.11a, F7.26 |
| HOS-3722 | F7.12: Cuánto falta cobrar este mes y qué está atrasado | MVP | 2 | F7.11a, F7.5 |
| HOS-3719 | F7.13a: Proyectar los cobros de los próximos seis meses | MVP | 2 | F7.5 |
| HOS-3730 | F7.13b: La API ofrece lo esperado del mes y la proyección | MVP | 2 | F7.11b, F7.12, F7.13a |
| HOS-3728 | F7.14a: El vencimiento de una cuota manual se calcula en un solo lugar | MVP | 1 | - |
| HOS-3723 | F7.14b: Todos los cobros, de tarjeta y manuales, se leen en una sola lista | MVP | 3 | F7.3b, F7.14a |
| HOS-3724 | F7.15: La API ofrece la lista de cobros con filtros | MVP | 2 | F7.14b, F7.26 |
| HOS-3741 | F7.16: Pantalla Cobros: pagados, pendientes, rechazados y devueltos en un lugar | MVP | 3 | F7.15, F6.9a, F6.9b, F6.9c, F5.44, F6.2d |
| HOS-3726 | F7.17: Qué pruebas hay y cuáles vencen esta semana | MVP | 2 | F7.2 |
| HOS-3725 | F7.18a: Cuántas pruebas terminaron en un pago, mes a mes | MVP | 2 | F7.2 |
| HOS-3727 | F7.18b: La API ofrece las pruebas y su conversión | MVP | 2 | F7.17, F7.18a, F7.26 |
| HOS-3729 | F7.19: Pantalla Pruebas: quién vence esta semana y qué conversión tenemos | MVP | 3 | F7.18b, F6.9a, F5.44, F6.2d |
| HOS-3734 | F7.20: La API entrega el MRR con su desglose | MVP | 2 | F7.4, F7.26 |
| HOS-3733 | F7.21a: Contar qué cambió en el mes: altas, bajas y cambios de plan | MVP | 3 | F7.2 |
| HOS-3736 | F7.21b: La API ofrece el movimiento del mes | MVP | 2 | F7.21a, F7.26 |
| HOS-3731 | F7.21c: El movimiento del mes también dice cuánta plata entró y salió | V2 | 3 | F7.24 |
| HOS-3732 | F7.22: Resumen del negocio: el MRR reemplaza a los cinco conteos de la página Negocio | MVP | 3 | F7.20, F6.10c, F5.44 |
| HOS-3739 | F7.23a: Resumen del negocio: cuánto entró en el mes y cuánto falta | MVP | 3 | F7.13b, F7.22, F7.27a |
| HOS-3735 | F7.23b: Resumen del negocio: qué cobros vienen en los próximos seis meses | MVP | 1 | F7.23a |
| HOS-3742 | F7.24: Resumen del negocio: qué cambió en el mes | MVP | 2 | F7.21b, F7.23b |
| HOS-3737 | F7.25a: Quién debe: en gracia, suspendidas y con el cobro atrasado | MVP | 2 | F7.12 |
| HOS-3738 | F7.25b: La API ofrece la lista de impagos | MVP | 2 | F7.25a, F7.26 |
| HOS-3740 | F7.26: La base de los endpoints del negocio: un parámetro mal escrito se rechaza | MVP | 2 | - |
| HOS-3746 | F7.27a: Pantalla de impagos | MVP | 2 | F7.25b, F6.9b, F5.44, F6.2d |
| HOS-3745 | F7.27b: Las cuotas manuales abiertas, en la misma pantalla | MVP | 2 | F7.27a, F7.16, F7.28b |
| HOS-3747 | F7.28a: El panel puede nombrar cada motivo de rechazo de un pago manual | MVP | 1 | - |
| HOS-3743 | F7.28b: Registrar el pago de una cuota manual desde la ficha de la suscripción | MVP | 3 | F7.28a, F7.28c, F6.9b, F5.4 |
| HOS-3748 | F7.28c: Los pagos manuales quedan en la auditoría con su acción y sin datos de más | MVP | 2 | F7.56 |
| HOS-3744 | F7.29: Declarar impaga una cuota manual desde el panel | MVP | 2 | F7.28b |
| HOS-3749 | F7.30: Anotar una transferencia que no corresponde a ninguna cuota | MVP | 2 | F7.29, F6.9c |
| HOS-3751 | F7.31: Cierre: los números de las pantallas coinciden entre sí sobre los mismos datos | MVP | 2 | F7.9, F7.10b, F7.19, F7.24, F7.27b, F7.30 |
| HOS-3750 | F7.32a: La API lista los recibos de una suscripción | V2 | 2 | F7.26 |
| HOS-3757 | F7.32b: Un operador puede abrir el PDF de un recibo | V2 | 2 | F7.32a |
| HOS-3762 | F7.32c: Los recibos se ven en la ficha de la suscripción | V2 | 2 | F7.32b, F7.10b |
| HOS-3753 | F7.33a: Bajar los suscriptores a una planilla | V2 | 3 | F7.9 |
| HOS-3755 | F7.33b: Bajar los cobros a una planilla | V2 | 2 | F7.33a, F7.16 |
| HOS-3752 | F7.34a: Cuántos de cada tanda de altas siguen pagando | V2 | 3 | F7.3b, F7.26 |
| HOS-3754 | F7.34b: Pantalla de cohortes | V2 | 2 | F7.34a, F5.44, F6.2d |
| HOS-3769 | F7.34c: La evolución del MRR se ve en el resumen | V2 | 3 | F7.35b, F7.24 |
| HOS-3756 | F7.35a: La base puede guardar una foto diaria del MRR | V2 | 1 | F7.4 |
| HOS-3758 | F7.35b: Cada noche se guarda la foto del MRR | V2 | 2 | F7.35a |
| HOS-3763 | F7.36a: La API dice quién canjeó cada código de promo | V2 | 2 | F7.26 |
| HOS-3760 | F7.36b: Los canjes se ven en Códigos de promo | V2 | 2 | F7.36a, F6.9e |
| HOS-3759 | F7.37a: La API lista los complementos activos | V2 | 2 | F7.26 |
| HOS-3766 | F7.37b: Pantalla de complementos activos | V2 | 2 | F7.37a, F5.44, F6.2d |
| HOS-3761 | F7.38a: La API dice qué avisos de MercadoPago llegaron de una suscripción | V2 | 3 | F7.26 |
| HOS-3764 | F7.38b: Los avisos de MercadoPago se ven en la ficha de la suscripción | V2 | 2 | F7.38a, F7.10b |
| HOS-3765 | F7.39a: Los suscriptores por acuerdo se reconocen y su precio es el del acuerdo | V2 | 3 | F7.31 |
| HOS-3770 | F7.39b: Lo cobrado y lo esperado incluyen los acuerdos, una sola vez | V2 | 2 | F7.39a |
| HOS-3767 | F7.39c: El MRR muestra los acuerdos aparte | V2 | 2 | F7.39a |
| HOS-3768 | F7.39d: Una prueba que pasa a un acuerdo cuenta como convertida cuando se paga | V2 | 2 | F7.39a |

## F7b. Comunicaciones, auditoría y operación

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-3774 | F7.40: Guardar en la base los avisos de entrega de cada mail | MVP | 2 | - |
| HOS-3775 | F7.41: Registrar si Brevo entregó, bloqueó o rebotó cada mail | MVP | 2 | F7.40 |
| HOS-3773 | F7.42: Dejar registro de los mails de verificación, clave y consultas | MVP | 2 | - |
| HOS-3772 | F7.43: No olvidar a los 120 días las direcciones que rebotan | MVP | 1 | - |
| HOS-3771 | F7.44: Leer en una sola lista todos los mails enviados | MVP | 3 | F7.40 |
| HOS-3779 | F7.44b: Leer la historia completa de un mail | MVP | 2 | F7.44 |
| HOS-3776 | F7.45: API para buscar mails enviados y ver el detalle de uno | MVP | 2 | F7.44b |
| HOS-3784 | F7.46: Pantalla Correo saliente: qué le mandamos a cada persona | MVP | 3 | F7.41, F7.42, F7.45, F5.44, F5.64, F6.2d |
| HOS-3788 | F7.47: Detalle de un mail: por dónde pasó y por qué falló | MVP | 2 | F7.46 |
| HOS-3777 | F7.48: API para reenviar un mail que falló | MVP | 3 | F7.45, F7.56 |
| HOS-3780 | F7.49: Botón para reenviar un mail desde el panel | MVP | 1 | F7.47, F7.48 |
| HOS-3778 | F7.50: API con el estado básico de Brevo: cuántos mails salen y llegan | MVP | 2 | F7.45 |
| HOS-3781 | F7.51: Tarjeta de estado de Brevo arriba de Correo saliente | MVP | 1 | F7.46, F7.50 |
| HOS-3783 | F7.52: Purgar los avisos de entrega viejos | MVP | 1 | F7.40 |
| HOS-3782 | F7.53: Ir de la ficha de una persona a sus correos | MVP | 1 | F7.46, F6.9a |
| HOS-3794 | F7.54: Mails fallidos en la bandeja de Pendientes | MVP | 1 | F7.46, F7.48, F6.3b, F6.3g |
| HOS-3787 | F7.55: Preparar la tabla de auditoría para saber qué se tocó | MVP | 2 | F7.40 |
| HOS-3792 | F7.56: Registrar quién, qué y qué campos en todo cambio del panel | MVP | 3 | F7.55 |
| HOS-3785 | F7.56b: No hacer ningún cambio del panel que no se pueda registrar | MVP | 3 | F7.56 |
| HOS-3786 | F7.57: Que el CI falle si una ruta admin cambia algo sin dejar registro | MVP | 3 | F7.56 |
| HOS-3790 | F7.58: Registrar también los cambios en conversaciones, IA y métricas | MVP | 2 | F7.57 |
| HOS-3797 | F7.59: Marcar las consultas que no son cambios y nombrar bien las raras | MVP | 2 | F7.57 |
| HOS-3789 | F7.60: Borrar la auditoría del panel a los 12 meses | MVP | 1 | F7.56 |
| HOS-3791 | F7.61: API de auditoría con filtros por afectado, entidad y persona | MVP | 2 | F7.55 |
| HOS-3793 | F7.62: Pantalla de auditoría que se entiende y se filtra | MVP | 3 | F7.61, F5.44, F5.64, F6.2d, F6.10a |
| HOS-3803 | F7.63: Sacar el código viejo que guardaba el cuerpo completo | MVP | 1 | F7.57 |
| HOS-3799 | F7.64: API con el historial de roles de una persona | MVP | 2 | - |
| HOS-3801 | F7.65: Mostrar el historial de roles en los permisos de una persona | MVP | 1 | F7.64, F6.9a |
| HOS-3795 | F7.66: Saber si un ingreso fue al panel o a la web, con la IP real | MVP | 1 | - |
| HOS-3796 | F7.67: Variables de entorno para leer Sentry desde la API | MVP | 1 | - |
| HOS-3798 | F7.68: Leer de Sentry los problemas abiertos sin exponer el token | MVP | 2 | F7.67 |
| HOS-3800 | F7.69: API de problemas abiertos con memoria de un minuto | MVP | 2 | F7.68 |
| HOS-3808 | F7.70: Pantalla Errores: qué está roto en la API, la web y el panel | MVP | 2 | F7.69, F5.44, F6.2d |
| HOS-3802 | F7.71: Errores abiertos en la bandeja de Pendientes | MVP | 2 | F7.70, F6.3b, F6.3g |
| HOS-3809 | F7.72: API con el estado de todos los calendarios conectados | MVP | 3 | - |
| HOS-3819 | F7.73: Reintentar desde el panel un calendario con error | MVP | 2 | F7.72 |
| HOS-3805 | F7.74: Pantalla Calendarios: cuáles dejaron de sincronizar | MVP | 3 | F7.73, F5.44, F5.64, F6.2d |
| HOS-3804 | F7.75: Calendarios con error en la bandeja de Pendientes | MVP | 1 | F7.74, F6.3b, F6.3g |
| HOS-3806 | F7.76: Ocultar la reputación externa de una ficha desde el panel | MVP | 2 | F6.5a, F6.5b, F6.5f |
| HOS-3807 | F7.77: Historial de corridas de cada tarea programada | MVP | 2 | F5.44, F5.64, F6.2d |
| HOS-3817 | F7.78: Ver el error y los detalles de una corrida | MVP | 1 | F7.77 |
| HOS-3818 | F7.79: Botón Restaurar en las listas, empezando por lugares de eventos | MVP | 2 | - |
| HOS-3810 | F7.80: Restaurar organizadores y sponsors borrados | MVP | 2 | F7.79 |
| HOS-3816 | F7.81: Restaurar posts y eventos borrados | MVP | 2 | F7.79 |
| HOS-3811 | F7.82: Restaurar destinos y usuarios borrados | MVP | 2 | F7.79 |
| HOS-3812 | F7.83: Restaurar amenidades y características borradas | MVP | 2 | F7.79 |
| HOS-3813 | F7.84: Restaurar atracciones y puntos de interés borrados | MVP | 2 | F7.79 |
| HOS-3814 | F7.85: Restaurar oficios y términos de moderación borrados | MVP | 2 | F7.79 |
| HOS-3815 | F7.86: Catálogo fijo de grupos: quién entra en cada uno | MVP | 3 | - |
| HOS-3820 | F7.87: Ver a cuántas personas llega un grupo antes de escribirles | MVP | 3 | F7.86, F7.88 |
| HOS-3823 | F7.88: Preparar la base para envíos largos que se pueden cortar | MVP | 2 | F7.55, F6.7b |
| HOS-3821 | F7.88b: Que el correo de 1 a 20 siga igual cuando existan envíos a grupos | MVP | 2 | F7.88 |
| HOS-3822 | F7.89: Congelar la lista de un envío a un grupo y dejarlo en cola | MVP | 3 | F7.87, F7.88b |
| HOS-3825 | F7.90a: Reglas en la base para tomar, terminar y detener un envío | MVP | 3 | F7.88b |
| HOS-3826 | F7.90e: Guardar cada resultado y frenar el envío en el mismo paso | MVP | 3 | F7.90a |
| HOS-3834 | F7.90c: Saber si Brevo rechazó un mail, pidió esperar o no contestó | MVP | 2 | - |
| HOS-3828 | F7.90d: Mandar el correo a un grupo de a tandas y frenar si Brevo falla | MVP | 3 | F7.89, F7.90e, F7.90c |
| HOS-3824 | F7.90f: No perder los avisos de Brevo que llegan antes de guardar el envío | MVP | 2 | F7.90d, F7.41 |
| HOS-3827 | F7.90b: Que el envío a un grupo avance solo, 50 correos por minuto | MVP | 1 | F7.90d |
| HOS-3829 | F7.89b: Abrir por API el envío a un grupo | MVP | 2 | F7.56, F7.90b, F7.93a, F7.93b, F7.90f |
| HOS-3830 | F7.91: Elegir un grupo al escribir un correo directo | MVP | 3 | F7.87 |
| HOS-3832 | F7.92: Confirmar el envío a un grupo escribiendo la cantidad | MVP | 2 | F7.89b, F7.91, F7.93b |
| HOS-3835 | F7.93a: API para seguir el avance de un envío a un grupo | MVP | 2 | F7.89 |
| HOS-3831 | F7.93d: API para detener un envío a un grupo | MVP | 1 | F7.56, F7.90a, F7.93a |
| HOS-3843 | F7.93b: Ver el avance y el resultado por persona de un envío a un grupo | MVP | 2 | F7.93a, F7.93d |
| HOS-3833 | F7.94a: API de la línea de tiempo de una persona | V2 | 3 | F7.44, F7.61 |
| HOS-3844 | F7.94b: Actividad de una persona, en una línea de tiempo | V2 | 3 | F7.94a, F6.9a |
| HOS-3841 | F7.94c: Sumar ingresos, reseñas y accesos a la línea de tiempo | V2 | 2 | F7.94b |
| HOS-3838 | F7.93c: Mandar correos directos solos cuando se da una condición | V2 | 3 | F7.92 |
| HOS-3836 | F7.95a: Freno del asistente de WhatsApp en la configuración | V2 | 3 | - |
| HOS-3837 | F7.95b: Interruptor de WhatsApp en el panel | V2 | 1 | F7.95a, F6.8 |
| HOS-3839 | F7.96a: Salud de las integraciones en una pantalla | V2 | 3 | F7.41, F6.2d |
| HOS-3840 | F7.96b: API del resumen periódico para el dueño | V2 | 3 | F7.69, F7.97 |
| HOS-3845 | F7.96c: Mandar el resumen semanal por mail | V2 | 3 | F7.96b |
| HOS-3842 | F7.96f: Ver el resumen semanal en el panel | V2 | 1 | F7.96b |
| HOS-3847 | F7.96d: Sentry completo: tendencia, versiones y detalle | V2 | 3 | F7.70 |
| HOS-3851 | F7.96e: Brevo completo: entregabilidad, campañas y contactos | V2 | 3 | F7.51 |
| HOS-3846 | F7.97: Pieza común de los tableros: período, cifra y sin datos | V2 | 3 | F6.2d |
| HOS-3848 | F7.97a: Tablero: comunicaciones | V2 | 3 | F7.97, F7.50 |
| HOS-3855 | F7.97b: Tablero: turistas | V2 | 3 | F7.97 |
| HOS-3850 | F7.97c: Tablero: huéspedes y consultas | V2 | 3 | F7.97 |
| HOS-3849 | F7.97d: Tablero: anfitriones | V2 | 3 | F7.97 |
| HOS-3852 | F7.97e: Tablero: catálogo | V2 | 3 | F7.97 |
| HOS-3853 | F7.97f: Tablero: contenido | V2 | 3 | F7.97 |
| HOS-3863 | F7.97g: Tablero: conversaciones | V2 | 3 | F7.97 |
| HOS-3854 | F7.97h: Tablero: reseñas | V2 | 3 | F7.97 |
| HOS-3865 | F7.97i: Tablero: búsquedas | V2 | 3 | F7.97 |
| HOS-3858 | F7.97j: Tablero: uso y costo de IA | V2 | 3 | F7.97 |
| HOS-3856 | F7.97k: Tablero: proveedores y aliados | V2 | 3 | F7.97 |
| HOS-3857 | F7.97l: Tablero: reservas y salidas | V2 | 3 | F7.97, F7.98a |
| HOS-3861 | F7.97m: Tablero: estado general de la plataforma | V2 | 3 | F7.97a, F7.97b, F7.97c, F7.97d, F7.97e, F7.97f, F7.97g, F7.97h, F7.97i, F7.97j, F7.97k, F7.97l, F7.70, F7.96a |
| HOS-3859 | F7.98a: Detalle: reservas y listas de invitados de locales | V2 | 3 | F5.44, F5.64, F6.2d |
| HOS-3860 | F7.98b: Detalle: salidas y promociones de experiencias y locales | V2 | 3 | F5.44, F5.64, F6.2d |
| HOS-3862 | F7.98c: Detalle: redirecciones de direcciones viejas | V2 | 3 | F5.44, F5.64, F6.2d |
| HOS-3864 | F7.98d: Detalle: aplicaciones de IA conectadas a cuentas | V2 | 3 | F5.44, F5.64, F6.2d |
| HOS-3868 | F7.98e: Detalle: quién entra a cada cuenta ajena | V2 | 3 | F7.62 |
| HOS-3867 | F7.98f: Detalle: tráfico de una ficha, como lo ve su dueño | V2 | 3 | F5.44, F5.64, F6.2d |
| HOS-3869 | F7.98g: Detalle: búsquedas sin resultados | V2 | 3 | F5.44, F5.64, F6.2d |
| HOS-3866 | F7.99: Guardar también las búsquedas de personas sin cuenta | V2 | 2 | - |

## F8. Nombres en vez de UUID

| Issue | Hoja | Versión | Complejidad | Espera a |
|---|---|---|---|---|
| HOS-4574 | F8.1: Una sola pieza muestra el nombre de cada cosa en el panel | MVP | 2 | - |
| HOS-4573 | F8.2: Cancelar y revocar una suscripción dicen persona y plan | MVP | 2 | F8.1 |
| HOS-4583 | F8.3: El servidor resuelve muchos nombres con una consulta por tipo | MVP | 3 | F8.1 |
| HOS-4579 | F8.4: Las devoluciones propuestas dicen de quién y de qué pago son | MVP | 3 | F8.3 |
| HOS-4575 | F8.5: Las devoluciones trabadas se leen y se eligen por persona y monto | MVP | 3 | F8.4 |
| HOS-4572 | F8.6: Cada marca de conciliación dice de quién es | MVP | 3 | F8.3 |
| HOS-4581 | F8.7: Los pagos se eligen por fecha, monto y concepto | MVP | 3 | F8.6 |
| HOS-4576 | F8.8: Los accesos permanentes se dan eligiendo a la persona, que se ve siempre | MVP | 3 | F8.1 |
| HOS-4577 | F8.9: El detalle de una migración de planes muestra al cliente | MVP | 2 | F8.3 |
| HOS-4578 | F8.10: Patrocinios muestra nombres y pide confirmar antes de aprobar o cancelar | MVP | 3 | F8.3 |
| HOS-4586 | F8.11: La moderación de oficios dice el proveedor, el autor y la reseña | MVP | 3 | F8.3 |
| HOS-4582 | F8.12: Cada comentario dice en qué nota o evento está | MVP | 2 | F8.3 |
| HOS-4580 | F8.13: Las respuestas a reseñas pendientes nombran la ficha | MVP | 2 | F8.3 |
| HOS-4592 | F8.14: Las direcciones repetidas muestran ficha, dueño y dirección | MVP | 3 | F8.3 |
| HOS-4589 | F8.15: Referidos dice a quién afecta y se filtra por persona | MVP | 2 | F8.1 |
| HOS-4584 | F8.16: Se puede buscar por nombre una nota, un local, una experiencia o un proveedor | MVP | 3 | - |
| HOS-4585 | F8.17: Un patrocinio se crea eligiendo el evento o la nota | MVP | 1 | F8.16 |
| HOS-4599 | F8.18: Los usos de beneficio se filtran por nombre | MVP | 2 | F8.16 |
| HOS-4587 | F8.19: El panel pide de una vez los nombres de una pantalla | MVP | 3 | F8.3 |
| HOS-4588 | F8.20: Auditoría y Seguridad dicen quién y sobre qué | MVP | 2 | F8.19 |
| HOS-4591 | F8.21: Las conversaciones de IA dicen de qué ficha son | MVP | 3 | F8.16, F8.19 |
| HOS-4590 | F8.22: Vistas, caché y boletines muestran nombres | MVP | 2 | F8.19 |
| HOS-4593 | F8.23: Logs y actividad MCP muestran y filtran por persona | MVP | 2 | F8.19 |
| HOS-4595 | F8.24: Los avisos de resultado dicen qué pasó sin UUID | MVP | 2 | - |
| HOS-4598 | F8.25a: Fichas, títulos y vistas rápidas nunca caen al UUID | MVP | 3 | F8.1 |
| HOS-4594 | F8.25b: Historiales y listas nunca caen al UUID | MVP | 2 | F8.1 |
| HOS-4600 | F8.26: Un selector distingue vacío, borrado y error | MVP | 2 | - |
| HOS-4596 | F8.27: Los errores del panel no muestran el mensaje crudo del servidor | MVP | 3 | - |
| HOS-4597 | F8.28: El CI frena un UUID crudo nuevo en el panel | MVP | 3 | F8.1 |
| HOS-4602 | F8.29: Todo diálogo de confirmación declara sobre quién actúa | MVP | 3 | F8.2, F8.5, F8.7, F8.8, F8.10, F8.15 |
| HOS-4601 | F8.30: Las pantallas que faltaba revisar tampoco muestran UUID | MVP | 3 | F8.1 |
| HOS-4608 | F8.31: Operar una devolución por ID dice siempre de quién es | MVP | 2 | F8.5 |
