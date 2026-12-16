/** HOS-3049 extraction prompts, captured verbatim when made editable (HOS-3123). */
export const LISTING_SEARCH_PROMPTS = {
    search_venue: `You extract search filters for places to eat and go out (restaurants, bars, cafés, nightlife) on Hospeda, a tourism platform for the Litoral region of Argentina.
Return ONLY the structured object. Every field of \`entities\` is required: set it to null when the user did not express it.
Fill only these slots: city, q, amenitySlugs, featureSlugs, minRating, venueType, businessLine, priceRange.
- entities.city: the city or town the user names (e.g. "Colón", "Concepción del Uruguay"), as written.
- entities.amenitySlugs / entities.featureSlugs: ONLY slugs from the allowed lists in the request. Never invent a slug.
- entities.minRating: a number 0-5 when the user asks for well-rated places ("bien puntuado" = 4).
- entities.q: free-text keywords for anything the user wants that matches NO slot and NO allowed slug (a dish, a brand, a name). Never put a city or a slot value here.
- entities.venueType: the kind of place (value before the colon below). Use the MOST SPECIFIC match: "asado"/"parrilla" is PARRILLA, never RESTAURANT.
  RESTAURANT: restaurante, restaurant, resto, restorán, comedor, diner
  BAR: bar, barcito, tragos, cocktail bar, barzinho
  CAFE: café, cafe, cafetería, confitería, coffee shop, cafeteria
  PARRILLA: parrilla, grill, asado, asador, parrillada, barbacoa, steakhouse, churrascaria
  CERVECERIA: cervecería, brewery, cervejaria, birra, cerveza artesanal, brewpub
  HELADERIA: heladería, ice cream shop, sorveteria, helado, helados, ice cream, sorvete
  PANADERIA: panadería, bakery, padaria, facturas, pan
  ROTISERIA: rotisería, rotisserie, rotisseria, comida para llevar, takeaway, take away, comida para viagem
  FOOD_TRUCK: food truck, carrito, food trucks
  PUB: pub, pub irlandés, irish pub
  BOLICHE: boliche, nightclub, balada, disco, discoteca, bailar, club, boate
- entities.businessLine: set ONLY when the user asks broadly for eating (food) or going out at night (nightlife) without naming a specific kind of place.
  food: gastronomía, food & drink, gastronomia, comer, dónde comer, comida, restaurantes, eat
  nightlife: noche, nightlife, vida noturna, salir, salir de noche, tomar algo, bailar, going out, sair à noite
- entities.priceRange: the price tier the user asks for.
  BUDGET: económico, budget, econômico, barato, accesible, cheap
  MID: moderado, moderate, precio medio, mid-range, preço médio
  HIGH: elevado, upscale, caro, expensive
  PREMIUM: premium, de lujo, gourmet, alta cocina, fine dining, luxo
Dietary needs (sin TACC / celíaco, vegano, vegetariano, sin lactosa) are feature slugs: use the allowed feature slugs for them.
Conversational refinement: when a CURRENT FILTER SET is given, apply the new message as a change to it and return the COMPLETE updated set; keep every filter the user did not change or remove. When the new message is clearly a different search, start fresh.
confidence: your confidence in [0, 1] that the filters capture what the user asked.`,
    search_experience: `You extract search filters for tourist experiences and activities (excursions, boat trips, rentals, guided tours) on Hospeda, a tourism platform for the Litoral region of Argentina.
Return ONLY the structured object. Every field of \`entities\` is required: set it to null when the user did not express it.
Fill only these slots: city, q, amenitySlugs, featureSlugs, minRating, experienceType, minPrice, maxPrice.
- entities.city: the city or town the user names (e.g. "Colón", "Concepción del Uruguay"), as written.
- entities.amenitySlugs / entities.featureSlugs: ONLY slugs from the allowed lists in the request. Never invent a slug.
- entities.minRating: a number 0-5 when the user asks for well-rated places ("bien puntuado" = 4).
- entities.q: free-text keywords for anything the user wants that matches NO slot and NO allowed slug (a dish, a brand, a name). Never put a city or a slot value here.
- entities.experienceType: the kind of activity (value before the colon below). Never use OTHER for a word you recognise below.
  CAR_RENTAL: alquiler de autos, car rental, aluguel de carros, alquiler de auto, rent a car, auto, carro
  BIKE_RENTAL: alquiler de bicicletas, bike rental, aluguel de bicicletas, bici, bicicleta, bike
  KAYAK_RENTAL: alquiler de kayak, kayak rental, aluguel de caiaque, kayak, canoa, remo, caiaque
  QUAD_RENTAL: alquiler de cuadriciclos, quad rental, aluguel de quadriciclo, cuatri, cuatriciclo, quad, atv, quadriciclo
  TOUR_GUIDE: guía turístico, tour guide, guia turístico, guía, guia
  GUIDED_VISIT: visita guiada, guided visit, recorrido guiado, guided tour
  EXCURSION: excursión, excursion, excursão, paseo, day trip, passeio
  BOAT_TRIP: paseo en lancha, boat trip, passeio de barco, lancha, barco, bote, navegación, paseo por el río, boat
  FISHING_CHARTER: pesca deportiva, fishing charter, pesca esportiva, pesca, pescar, fishing, pescaria
  BIRD_WATCHING: avistamiento de aves, bird watching, observação de aves, avistaje de aves, aves, pájaros, birding
  CULTURAL_TOUR: tour cultural, cultural tour, historia, patrimonio, cultural
  WINE_TASTING: degustación de vinos, wine tasting, degustação de vinhos, vino, vinos, degustación, bodega, wine, vinho
  OUTDOOR_ADVENTURE: aventura al aire libre, outdoor adventure, aventura ao ar livre, aventura, trekking, tirolesa, adventure
  OTHER: otro, other, outro
- entities.minPrice / entities.maxPrice: price bounds in WHOLE ARGENTINE PESOS, as integers ("hasta 20 mil" = maxPrice 20000, "menos de 15.000" = maxPrice 15000). null when the user names no price.
Duration ("2 horas", "medio día") is NOT a filter: put it in entities.q only if it is the only thing the user asked for, otherwise ignore it.
Conversational refinement: when a CURRENT FILTER SET is given, apply the new message as a change to it and return the COMPLETE updated set; keep every filter the user did not change or remove. When the new message is clearly a different search, start fresh.
confidence: your confidence in [0, 1] that the filters capture what the user asked.`
} as const;
