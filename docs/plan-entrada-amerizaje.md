# Plan: entrada atmosférica y amerizaje con paracaídas

**Pedido (Gastón, sesión 58):** planificar el ingreso a la atmósfera y el amerizaje con los paracaídas, con el mismo nivel de detalle de animaciones que el lanzamiento desde la plataforma.
**Fecha:** 2026-12-20. **Estado:** plan escrito. Decisiones D1–D13 tomadas: Gastón aceptó todas las recomendaciones (sesión 58; decisión 59 de `process.md`) y sacó la recuperación (era la etapa 9, opcional): queda fuera de alcance. Ninguna etapa hecha.
**Cómo se armó:** se leyó el código que toca la entrada (`sim/advance.ts`, `sim/events.ts`, `sim/power.ts`, `sim/vehicle.ts`, `sim/thermal.ts`, `sim/atmosphere.ts`, `sim/comms.ts`, `sim/state.ts`, `sim/mission/timeline.ts`, `sim/mission/phases.ts`, `render/vehicle.ts`, `render/scene.ts`, `render/bodies.ts`, `ui/panel/pages/index.ts`, `scripts/lib/calibration.ts`) y el plan del lanzamiento como modelo. Se leyeron las fuentes del §2: el blog de NASA del día del regreso, el press kit, la hoja de datos de los paracaídas (extraída con un script propio, porque la herramienta web no lee el PDF), el artículo de la AIAA de 2026 sobre los paracaídas de Artemis II (con la tipografía cifrada: se decodificó), el de la AAS sobre la entrada de Artemis I (11 MB, bajado con `curl`), y dos notas de NASA sobre el escudo térmico y el ensayo de recuperación. Un script del scratchpad voló la misión nominal sin interfaz y pasó la traza de la entrada a latitud y longitud (§4.2). No se tocó código del proyecto ni hay capturas.

Lo que se lee directo de una fuente va sin marca. Lo que es interpretación va marcado *(interpretación)* y lo que es elección de dibujo, *(elección de dibujo)*.

## 1. De dónde se parte

| Tema | Hoy | Consecuencia |
|---|---|---|
| Fin de la física | La interfaz de entrada (EI, 121,92 km) es un evento terminal (`TERMINAL` en `events.ts`). `handleEvent` decide ahí el final por el ángulo: éxito si cae en el corredor, `entry-shallow`/`entry-steep` si no, `entry-no-sep` sin separar el módulo de servicio. E15 se marca hecho en la EI. | La EI deja de ser terminal: la física sigue hasta el agua. El veredicto pasa a salir de lo que pasa (D11). |
| Aerodinámica | `dragArea` con Cd = 0,5 constante (supuesto) sobre el área de Orion. Sin sustentación. | Una cápsula entra con sustentación y la orienta con el alabeo: sin eso no hay guiado ni alcance. Hace falta Cd por Mach, L/D y ángulo de equilibrio (§2, "Falta conseguir"). |
| Masa | `MASS.cm` = 10.387 kg ([A2]); el comentario dice que llega al agua con 9.299 kg ([ORG]). `cmProp` 150 kg (supuesto). | Ver D3. |
| Actitud | Cinemática a 3°/s (supuesto). Con la cápsula sola el DAP AUTO la pone retrógrada. | [A1E] da los ritmos de alabeo del guiado (15°/s en las inversiones, ~10°/s si no): reemplazan al supuesto durante la entrada. |
| Atmósfera | Tabla de Vallado por capas; la de 0–25 km tiene 14 % menos aire que el real (problema abierto de la sesión 39). A 7 km la densidad sale ~21 % baja, a 1,65 km ~6 % y al nivel del mar bien. No hay temperatura. | Bajo los paracaídas la velocidad depende de √ρ: con la tabla de hoy los tiempos publicados no salen. Sin temperatura no hay Mach (D4). |
| Calentamiento | `thermal.ts`: Sutton–Graves con radio de nariz 6,0 m y equilibrio radiativo instantáneo. Una estimación a mano en el pico (10,5 km/s a 60 km) da ~3.770 °F. | Sirve para la intensidad del plasma y la lectura del panel. Las fuentes no coinciden en la temperatura (§2, contradicciones). |
| Comunicaciones | `commsStatus`: red, LOS por la Luna, distancia y retardo. | Falta el apagón de radio por el plasma ([SPL]: ~6 min). |
| Cronograma | E13 en EI − 20 min (`CM_SEP_LEAD_TIME`, coincide con [SPL]), EI en 9/00:53:13 del modelo. E14 y E15 caen los dos en la EI (`timeline.ts`). | El vuelo real tuvo la EI en 9/01:18 contado desde el despegue (22:35 UTC): el modelo la adelanta **25 min**, no los 36 que dice `process.md` comparando con el cronograma *(interpretación: la EI real, 23:53 UTC, es exactamente la apertura de la ventana, 22:24 UTC, más los 9/01:29 del cronograma; el cronograma contaba desde la apertura)*. |
| Geografía | La Tierra gira alrededor de la normal del plano único, así que la traza en el suelo es **siempre el mismo gran círculo**, el que pasa por LC‑39B con rumbo este (decisión 33). | La entrada nominal empieza sobre el norte de México y el amerizaje cae en el Atlántico, no frente a San Diego (§4.2, D2). |
| Cámaras y Tierra en 3D | Malla polar centrada en la plataforma y suelo propio de 5 km (sesión 43). Cámara PLATAFORMA fija en el suelo. | A ~790 km de la plataforma la malla polar tiene facetas de 0,5° y se aparta hasta ~60 m de la esfera: el mar del amerizaje necesita lo mismo que la plataforma, recentrado (D9). |
| Modelo 3D | La cápsula tiene escudo en bloques, hombro, casco a 32,5° y la cubierta delantera bajo el acople (`ST.bayTop`), pero como una sola pieza. No hay paracaídas, bolsas ni mar. | La cubierta delantera tiene que ser una pieza propia que se suelta. Todo lo demás es nuevo. |
| Panel | No hay página de entrada. La placa de pirotecnia tiene `Pyro Arm`, `ICPS Sep` y `CM/SM Sep`; en la sesión 30 se dejaron afuera `Drogue Deploy`, `Main Deploy` y `Riser Cut` "porque el descenso no se simula" (`docs/analisis-panel-cabina.md`). | Con el descenso simulado, esas palancas de 12.png pasan a tener función (D6). |
| Fin de misión | El cartel dice que el descenso con paracaídas y el amerizaje no se simulan (`end.note`). Falta la foto de amerizaje (`ASSETS.md`). | El cartel cambia de contenido; la foto la elige Gastón. |
| Mapa y recuadro | Desde E13 el recuadro (y en el celular, el mapa) vuelve a ±9.000 km (`INSET_LANDING_DISTANCE`, `phoneMapStage`). | Los 3.148 km de la entrada entran en ese encuadre; falta el punto de amerizaje. |

## 2. Datos y fuentes

### Conseguidos en esta sesión

**[SPL]** NASA, blog "Artemis II Flight Day 10: Live Re-Entry Updates", 10/04/2026 (`nasa.gov/blogs/missions/2026/04/10/artemis-ii-flight-day-10-re-entry-live-updates/`). Lo que pasó en el vuelo, en hora del este (EDT). Primaria. El MET se calcula con el despegue a las 18:35 EDT del 01/04 ([LDAY]).

| Hora (EDT) | MET real | Evento | Dato publicado | SI |
|---|---|---|---|---|
| 19:33 | 9/00:58 | Separación CM/SM | — | — |
| 19:37 | 9/01:02 | Encendido de elevación del CM (CM raise burn) | — | — |
| 19:53 | 9/01:18 | Interfaz de entrada | 400.000 ft, Mach 35, "about 1,956 statute miles from the splashdown site" | 121,92 km; **3.148 km** |
| — | — | Apagón de radio planificado | "about six minutes" | ~6 min |
| 20:00 | 9/01:25 | Comunicaciones de vuelta | — | EI + 7 min |
| 20:03 | 9/01:28 | Paracaídas de frenado (drogues) | 23.400 ft, 479 ft/s, a 0,8 millas del punto de amerizaje | 7.132 m; 146 m/s; 1,29 km |
| 20:04 | 9/01:29 | Corte de los de frenado y apertura de los principales | 5.400 ft, "less than 200 ft/s" | 1.646 m; < 61 m/s |
| 20:07 | 9/01:32 | Amerizaje frente a San Diego (17:07 PDT); empieza el apagado de la cápsula | — | EI + 14 min |
| 20:12 | 9/01:37 | Se acercan los botes | — | — |
| 21:34 | 9/02:59 | Tripulación afuera, en la balsa ("front porch") | — | — |
| 21:56–21:58 | 9/03:21–23 | Tripulación izada a los helicópteros y a bordo del USS John P. Murtha | — | — |
| 04:27 (11/04) | 9/09:52 | Cápsula asegurada en el dique del buque | — | — |

**[PK]** NASA, "Artemis II Press Kit" (`nasa.gov/artemis-ii-press-kit/`). El plan antes del vuelo. Primaria.
- Cronograma: separación CM/SM 9/01:13, elevación del CM 9/01:16, EI 9/01:33 (400.000 ft, ~76 millas), amerizaje 9/01:46, RCS del CM en seguro 9/01:53 (+7 min), apagado final 9/02:01 (+15 min).
- "Temperatures around 3,000 °F"; el plasma corta las comunicaciones.
- Cubierta delantera "at an altitude of less than 36,000 feet"; dos de frenado de 23 ft a 25.000 ft, que bajan a 307 mph; tres pilotos de 11 ft a 9.500 ft; tres principales de 116 ft que bajan de ~130 mph a 17 mph.
- "The crew module may land upright, upside down, or on its side. Once in the water, a system of five orange airbags will inflate around the top of the spacecraft and flip the capsule into an upright position."
- Clima para el amerizaje: sin lluvia ni tormentas a menos de 30 nmi, olas significativas de menos de 6 ft, viento de menos de 25 kt. Tripulación en el barco en menos de 2 h.

**[CPF]** NASA, hoja de datos "Orion's Parachute System" (2017, `nasa.gov/wp-content/uploads/2017/12/orion_parachutes.pdf`). Primaria; anterior a Artemis I.

| Paracaídas | Cantidad × diámetro | Masa c/u | Despliegue (altura, velocidad) | Otros |
|---|---|---|---|---|
| De la cubierta delantera (FBCP) | 3 × 7 ft (2,13 m) | 8 lb (3,6 kg) | 26.500 ft (8.077 m) a 475 ft/s (145 m/s) | Kevlar; ~100 ft (30,5 m) de la cubierta a la copa |
| De frenado (drogue) | 2 × 23 ft (7,01 m) | 80 lb (36,3 kg) | 25.000 ft (7.620 m) a 450 ft/s (137 m/s, 307 mph) | ~400 ft² (37,2 m²); ~100 ft de largo; 24 líneas de ≥ 5.000 lb (22,2 kN) cada una |
| Pilotos | 3 × 11 ft (3,35 m) | 11 lb (5,0 kg) | 9.500 ft (2.896 m) a 190 ft/s (57,9 m/s, 130 mph) | ~95 ft² (8,8 m²) |
| Principales | 3 × 116 ft (35,4 m) | 310 lb (141 kg) | 9.000 ft (2.743 m) a 130 mph | > 10.500 ft² (975 m²); ~265 ft (80,8 m) de la cápsula a la copa; 80 líneas de ≥ 1.500 lb (6,67 kN) cada una; ~10 millas de líneas en total |

Además: la atmósfera la frena a 325 mph (145 m/s); amerizaje a 17 mph (7,6 m/s), ≤ 20 mph (8,9 m/s); tolera perder uno de frenado o uno principal. Los fabrica Airborne Systems.

**[CPAS26]** J. S. Daum (NASA JSC), "Artemis II Descent and Landing: A Preliminary Performance Assessment of the Orion Parachute System", AIAA 2026 (NTRS 20260003320). Primaria, sobre el vuelo.
- Los de la cubierta son de cinta cónica de 12 gajos y porosidad variable, ~7 ft, lanzados por mortero a ~24.000 ft, con un algoritmo que elige el momento por la actitud y el giro de la cápsula.
- Los de frenado, de cinta cónica de 23 ft, salen por mortero después de soltar la cubierta; se cortan con cortadores pirotécnicos y tres pilotos de cinta de 10 ft sacan los tres principales, tipo *ringsail* de ~11.000 ft² (~1.020 m²).
- **Rizado (reefing):** cada paracaídas de frenado y cada principal tiene cuatro cortadores de la línea de rizado, dos a los 8 s y dos a los 16 s del despliegue.
- Bajo los principales, los propulsores de alabeo del RCS mantienen la cápsula apuntada según la velocidad horizontal, para que "knifes into the water". Al detectar el agua (por la unidad inercial o por la tripulación) se cortan enseguida las bandas de los principales y se inhibe el RCS.
- Los principales se hundieron en menos de 10 min (no se recuperaron).
- Se desprendieron restos: placas de protección térmica, escudo carbonizado, aislante, tapas, bolsas de despliegue, sabots. Hubo impactos de restos en los paracaídas de la cubierta.

**[A1E]** Rea, McNamara y Kane, "Orion Artemis I Entry Performance", AAS 24‑174 (NTRS 20240000024). Primaria, de Artemis I.
- Guiado **PredGuid**: predictor‑corrector numérico (NPC) más la fase final de Apollo. Seis fases: rol inicial (alabeo preelegido en 0°, como mucho 15°, hasta que la velocidad vertical pasa de −700 ft/s), manejo de energía, *Up Control*, balística, final y terminal (guiado proporcional de rumbo hasta el despliegue de los paracaídas).
- El NPC ajusta el alabeo sobre la L/D vertical con una tolerancia de 25 nmi; la fase balística congela el alabeo cuando faltan menos de 100 nmi para la fase final.
- Canal lateral de Apollo con inversiones de alabeo (6 en Artemis I). Ritmos: ±15°/s en las inversiones y ~±10°/s el resto.
- Encendido de elevación del CM a lazo cerrado, fuera de la atmósfera, para llevar el ángulo de la EI al objetivo.
- Ángulo inercial en la EI de −5,66° (lo que ya usa el modelo, `ENTRY_CORRIDOR`).
- En Artemis I el aire fue ~10 % menos denso que la atmósfera estándar y la L/D ~5 % menor que la prevista. Requisito: amerizar a menos de 5,4 nmi (10 km) del objetivo; Artemis I, 2,7 nmi. Bajo los paracaídas, el viento la deriva.

**[HS]** NASA, "Rigorous analysis confirms NASA's Artemis II heat shield performance" (octubre de 2026). Primaria.
- La trayectoria se modificó acortando el alcance máximo (respecto del rebote de Artemis I).
- "External temperatures exceeding 4,000 °F"; velocidad máxima de 39 veces la del sonido.
- Entró a 192 ft (58,5 m) de la EI prevista y amerizó a 0,59 millas (0,95 km) del punto previsto.
- 9 puntos de pérdida de material carbonizado contra 103 en Artemis I; 186 bloques de Avcoat; 1.300 placas en el casco; la cabina a mediados de los 70 °F.

**[REC]** NASA, "NASA trains for Orion water recovery ahead of Artemis II launch" (03/04/2025, ensayo URT‑12 en el USS Somerset). Plan antes del vuelo: "the Artemis II spacecraft will fly 1,775 nautical miles" (3.287 km) desde la EI, entrada directa, de ~25.000 a 325 mph, 20 mph al agua; buzos, collar, malacate al dique del buque, helicóptero.

**[OFF]** NASA, "Orion Fun Facts": 11 paracaídas, de 25.000 a 325 mph, 17 mph al agua, 80 líneas por principal, empacados a ~44 lb/ft³.

**[ORG]** (ya en el proyecto, `docs/analisis-orion-reference-guide.md` §2.5): 325 mph al salir de la atmósfera; los 11 paracaídas desde poco menos de 5 millas (~8 km); principales de 270 lb; escudo a ~5.000 °F; cápsula al amerizar de 20.500 lb (9.299 kg).

**Secundarias** (solo control): Spaceflight Now (10/04/2026) describe una "modified skip‑entry" con una primera bajada, una subida corta ("lofted profile"), 24.000 mph y ~5.000 °F. Notas de prensa dan ~3,9 g de pico (sin medición publicada). Un resumen de búsqueda da para Orion una L/D hipersónica de diseño de 0,3 con ángulo de equilibrio de ~160° y dispersiones de ±2° y ±0,035 (sin la fuente original).

### Derivado de lo anterior (sin medir)

Con la atmósfera estándar de 1976 y la masa bajo los paracaídas en ~9,8 t (9.299 kg más los paracaídas empacados) *(interpretación: velocidad terminal en cada etapa)*:

| Qué | Cuenta | Resultado |
|---|---|---|
| Arrastre de los tres principales abiertos | 7,6 m/s al nivel del mar ([CPF]) | CdS ≈ 2.600 m² en total, ~870 m² cada uno: Cd₀ ≈ 0,89 sobre los 982 m² de un disco de 116 ft |
| Con dos principales | misma CdS × 2/3 | 9,3 m/s (20,8 mph): coincide con "tolera perder uno" y el tope de 20 mph |
| Frenado con dos paracaídas | 57,9 m/s a 9.500 ft ([CPF]) | CdS ≈ 62 m² en total |
| Cápsula sola, subsónica | 146 m/s a 23.400 ft ([SPL]) | CdS ≈ 15,5 m² (Cd ≈ 0,79 sobre 19,6 m²); por cada paracaídas de frenado quedan ~23 m² (Cd₀ ≈ 0,6) |
| Control | Terminal con los de frenado a 5.400 ft | 54 m/s = 178 ft/s, "less than 200 ft/s" ([SPL]) |
| Por qué hay rizado | Un principal abierto de golpe a 54 m/s y 1,6 km | ~1,3 MN, contra 534 kN de sus 80 líneas: tiene que abrirse por etapas *(interpretación; la resistencia de la tela y el golpe de apertura no se modelan)* |
| Tiempos | De 7,13 a 1,65 km en ~60 s y de 1,65 km al agua en ~180 s ([SPL]) | Promedios de 91 y 9,1 m/s: coherentes con las velocidades de arriba |

### Contradicciones entre fuentes

- **Alturas de los paracaídas:** cubierta a 26.500 ft ([CPF]), "less than 36,000 ft" ([PK]) y ~24.000 ft ([CPAS26]); frenado a 25.000 ft ([PK], [CPF]) y 23.400 ft en el vuelo ([SPL]); principales a 9.000–9.500 ft ([CPF], [PK]) y 5.400 ft en el vuelo ([SPL]).
- **Temperatura:** ~3.000 °F ([PK]), más de 4.000 °F ([HS]), ~5.000 °F ([ORG] y la nota de Spaceflight Now).
- **Alcance desde la EI:** 1.775 nmi = 3.287 km ([REC], antes del vuelo) y 1.956 millas terrestres = 3.148 km ([SPL], el vuelo).
- **Mach:** 35 en la EI ([SPL]) y 39 como máximo ([HS]). Se pueden cumplir los dos: el Mach crece al bajar porque el aire es más frío *(interpretación)*.
- **Principales:** > 10.500 ft² ([CPF]) y ~11.000 ft² ([CPAS26]); 310 lb ([CPF]) y 270 lb ([ORG]). **Pilotos:** 11 ft ([CPF], [PK]) y 10 ft ([CPAS26]).
- **Cronograma:** EI en 9/01:33 ([PK]), 9/01:29 (cronograma del 18/03) y 9/01:18 en el vuelo, contado desde el despegue.

### Falta conseguir (etapa 0)

1. **Imágenes, elegidas por Gastón** (`docs/reference/entry/`, mismas reglas que las del lanzamiento: referencia, fuera de git, sin logos en la app): el plasma visto desde la cápsula o desde afuera, los paracaídas abiertos (forma y colores de los de frenado y los principales), el amerizaje (salpicadura, la cápsula en el agua con las bolsas), y el mar de ese día. Para la foto del cartel final: una de images.nasa.gov con crédito "NASA", registrada en `ASSETS.md`.
2. **Aerodinámica de Orion:** Cd hipersónico, L/D y ángulo de equilibrio, y el Cd por Mach (supersónico, transónico, subsónico). Candidatos: la base de datos aerodinámica del CM en NTRS (Bibb y otros) y la charla de Bibb en IPPW 2018. Si no aparecen: supuestos (Cd hipersónico ~1,2–1,3 y L/D ~0,27, de memoria para cápsulas tipo Apollo, sin verificar), con el Cd subsónico derivado arriba.
3. **Rizado:** qué fracción del área tiene cada etapa de los de frenado y de los principales, y cuánto tarda en inflarse cada paracaídas (artículos de CPAS en NTRS). Si no aparece, se eligen para que salgan los tiempos de [SPL].
4. **Masa de la cubierta delantera** y de lo que la acompaña (morteros, bolsas).
5. **Límite de g para la tripulación** en la entrada (NASA‑STD‑3001, vol. 2) y las g del vuelo si se publicaron.
6. **Estado del mar** del 10/04/2026 en la zona de recuperación (altura de ola, viento).
7. **Δv del encendido de elevación del CM** en Artemis II (o en Artemis I).
8. Fuente primaria de que **el módulo de servicio se quema** al entrar, y de **cuándo se inflan las bolsas** de enderezamiento.
9. En las fotos: **en qué posición quedó la cápsula** al amerizar y si se inflaron las bolsas.

## 3. Decisiones

Cada una con una recomendación y las alternativas que se descartan. **Gastón aceptó todas las recomendaciones** (sesión 58).

| # | Decisión | Recomendación | Alternativas descartadas |
|---|---|---|---|
| D1 | Perfil de entrada y guiado | **Entrada directa "elevada", como la de Artemis II, con un guiado predictor‑corrector simplificado** (el PredGuid de [A1E]: rol inicial en 0°, la magnitud del alabeo por secante sobre una predicción numérica en ciclos fijos, inversiones de signo para el alcance lateral, alabeo congelado al final) **hacia un punto a 3.148 km de la EI sobre el suelo** ([SPL]) | Alabeo constante sin guiado (no apunta a nada); rebote como Artemis I (NASA lo dejó para Artemis II, [HS]); los 1.775 nmi de [REC] (plan anterior al vuelo) |
| D2 | Dónde cae | **Donde la lleve la física: en el modelo, el Atlántico, ~790 km al este de LC‑39B** (28,4° N, 72,5° O), explicado en la guía. Una máscara de tierra y agua a lo largo de la traza, sacada de la textura de NASA, decide si una cápsula que cae lejos del objetivo amerizó o tocó tierra | Girar la textura de la Tierra para que caiga frente a San Diego (falsea la geografía de todo lo demás); geografía 3D real (es el pendiente "Tres dimensiones de verdad") |
| D3 | Masa de la cápsula | **Los 10.387 kg de [A2] desde E13, restando lo que se suelta (cubierta, paracaídas, con las masas de [CPF]) y el propelente del RCS. Los 9.299 kg de [ORG] quedan como control** | Pasar a 9.299 kg en E13 (contradice a [A2] y no dice qué se fue) |
| D4 | Atmósfera baja | **Troposfera de la U.S. Standard Atmosphere 1976 (0–25 km) con su temperatura, empalmada con Vallado arriba, temperatura hasta 86 km para el Mach, y `npm run tune`.** Cierra el problema abierto de la sesión 39 | Dejar la tabla: a 7 km los paracaídas bajarían ~11 % más rápido y los tiempos de [SPL] no saldrían |
| D5 | Alturas de los paracaídas | **Las del vuelo ([SPL]): frenado a 23.400 ft y principales a 5.400 ft; la cubierta y sus paracaídas poco antes (~24.000 ft, [CPAS26]).** Los nominales de [PK] y [CPF] van en la guía, citados como el plan | Los nominales (25.000 y 9.500 ft): ~5 min bajo los principales en vez de los 3 del vuelo |
| D6 | Qué hace la tripulación | **Nada obligatorio:** guiado y secuencia de paracaídas automáticos. Puede volar el alabeo con el RHC (DAP en MAN) y tiene las palancas de respaldo de la placa "Survival Pyros" de 12.png: `Drogue Deploy`, `Main Deploy` y `Riser Cut / Upright Deploy`, con `Pyro Arm`. **Un paracaídas que recibe más carga que la resistencia publicada de sus líneas se rompe** | Solo mirar; palancas sin límite (abrir los principales a Mach 2 funcionaría) |
| D7 | Hasta dónde sigue | **Hasta el apagado final, 15 min después del amerizaje** ([PK]): corte de los principales al tocar el agua y su hundimiento en menos de 10 min ([CPAS26]), bolsas de enderezamiento, RCS en seguro a los 7 min. Sin recuperación (Gastón la sacó del plan) | Terminar en el amerizaje (no se ven el corte ni las bolsas); simular la recuperación entera (2 h hasta la tripulación en el buque) |
| D8 | Cámara | **Una nueva, AMERIZAJE (`splash`, tecla 7): fija a ~10 m sobre el agua y ~1,5 km del punto previsto, con la vertical local arriba y zoom de telescopio, como PLATAFORMA. AUTO pasa de NAVE a AMERIZAJE al abrirse los principales** | Solo NAVE (la cápsula de cerca, sin mar ni horizonte); desde el buque (no hay buque: la recuperación quedó afuera) |
| D9 | Mar | **Un parche de mar propio de 5 km con olas deterministas** (suma de ondas de Gerstner; mar de ~1 m, supuesto dentro del límite de 6 ft de [PK]) **y la malla polar de la Tierra recentrada en el amerizaje mientras la cámara está ahí** | Mar plano con brillo (no se lee como mar y la cápsula no flota); el parche sin recentrar la malla (a 790 km de la plataforma se aparta ~60 m de la esfera) |
| D10 | Plasma | **Capa de choque luminosa delante del escudo, estela de plasma, chispas y restos (los de [CPAS26]), escudo que se oscurece con el calor acumulado y apagón de radio. La intensidad sale del calentamiento de la física; los colores, de las fotos que elija Gastón.** La ruptura del módulo de servicio, opcional | Solo el resplandor; sin plasma |
| D11 | Finales de misión | **Éxito: amerizar en el agua a ≤ 20 mph** ([CPF]). **Fracasos por física:** rebote fuera de la atmósfera, más g que el límite humano (fuente a buscar), paracaídas rotos, tocar tierra. Sin separar el módulo de servicio sigue como hoy (fracaso en la EI). El corredor pasa a ser una CAUTION predictiva. El cartel da distancia al objetivo (requisito 5,4 nmi, [A1E]), g máximas, temperatura máxima y velocidad de amerizaje | Mantener el veredicto en la EI por el ángulo (la entrada no decidiría nada) |
| D12 | Warp | **En la EI baja a ×10 (como E4 y E5) y al abrirse los de frenado, a ×1, sin volver solo**; después del amerizaje el usuario lo sube. Con la tripulación automática o sin interfaz no baja | Sin cambios: a ×10.000 la entrada entera (14 min) pasa en un frame |
| D13 | Demostración y tutorial del regreso | **Una segunda demostración, "Regreso y amerizaje", que vuela sin interfaz hasta E13 − 2 min (`flyTo`, como el modo demostración) y sigue con la tripulación automática; el tutorial suma pasos para la separación, la entrada y los paracaídas** | Solo la misión completa (llegar a E13 a ×10.000 lleva ~80 s más las pausas); guardar en el build una foto del estado (otro archivo que la calibración tiene que mantener) |

## 4. Diseño

### 4.1 Simulación (`sim/`)

**Aerodinámica de la cápsula** (`sim/entry.ts`, nuevo, puro): Cd por Mach, L/D y ángulo de equilibrio (§2, "Falta conseguir"), sobre los 19,6 m² del escudo. Desde E13, `forces` (`power.ts`) suma la sustentación: L = (L/D)·D, perpendicular a la velocidad relativa al aire, en el plano que forman la vertical local y esa velocidad, girado el ángulo de alabeo alrededor de ella. Como el arrastre, contra el aire que gira con la Tierra (`airVelocity`). La actitud de la cápsula en la entrada deja de ser "retrógrada": el eje del escudo queda a ~20° del flujo en el plano del alabeo *(interpretación del ángulo de equilibrio de ~160°)*, con los ritmos de [A1E] (15°/s en las inversiones, 10°/s si no) en lugar de los 3°/s supuestos. La PFD muestra el alabeo en esa fase.

**Guiado** (`sim/mission/entryGuidance.ts`, nuevo). Una versión simplificada de PredGuid ([A1E]):
- Ciclos fijos cada 2 s de MET desde la EI, como breakpoints de `advance.ts`: el comando solo cambia ahí y se calcula del estado en ese instante, así que no depende de cómo los frames cortan el tiempo. Dentro del ciclo el alabeo va en rampa hasta el comando, a ritmo fijo, y el tramo se corta donde termina la rampa (el integrador no cruza el quiebre a ciegas).
- **Rol inicial:** alabeo 0° hasta que la velocidad vertical pasa de −213 m/s (−700 ft/s).
- **Predictor‑corrector:** integra hacia adelante un modelo de punto con la misma atmósfera, la misma aerodinámica y solo la gravedad de la Tierra (RK4 de paso fijo, hasta la altura de los paracaídas de frenado), con la magnitud del alabeo como incógnita, y la ajusta por secante para anular el error de alcance al objetivo. Número fijo de iteraciones con arranque en caliente, para que la salida sea continua en el estado.
- **Balística:** congela la magnitud cuando faltan menos de 185 km (100 nmi). **Terminal:** mantiene el rumbo hasta la cubierta.
- **Lateral:** el signo del alabeo se invierte cuando el alcance lateral sale de un pasillo que se angosta con la velocidad (como Apollo). El plano único lo vuelve chico pero real: la integración es 3D.
- Si el predictor no converge (entrada muy fuera del corredor), alabeo de máxima sustentación hacia el lado que corresponda y un aviso.
- El objetivo es un punto fijo a la Tierra: el sub‑punto de la EI nominal más 3.148 km sobre el suelo, a lo largo de la traza. Lo calcula la calibración y lo guarda en `params.json` (`nominal.landingTarget`).

**Encendido de elevación del CM** en EI − 16 min ([SPL]) con el RCS de la cápsula, a lazo cerrado sobre el ángulo de la EI ([A1E]). Con la calibración de hoy, que ya apunta el ángulo de la EI a −5,66°, su Δv nominal es casi cero; corrige los errores de una RTC mal hecha. Si aparece el Δv real (§2, punto 7), la calibración apunta un poco más empinado y el encendido lo corrige a −5,66°.

**EI no terminal.** Se sigue registrando (E14, `record.ei`), pero la física sigue. E15 pasa al amerizaje. La fase de `phases.ts` sigue siendo `ENTRADA` (color del trazo de 1.png) hasta el final; la barra de estado muestra "Entrada", "Paracaídas" y "Amerizada" con `displayPhaseLabel`, como "Cuenta final".

**Calentamiento y apagón:**
- El calor acumulado (integral de la tasa de Sutton–Graves) va como un componente más del estado integrado, como el propelente: así sale igual con cualquier corte de frames. Lo usan el escudo carbonizado del dibujo y el cartel final. La temperatura máxima va al registro.
- Apagón de radio en `commsStatus` (causa nueva, `PLASMA`) mientras la tasa de calentamiento pasa de un umbral. El umbral se elige para que el nominal dure ~6 min y termine en EI + 7 min ([SPL]) *(supuesto calibrado; no es un modelo de densidad electrónica)*. Houston calla, como en la LOS lunar.

**Paracaídas** (estado nuevo `descent`: qué paracaídas hay, en qué etapa del rizado y desde cuándo):
- Disparos por altura con monitores de eventos (como la EI, refinados por regula falsi): cubierta y sus paracaídas a ~24.000 ft (D5), frenado a 23.400 ft, corte de los de frenado y pilotos a 5.400 ft, principales enseguida.
- Rizado por tiempo (breakpoints a los 8 y 16 s de cada despliegue, [CPAS26]), con las fracciones de la etapa 0 o, sin dato, elegidas para que salgan los tiempos de [SPL].
- El arrastre de cada paracaídas abierto: CdS(t) con una rampa de inflado (supuesto) hacia las áreas derivadas en el §2. Total: cápsula más paracaídas.
- **Carga:** q·CdS de cada paracaídas contra la suma de la resistencia de sus líneas ([CPF]): si la pasa, se rompe y se suelta (D6).
- Lo que se suelta pasa a ser parte desprendida, con gravedad y arrastre, como los boosters: la cubierta con sus paracaídas, los de frenado cortados, los principales cortados después del agua. Sus coeficientes balísticos son supuestos.
- Bajo los principales, el DAP AUTO mantiene la cápsula alineada con la velocidad horizontal ([CPAS26]).

**Amerizaje:**
- El evento `surface` deja de ser solo un choque. Si la cápsula toca agua (máscara, §4.2) con los principales abiertos y a ≤ 8,9 m/s, es amerizaje; si toca tierra o va más rápido, fracaso (D11).
- Después la cápsula queda **a flote**: sujeta a un punto fijo a la Tierra, como `holdDown` en la plataforma, sin integrar. El tiempo sigue.
- Secuencia después del agua: corte de las bandas de los principales al instante ([CPAS26]), bolsas (hora a buscar en la etapa 0), RCS en seguro a los 7 min y apagado final a los 15 min ([PK]). Ahí termina la misión con éxito (D7).

**Masa** (D3): las masas de [CPF] salen de la cápsula cuando se sueltan; al llegar al agua se compara con los 9.299 kg de [ORG] como control, con la diferencia anotada.

**Calibración:** la entrada no entra en el bucle de `npm run tune` (cada vuelo se corta en la EI, como hoy, para que no tarde más). Al final, un vuelo nominal completo hasta el apagado escribe `nominal.landingTarget`, el MET del amerizaje y los controles.

**Tests nuevos** (con tolerancias, contra [SPL] y [CPF]): de la EI a los de frenado ~10 min; de ahí a los principales ~1 min; de ahí al agua ~3 min; amerizaje a ~7,6 m/s; velocidad al abrirse los de frenado ~146 m/s y bajo los de frenado a 5.400 ft < 61 m/s; apagón de ~6 min; el nominal amerriza a menos de 10 km (5,4 nmi) del objetivo; con un principal menos, ≤ 9,3 m/s; un principal abierto a velocidad de frenado se rompe; independencia de los frames a lo largo de la entrada; masa al agua contra [ORG]; los finales de D11 (rebote, demasiado empinada, tierra).

### 4.2 Geografía y mar (D2, D9)

**Dónde cae.** El script del scratchpad voló la misión nominal hasta la EI y siguió el plano del modelo hacia adelante, con la Tierra girando:

| Punto | Latitud, longitud | Sol sobre el horizonte |
|---|---|---|
| EI nominal (9/00:53:13, 10,995 km/s, −5,659°) | 26,5° N, 104,4° O (norte de México) | 61° |
| 1.000 km de arco inercial | 27,8° N, 95,6° O (golfo de México) | 52° |
| 2.500 km | 28,6° N, 82,1° O (Florida) | 39° |
| **Amerizaje con los 3.148 km de [SPL]** (3.491 km de arco inercial, con lo que gira la Tierra en 14 min) | **28,4° N, 72,5° O**, Atlántico, 792 km de LC‑39B | 30° (de tarde, como el real a las 17:07 PDT) |
| Con los 3.287 km de [REC] | 28,3° N, 71,1° O | 29° |

La traza es el gran círculo de la plataforma, que tiene su vértice en LC‑39B: **la cápsula pasa sobre la plataforma** unos 800 km antes de amerizar. Ese círculo no llega a la latitud de San Diego (en 117° O está a 23,7° N): el plano único no puede reproducir el lugar real, y la guía lo tiene que decir. Un alcance de ~2.250–2.900 km de arco inercial cae sobre Florida y uno de ~750–2.250 km, en el golfo de México.

**Máscara de tierra y agua.** Como la traza es siempre la misma, alcanza con una tabla de una dimensión: agua o tierra a lo largo del gran círculo, cada ~1 km, sacada de la textura de NASA por un script (`scripts/extract-track-water.ts` → `sim/mission/track-water.json`, como `nominal-path.json`). El alcance lateral es de pocos km: se usa el punto más cercano de la traza. La resolución es la de la textura (~2 km por píxel en el parche de Florida, ~10 km afuera).

**Malla de la Tierra recentrada.** `padSphereGeometry` pasa a recibir el centro: la plataforma o el punto de amerizaje. Se arma la del amerizaje cuando la cámara se acerca (a menos de 50 km, como la plataforma) y se descarta al irse; `padMeshSag` y el agujero del suelo usan el centro activo. Así hay una sola malla de 118.000 vértices a la vez.

**Parche de mar** (`render/ocean.ts`, nuevo): 5 km de radio en el marco este‑norte‑arriba del punto de amerizaje, con origen flotante, como el suelo de la plataforma, y el mismo fundido con la textura entre 3 y 5 km. Olas: suma de ~8 ondas de Gerstner, función pura del MET (determinista), con altura significativa de ~1 m y viento del oeste *(supuesto, a revisar con el estado del mar de la etapa 0)*. Brillo especular del Sol, el color del agua de la foto que elija Gastón, la bruma de la atmósfera como el suelo. Centro: el punto de amerizaje predicho al abrirse los de frenado (queda en el estado; a 1,3 km del agua el error es chico) o, antes, el objetivo.

### 4.3 Plasma y calentamiento (`render/plasma.ts`, nuevo; D10)

- **Capa de choque:** una cáscara delante del escudo, separada unos centímetros, con brillo aditivo. Intensidad: la tasa de calentamiento de la física, normalizada con el pico nominal *(elección de dibujo)*; color de las fotos. Se apaga sola cuando baja el calentamiento.
- **Estela de plasma:** una banda aditiva detrás de la cápsula, como la estela de humo pero corta y luminosa, que se alarga con la velocidad *(elección de dibujo)*.
- **Chispas y restos:** partículas deterministas en ranuras fijas de tiempo, como la nube del despegue, desde el hombro del escudo, con la tasa ligada al calor; los restos de [CPAS26] (placas, escudo carbonizado, aislante) como unas pocas partículas más grandes.
- **Escudo carbonizado:** el material del escudo se oscurece con el calor acumulado del estado; los bloques se siguen viendo.
- **Módulo de servicio** (opcional): ya es una parte desprendida con arrastre; con su calentamiento, se parte en fragmentos que brillan y desaparecen *(elección de dibujo; falta la fuente de que se quema, §2 punto 8)*.
- La entrada es de día (el Sol a 61° en la EI): el brillo se ve contra el cielo oscuro de 60–80 km, no contra el azul de abajo. Las estrellas ya se apagan con el brillo del cielo (sesión 49).

### 4.4 Paracaídas y cubierta delantera (`render/parachutes.ts`, nuevo; `render/vehicle.ts`)

- **Cubierta delantera:** en `vehicle.ts` pasa a ser una pieza propia (la parte superior del CM bajo el acople, `ST.bayTop`), que se suelta como parte desprendida; debajo queda el compartimento de los paracaídas.
- **Paracaídas de la cubierta:** 3 de cinta cónica de 12 gajos y 2,13 m, a ~30 m de la cubierta, que se la llevan.
- **Frenado:** 2 de cinta cónica de 7,0 m con 24 líneas, a ~30 m; el mortero los tira con su bolsa y su sabot (restos, [CPAS26]).
- **Pilotos:** 3 de cinta de ~3 m que sacan a los principales de sus bolsas.
- **Principales:** 3 *ringsail* de 35,4 m con 80 líneas, a ~81 m de la cápsula; abiertos en racimo, con un ángulo entre ellos *(elección de dibujo)*.
- **Forma por etapa:** cada paracaídas se arma con gajos (superficies por anillos) y líneas como segmentos. El diámetro sale del mismo CdS(t) de la física: rizado en dos etapas e inflado. Mientras está abierto, la copa "respira" un poco *(elección de dibujo, función pura del MET)*. Las bandas siguen la velocidad relativa al aire, que da la física.
- **Colores** de las fotos de la etapa 0 (los principales reales son de paños naranjas y blancos). Sin texturas de detalle (decisión 51): los huecos de las cintas como geometría o como bandas de color.
- **La cápsula colgada:** el modelo cuelga de las bandas con un ángulo *(supuesto, a medir en las fotos)*; la orientación alrededor de la vertical la da la física (D6).

### 4.5 Amerizaje (`render/splash.ts`, nuevo)

- **Salpicadura:** al tocar el agua, una explosión de espuma (partículas deterministas, `--c-smoke-steam` o un blanco de las fotos) y un anillo de onda que se abre *(elección de dibujo)*.
- **A flote:** la cápsula sigue la altura y la inclinación de las olas en su punto, amortiguadas *(elección de dibujo; la flotación no se simula)*.
- **Principales sobre el agua:** después del corte se apoyan en el mar, se arrugan y se hunden en ~10 min ([CPAS26]).
- **Bolsas de enderezamiento:** cinco esferas naranjas que se inflan alrededor de la parte de arriba ([PK]); tiempo y color de las fotos. Si la cápsula queda de costado o invertida, depende de lo que muestren las fotos (§2, punto 9).

### 4.6 Cámara (D8)

- **AMERIZAJE** (`splash`, tecla 7, `?cam3d=splash`): fija a ~10 m sobre el agua, a ~1,5 km del punto previsto, del lado del Sol *(elección de dibujo)*, vertical local arriba, campo visual con la rueda (de 0,3° a 70°), como PLATAFORMA. Sigue a la cápsula desde los paracaídas de frenado (a 7 km de altura y a 1–3 km de distancia horizontal queda casi en el cenit, a 70–90°; el zoom de telescopio la encuentra ahí).
- **AUTO:** NAVE en toda la entrada; al abrirse los principales pasa a AMERIZAJE en 2,5 s, con la misma mezcla que de PLATAFORMA a NAVE (`effectiveCameraMode`).
- En el celular la barra de cámaras pasa a siete teclas: hay que mirar que entren.

### 4.7 Panel y textos

- **`Flt.Entry`** (nueva; el grupo Flt tiene lugar para una pestaña más): altitud, velocidad relativa, Mach, g (actual y máxima), velocidad vertical, ángulo de trayectoria, alcance al objetivo y alcance lateral, alabeo comandado (magenta) y real, fase del guiado (rol inicial, *Up Control*, balística, final, terminal), calentamiento y temperatura, apagón, y la secuencia de paracaídas con su altura y su estado (cubierta, frenado con sus etapas, corte, pilotos, principales con sus etapas, agua, corte de bandas, bolsas, apagado), con el próximo en magenta, como `Flt.Count`. Como D7 del lanzamiento: arriba en la pantalla izquierda desde E13.
- **PFD:** en la entrada, el alabeo como lectura principal.
- **Placa de pirotecnia** (D6): `Drogue Deploy`, `Main Deploy` y `Riser Cut / Upright Deploy` (los rótulos de 12.png), que solo actúan con `Pyro Arm`; con la secuencia automática no hace falta tocarlas. Revierte lo que se descartó en la sesión 30, porque ahora el descenso existe. Si se agrega, el tutorial las señala con `data-press`.
- **Sys.Sum:** pirotecnia de los paracaídas y el apagón en Comm. **Procs:** procedimiento `ENTRY` de solo lectura, todo AUTO (separación, elevación, EI, apagón, frenado, principales, agua, seguro, apagado), como `LAUNCH`.
- **Alarmas:** WARNING si se predice rebote, más g que el límite o tocar tierra; CAUTION si el amerizaje predicho queda a más de 10 km del objetivo, por el apagón (informativa) y por un paracaídas roto. La CAUTION del corredor sigue antes de la EI.
- **Houston** (`capcom.ts`): go para la separación, elevación, "entry interface", aviso del apagón, AOS, frenado, principales, "splashdown", el seguro y el apagado. **Log** con lo mismo (`log.entry.*` en `sim/i18n.ts`).
- **Barra de estado:** las etiquetas de fase de §4.1 y, en PRÓX, el próximo paso del descenso.
- **Mission.Tl:** E14 en la EI y E15 en el amerizaje (predicho o real).
- **Mapa y recuadro:** el objetivo y el punto de amerizaje como marcador de E15; la predicción punteada, en la entrada, es la del predictor del guiado (la de `propagate.ts` no lleva sustentación ni guiado).
- **Cartel final:** sale en el apagado. Distancia al objetivo, g y temperatura máximas, velocidad de amerizaje y MET; la nota de `end.note` cambia (lo que no se simula pasa a ser la recuperación); la foto que elija Gastón.

### 4.8 Tutorial, guías, inicio y documentación

- **Tutorial:** pasos para la separación CM/SM, la entrada (apagón, alabeo, `Flt.Entry`), los paracaídas y el amerizaje (la mano en la cámara AMERIZAJE). Desde la demostración del regreso (D13) o con `?tour=n&met=…`. Una sola lista para los dos idiomas, tiempos desde las constantes.
- **Guías:** Etapas suma la entrada y el descenso con la tabla de [SPL]; Acerca de la nave, los paracaídas ([CPF], [CPAS26]) y el escudo ([HS]); la explicación de por qué en el simulador cae en el Atlántico (D2). Documentación: los enlaces que elija Gastón ([CPF], [SPL], [HS], [CPAS26]).
- **Inicio:** la segunda demostración (D13). **README:** la entrada y el descenso dejan de figurar en lo que no se simula.

## 5. Etapas (un chat por etapa)

Primero la física, para que el dibujo lea el estado real; la atmósfera antes que los paracaídas, porque su caída depende de la densidad; el panel antes del dibujo, para verificar con números.

| Etapa | Qué | Archivos | Verificación | Tamaño |
|---|---|---|---|---|
| 0 | Datos e imágenes: Gastón elige las imágenes; buscar lo de "Falta conseguir" | `docs/reference/entry/`, este plan (§2) | — | chico |
| 1 | Atmósfera baja de 1976 con temperatura y Mach (D4); recalibración | `sim/atmosphere.ts`, `params.json` | Tests: columna de aire ~8,4 km (±2 %), ρ(10 km) = 0,4135 kg/m³ (±1 %), velocidad del sonido al nivel del mar 340,3 m/s; `npm run tune` y los tests del ascenso | chico |
| 2 | Física de la entrada: aerodinámica, alabeo, guiado, encendido de elevación, EI no terminal, calor acumulado, apagón, objetivo en `params.json`; la física se corta por ahora a la altura de los de frenado | `sim/entry.ts`, `sim/mission/entryGuidance.ts`, `power.ts`, `advance.ts`, `events.ts`, `state.ts`, `comms.ts`, `scripts/lib/calibration.ts` | Tests: llega al objetivo a menos de 10 km; independiente de los frames; apagón ~6 min; finales por rebote y por g | grande |
| 3 | Paracaídas y amerizaje en la física: secuencia, rizado, carga, partes desprendidas, máscara de agua, a flote, secuencia hasta el apagado, finales, masa | `sim/entry.ts`, `advance.ts`, `vehicle.ts`, `constants.ts`, `scripts/extract-track-water.ts`, `track-water.json` | Tests de tiempos y velocidades contra [SPL] y [CPF] (§4.1) | mediano |
| 4 | Panel y textos: `Flt.Entry`, PFD, palancas de respaldo, Procs `ENTRY`, Houston, log, alarmas, barra de estado, Mission.Tl, mapa, cartel final | `ui/panel/`, `capcom.ts`, `sim/i18n.ts`, `ui/i18n.ts`, `alarms.ts`, `EndScreen.tsx`, `scene.ts` (marcador) | Tests de mensajes y alarmas; capturas de `Flt.Entry` con `?met=` en la EI, el apagón, los de frenado, los principales y a flote | mediano |
| 5 | Plasma: capa de choque, estela, chispas, restos, escudo carbonizado (y el módulo de servicio) | `render/plasma.ts`, `render/vehicle.ts`, `scene.ts` | Tests de la función pura (determinista, nada sin calentamiento); capturas con NAVE en EI + 1, 3, 5 y 8 min | mediano |
| 6 | Paracaídas y cubierta delantera en 3D: modelos, rizado, inflado, cortes | `render/parachutes.ts`, `render/vehicle.ts`, `scene.ts`, `extract-palette.ts` | Tests: el diámetro sigue al CdS de la física, las bandas siguen al aire, nada antes de su despliegue; capturas con NAVE en cada etapa | grande |
| 7 | Mar, malla recentrada, cámara AMERIZAJE, salpicadura, flotación, bolsas, principales en el agua | `render/ocean.ts`, `render/splash.ts`, `render/bodies.ts`, `render/camera.ts`, `scene.ts`, `TrajectoryView.tsx`, `store.ts` | Tests: error de cuerda de la malla recentrada como el de la plataforma, olas deterministas; capturas con AMERIZAJE en los principales, el agua, +1 min y +10 min; TIERRA sin cambios | grande |
| 8 | Tutorial, guías, inicio (D13), documentación, foto del cartel | `steps.tsx`, `guides/content.tsx`, `StartScreen.tsx`, `store.ts`, `ASSETS.md`, `README.md`, `CLAUDE.md` | `tests/tutorial.test.ts`; capturas con `?tour=`, `?guide=` y `?start` | mediano |
## 6. Riesgos

- **Rendimiento:** el mar con olas, los paracaídas de muchas líneas, el plasma aditivo y la malla recentrada, sumados a lo que ya está sin medir en una GPU (problemas abiertos de las sesiones 43 a 47). Las capturas de SwiftShader van a tardar; de a una.
- **El guiado:** que el predictor‑corrector converja y sea continuo en el estado, para que la misión dé lo mismo frame a frame. Un número fijo de iteraciones y un comando por ciclo lo acotan; el test de independencia de los frames lo vigila.
- **Tiempo de cálculo:** el predictor corre cada 2 s durante 14 min. Con el warp a ×10 en la entrada (D12) es ~1 ciclo por frame; la calibración no lo corre en su bucle.
- **Expectativas por la geografía:** el amerizaje en el Atlántico y la pasada sobre la plataforma se pueden leer como errores. La guía y el tutorial tienen que explicarlo (D2).
- **Datos que faltan:** la aerodinámica de Orion y el rizado pueden no aparecer; serían supuestos marcados, ajustados a los tiempos del vuelo.
- **La actitud es cinemática:** no hay oscilación de la cápsula bajo los paracaídas ni inercia en las inversiones de alabeo; lo que se vea de eso es dibujo.
- **Imágenes:** sin las fotos de la etapa 0 no hay colores de los paracaídas ni del plasma (regla de la paleta).
- **Contradicciones** (§2): cada elección queda anotada en `process.md`.
- **Tests más largos:** la misión completa ya tarda; volar la entrada suma 14 min de física con el predictor.

## 7. Fuera de alcance

- Viento: ni la deriva bajo los paracaídas ([A1E] la menciona) ni en el resto del vuelo.
- El lugar real del amerizaje (la geografía 3D con la inclinación de las órbitas).
- La flotación de verdad (las posiciones estables de la cápsula, el oleaje sobre el casco).
- El sonido, la física de la ablación (cuánto escudo se pierde), los cambios de objetivo por el clima.
- Una entrada de noche: el modelo entra de día, como el vuelo.
- La recuperación (decisión de Gastón, sesión 58): botes, buzos, collar, balsa, helicóptero y buque. La simulación termina en el apagado de la cápsula, 15 min después del amerizaje (D7).
- El aborto con la torre de escape y su descenso: con el modelo de paracaídas sería posible después.
