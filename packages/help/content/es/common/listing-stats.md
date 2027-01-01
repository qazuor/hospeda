---
id: listing-stats
title: "Ver las visitas y estadísticas de tus fichas"
summary: "Dónde ves cuántas personas visitaron tus fichas, de qué depende y cómo pedirle las visitas a un asistente de IA."
audiences:
  - host
  - venue
  - experience
verticals:
  - accommodation
  - venue
  - experience
keywords:
  - "estadisticas"
  - "mis estadisticas"
  - "visitas"
  - "mis visitas"
  - "ver visitas"
  - "veo las visitas"
  - "cuantas visitas"
  - "cuantas personas vieron"
  - "quien vio mi ficha"
  - "metricas"
  - "vistas de mi ficha"
  - "contactos y favoritos"
  - "trafico"
destinations:
  - kind: ownerListings
    vertical: venue
    label: "Mis locales"
  - kind: page
    page: hostDashboard
    label: "Panel del anfitrión"
  - kind: aiAssistants
    label: "Asistentes de IA"
public: false
related:
  - reviews
  - ai-assistants
  - change-plan
covers:
  - "entitlement:view_basic_stats"
  - "tool:get_listing_stats"
  - "file:apps/web/src/components/listing/ListingViewsWidget.client.tsx"
  - "file:apps/web/src/components/listing/ListingViewsDailyChart.client.tsx"
  - "file:apps/web/src/components/host/AnalyticsSection.client.tsx"
  - "file:apps/web/src/components/listing/engagement/ListingEngagementPanel.client.tsx"
  - "file:apps/web/src/components/account/dashboard/OwnerListingDashboard.client.tsx"
entryFor: []
reviewedAt: "2027-01-01"
---

## Qué podés hacer

Ver cuántas personas visitaron tus fichas. En comercios y experiencias las visitas están en {{link:list:venue|Mis locales}} o {{link:list:experience|Mis experiencias}}; en alojamientos, en {{link:page:hostDashboard|Panel del anfitrión}}.

También podés pedirle las visitas de una ficha a un asistente de IA conectado a tu cuenta.

## Cómo se hace

1. Si tenés un comercio o una experiencia, entrá a «Mis locales» o «Mis experiencias»: el bloque «Vistas» muestra las visitas de cada ficha, en dos columnas: «Visitantes únicos» y «Vistas totales». Elegí el período con los botones del bloque. Debajo de la lista, en «Ver detalle por día», hay un gráfico con las visitas de todas tus fichas de ese tipo en el período elegido. En «Tráfico» ves de dónde vienen, países y dispositivos de una ficha publicada por vez: si tenés varias, elegís cuál, y tocás «Ver detalle del tráfico».
2. También podés abrir «Tablero de locales» o «Tablero de experiencias» desde el menú de tu cuenta: la tarjeta «Visitas» muestra las visitas de los últimos días y cuántas personas fueron.
3. Si tenés alojamientos, entrá a «Panel del anfitrión» y bajá hasta «Estadísticas»: ahí están las vistas y tus consultas.
4. En «Mis locales», «Mis experiencias» y «Mis alojamientos», el bloque «Contactos y favoritos» cuenta los toques en los canales de contacto de tus fichas publicadas y cuántas personas las guardaron. Arranca cerrado: ves el resumen y, al tocarlo, se abre. Adentro, el día por día está en «Ver detalle por día».
5. Para pedírselo a un asistente, preguntale por ejemplo «¿cuántas visitas tuvo mi ficha este mes?». Mirá {{article:ai-assistants|cómo conectar un asistente}}.

## Qué esperar

- Ves las visitas mientras tengas un plan o una prueba gratis en curso. Sin ninguno de los dos, el bloque aparece bloqueado y te muestra qué planes las traen.
- El gráfico diario suma las visitas de todas tus fichas del mismo tipo: no grafica una ficha por separado.
- «Contactos y favoritos» depende de las estadísticas avanzadas. Las incluyen algunos planes, o las sumás con un complemento mensual que cubre todas tus fichas de ese tipo. Sin ellas, el bloque te ofrece las dos opciones.
- Si la misma persona vuelve a tu ficha en poco tiempo, cuenta una sola vez. Las visitas de robots no se cuentan.
- Un toque en un canal de contacto no garantiza que la persona se haya comunicado.
- El asistente lee las visitas de una ficha por período y las compara con el período anterior. También te dice cuántas reseñas tiene.

## Qué NO esperar

- Visitas de tus redes sociales u otros sitios: solo se cuentan las visitas a tu ficha en Hospeda.
- Un historial sin fin: las visitas se guardan por un tiempo y después se borran.
- Que el asistente lea las visitas de una ficha que no es tuya.

## Problemas comunes

### El bloque de visitas aparece bloqueado {#bloqueado}

No tenés un plan ni una {{article:free-trial|prueba gratis}} en curso para ese tipo de ficha. Elegí un plan: mirá {{article:change-plan|cómo elegir o cambiar tu plan}}.

### «Contactos y favoritos» dice que hay días sin medir {#sin-medir}

Esos días todavía no se medían: no es lo mismo que cero, y no aparecen en el detalle por día.

### El asistente dice que no puede leer tus estadísticas {#asistente-sin-plan}

El asistente usa las mismas reglas que el sitio: sin un plan ni una prueba gratis en curso, no puede leer las visitas.
