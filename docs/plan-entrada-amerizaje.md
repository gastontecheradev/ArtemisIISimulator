# Plan: entrada atmosférica y amerizaje con paracaídas

**Pedido (Gastón, sesión 58):** planificar el ingreso a la atmósfera y el amerizaje con los paracaídas, con el mismo nivel de detalle de animaciones que el lanzamiento desde la plataforma.
**Fecha:** 2026-12-20. **Estado:** plan escrito. Decisiones D1–D13 tomadas: Gastón aceptó todas las recomendaciones (sesión 58; decisión 59 de `process.md`) y sacó la recuperación (era la etapa 9, opcional): queda fuera de alcance. **Etapa 0 hecha en los datos** (sesión 59, 2026‑12‑21): aerodinámica, rizado, g, mar, encendido de elevación, módulo de servicio y bolsas en el §2 ("Conseguidos en la etapa 0"), y el diseño del §4 ajustado. De las imágenes hay una sola (`parachutes.jpg`, medida en el §2), y su original es la foto del cartel final (elección de Gastón). El color del plasma sale de la ilustración de la portada del press kit del EFT‑1 (`plasma.jpg`, 2014), con un cálculo de cuerpo negro como control (§2), porque NASA no publicó fotos del plasma desde afuera. Después llegaron las demás (paracaídas de frenado con la cápsula colgada, bolsas, salpicadura, una infografía de la BBC y la cápsula colgada de los principales), medidas en el §2: las imágenes de la etapa 0 están completas. Las contradicciones del §2 quedan resueltas (Gastón delegó la elección), cada una con su motivo.
**Cómo se armó:** se leyó el código que toca la entrada (`sim/advance.ts`, `sim/events.ts`, `sim/power.ts`, `sim/vehicle.ts`, `sim/thermal.ts`, `sim/atmosphere.ts`, `sim/comms.ts`, `sim/state.ts`, `sim/mission/timeline.ts`, `sim/mission/phases.ts`, `render/vehicle.ts`, `render/scene.ts`, `render/bodies.ts`, `ui/panel/pages/index.ts`, `scripts/lib/calibration.ts`) y el plan del lanzamiento como modelo. Se leyeron las fuentes del §2: el blog de NASA del día del regreso, el press kit, la hoja de datos de los paracaídas (extraída con un script propio, porque la herramienta web no lee el PDF), el artículo de la AIAA de 2026 sobre los paracaídas de Artemis II (con la tipografía cifrada: se decodificó), el de la AAS sobre la entrada de Artemis I (11 MB, bajado con `curl`), y dos notas de NASA sobre el escudo térmico y el ensayo de recuperación. Un script del scratchpad voló la misión nominal sin interfaz y pasó la traza de la entrada a latitud y longitud (§4.2). No se tocó código del proyecto ni hay capturas.

Lo que se lee directo de una fuente va sin marca. Lo que es interpretación va marcado *(interpretación)* y lo que es elección de dibujo, *(elección de dibujo)*.

## 1. De dónde se parte

| Tema | Hoy | Consecuencia |
|---|---|---|
| Fin de la física | La interfaz de entrada (EI, 121,92 km) es un evento terminal (`TERMINAL` en `events.ts`). `handleEvent` decide ahí el final por el ángulo: éxito si cae en el corredor, `entry-shallow`/`entry-steep` si no, `entry-no-sep` sin separar el módulo de servicio. E15 se marca hecho en la EI. | La EI deja de ser terminal: la física sigue hasta el agua. El veredicto pasa a salir de lo que pasa (D11). |
| Aerodinámica | `dragArea` con Cd = 0,5 constante (supuesto) sobre el área de Orion. Sin sustentación. | Una cápsula entra con sustentación y la orienta con el alabeo: sin eso no hay guiado ni alcance. Hace falta Cd por Mach, L/D y ángulo de equilibrio (§2, "Falta conseguir"). |
| Masa | `MASS.cm` = 10.387 kg ([A2]); el comentario dice que llega al agua con 9.299 kg ([ORG]). `cmProp` 150 kg (supuesto). | Ver D3. |
| Actitud | Cinemática a 3°/s (supuesto). Con la cápsula sola el DAP AUTO la pone retrógrada. | [A1E] da los ritmos de alabeo del guiado (15°/s en las inversiones, ~10°/s si no): reemplazan al supuesto durante la entrada. |
| Atmósfera | Tabla de Vallado por capas; la de 0–25 km tiene 14 % menos aire que el real (problema abierto de la sesión 39). A 7 km la densidad sale ~21 % baja, a 1,65 km ~6 % y al nivel del mar bien. No hay temperatura. **Resuelto en la etapa 1 (sesión 60):** la norma de 1976 bajo 25 km, con temperatura y Mach. | Bajo los paracaídas la velocidad depende de √ρ: con la tabla de hoy los tiempos publicados no salen. Sin temperatura no hay Mach (D4). |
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

### Conseguidos en la sesión 58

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

**Secundarias** (solo control): Spaceflight Now (10/04/2026) describe una "modified skip‑entry" con una primera bajada, una subida corta ("lofted profile"), 24.000 mph y ~5.000 °F. Notas de prensa dan ~3,9 g de pico (sin medición publicada). Un resumen de búsqueda da para Orion una L/D hipersónica de diseño de 0,3 con ángulo de equilibrio de ~160° y dispersiones de ±2° y ±0,035 (sin la fuente original; la reemplaza [AERO‑H], etapa 0).

### Conseguidos en la etapa 0 (sesión 59)

Los PDF de NTRS que la herramienta web no lee se bajaron al scratchpad y se extrajeron ahí (texto con `pdftotext`, figuras renderizadas con `pypdfium2`). Los valores "leídos de la figura" salen de mirar un gráfico: valen con ±1 en la última cifra que se da.

**Aerodinámica de la cápsula**

**[AERO‑H]** K. L. Bibb, E. L. Walker, G. J. Brauckmann (NASA LaRC) y P. E. Robinson (JSC), "Development of the Orion Crew Module Static Aerodynamic Database, Part I: Hypersonic", AIAA 2011 (NTRS 20110013644). Primaria. **[AERO‑S]** los mismos, "Part II: Supersonic/Subsonic" (NTRS 20110013645). Primaria.
- Los coeficientes están referidos al **diámetro máximo de 198 in (5,03 m; 19,87 m²)**. El modelo usa 5,0 m (19,63 m², `dragArea` en `vehicle.ts`): 1,2 % menos.
- Ángulo de ataque α medido como en la base: 180° es el escudo de frente al flujo, así que con α = 160° el eje queda a 20° del flujo. La base usa la variable FMV, que es el Mach por debajo de 8,8 kft/s (2,68 km/s) y la velocidad en kft/s por encima de 9,8 kft/s, con una mezcla entre las dos.
- **Hipersónico** ([AERO‑H]): equilibrio nominal en α = 161,3° con FMV de 8 a 10, que sube a ~163,7° con FMV 30 y queda en 163,4° con FMV 38 (la EI es FMV ~36). **L/D en el equilibrio: 0,28 con FMV de 8 a 10, ~0,26 con 15 a 20 y ~0,245 con 30 a 38.** Incertidumbre: ±1,5–2° en el equilibrio y ±0,035 en la L/D (±3° y ±0,05 sumando la del centro de masa). En la figura 26 (un solo FMV), en α ≈ 162,5°: CD ≈ 1,39 y CL ≈ 0,36 *(leído de la figura)*.
- **Supersónico y subsónico** ([AERO‑S], figura 40, Mach < 4, *leído de la figura*): el equilibrio está en ~170° hasta Mach 0,6, baja a ~158,5° en Mach 1,4 y queda en 159–160° de Mach 2 a 4.

  | Mach | 0–0,4 | 0,5 | 0,6 | 0,8 | 0,9 | 1,1 | 1,2 | 1,4 | 1,6 | 2–2,5 | 3 | 4 |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|
  | CD en el equilibrio | 0,80 | 0,82 | ~0,9 | ~1,0 | ~1,1 | ~1,24 | ~1,22 | ~1,35 | ~1,37 | ~1,36 | 1,34 | 1,35 |

  En Mach 2,5 y α = 160° (figura 13): CL ≈ 0,38 y CD ≈ 1,33, L/D ≈ 0,28. En Mach 0,5 y α = 170° (figura 12): CD ≈ 0,84 y CL ≈ 0,155, L/D ≈ 0,18. Los equilibrios nominales caen "in a 10° range between 145 and 175°".

**[CGB]** J. R. Rea (NASA JSC), "Orion Entry Performance‑Based Center‑of‑Gravity Box" (NTRS 20160011319). Primaria. Orion vuela con "L/D in the range of 0.25‑0.27"; la mínima para la precisión de amerizaje es 0,20 y la máxima, 0,32 (por criterio); la línea nominal del estudio es L/D = 0,25.

**[A1E]** (sesión 58, releído): la fase final termina y empieza la terminal a 1.000 ft/s (305 m/s); el **limitador de g** actúa en la fase final (en Artemis I no se activó). En Artemis I las g sentidas tuvieron dos picos, de **4,05 g y 3,89 g** (fue una entrada con rebote). La EI de Artemis I: 400.000 ft, 36.062,66 ft/s (10,992 km/s), −5,664°, a 3.176,65 nmi del objetivo; frenado a 22.274 ft y principales a 6.352 ft. El encendido de elevación del CM se llama ahí "CM Translation Burn": a lazo cerrado, fuera de la atmósfera, para llevar la EI a un ángulo menos empinado "and ensure SM debris disposal".

**Paracaídas**

**[RAY17]** E. S. Ray (MRI Technologies/JETS), "Test Vehicle Forebody Wake Effects on CPAS Parachutes" (NTRS 20170004357). Primaria (contratista de NASA).

| Paracaídas | Gajos | Do | Línea de rizado, 1.ª etapa | 2.ª etapa | Dp (abierto) |
|---|---|---|---|---|---|
| De la cubierta (FBCP) | 12 | 7,00 ft (2,13 m) | — | — | 4,90 ft (1,49 m) |
| De frenado | 24 | 23,00 ft (7,01 m) | 8,73 ft (2,66 m) | 11,59 ft (3,53 m) | 16,10 ft (4,91 m) |
| Piloto | 12 | 9,85 ft (3,00 m) | — | — | 6,90 ft (2,10 m) |
| Principal | 80 | 116,00 ft (35,36 m) | 9,87 ft (3,01 m) | 19,52 ft (5,95 m) | 81,20 ft (24,75 m) |

- Dp es el diámetro proyectado, 0,7·Do (Knacke). Los diámetros de rizado son los de la línea de rizado en la falda: las de los de frenado miden 329 y 437 in, y 329/π = 104,7 in = 8,73 ft.
- **Áreas de arrastre (CdS) por etapa, detrás de la cápsula** *(leídas de las figuras 13 y 17)*:
  - de frenado, cada uno: **1.ª etapa ~113 ft² (10,5 m²), 2.ª ~158 ft² (14,7 m²), abierto ~250 ft² (23,2 m²)** (fracciones ~0,45 y ~0,63);
  - principales, cada uno, en racimo de tres: **1.ª etapa ~430 ft² (40 m²), 2.ª ~1.740 ft² (162 m²)**; en racimo de dos, ~410 ft² (38 m²) y ~1.530 ft² (142 m²).
  - La figura de los principales rotula "ε1 ≈ 3,5 %, ε2 ≈ 16 %", pero sus líneas, para tres principales, están en ~0,048 y ~0,19. Con 0,19, el principal abierto da 1.740/0,19 ≈ 9.200 ft² (**~855 m²**) *(interpretación)*.
- Las simulaciones de CPAS usan el área de arrastre de cada etapa, no la fracción. La constante de inflado de la 1.ª etapa de los principales va de ~10 a ~60 (figura 16).

**[RR13]** L. M. Romero y E. S. Ray (Jacobs), "Application of Statistically Derived CPAS Parachute Parameters" (2013, NTRS 20130011421). Primaria (contratista). Define la constante de inflado n como "canopy fill distance, normalized to reference diameter": el tiempo de inflado es n·D/V. Tres etapas por paracaídas. En 2013: "cutters for the Drogues are 14 and 28 seconds and the Mains are eight and 16 seconds" (ver contradicciones).

**[CPAS26]** (sesión 58, releído con el texto extraído): los paracaídas de la cubierta salen a ~24.000 ft con un despliegue "inteligente" según la actitud y el giro; de hasta 350 mph al entrar a menos de 20 mph al agua; cuatro cortadores por paracaídas de frenado y por principal, dos a los 8 s y dos a los 16 s; en el vuelo hubo disparos tempranos de cortadores y una demora en una apertura; los propulsores de alabeo del RCS funcionan hasta el agua; las bandas se cortan al detectar el agua; las barras de carga tenían los cables cortados (no hay datos de carga).

**[FBC15]** Y. Ali, J. D. Chuhta, M. P. Hughes y T. S. Radke, "Forward Bay Cover Separation Modeling and Testing for the Orion Multi‑Purpose Crew Vehicle" (NTRS 20150003013). Primaria.
- La cubierta delantera tapa el compartimento con los paracaídas, los morteros y las bolsas de enderezamiento. La sujetan tres propulsores pirotécnicos de pistón a gas y 18 anclajes.
- Se suelta cuando el guiado lo decide por debajo de **24.000 ft**. Primero disparan los tres morteros de sus paracaídas y **1,4 s después** se suelta y actúan los propulsores, con los paracaídas ya inflados.
- **Antes, si la cápsula gira a más de 20°/s en cabeceo o guiñada y está por debajo de 35.000 ft**: explica el "less than 36,000 feet" de [PK].
- Tiene que alejarse ~100 ft antes de que salgan los de frenado. No da la masa de la cubierta.

**[TEX19]** B. P. Anderson, J. Daum (NASA JSC) y S. Tawdros (Airborne Systems), "Textile Material Lessons Learned During the Design and Qualification of the NASA Orion Capsule Parachute Assembly System" (2019, NTRS 20190026519). Primaria.
- Masas máximas: de la cubierta 8,5 lbm (3,9 kg), de frenado 64 lbm (29 kg) y piloto 9,0 lbm (4,1 kg). Principal ~260 lbm (118 kg).
- Largos: de la cubierta ~100 ft detrás de la cápsula, de frenado algo más de 100 ft, piloto algo menos de 70 ft y principal **230 ft (70 m)**.
- Empacados a 36 lbm/ft³ (los de la cubierta) y 42 lbm/ft³ (los principales); ~10 millas de líneas.

**[CPAS09]** D. Lichodziejewski y otros (Airborne Systems y Jacobs), "Development and Testing of the Orion CEV Parachute Assembly System (CPAS)" (2009, NTRS 20090015952). Primaria, de la época de Constellation: los paracaídas no deben pasar de 5 g sobre la cápsula; CM de 20.865 lb del diseño de entonces; bajo los principales, *"The capsule is oriented at the required 28 degree hang angle"* (la cápsula cuelga inclinada 28°).

**[FB]** NASA, blog "Artemis II Flight Day 10: Crew Sets for Final Burn, Splashdown", 10/04/2026 (`nasa.gov/blogs/missions/2026/04/10/artemis-ii-flight-day-10-crew-sets-for-final-burn-splashdown/`). Primaria; el plan del día, antes de la entrada (las horas son EDT de la tarde).
- 19:33, separación CM/SM.
- 19:37, **"18 second crew module raise burn"** para fijar el ángulo de entrada y alinear el escudo.
- 19:53, EI a casi Mach 35, **hasta 3,9 g previstas** y ~6 min de apagón de radio.
- 20:03, frenado a ~22.000 ft.
- 20:04, corte de los de frenado a ~6.000 ft y principales, que la llevan a menos de 136 mph.
- 20:07, amerizaje a 20 mph; la tripulación afuera en menos de 2 h.

**[A1D26]** NASA, blog "Artemis I Flight Day 26: Orion Crew Module Separation from Service Module Complete" (11/12/2022, `nasa.gov/blogs/missions/2022/12/11/artemis-i-flight-day-26-orion-crew-module-separation-from-service-module-complete/`). Primaria.
- Cronograma previsto de Artemis I, contado desde la EI:
  - 40.000 ft a los 15 min 14 s;
  - cubierta 34 s después y **frenado 4 s después de la cubierta**;
  - principales 80 s después del frenado;
  - amerizaje 2 min 15 s después de los principales.
- El módulo de servicio se quema en la atmósfera, con una trayectoria elegida para que sus restos no pongan en riesgo tierra, personas ni barcos.
- **Bolsas (CMUS): cinco bolsas naranjas de helio arriba de la cápsula. "The system will deploy regardless of the landing position of the capsule, and it takes less than four minutes to upright the capsule if needed."**

**[ESA‑SPL]** ESA, "Artemis II: splashdown" (`esa.int/Science_Exploration/Human_and_Robotic_Exploration/Artemis_II_splashdown`). Primaria para el módulo de servicio, que es europeo: "The European Service Module itself burned up harmlessly in Earth's atmosphere" (sin lugar ni hora). El pie de foto de [SPL] de las 19:33 dice que se va a quemar "over the Pacific Ocean" (antes de que pase).

**Límite de g**

**[STD3001]** NASA‑STD‑3001, vol. 2, rev. D (15/09/2023), tabla 6.5‑1, requisito [V2 6064], aceleración traslacional sostenida en el eje X (pecho‑espalda), sentado (`standards.nasa.gov/sites/default/files/standards/NASA/D/nasa-std-3001-vol-2-rev-d-signature.pdf`). Primaria. Los mismos valores en la rev. A (2015, figura 2).

| Duración | Tripulación de regreso (desacondicionada) | Emergencia | Sin desacondicionar |
|---|---|---|---|
| 0,5 s | 137 m/s² (14 g) | 373 m/s² (38 g) | 186 m/s² (19 g) |
| 5 s | — | — | 157 m/s² (16 g) |
| 10 s | 98,1 m/s² (10 g) | — | — |
| 30 s | 78,5 m/s² (8 g) | — | — |
| 50 s | 61,8 m/s² (6,3 g) | — | — |
| 90 s | 49,0 m/s² (5 g) | — | — |
| 120 s | 42,2 m/s² (4,3 g) | 86,3 m/s² (8,8 g) | — |
| 150 a 10.000 s | 39,2 m/s² (4 g) | — | — |
| 300 s | — | 73,5 m/s² (7,5 g) | 73,5 m/s² (7,5 g) |
| 1.200 s | — | 49,0 m/s² (5 g) | — |

Las g de la entrada de Artemis II no se publicaron medidas: solo las 3,9 g previstas de [FB]. En Artemis I, 4,05 g ([A1E]).

**Estado del mar el 10/04/2026**

**[NDBC]** NOAA National Data Buoy Center, datos históricos estándar de abril de 2026 de las boyas 46086 y 46232. Primaria. NASA no publicó las coordenadas del amerizaje, solo "off the coast of San Diego"; fuentes secundarias lo ponen a ~50–60 nmi de la costa. Amerizaje: 17:07 PDT = 00:07 UTC del 11/04.

| Boya | Hora (UTC, 11/04) | Hs | Período pico | Período medio | Dirección de la ola (de dónde viene) | Viento |
|---|---|---|---|---|---|---|
| 46086, San Clemente Basin (32,50° N, 118,03° O; ~45 nmi al OSO de San Diego) | 00:10 | **1,16 m** (3,8 ft) | **17,4 s** | 9,5 s | **221°** | 256°, 2,5 m/s (ráfaga 3,3) |
| 46086, de 20 a 04 UTC | — | 1,0–1,5 m | 15–17 s | — | 199–252° | 243–289°, 2,5–4,8 m/s |
| 46232, Point Loma South (32,52° N, 117,43° O) | 00:26 | 1,11 m | 16,7 s | — | 206° | — |

En 46086 a las 00:10: aire a 16,8 °C, agua a 18,5 °C, 1.013,8 hPa. Es mar de fondo largo del sudoeste (con 17 s, ~450 m de largo de onda en agua profunda) con un viento flojo del oeste: muy por debajo de los límites de [PK] (olas de menos de 6 ft, viento de menos de 25 kt).

**Lo que no apareció (queda como supuesto)**

- **Masa de la cubierta delantera:** ninguna fuente primaria la da. Un resumen de búsqueda atribuye ~1.000 lb (~450 kg) a una nota de Lockheed Martin de 2017, que no se pudo leer (la página responde 403) *(secundaria sin verificar)*. Supuesto: 450 kg.
- **Δv del encendido de elevación del CM:** no está publicado. Estimación *(interpretación)*: 18 s ([FB]) con propulsores de 712 N ([A2]) sobre ~10,4 t dan 1,23 m/s por propulsor; con los 2 del CM que el modelo ya supone en una traslación, **~2,5 m/s** (con 4, ~4,9 m/s). Con el Isp supuesto de 270 s, ~10 kg de propelente.
- **Tiempos de inflado:** con la definición de [RR13] y D = Do (35,4 m), la 1.ª etapa de un principal tardaría 7–40 s a 54 m/s, más que los 8 s del primer cortador. Si D fuera el diámetro de rizado (3,0 m), 0,6–3,3 s *(interpretación, sin confirmar)*. Supuesto: se eligen en la etapa 3 para que salgan los tiempos de [SPL].
- **Cuándo se inflan las bolsas:** no hay hora publicada después del amerizaje; solo que se inflan siempre y enderezan en menos de 4 min ([A1D26]). Supuesto.
- **Cómo quedó la cápsula de Artemis II:** derecha, según un blog en vivo de Astronomy.com (secundaria): bandas cortadas, bolsas infladas, collar de los buzos y balsa. La foto de referencia es del instante del contacto y la muestra derecha (abajo).

**Medido en la imagen de referencia** (`docs/reference/entry/parachutes.jpg`)

Es una captura de pantalla de la página de una foto de NASA: "Artemis II Recovery", NASA/Bill Ingalls, 10/04/2026; el original mide 5.928 × 3.952 px, la captura 1.289 × 571, sin metadatos. El pie nombra a la tripulación. Muestra los tres principales en el instante en que la cápsula toca el agua: dos ya se desinflan, y la salpicadura sale por la izquierda. Los colores pasan por el navegador y la compresión: sirven de referencia, no de muestra exacta.
- **Escala:** el principal del centro mide 104 px de ancho; con Dp = 24,7 m da 4,21 px/m. Control: la cápsula mide ~22 px, que son ~5,2 m (la real, 5,03 m).
- **Geometría, en el principal del centro, con las bandas flojas porque ya tocó el agua:**
  - de la parte de arriba de la cápsula a la falda, ~49 m, y al ápice, ~76 m ([CPF]: ~265 ft = 80,8 m; [TEX19]: 230 ft = 70 m);
  - las líneas se juntan ~31 m debajo de la falda y de ahí sale una sola banda de ~17 m a la cápsula;
  - copa de 116 px de alto por 104 de ancho;
  - centros de las copas a ~10, ~10 y ~40 m de la vertical de la cápsula (en el plano de la foto).
  - La geometría bajo carga, con las bandas tensas, sale de `main-parachutes.jpg` (abajo).
- **Diseño de la tela:** gajos con franjas radiales alternadas naranja y blanco, ~10 visibles en media copa, o sea ~20 alrededor (~4 gajos por franja con 80 gajos) *(interpretación)*; cerca de la falda, anillos de paños en damero (los anillos del *ringsail*), y el respiradero del ápice a la vista.
- **Colores** (medianas sobre máscaras estrictas):

  | Qué | Mediana | Iluminado | Sombra |
  |---|---|---|---|
  | Naranja de los principales | `#c3544c` | `#db6d5a` | `#b64241` |
  | Blanco de los principales | `#e1d4d6` | `#f3e6e1` | `#d5c7cc` |
  | Cielo, arriba | `#88a2b1` | — | — |
  | Cielo, en el horizonte | `#96a9b6` | — | — |
  | Mar, en el horizonte | `#205382` | — | — |
  | Mar, adelante | `#13426e` | `#285683` | — |
  | Salpicadura | `#ecddd4` | `#fff7e9` | — |

- **No se puede medir en ella:** el ángulo de la cápsula colgada (ya tocó el agua), las bolsas (todavía no se inflaron), el plasma, los paracaídas de frenado y el mar después del amerizaje. Salen de las otras imágenes (abajo); el ángulo bajo los principales, de `main-parachutes.jpg`.

**[EFT1]** NASA, "Orion Flight Test, Exploration Flight Test‑1, Press Kit", diciembre de 2014 (NP‑2014‑11‑020‑JSC, `nasa.gov/wp-content/uploads/2015/04/jsc_orioneft-1_presskit_accessible.pdf`). Primaria, del vuelo de prueba sin tripulación de 2014:
- volvió a 20.000 mph (32.000 km/h), con el escudo "near 4,000 degrees Fahrenheit (2,200 degrees Celsius)", ~80 % del calor de una vuelta de la Luna;
- ~2,5 min sin comunicación "as a superheated plasma forms around the capsule";
- paracaídas de frenado a ~25.000 ft, cortados a los ~30 s, a ~8.000 ft.

Su portada (sin crédito ni pie en el PDF) es la ilustración `plasma.jpg` (abajo).

**Color del plasma** (sesión 59). NASA no publicó fotos oficiales del plasma desde afuera de la nave (Gastón). Hay dos referencias, y coinciden:
- **Muestreado en `plasma.jpg`:** la ilustración de la portada de [EFT1], medida abajo. Es la fuente de la paleta (regla de siempre, sin excepción): amarillo pálido en el núcleo, amarillo durazno en el resplandor y naranja leve en el borde y las chispas. Son los tonos que había descrito Gastón: "amarillo y leve naranja".
- **Control físico:** incandescencia como un cuerpo negro (ley de Planck), pasada por el observador CIE 1931 de 2° (ajuste analítico de Wyman, Sloan y Shirley, 2013) a sRGB. Si un color se multiplica por una exposición y se recorta por canal (lo que pasa cuando la luz es muy intensa: el rojo satura primero y después el verde), el núcleo amarillo sale solo.

  | Exposición | ×1 | ×1,5 | ×2 | ×3 |
  |---|---|---|---|---|
  | 2.478 K (4.000 °F, [HS] y [EFT1]) | `#ffa548` | `#ffc658` | `#ffe165` | `#ffff7a` |
  | 3.033 K (5.000 °F, [ORG]) | `#ffba70` | `#ffdf87` | `#fffd9a` | `#ffffb9` |

  La ilustración, llevada a blanco, cae sobre la fila de ~3.000 K: el núcleo (`#eceab9` → `#fffdc8`) junto a ×3, el resplandor (`#ebd1a0` → `#ffe3ae`) entre ×1,5 y un cuerpo negro de 4.000 K sin exposición (`#ffd4a5`), y el borde (`#e8aa8a` → `#ffbb98`) junto a ×1, un poco más rosado. Ese rosado puede venir de la mezcla con el cielo oscuro azulado de la ilustración.
- **Lo que ninguna de las dos es:** el espectro real del plasma tiene líneas (el violeta del N₂⁺ a 391 nm, el rojo del oxígeno a 777 nm, el nitrógeno atómico, quizás el sodio). La ilustración es la elección de un artista, de 2014 y de una entrada más lenta. Desde las ventanas de las cápsulas se ve naranja‑rosado, pero eso es la capa límite fría junto al casco. Los scripts están en el scratchpad de la sesión 59 (`plasma-colors.js`, `measure-plasma.js`).

**Medido en `docs/reference/entry/plasma.jpg`** (captura de la portada de [EFT1], 725 × 657 px, sin metadatos; tiene el título del press kit arriba y el código NP‑2014‑11‑020‑JSC abajo):
- **Qué muestra:** la cápsula de costado y desde atrás, con el escudo hacia adelante y abajo, sobre el limbo de la Tierra de día y el cielo negro. El resplandor más intenso abraza el escudo y su hombro y envuelve el casco trasero, que queda iluminado de naranja con las ventanas oscuras. Detrás sale una estela larga y en hebras que se abre y se apaga, con chispas como rayitas naranjas.
- **Proporciones** *(estilizadas, no medidas)*: la estela visible mide ~5 diámetros de la cápsula y sigue tenue fuera del cuadro; las chispas, ~1/4 de diámetro.
- **La captura no llega al blanco:** el píxel más claro es `#ecebce`, así que los colores quedan ~8 % oscuros. En un dibujo aditivo el brillo lo pone la intensidad.
- **Colores** (píxeles cálidos del plasma, sobre el limbo, por deciles de brillo; medianas):

  | Qué | Color | De dónde |
  |---|---|---|
  | Núcleo | `#eceab9` / `#ebe7ac` | deciles 1 y 2; el 1 % más brillante, `#ecebce` |
  | Resplandor | `#ebd1a0` / `#ebc699` | deciles 4 y 5; junto a la cápsula, `#ebe3a9` |
  | Borde y estela cercana | `#e8aa8a` | decil 7; la estela cercana, `#d4947f` |
  | Chispas | `#e9a88d` | la mitad más brillante de las rayitas naranjas |
  | Casco iluminado por el plasma | `#eac48e` | casco trasero |

  Los deciles 8 a 10 (`#d39781` a `#8f665d`) están mezclados con el fondo y no se usan.

**Segunda tanda de imágenes** (sesión 59, elegidas por Gastón; las cuatro sin metadatos ni crédito). Las tres fotos son cuadros chicos (de 324 a 487 px de ancho) de las transmisiones de video de Artemis II (dato de Gastón); la cuarta es una infografía de la BBC. La escala sale del diámetro de la cápsula (5,03 m) o del de un principal abierto (24,75 m) en el plano de la imagen, así que las medidas son aproximadas (±20 %).

- **`drogue-parachute.jpg`** (370 × 286): los dos paracaídas de frenado abiertos y la cápsula colgada, con cielo nublado y a contraluz.
  - Las copas son claras, casi del color del cielo (`#c3b8a8` contra `#beb2a4`), con las rendijas de las cintas oscuras (`#8f877d`): cintas horizontales separadas por huecos, como corresponde a un paracaídas de cinta cónica ([CPAS26]). El color de la tela no es seguro a contraluz; parece blanca *(interpretación)*.
  - Escala: la cápsula mide 31 px, o sea 6,2 px/m.
  - Las copas miden ~24–26 px (~4,1 m, contra los 4,91 m proyectados de [RAY17]: abiertas y vistas en ángulo, o en la 2.ª etapa) y sus centros están a ~4,6 m: casi se tocan.
  - Las bandas miden ~190 px (~31 m), como el "just over 100 ft" de [TEX19].
  - **La cápsula cuelga con la base inclinada ~7°** (ajuste lineal del borde inferior de la silueta, ±3°, en el plano de la foto) y el escudo hacia abajo. La silueta sale casi negra (`#020620`) por el contraluz: no es su color.
- **`bags-ocean.jpg`** (487 × 263): la cápsula a flote después del amerizaje, derecha, con las bolsas de enderezamiento infladas.
  - **Bolsas:** se ven cuatro o cinco (una puede quedar detrás; [PK] y [A1D26] dicen cinco), apiñadas arriba, alrededor de la cubierta delantera, y sobresalen de la cápsula. Miden ~1,3–1,6 m cada una (con el diámetro de la cápsula en la línea de agua, ~169 px) y ocupan ~4,5 m de ancho en total. Naranja `#d36959`, iluminado `#f4a187`, con marcas blancas finas en V (`#d8c7bb`).
  - **Flotación:** derecha, con el escudo bajo el agua y la línea de agua cerca del hombro (el borde más ancho), inclinada unos pocos grados.
  - **Casco trasero después de la entrada:** gris (`#666060`; claro `#b3aaa3`) con la grilla de placas a la vista y manchas oscuras (`#353744`) en ~1/3 de lo gris. Está chamuscado, no solo el escudo.
  - **Mar:** `#173056`, claro `#314a6e`, con ondas cortas.
- **`ocean-splash.jpg`** (324 × 308): los tres principales vistos desde arriba en el amerizaje, sobre el mar oscuro, con la salpicadura.
  - **Diseño de la tela:** franjas radiales alternadas, un anillo oscuro alrededor de la corona (cerca del respiradero) y, junto a la falda, una banda con rendijas oscuras rectangulares, una por grupo de gajos. Esos detalles no se ven en `parachutes.jpg`.
  - **Colores:** salen más rojos y más oscuros que en la foto de NASA (rojo `#995a5a`, iluminado `#af6e6b`; blanco `#bea79c`) por la cámara y la compresión del video. **Para el color de los principales se sigue `main-parachutes.jpg`**, una foto de NASA (abajo); de esta imagen se toma el diseño.
  - **Bandas:** de cada principal bajan las líneas a un punto de unión y de ahí una banda a la cápsula, como en `parachutes.jpg`.
  - **Salpicadura:** espuma blanca (`#a3a9a1`, a la sombra del video) en un anillo con puntas radiales. Mide ~46 px de ancho con 3,5 px/m (copas de 80–93 px), ~13 m: unas 2,6 veces el diámetro de la cápsula.
  - **Mar desde arriba:** casi negro azulado (`#000c3f`).
- **`entry-plan.jpg`** (800 × 1.158): **infografía de la BBC** ("Source: Nasa, ESA", con el logo de la BBC), no de NASA.
  - Esquemática, como 1.png: sirve para la secuencia, no para geometría ni colores.
  - Después de separarse, la cápsula se da vuelta con el escudo hacia adelante y se dibujan los chorros del RCS.
  - Los números son los nominales ya citados: 120 km a 25.000 mph; 2.750 °C (5.000 °F), como [ORG]; de frenado a 25.000 ft y 325 mph; principales a 9.000 ft y 130 mph; agua a 20 mph.
  - Dibuja los de frenado con franjas rojas y blancas, como los principales. La foto (`drogue-parachute.jpg`) los muestra claros: se sigue la foto.
  - El logo de la BBC no pasa a la app.

**Medido en `docs/reference/entry/main-parachutes.jpg`** (sesión 59, elegida por Gastón; foto oficial de la página de NASA, según Gastón; 2.000 × 1.465 px, sin metadatos, y sin crédito ni dirección anotados). Los tres principales abiertos y la cápsula colgada justo antes de tocar el agua, con el mar y el horizonte abajo. Es la única imagen con la cápsula bajo los principales y las bandas tensas. Medida con `sharp` en un script del scratchpad (`measure-main.js`).
- **Escala:** la cápsula mide ~60 px de hombro a hombro, o sea ~12,0 px/m (±5 %). Control: el principal del centro mide 313 px de ancho (26,1 m) y el de la derecha 292 px (24,3 m), contra los 24,75 m proyectados de [RAY17]. El horizonte está a nivel (0,03°), así que los ángulos se miden contra la horizontal de la foto.
- **La cápsula cuelga inclinada:** en el plano de la foto la base baja hacia la derecha ~19° (15–20° según el borde de la silueta que se mida; 24° el eje mayor de la mancha, que suma el escudo). Además se ve parte del escudo bajo la línea de los hombros (~14 px, ~1,2 m): la cápsula está inclinada también hacia la cámara, así que la inclinación real es mayor que la de la foto. Con los **28° de [CPAS09]**, la inclinación en la foto y lo que se ve del escudo cierran si el plano de la inclinación está a ~50° del de la foto *(interpretación)*: la foto es coherente con el valor de diseño. Bajo los de frenado eran ~7° (`drogue-parachute.jpg`): la cápsula cambia de ángulo cuando los principales toman la carga.
- **Geometría bajo carga** (en el principal del centro, ±5 %):
  - de la parte de arriba de la cápsula a la falda, ~68 m, y al ápice, ~81 m: coincide con [TEX19] (230 ft = 70 m, a la falda) y con [CPF] (~265 ft = 80,8 m, al ápice). En `parachutes.jpg`, con las bandas flojas, ~49 y ~76 m;
  - las líneas de cada principal bajan en un abanico claro, casi transparente, y se juntan en un punto de unión (una pieza oscura chica) ~47 m bajo la falda; de ahí sale una banda de ~21 m a la cápsula. Los tres puntos de unión quedan a la misma altura, separados ~3,5 y ~7 m;
  - copa de ~12,7 m de alto, del ápice a la falda;
  - centros de las copas a ~21 m a la izquierda, ~4 m a la izquierda y ~20 m a la derecha de la vertical de la cápsula (en el plano de la foto), con la copa de la izquierda detrás de la del centro.
- **Diseño de la tela** (más nítido que en las otras): una grilla de paños rectangulares (los anillos del *ringsail*) separados por rendijas finas y claras; ~20 franjas radiales alternadas naranja y blanco (~10 en media copa, como en `parachutes.jpg`); cerca de la corona, una hilera de paños blancos que cruza las franjas naranjas; a ~1/3 de la altura de la copa sobre la falda, una hilera de ventanas cuadradas de ~1 m, unas 10 alrededor *(interpretación)*, por las que se ve el cielo o el interior de la copa. Son huecos, no tela oscura: las rendijas que en `ocean-splash.jpg`, desde arriba, se ven oscuras contra el mar. En las copas de los costados, paños blancos en damero junto a la falda.
- **Colores** (medianas):

  | Qué | Mediana | Iluminado | Sombra |
  |---|---|---|---|
  | Naranja de los principales | `#bc544a` | `#f28568` | `#9f3b40` |
  | Blanco de los principales | `#dfc9c6` | `#fff2e7` | `#c2b2b6` |
  | Cielo, arriba | `#8aa4b5` | — | — |
  | Cielo, en el horizonte | `#91a3b0` | — | — |
  | Nubes bajas | `#b0b6c2` | — | — |
  | Mar, en el horizonte | `#255788` | — | — |
  | Mar, adelante | `#10416d` | `#2a5a8a` | `#043661` |

  - Coinciden con los de `parachutes.jpg` dentro de ~10 niveles por canal (naranja `#c3544c`, blanco `#e1d4d6`, cielo `#88a2b1`, mar `#205382` y `#13426e`). Como esta es el archivo de una foto de NASA y `parachutes.jpg` una captura del navegador, **la paleta de los principales sale de acá** y `parachutes.jpg` queda de control *(elección)*. El mar y la salpicadura siguen saliendo de `parachutes.jpg` (la salpicadura solo está ahí).
  - **Las líneas**, casi del color del cielo: el abanico da `#97afc0` contra `#8aa5b1` del cielo al costado.
  - **La cápsula:** el casco al sol sale cálido (`#c2a483`; lo más claro, `#e9c299`) con la luz baja de la tarde, y el lado a la sombra, azul oscuro (`#032b52`) por la bruma entre la cámara y la cápsula *(interpretación)*. No es su color: de cerca es gris (`bags-ocean.jpg`).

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
| **Control (etapa 0):** cápsula subsónica | CD 0,80–0,82 en el equilibrio ([AERO‑S]) × 19,87 m² | 15,9–16,3 m², contra los 15,5 m² derivados: 2,5–5 % |
| **Control (etapa 0):** de frenado abierto | [RAY17], figura 13 | 23,2 m² cada uno, contra los ~23 m² derivados |
| **Control (etapa 0):** principal abierto | [RAY17]: 2.ª etapa / fracción | ~855 m² cada uno, contra los ~870 m² derivados (2 %) |
| **Control (etapa 0):** masa al agua *(interpretación)* | 10.387 kg ([A2]) − cubierta (450 kg, supuesto) − 3 de la cubierta y 2 de frenado ([TEX19]) | 9.867 kg al tocar el agua, con los principales y los pilotos (366 kg); 9.501 kg después del corte y 9.350–9.500 kg descontando el propelente del RCS: 0,6–2,2 % sobre los 9.299 kg de [ORG] |

### Contradicciones entre fuentes

Todas quedan resueltas (sesión 59; Gastón delegó la elección). El criterio general es el de la decisión 4 de `process.md`: entre documentos de NASA, manda el más reciente, y lo medido en el vuelo de Artemis II antes que lo previsto.

- **Alturas de los paracaídas:** cubierta a 26.500 ft ([CPF]), "less than 36,000 ft" ([PK]) y ~24.000 ft ([CPAS26]); frenado a 25.000 ft ([PK], [CPF]) y 23.400 ft en el vuelo ([SPL]); principales a 9.000–9.500 ft ([CPF], [PK]) y 5.400 ft en el vuelo ([SPL]). → Las del vuelo (D5); los morteros de la cubierta, a ~24.550 ft (abajo, "La cubierta y el frenado").
- **Temperatura:** ~3.000 °F ([PK]), más de 4.000 °F ([HS]), ~5.000 °F ([ORG] y la nota de Spaceflight Now). → **Más de 4.000 °F ([HS])**: es de octubre de 2026, sobre el escudo de Artemis II ya analizado, y es el control del modelo térmico (que estima ~3.770 °F en el pico, §1) y del cartel final. Los ~3.000 °F de [PK] son de antes del vuelo y los ~5.000 °F, de 2022 y de prensa: la guía los puede citar como lo que se decía antes.
- **Alcance desde la EI:** 1.775 nmi = 3.287 km ([REC], antes del vuelo) y 1.956 millas terrestres = 3.148 km ([SPL], el vuelo). → El del vuelo (D1).
- **Mach:** 35 en la EI ([SPL]) y 39 como máximo ([HS]). Se pueden cumplir los dos: el Mach crece al bajar porque el aire es más frío *(interpretación)*.
- **Principales:** > 10.500 ft² ([CPF]) y ~11.000 ft² ([CPAS26]); 310 lb ([CPF]) y 270 lb ([ORG]). **Pilotos:** 11 ft ([CPF], [PK]), 10 ft ([CPAS26]) y 9,85 ft ([RAY17]). → La geometría de [RAY17]: principales de 116 ft (10.568 ft², que cumple el "> 10.500" de [CPF]; los ~11.000 de [CPAS26] son una cifra redonda) y pilotos de 9,85 ft (los 10 ft de [CPAS26], redondeados). La masa, de [TEX19] (abajo, "Masas de los paracaídas").
- **Cronograma:** EI en 9/01:33 ([PK]), 9/01:29 (cronograma del 18/03) y 9/01:18 en el vuelo, contado desde el despegue. → El modelo se compara con el vuelo (9/01:18). Las otras dos parecen contar desde la apertura de la ventana *(interpretación; problema abierto del cronograma en `process.md`)*.
- **Etapa 0:**
  - *Alturas previstas del día:* frenado a ~22.000 ft y principales a ~6.000 ft ([FB]); en el vuelo, 23.400 y 5.400 ft ([SPL]). Se siguen las del vuelo (D5).
  - *La cubierta y el frenado:* la cubierta se suelta por debajo de 24.000 ft ([FBC15]; ~24.000 ft en el vuelo, [CPAS26]), 1,4 s después de sus morteros, y los de frenado salen *"shortly after FBC jettison"* ([FBC15]); Artemis I preveía 4 s ([A1D26]). A ~146 m/s (479 ft/s), con 4 s el frenado saldría a ~21.400 ft (cerca de los 22.000 ft de [FB] y de los 22.274 ft de Artemis I, [A1E]), no en los 23.400 ft de [SPL]. → **Se siguen los dos datos del vuelo y el 1,4 s del diseño, con 1 s entre la suelta y los de frenado** *(supuesto: "shortly after")*: los morteros disparan a ~24.550 ft, a ~2 % de la cifra redonda de [CPAS26], y los de frenado salen a 23.400 ft (§4.1). Se dejan el 4 s de Artemis I (otro vuelo, un cronograma previsto) y el umbral de 24.000 ft de [FBC15] (diseño de 2015; en el vuelo el momento lo elige un algoritmo según la actitud, [CPAS26]). Descartados: seguir a [FBC15] con 4 s (frenado a ~21.400 ft, lejos del vuelo) y adelantar los morteros a ~25.900 ft (8 % sobre [CPAS26]).
  - *Masas de los paracaídas:* de la cubierta 8,5 lbm, de frenado 64 lbm, pilotos 9,0 lbm y principales ~260 lbm ([TEX19], 2019, máximos); 8, 80, 11 y 310 lb ([CPF], 2017); principales de 270 lb ([ORG], 2022). → Se usa [TEX19], el más reciente que da las cuatro.
  - *Largo de los principales:* ~265 ft de la cápsula a la copa ([CPF]) y 230 ft ([TEX19]). En `parachutes.jpg`, con las bandas flojas, ~76 m al ápice y ~49 m a la falda; en `main-parachutes.jpg`, tensas, ~81 m y ~68 m. Las dos valen: [CPF] mide hasta el ápice y [TEX19] hasta la falda *(interpretación)*.
  - *Cortadores de los de frenado:* 14 y 28 s ([RR13], 2013) y 8 y 16 s ([CPAS26], el vuelo). Se sigue [CPAS26].
  - *Fracciones de los principales:* la figura de [RAY17] rotula 3,5 % y 16 %, y sus líneas marcan ~4,8 % y ~19 %. Se usan las áreas de arrastre, no las fracciones.
  - *Diámetro de Orion:* 5,0 m en el modelo (`dragArea`) y 198 in = 5,03 m en la base aerodinámica. → Desde E13, la base aerodinámica con su área (19,87 m²); antes, `dragArea` sigue con 5,0 m y su Cd supuesto, para no mover la calibración (decisión 60 de `process.md`). La diferencia de área es 1,2 %.

### Falta conseguir

Estado de la lista de la sesión 58 después de la etapa 0:

1. **Imágenes, elegidas por Gastón** (`docs/reference/entry/`; mismas reglas que las del lanzamiento: referencia, fuera de git, sin logos en la app). **Completa:** `parachutes.jpg`, `plasma.jpg`, la segunda tanda (`drogue-parachute.jpg`, `bags-ocean.jpg` y `ocean-splash.jpg`, de las transmisiones de video de Artemis II, y `entry-plan.jpg`, de la BBC) y `main-parachutes.jpg`, todas medidas arriba. La cápsula colgada de los **principales** antes del agua, que faltaba, está en `main-parachutes.jpg` (foto oficial de NASA), coherente con los 28° de [CPAS09].

   El plasma: NASA no publicó fotos oficiales desde afuera de la nave (Gastón), así que la referencia es una ilustración de NASA de 2014, `plasma.jpg` (portada de [EFT1]), medida arriba.

   **Foto del cartel final: el original de `parachutes.jpg`** (elección de Gastón, sesión 59): "Artemis II Recovery", images.nasa.gov, crédito NASA/Bill Ingalls, 10/04/2026, 5.928 × 3.952 px. El pie nombra a la tripulación, que no se ve en la foto: es contexto informativo. En la etapa 8 Gastón baja el original a `assets-src/` y se anotan la URL y el identificador de NASA en `ASSETS.md` (la captura no los muestra).
2. **Aerodinámica:** conseguida ([AERO‑H], [AERO‑S], [CGB]).
3. **Rizado:** conseguido en áreas de arrastre por etapa y diámetros de rizado ([RAY17]) y cortadores ([CPAS26]). **Los tiempos de inflado quedan como supuesto**, elegidos en la etapa 3 para los tiempos de [SPL].
4. **Masa de la cubierta delantera:** no apareció en fuentes primarias. **Supuesto: 450 kg** *(secundaria sin verificar)*. Se encontraron su secuencia de separación ([FBC15]) y las masas de los paracaídas ([TEX19]).
5. **Límite de g:** conseguido ([STD3001]). Del vuelo, solo las 3,9 g previstas ([FB]).
6. **Estado del mar:** conseguido ([NDBC]), en boyas cercanas: NASA no dio el lugar exacto.
7. **Δv del encendido de elevación:** no publicado. Se conoce la duración (18 s, [FB]). **Estimación: ~2,5 m/s** *(interpretación)*.
8. **El módulo de servicio se quema:** conseguido ([ESA‑SPL], [A1D26], y [A1E] para el porqué del encendido de elevación). **Cuándo se inflan las bolsas:** solo que se inflan siempre y enderezan en menos de 4 min ([A1D26]). La hora es supuesto.
9. **Posición de la cápsula:** colgada de los principales, inclinada 28° ([CPAS09]; `main-parachutes.jpg`); a flote, derecha, con las bolsas infladas (`bags-ocean.jpg`, de Artemis II; `parachutes.jpg` en el contacto).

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
| D9 | Mar | **Un parche de mar propio de 5 km con olas deterministas** (suma de ondas de Gerstner; desde la etapa 0, el mar de fondo del día: ~1,2 m y 16–17 s del sudoeste, [NDBC]) **y la malla polar de la Tierra recentrada en el amerizaje mientras la cámara está ahí** | Mar plano con brillo (no se lee como mar y la cápsula no flota); el parche sin recentrar la malla (a 790 km de la plataforma se aparta ~60 m de la esfera) |
| D10 | Plasma | **Capa de choque luminosa delante del escudo, estela de plasma, chispas y restos (los de [CPAS26]), escudo que se oscurece con el calor acumulado y apagón de radio. La intensidad sale del calentamiento de la física; los colores, de las fotos que elija Gastón.** La ruptura del módulo de servicio, opcional | Solo el resplandor; sin plasma |
| D11 | Finales de misión | **Éxito: amerizar en el agua a ≤ 20 mph** ([CPF]). **Fracasos por física:** rebote fuera de la atmósfera, más g que el límite humano ([STD3001], etapa 0; cómo se aplica en el §4.1), paracaídas rotos, tocar tierra. Sin separar el módulo de servicio sigue como hoy (fracaso en la EI). El corredor pasa a ser una CAUTION predictiva. El cartel da distancia al objetivo (requisito 5,4 nmi, [A1E]), g máximas, temperatura máxima y velocidad de amerizaje | Mantener el veredicto en la EI por el ángulo (la entrada no decidiría nada) |
| D12 | Warp | **En la EI baja a ×10 (como E4 y E5) y al abrirse los de frenado, a ×1, sin volver solo**; después del amerizaje el usuario lo sube. Con la tripulación automática o sin interfaz no baja | Sin cambios: a ×10.000 la entrada entera (14 min) pasa en un frame |
| D13 | Demostración y tutorial del regreso | **Una segunda demostración, "Regreso y amerizaje", que vuela sin interfaz hasta E13 − 2 min (`flyTo`, como el modo demostración) y sigue con la tripulación automática; el tutorial suma pasos para la separación, la entrada y los paracaídas** | Solo la misión completa (llegar a E13 a ×10.000 lleva ~80 s más las pausas); guardar en el build una foto del estado (otro archivo que la calibración tiene que mantener) |

## 4. Diseño

### 4.1 Simulación (`sim/`)

**Aerodinámica de la cápsula** (`sim/entry.ts`, nuevo, puro), desde la etapa 0 con los datos de [AERO‑H] y [AERO‑S] (§2):
- **Área de referencia: 19,87 m²** (198 in, la de la base aerodinámica) para la cápsula sola desde E13. El resto del vuelo sigue con `dragArea`, así la calibración no cambia.
- **CD en el equilibrio por Mach:** la tabla de [AERO‑S] hasta Mach 4, interpolada lineal. Por encima de Mach 4, de 1,35 a ~1,39 en lo hipersónico (el valor de la figura 26 de [AERO‑H], un solo punto). Hace falta el Mach, que da la etapa 1.
- **L/D en el equilibrio por FMV:** 0,18 subsónica (Mach 0,5, α = 170°), ~0,28 de Mach 2 a FMV 10, ~0,26 con FMV 15–20 y 0,245 con FMV 30–38. Interpolada lineal en FMV, con FMV calculado como en la base: Mach por debajo de 2,68 km/s, velocidad en kft/s por encima de 2,99 km/s y una mezcla lineal entre los dos. La L/D en la EI (~0,245) cae dentro del 0,25–0,27 de [CGB].
- **Ángulo de equilibrio,** para la actitud y el dibujo: 161–164° en lo hipersónico, ~159° supersónico, ~158,5° en Mach 1,4 y 170° subsónico. El eje del escudo queda a 16–21° del flujo en el plano del alabeo y a 10° bajo los 0,6 Mach.
- Sin las dispersiones (±0,035 en la L/D): son para Monte Carlo y el simulador vuela el nominal. En Artemis I la L/D salió 5 % menor ([A1E]); no se aplica.

Desde E13, `forces` (`power.ts`) suma la sustentación: L = (L/D)·D, perpendicular a la velocidad relativa al aire, en el plano que forman la vertical local y esa velocidad, girado el ángulo de alabeo alrededor de ella. Como el arrastre, contra el aire que gira con la Tierra (`airVelocity`). La actitud de la cápsula en la entrada deja de ser "retrógrada": el eje del escudo queda a los ángulos de arriba del flujo, en el plano del alabeo, con los ritmos de [A1E] (15°/s en las inversiones, 10°/s si no) en lugar de los 3°/s supuestos. La PFD muestra el alabeo en esa fase.

**Límite de g** ([STD3001], D11), *(interpretación del requisito; propuesta de la etapa 0)*:
- Se compara la aceleración sentida, sin la gravedad, a lo largo del eje de la cápsula: es el eje X de la norma.
- Para cada nivel, se mide cuánto tiempo seguido estuvo por encima y se compara con la curva interpolada en el logaritmo de la duración.
- **WARNING** cuando la predicción pasa la curva de la tripulación de regreso (4 g durante 150 s, 5 g durante 90 s, 8 g durante 30 s, 14 g durante 0,5 s).
- **Fracaso** cuando lo volado pasa la curva de emergencia (5 g durante 20 min, 7,5 g durante 5 min, 8,8 g durante 2 min, 38 g durante 0,5 s).
- El nominal tiene que dar ~3,9 g de pico ([FB]; en Artemis I, 4,05 g).
- El limitador de g del guiado actúa en la fase final ([A1E]); su umbral no está publicado: supuesto, por debajo de la curva de regreso.

**Masa** (D3) con [TEX19], el más reciente: la cubierta (450 kg, supuesto) y sus 3 paracaídas (3,9 kg cada uno) al soltarla, los 2 de frenado (29 kg cada uno) al cortarlos, y los 3 principales con sus pilotos (122 kg cada uno) al cortarlos en el agua. Control: §2, "Derivado".

**Guiado** (`sim/mission/entryGuidance.ts`, nuevo). Una versión simplificada de PredGuid ([A1E]):
- Ciclos fijos cada 2 s de MET desde la EI, como breakpoints de `advance.ts`: el comando solo cambia ahí y se calcula del estado en ese instante, así que no depende de cómo los frames cortan el tiempo. Dentro del ciclo el alabeo va en rampa hasta el comando, a ritmo fijo, y el tramo se corta donde termina la rampa (el integrador no cruza el quiebre a ciegas).
- **Rol inicial:** alabeo 0° hasta que la velocidad vertical pasa de −213 m/s (−700 ft/s).
- **Predictor‑corrector:** integra hacia adelante un modelo de punto con la misma atmósfera, la misma aerodinámica y solo la gravedad de la Tierra (RK4 de paso fijo, hasta la altura de los paracaídas de frenado), con la magnitud del alabeo como incógnita, y la ajusta por secante para anular el error de alcance al objetivo. Número fijo de iteraciones con arranque en caliente, para que la salida sea continua en el estado.
- **Balística:** congela la magnitud cuando faltan menos de 185 km (100 nmi). **Terminal:** desde 305 m/s (1.000 ft/s, [A1E]), mantiene el rumbo hasta la cubierta.
- **Lateral:** el signo del alabeo se invierte cuando el alcance lateral sale de un pasillo que se angosta con la velocidad (como Apollo). El plano único lo vuelve chico pero real: la integración es 3D.
- Si el predictor no converge (entrada muy fuera del corredor), alabeo de máxima sustentación hacia el lado que corresponda y un aviso.
- El objetivo es un punto fijo a la Tierra: el sub‑punto de la EI nominal más 3.148 km sobre el suelo, a lo largo de la traza. Lo calcula la calibración y lo guarda en `params.json` (`nominal.landingTarget`).

**Encendido de elevación del CM** en EI − 16 min ([SPL]) con el RCS de la cápsula, a lazo cerrado sobre el ángulo de la EI ([A1E]). Su razón ([A1E]): el módulo de servicio, separado 4 min antes, sigue en la trayectoria más empinada y cae donde se planeó, y la cápsula sube a la de la EI. Desde la etapa 0:
- La calibración apunta la trayectoria de antes del encendido más empinada que −5,66°, lo que corresponde a un encendido nominal de **18 s** ([FB]) con los 2 propulsores del CM que el modelo supone para una traslación (~2,5 m/s, *interpretación*; el Δv no está publicado).
- El encendido cierra el lazo ajustando su duración para dejar la EI en −5,66°.
- Así el módulo de servicio entra más empinado que la cápsula, como en el vuelo, y su dibujo opcional de la ruptura (§4.3) tiene fuente: se quemó en la atmósfera ([ESA‑SPL]).

**EI no terminal.** Se sigue registrando (E14, `record.ei`), pero la física sigue. E15 pasa al amerizaje. La fase de `phases.ts` sigue siendo `ENTRADA` (color del trazo de 1.png) hasta el final; la barra de estado muestra "Entrada", "Paracaídas" y "Amerizada" con `displayPhaseLabel`, como "Cuenta final".

**Calentamiento y apagón:**
- El calor acumulado (integral de la tasa de Sutton–Graves) va como un componente más del estado integrado, como el propelente: así sale igual con cualquier corte de frames. Lo usan el escudo carbonizado del dibujo y el cartel final. La temperatura máxima va al registro.
- Apagón de radio en `commsStatus` (causa nueva, `PLASMA`) mientras la tasa de calentamiento pasa de un umbral. El umbral se elige para que el nominal dure ~6 min y termine en EI + 7 min ([SPL]) *(supuesto calibrado; no es un modelo de densidad electrónica)*. Houston calla, como en la LOS lunar.

**Paracaídas** (estado nuevo `descent`: qué paracaídas hay, en qué etapa del rizado y desde cuándo):
- Disparos por altura con monitores de eventos (como la EI, refinados por regula falsi). La secuencia de la cubierta tiene tiempos fijos: la cubierta se suelta 1,4 s después de los morteros de sus paracaídas ([FBC15]) y los de frenado salen 1 s después de soltarla (*"shortly after FBC jettison"*, [FBC15]; el segundo es supuesto: los 4 s de Artemis I, [A1D26], no entran con los datos del vuelo de Artemis II).
  - **Morteros de la cubierta** con el monitor h + 2,4·ḣ = 23.400 ft, que es la altura prevista a 2,4 s (1,4 s a la suelta y 1 s a los de frenado) con la velocidad vertical de ese instante. Así los de frenado salen, por tiempo, a ~23.400 ft (D5), y los morteros disparan a ~24.550 ft con 146 m/s, cerca de los ~24.000 ft del vuelo ([CPAS26]; ver contradicciones).
  - Después: corte de los de frenado y pilotos a 5.400 ft, y principales enseguida.
  - Con la cápsula girando a más de 20°/s por debajo de 35.000 ft, los morteros de la cubierta disparan antes ([FBC15]).
- Rizado por tiempo: breakpoints a los 8 y 16 s de cada despliegue, para los de frenado y para los principales ([CPAS26]; no los 14 y 28 s de 2013).
- **Áreas de arrastre por etapa** ([RAY17]):

  | | 1.ª etapa | 2.ª etapa | Abierto |
  |---|---|---|---|
  | De frenado, cada uno | 10,5 m² | 14,7 m² | 23,2 m² |
  | Principal, cada uno, con tres | 40 m² | 162 m² | ~855 m² |
  | Principal, cada uno, con dos | 38 m² | 142 m² | ~855 m² *(supuesto: la figura no da el abierto)* |

  Los de la cubierta y los pilotos se modelan abiertos, sin rizado: con Cd₀ de ~0,5 sobre Do *(supuesto)*, porque la cápsula no los siente (los primeros se van con la cubierta y los segundos solo sacan a los principales). El arrastre de cada paracaídas: CdS(t) con una rampa de inflado entre etapas *(supuesto: duración elegida para los tiempos de [SPL]; la constante de inflado de [RR13] no queda clara, §2)*. Total: cápsula más paracaídas.
- **Control antes de dibujar** (etapa 3): con estas áreas, la velocidad en los 5.400 ft tiene que dar < 61 m/s y el agua ~7,6 m/s, como en el §2.
- **Carga:** q·CdS de cada paracaídas contra la suma de la resistencia de sus líneas ([CPF]): si la pasa, se rompe y se suelta (D6).
- Lo que se suelta pasa a ser parte desprendida, con gravedad y arrastre, como los boosters: la cubierta con sus paracaídas, los de frenado cortados, los principales cortados después del agua. Sus coeficientes balísticos son supuestos.
- Bajo los principales, el DAP AUTO mantiene la cápsula alineada con la velocidad horizontal ([CPAS26]).

**Amerizaje:**
- El evento `surface` deja de ser solo un choque. Si la cápsula toca agua (máscara, §4.2) con los principales abiertos y a ≤ 8,9 m/s (con dos principales, a menos de 33 ft/s, el requisito de CPAS: elección de Gastón en la etapa 3), es amerizaje; si toca tierra o va más rápido, fracaso (D11).
- Después la cápsula queda **a flote**: sujeta a un punto fijo a la Tierra, como `holdDown` en la plataforma, sin integrar. El tiempo sigue.
- Secuencia después del agua: corte de las bandas de los principales al instante ([CPAS26]); bolsas que se inflan siempre, también con la cápsula derecha ([A1D26]): arrancan 1 min después del agua y se inflan en 2 min *(supuesto: no hay hora publicada; [A1D26] solo da menos de 4 min para enderezarla)*; RCS en seguro a los 7 min y apagado final a los 15 min ([PK]). Ahí termina la misión con éxito (D7).

**Masa** (D3): las masas de arriba (aerodinámica, "Masa"; [TEX19] desde la etapa 0, [CPF] como control) salen de la cápsula cuando se sueltan; al llegar al agua se compara con los 9.299 kg de [ORG] como control, con la diferencia anotada (estimada en 0,6–2,2 %, §2).

**Calibración:** la entrada no entra en el bucle de `npm run tune` (cada vuelo se corta en la EI, como hoy, para que no tarde más). Al final, un vuelo nominal completo hasta el apagado escribe `nominal.landingTarget`, el MET del amerizaje y los controles.

**Tests nuevos** (con tolerancias, contra [SPL], [CPF], [FB] y [STD3001]): pico de g del nominal ~3,9 g y por debajo de la curva de regreso; de la EI a los de frenado ~10 min; de ahí a los principales ~1 min; de ahí al agua ~3 min; amerizaje a ~7,6 m/s; velocidad al abrirse los de frenado ~146 m/s y bajo los de frenado a 5.400 ft < 61 m/s; apagón de ~6 min; el nominal amerriza a menos de 10 km (5,4 nmi) del objetivo; con un principal menos, ≤ 9,3 m/s; un principal abierto a velocidad de frenado se rompe; independencia de los frames a lo largo de la entrada; masa al agua contra [ORG]; los finales de D11 (rebote, demasiado empinada, tierra).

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

**Parche de mar** (`render/ocean.ts`, nuevo): 5 km de radio en el marco este‑norte‑arriba del punto de amerizaje, con origen flotante, como el suelo de la plataforma, y el mismo fundido con la textura entre 3 y 5 km. Olas: suma de ~8 ondas de Gerstner, función pura del MET (determinista), con el mar del día frente a San Diego ([NDBC], §2) *(interpretación: el mar del modelo copia el de la zona real de recuperación, aunque el modelo americe en el Atlántico)*:
- **mar de fondo** de Hs ≈ 1,15 m, período pico de 16–17 s (~400–450 m de largo de onda) que viene de ~220°;
- **un mar de viento corto y bajo** del oeste (~256°, 2,5 m/s);
- las componentes de período más corto, repartidas para que el período medio dé ~9,5 s, como en la boya *(elección de dibujo)*.

Con olas tan largas, la cápsula sube y baja ~1 m cada ~17 s con muy poca inclinación; lo que se ve rizado es el mar de viento. Brillo especular del Sol, el color del agua de `parachutes.jpg` (`#13426e` adelante y `#205382` en el horizonte) y de `bags-ocean.jpg` junto a la cápsula (`#173056`, claro `#314a6e`), §2, la bruma de la atmósfera como el suelo. Centro: el punto de amerizaje predicho al abrirse los de frenado (queda en el estado; a 1,3 km del agua el error es chico) o, antes, el objetivo.

**Cómo quedó (etapa 7, sesión 66; decisión 67 de `process.md`):**

- **Parche de 12 km, no de 5** (`render/ocean.ts`): desde los 10 m de la cámara AMERIZAJE el horizonte está a 11,3 km, y con 5 km se habría visto el borde. Anillos desde 0,4 m, cada uno 3 % más separado, 256 sectores y un faldón de 50 m; en el marco este‑norte‑arriba del centro, con origen flotante, como el suelo de la plataforma. Entre 9 y 12 km el agua pasa al color de la textura de la Tierra, con la que se funde.
- **Centro:** a flote, el punto fijo de la cápsula; antes, el amerizaje que predice el pronóstico del regreso o, sin pronóstico, el objetivo (`seaCenter`). Solo después de la separación CM/SM: en el resto de la misión no hay mar (test).
- **Malla de la Tierra:** no se arma otra. La misma malla polar de la plataforma se gira con un cuaternión para que su polo quede en el centro del parche mientras la cámara está a menos de 50 km de él (`earthMeshPole`), y el muestreo de la textura compensa el giro, así la geografía no cambia (test). El agujero pasa a ser un uniforme: 5 km en la plataforma y 12 km en el mar. El error de cuerda a 10 km del amerizaje es el de la plataforma: menos de 2 cm (test).
- **Olas:** 14 componentes con fase propia, calculada en doble precisión y reducida a [0, 2π) (`wavePhases`), así el GPU solo suma lo que varía dentro del parche. El campo de olas se ancla al objetivo, no al parche, para que no salte si el centro se mueve.
  - **8 de Gerstner mueven la superficie:** 3 de mar de fondo de [NDBC] (17,4 s desde 221°, con 16 s desde 210° y 19 s desde 229°, la mitad de la energía en la primera) y 5 de mar de viento (8,5, 7, 6, 5 y 4,2 s, de 235° a 256°). El reparto de la energía entre los dos (64 % el mar de fondo) sale de pedir el período medio de la boya, 9,5 s; la altura significativa da 1,16 m. La más empinada tiene k·a ≈ 0,016: la superficie nunca se pliega.
  - **6 de rizado solo sombrean:** un espectro de Pierson–Moskowitz para 2,5 m/s de viento *(de memoria, sin verificar)*, con Hs 0,13 m y pico de 1,8 s.
  - **Dónde se dibujan:** el mar de fondo hasta 3 km del centro (nada a 7 km) y el mar de viento hasta 150 m (nada a 400 m). Más lejos serían menos de un píxel y harían moiré. Cada componente se apaga en la normal cuando no entra en el píxel (`fwidth`); lo que queda sin resolver pasa a la rugosidad del brillo del Sol con la pendiente media de Cox y Munk para ese viento *(de memoria, sin verificar)*.
- **Colores** (`npm run palette`, solo esas líneas): `--c-sea-front` `#14436e` y `--c-sea-horizon` `#225586` (`parachutes.jpg`), y `--c-sea-near` `#122d54` (`bags-ocean.jpg`; el plan había medido `#13426e`, `#205382` y `#173056`). El agua va del horizonte (rasante) a adelante y a junto a la cápsula (mirando hacia abajo) según el ángulo de la vista, con la bruma de la atmósfera.
- **La línea de agua no sale del buffer de profundidad:** Three escribe la profundidad logarítmica con `1.0 + w` en float32, y con `w` en unidades de escena (1.000 km) eso da escalones de ~0,12 m cerca de la cámara, también en la pasada precisa de la nave. En la primera captura con NAVE el casco y el agua peleaban en una franja de ~0,5 m. La cápsula a flote se corta con un plano en la superficie del agua bajo ella, con la pendiente de la ola ahí, y la profundidad del mar se dibuja después de la cápsula y antes de los paracaídas (así lo que se hunde pasa bajo el agua).

### 4.3 Plasma y calentamiento (`render/plasma.ts`, nuevo; D10)

- **Capa de choque:** una cáscara delante del escudo, separada unos centímetros, con brillo aditivo. Intensidad: la tasa de calentamiento de la física, normalizada con el pico nominal *(elección de dibujo)*. Color: los de `plasma.jpg` (§2), con un cuerpo negro de ~3.000 K como control.
  - Cuatro colores en la paleta, muestreados por `extract-palette.ts` como los demás: `--c-plasma-core` (amarillo pálido, ~`#ebe7ac`), `--c-plasma-glow` (amarillo durazno, ~`#ebc699`), `--c-plasma-rim` (naranja leve, ~`#e8aa8a`) y `--c-plasma-spark` (~`#e9a88d`).
  - La capa va del núcleo, pegado al escudo y su hombro, al borde. Cuanto más alta la tasa de calentamiento, más ocupa el núcleo *(elección de dibujo)*.
  - Envuelve el casco trasero, como en la ilustración. La luz del plasma tiñe el modelo de la cápsula (en la ilustración el casco queda `#eac48e`): una luz puntual con el color del resplandor y la intensidad del calentamiento *(elección de dibujo)*.
  - Se apaga sola cuando baja el calentamiento.
- **Estela de plasma:** una banda aditiva detrás de la cápsula, como la estela de humo pero corta y luminosa, que se alarga con la velocidad *(elección de dibujo)*. En hebras, como en `plasma.jpg`: va del resplandor (`--c-plasma-glow`) al borde (`--c-plasma-rim`) a lo largo de la estela y se desvanece, con ~5 diámetros visibles a pleno calentamiento *(elección de dibujo, de la ilustración)*.
- **Chispas y restos:** partículas deterministas en ranuras fijas de tiempo, como la nube del despegue, desde el hombro del escudo, con la tasa ligada al calor; los restos de [CPAS26] (placas, escudo carbonizado, aislante) como unas pocas partículas más grandes. Las chispas, del color medido en `plasma.jpg` (`#e9a88d`), como rayitas, como en la ilustración; los restos, oscuros con un borde incandescente *(elección de dibujo)*.
- **Escudo carbonizado:** el material del escudo se oscurece con el calor acumulado del estado; los bloques se siguen viendo.
- **Módulo de servicio** (opcional): ya es una parte desprendida con arrastre; con el encendido de elevación (§4.1) entra más empinado que la cápsula. Con su calentamiento, se parte en fragmentos que brillan y desaparecen. Que se quema es un dato ([ESA‑SPL], [A1D26]); cómo se parte es *(elección de dibujo)*.
- La entrada es de día (el Sol a 61° en la EI): el brillo se ve contra el cielo oscuro de 60–80 km, no contra el azul de abajo. Las estrellas ya se apagan con el brillo del cielo (sesión 49).

**Cómo quedó (etapa 5, sesión 64; decisión 65 de `process.md`):**

- **Una función pura** (`plasmaLook` en `render/plasma.ts`) del flujo de calor en el punto de estancamiento (`cmHeatFlux`, de la altura y la velocidad relativa al aire), el calor acumulado (`entry.heat`), la velocidad relativa al aire y la actitud. Solo con la cápsula sola (después de E13). No toca la física.
  - **Intensidad:** 0 por debajo de 2 W/cm² y 1 a 100 W/cm² (el pico nominal es 101), lineal en el medio, con un tope de 1,5 para entradas más empinadas *(elección de dibujo)*. En el nominal brilla de ~EI + 7 s a ~EI + 8 min: 0,57 en EI + 1 min, 1 en EI + 90 s, 0,13 en EI + 5 min, nada desde ~EI + 8 min.
  - **Color:** una rampa entre los tres colores de `plasma.jpg`: el borde (`--c-plasma-rim`) a calor 0, el resplandor (`--c-plasma-glow`) a 0,5 y el núcleo (`--c-plasma-core`) desde 1, donde el "calor" es la intensidad por cuán caliente es ese lugar del plasma (1 en el escudo y el hombro, menos hacia afuera y aguas abajo). Las chispas, con `--c-plasma-spark`. El brillo es el alfa (una mezcla con negro); nada se mezcla con otro matiz. Un test compara la paleta con un cuerpo negro de 3.033 K (los 5.000 °F de [ORG]) bajo exposición ×1 a ×3.
- **Capa de choque:** dos cáscaras anidadas, de revolución alrededor del eje de la cápsula, sobre el escudo (a 0,3 m en el ápice, el orden del desprendimiento del choque con este radio de nariz), el hombro (0,55 m) y el casco trasero (1 m arriba), cerrando 1,5 m detrás; la exterior, 2,2 veces más lejos, más tenue y menos caliente *(elección de dibujo)*. Se sombrean como una capa de gas de espesor relativo fijo: brillan poco de frente, más donde la línea de vista roza la cápsula (el contorno brillante de la ilustración) y nada en el borde exterior. Sobre el casco trasero se desvanecen (el flujo ya se separó: el brillo ahí es el de la estela).
- **Estela:** 10 hebras desde el hombro y una banda ancha desde la punta del casco, a lo largo de la velocidad relativa al aire, que se abren, titilan con el MET y van del resplandor al borde. Largo: 5 diámetros a pleno calentamiento y a 10,6 km/s (la velocidad en la EI), menos con menos de las dos *(de la ilustración)*.
- **Chispas y restos** en ranuras fijas de tiempo con semilla propia, como la nube del despegue: chispas a 90 por segundo con la intensidad (vidas de 0,35 a 0,8 s, rayas de 1/4 de diámetro); restos a 3 por segundo (0,05 a 0,15 m, oscuros con un borde incandescente que se enfría). Salen del hombro y se van con el aire *(elección de dibujo)*.
- **Halo y luz:** dos manchas blandas en el punto de estancamiento (corridas hacia la cámara, para que el casco no las tape cuando se ve de costado) y dos luces puntuales con el color del resplandor y la intensidad del calentamiento, de 80 m de alcance: tiñen el casco, como en la ilustración. El escudo brilla por sí mismo (emisivo) con la mitad del color de la rampa a pleno calentamiento.
- **Carbonizado** (`setHeat` en `render/vehicle.ts`): con el calor acumulado (lleno con 16.800 J/cm², el nominal; rápido al principio), el casco trasero se oscurece hasta 40 % y el escudo hasta 60 % hacia negro, sobre la textura (se siguen viendo los paneles y los bloques). La cápsula tiene materiales propios: lo que se desprende no se oscurece. Las manchas oscuras de `bags-ocean.jpg` no se dibujan.
- **Mezcla:** no es aditiva pura, como decía el plan: suma el color y tapa una parte del fondo (el 60 % del alfa). Con la suma pura, los colores pálidos de la paleta sobre la Tierra de día salían celeste blanquecino (primera captura); así queda el amarillo, como en la ilustración, donde el plasma es mucho más brillante que la Tierra *(elección de dibujo)*. Se dibuja en las dos mitades de `depthSplit.ts`, después de lo opaco, como la nube y la estela.
- **Módulo de servicio:** la misma intensidad con el flujo de Sutton–Graves con 2 m de radio de nariz (su radio). Entero, una mancha y una estela; por debajo de 78 km *(supuesto: la altura habitual de la ruptura principal de una nave que reentra, dato de memoria sin verificar)* se oculta su modelo y quedan 16 fragmentos que se quedan atrás, se separan y se apagan hasta los 55 km (el más grande dura un poco más) *(elección de dibujo)*. Con el encendido de elevación queda unos 3,5 km de la cápsula el primer minuto y se aleja.
- **Verificado:** 9 tests (`tests/plasma.test.ts`) y capturas headless con NAVE en EI + 1, 3, 5 y 8 min, y TIERRA en MET 3.000 s igual píxel a píxel a la de antes. **No verificado:** el módulo de servicio en una captura (la cámara NAVE no lo encuadra), el escudo incandescente visto de frente (la cámara mira la cápsula desde atrás) y el rendimiento en una GPU.

### 4.4 Paracaídas y cubierta delantera (`render/parachutes.ts`, nuevo; `render/vehicle.ts`)

- **Cubierta delantera:** en `vehicle.ts` pasa a ser una pieza propia (la parte superior del CM bajo el acople, `ST.bayTop`), que se suelta como parte desprendida; debajo queda el compartimento de los paracaídas.
- **Paracaídas de la cubierta:** 3 de cinta cónica de 12 gajos y 2,13 m (1,49 m abiertos), a ~30 m de la cubierta (~100 ft, [TEX19]), que se la llevan.
- **Frenado:** 2 de cinta cónica de 7,0 m con 24 gajos y 24 líneas, a algo más de 30 m (~100 ft, [TEX19]; ~31 m en `drogue-parachute.jpg`), casi tocándose; el mortero los tira con su bolsa y su sabot (restos, [CPAS26]). Tela clara con las rendijas entre cintas a la vista, como en la foto: bandas horizontales de tela y huecos transparentes *(el color, blanco, es interpretación de una foto a contraluz)*.
- **Pilotos:** 3 de cinta de 3,0 m (2,1 m abiertos), a algo menos de 21 m (~70 ft, [TEX19]), que sacan a los principales de sus bolsas y se quedan sobre su ápice.
- **Principales:** 3 *ringsail* de 35,4 m con 80 gajos y 80 líneas, abiertos en racimo, con un ángulo entre ellos *(elección de dibujo)*. Geometría bajo carga de `main-parachutes.jpg` (§2), que confirma las fuentes: 70 m de la cápsula a la falda ([TEX19]) y 80,8 m al ápice ([CPF]); las líneas de cada principal se juntan ~47 m bajo la falda y de ahí sale una banda de ~21 m a la cápsula; los tres puntos de unión, a la misma altura y separados unos metros. Al tocar el agua las bandas se aflojan (`parachutes.jpg`: ~49 m a la falda).
- **Forma por etapa:** cada paracaídas se arma con gajos (superficies por anillos) y líneas como segmentos. La falda, en cada etapa del rizado, tiene el diámetro de la línea de rizado de [RAY17]: 2,66 y 3,53 m en los de frenado, 3,01 y 5,95 m en los principales; abierto, el diámetro proyectado (4,91 y 24,75 m). Entre etapas, la misma rampa de inflado que el CdS(t) de la física. Mientras está abierto, la copa "respira" un poco *(elección de dibujo, función pura del MET)*. Las bandas siguen la velocidad relativa al aire, que da la física. Al tocar el agua las copas se desinflan, como en la foto.
- **Colores** (medidos en `main-parachutes.jpg` y `parachutes.jpg`, §2; van a la paleta con `extract-palette.ts` en la etapa 6):
  - principales con ~20 franjas radiales alternadas naranja (`#bc544a`; iluminado `#f28568`, sombra `#9f3b40`) y blanco (`#dfc9c6`; iluminado `#fff2e7`, sombra `#c2b2b6`), de `main-parachutes.jpg`, de ~4 gajos cada una *(interpretación)*; `parachutes.jpg` da los mismos colores (control);
  - la tela como una grilla de paños rectangulares con rendijas finas y claras entre los anillos; cerca de la corona, una hilera de paños blancos que cruza las franjas naranjas (desde arriba, en `ocean-splash.jpg`, un anillo oscuro alrededor de la corona); a ~1/3 de la altura sobre la falda, una hilera de ventanas cuadradas de ~1 m, ~10 alrededor, que son huecos: dejan ver lo que hay detrás (el cielo desde abajo, el mar desde arriba); paños blancos en damero junto a la falda; el respiradero del ápice (`main-parachutes.jpg` y `ocean-splash.jpg`; en esta los colores salen más rojos por el video: el color es el de `main-parachutes.jpg`);
  - las líneas, claras y muy transparentes, casi del color del cielo (`main-parachutes.jpg`);
  - sin texturas de detalle (decisión 51): franjas y damero como color por vértice o por gajo;
  - los de frenado, claros (arriba); los pilotos y los de la cubierta, sin imagen: con el blanco de los principales *(interpretación)*.
- **La cápsula colgada:** bajo los de frenado, con la base inclinada ~7° (`drogue-parachute.jpg`, ±3°, en el plano de la foto). Bajo los principales, **28°** ([CPAS09], el ángulo requerido del diseño), con el borde del escudo hacia abajo: `main-parachutes.jpg` lo muestra (~19° en el plano de la foto y parte del escudo a la vista, coherente con 28°). El paso de un ángulo al otro, cuando los principales toman la carga, se suaviza *(elección de dibujo; la actitud es cinemática)*. Así la cápsula toca el agua con el borde del escudo por delante *(interpretación: corta el agua, como Apollo)*. La orientación alrededor de la vertical la da la física (D6): bajo los principales, el RCS la alinea con la velocidad horizontal ([CPAS26]).

**Cómo quedó (etapa 6, sesión 65; decisión 66 de `process.md`):**

- **De qué depende:** todo es función pura del estado y del MET (`parachuteLook` en `render/parachutes.ts`), determinista y sin tocar la física. El área de los de frenado y los principales sale de `chuteArea` (`sim/descent.ts`, leída, no duplicada); las bandas siguen la velocidad relativa al aire de la cápsula; lo que la física suelta (partes `FBC`, `DROGUE` y `MAIN`) lo sigue su modelo. Los paracaídas de la cubierta y los pilotos, que la física no modela, se llenan con un reloj desde sus morteros (1,2 s y 0,8 s, elección de dibujo).
- **Forma:** la falda es lineal en el área entre las etapas (cero, las líneas de rizado de [RAY17] y, abierto, el 90 % del diámetro proyectado), así sigue la misma rampa que el CdS(t). El diámetro máximo crece con la raíz del área (el CdS va con el área proyectada) hasta el proyectado de [RAY17]. El largo de los gajos se conserva: un principal rizado es un bulbo largo (~18 m) y uno abierto, una cúpula de 12,7 m (la foto). Mientras el área no llega al 30 % de la primera etapa, las líneas y la tela salen de la bolsa como una columna fina. La copa "respira": el radio máximo (y la falda, ya sin rizado) varía 3 % en 4 s los principales y 4 % en 1,8 s los de frenado, con una fase por paracaídas; la altura se ajusta sola por el largo de los gajos.
- **Geometría:** principales con banda de 21 m y líneas que se juntan 47 m bajo la falda abierta (la falda a ~68 m y el ápice a ~81 m, como en `main-parachutes.jpg`); de frenado con banda de 22 m y líneas de ~8 m (~32 m al ápice; la foto da ~31 m); los de la cubierta, ~30,5 m del techo de la cubierta a la copa ([CPF]). **Ángulo entre los principales:** 120° alrededor de las bandas, con las copas a 1,6 diámetros máximos entre sí (en la foto, sus centros a ~±20 m de la vertical de la cápsula) y los puntos de unión a 2,5 m del eje del racimo; los de frenado, a 1,12 diámetros (`drogue-parachute.jpg`). El racimo gira ±2° y se abre ±3 % despacio (7 s). Los acimuts se eligieron para que la vista de la cámara NAVE los muestre separados.
- **Pilotos:** sin modelo en la física, montan sobre el ápice de su principal con una brida de 3 m; mientras el principal sale de su bolsa quedan a menos de ~21 m de la cápsula ([TEX19]), y cuando el principal se abre del todo se aflojan (60 % menos de radio). No se ven en la foto: es elección de dibujo.
- **Tela y colores:** gajos como superficies por anillos con color por paño (sin texturas, decisión 51): en los principales, 20 franjas de 4 gajos naranja y blanco, damero junto a la falda, anillos con huecos del 1 % entre ellos (dejan ver lo de atrás: el cielo desde abajo, el mar desde arriba), 10 ventanas de un gajo a ~1/4 de la altura (huecos), una hilera blanca cerca de la corona y el respiradero abierto; cada paño, 0–6 % más oscuro (mezcla con negro) para que se vea la grilla. Los de frenado, cintas claras con huecos; los pilotos y los de la cubierta, blancos con algunos huecos. Colores de la paleta: `--c-chute-orange` `#bc5549` y `--c-chute-white` `#e9c7c4` (`main-parachutes.jpg`), `--c-chute-drogue` `#c2b7a8` (`drogue-parachute.jpg`) y `--c-chute-line` `#9cb2c5` (`main-parachutes.jpg`). Las líneas, una por gajo, muy transparentes (más tenues cuantas más líneas, para que las 80 de un principal rizado no parezcan una banda sólida); las bandas, con el color de las líneas mezclado con negro y más opacas.
- **Cortes y roturas:** lo cortado o roto se dibuja alrededor del punto de su parte desprendida (su punto es la copa: la tela arriba, contra el aire, y las líneas y la banda floja colgando), y va de donde colgaba a ese punto en 2,5 s (de frenado) o 4 s (principales), porque la física lo suelta a lo largo del eje de la cápsula, que bajo los principales cuelga 28° de las bandas. Se desinfla al 30 % del radio en 2,5 s. Uno roto lleva un desgarro (un sector de gajos sin tela). Sin la parte (sin interfaz, o cuando llega a la superficie), no se dibuja.
- **Cubierta delantera:** el cono del casco trasero sobre una junta a la estación 2,62 m (elección de dibujo) y su techo alrededor del túnel; es un grupo propio del modelo de la cápsula, con el mismo material carbonizado del casco, y el modelo de la parte desprendida (con su propio material, también carbonizado). Debajo queda el compartimento: un pozo oscuro alrededor del túnel, los tres paquetes de los principales (se van cuando salen) y los dos morteros de los de frenado *(elección de dibujo: no hay plano publicado)*. Los cuatro puertos de RCS de arriba bajaron bajo la junta (de 2,72–2,84 a 2,44–2,56 m) para quedarse en la cápsula. La cubierta desprendida gira su techo hacia sus paracaídas en 1,5 s. En el mapa, el ícono de la cápsula no cambia.
- **Cámara NAVE:** bajo paracaídas encuadra la cápsula y las copas: desde el costado de las bandas y un poco por debajo (las bandas quedan a lo largo de la pantalla, la cápsula a la izquierda), con medio alto de 0,6 veces lo que ocupan (34 m con los de la cubierta, 36 m con los de frenado y 90 m con los principales) y centrada a 0,48 de ese largo sobre las bandas. Se reencuadra al cambiar de etapa; en el medio se respeta el zoom a mano. A flote vuelve a la cápsula.
- **Al tocar el agua:** las bandas se cortan (física) y los principales caen como partes desprendidas, desinflándose, hasta llegar al agua, donde desaparecen. Que se apoyen y se desinflen sobre el mar quedó para la etapa 7 (hecho: §4.5, "Cómo quedó").
- **Dónde se dibuja:** en la pasada precisa de la nave (`shipScene`), con sus luces: las copas son opacas y las líneas transparentes.

### 4.5 Amerizaje (`render/splash.ts`, nuevo)

- **Salpicadura:** al tocar el agua, una explosión de espuma (partículas deterministas, con el blanco de la salpicadura de `parachutes.jpg`, `#ecddd4` y `#fff7e9` en lo iluminado), que desde arriba forma un anillo con puntas radiales de ~13 m (unas 2,6 veces la cápsula, `ocean-splash.jpg`), y un anillo de onda que se abre *(elección de dibujo)*. En la foto sale hacia un costado, el de la velocidad horizontal *(interpretación)*: la cápsula entra con el borde por delante ("knifes into the water", [CPAS26]), colgada a 28° ([CPAS09]).
- **A flote:** derecha, con el escudo bajo el agua y la línea de agua cerca del hombro (`bags-ocean.jpg`). Sigue la altura y la inclinación de las olas en su punto, amortiguadas *(elección de dibujo; la flotación no se simula)*.
- **Casco chamuscado:** después de la entrada el casco trasero queda gris con manchas oscuras en ~1/3 de su superficie (`bags-ocean.jpg`: `#666060` con manchas `#353744`). El oscurecimiento del calor acumulado (§4.3) alcanza también al casco, no solo al escudo *(elección de dibujo)*.
- **Principales sobre el agua:** después del corte se apoyan en el mar, se arrugan y se hunden en ~10 min ([CPAS26]).
- **Bolsas de enderezamiento:** cinco bolsas naranjas de helio que se inflan arriba de la cápsula ([PK], [A1D26]), siempre, aunque quede derecha ([A1D26]). Se inflan con los tiempos supuestos de §4.1. Como en `bags-ocean.jpg`: esferas de ~1,5 m apiñadas alrededor de la cubierta delantera que sobresalen de la cápsula (~4,5 m entre todas), naranja `#d36959` (iluminado `#f4a187`) con marcas blancas finas en V. La cápsula queda derecha, como en esa foto y como la de Artemis II. Si una entrada fuera de lo nominal la dejara de costado o invertida, la endereza en menos de 4 min ([A1D26]), con un giro dibujado *(elección de dibujo; la flotación no se simula)*.

**Cómo quedó (etapa 7, sesión 66; decisión 67 de `process.md`):** todo en `render/splash.ts` (y los principales en `render/parachutes.ts`), función pura del estado y del MET, determinista, sin tocar la física.

- **Salpicadura:** 240 gotas (puntos con tamaño en metros) que salen del borde del escudo (2,4 m del eje) hacia arriba y afuera, más hacia el lado al que colgaba la cápsula, frenadas por el aire, con vidas de 1,5 a 3 s; un anillo de espuma de 12 puntas que se abre de 2,5 m a ~6,5 m de radio (~13 m de diámetro, `ocean-splash.jpg`) y se apaga en 1 min; y un anillo de onda que corre a 2 m/s y se apaga en 20 s. Las tres cosas siguen la superficie del agua. Color `--c-splash` `#efddd9` (`parachutes.jpg`; el plan había medido `#ecddd4`). Forma, velocidades y tiempos son elecciones de dibujo.
- **A flote:** la línea de agua sale de Arquímedes sobre el contorno de la cápsula: con 9.642 kg y agua de mar de 1.025 kg/m³ *(supuesto)*, a 0,65 m del ápice del escudo, ~0,23 m sobre el hombro, como en `bags-ocean.jpg`. La cápsula sigue la superficie en su punto con una respuesta amortiguada:
  - **arfada:** con la frecuencia que dan el área de flotación y un 50 % de masa agregada (~1,8 s) y amortiguamiento 0,2;
  - **balanceo y cabeceo:** período de 5 s y amortiguamiento 0,25. Los 28° con que tocó el agua se apagan en ~10 s, y entran las pendientes de las olas.
  Al tocar el agua coincide con la física: el centro al nivel del mar y la inclinación de 28°. Los períodos y los amortiguamientos son elecciones de dibujo (la flotación no se simula).
- **Bolsas:** cinco esferas de 0,75 m de radio arriba de la cápsula (estación 3,0 m, a 1,0 m del eje: ~4,5 m entre todas), que se inflan de `bagsAt` a 2 min después (`BAGS_START` y `BAGS_FULL` de la física), escalonadas 4 s, con el volumen lineal en el tiempo (el radio con la raíz cúbica). Antes de `bagsAt`, nada (test). Color `--c-bags` `#c65747` (`bags-ocean.jpg`, el 15 % más rojo; el plan había medido `#d36959`). Las marcas blancas en V no se dibujan (sin texturas de detalle, decisión 51).
- **Principales en el agua:** cada uno cae vertical (sin viento, como la física) desde donde colgaba, de la velocidad del amerizaje a la terminal de un principal desinflado (~4,6 m/s, con `MAIN_BALLISTIC`), y se desinfla como cualquier paracaídas suelto. Sus líneas y su banda pasan en 4 s de converger en la cápsula a colgar flojas debajo. Llega al agua a los ~14 s y en 6 s se tiende en una cúpula baja: radio de 0,7 del proyectado, 0,8 m de alto, flotando 0,3 m, con las líneas y la banda tendidas hacia la cápsula. Se hunde 0,6 m en 90 s y desaparece a los 6, 7,5 y 9 min ([CPAS26]: se hundieron en menos de 10 min y no se recuperaron). El piloto se ve hasta que su principal toca el agua. Elecciones de dibujo.
- **Casco chamuscado:** sin cambios, el oscurecimiento por el calor acumulado de la etapa 5.

### 4.6 Cámara (D8)

- **AMERIZAJE** (`splash`, tecla 7, `?cam3d=splash`): fija a ~10 m sobre el agua, a ~1,5 km del punto previsto, del lado del Sol *(elección de dibujo)*, vertical local arriba, campo visual con la rueda (de 0,3° a 70°), como PLATAFORMA. Sigue a la cápsula desde los paracaídas de frenado (a 7 km de altura y a 1–3 km de distancia horizontal queda casi en el cenit, a 70–90°; el zoom de telescopio la encuentra ahí).
- **AUTO:** NAVE en toda la entrada; al abrirse los principales pasa a AMERIZAJE en 2,5 s, con la misma mezcla que de PLATAFORMA a NAVE (`effectiveCameraMode`).
- En el celular la barra de cámaras pasa a siete teclas: hay que mirar que entren.

**Cómo quedó (etapa 7, sesión 66; decisión 67 de `process.md`):**

- **AMERIZAJE** (`splash`, tecla 7, `?cam3d=splash`, AMERIZAJE/SPLASH): a 1.500 m del centro del parche y 10 m sobre el nivel del mar, en el acimut del Sol más 25° (`SPLASH_CAMERA`, `splashCameraEye`). El Sol se toma en el MET del amerizaje nominal, así la cámara no se mueve durante la escena. Vertical local arriba, la misma vista fija y la misma mezcla de 2,5 s que PLATAFORMA. Campo visual por etapa (se pone al cambiar de etapa; en el medio, la rueda):
  - bajo los paracaídas, 1,3 veces lo que ocupan;
  - del amerizaje a los 9 min, 60 m (los principales sobre el agua);
  - después, 18 m (la cápsula y las bolsas).
  Sin mar (antes de la separación CM/SM) se comporta como NAVE.
- **AUTO:** NAVE en la entrada; AMERIZAJE desde que salen los principales y a flote (`effectiveCameraMode`, test).
- **Sobre el agua:** dentro del parche, ninguna cámara baja de 3 m (o del 5 % de su distancia a lo que mira) sobre el nivel del mar (`keepAboveSea`).
- **Celular:** a 520 px de ancho las siete teclas van en dos filas (AMERIZAJE en la segunda) y entran (captura).
- **NAVE a flote:** sigue con +z arriba (sesión 31). En el amerizaje +z es horizontal (el punto está en el plano del modelo), así que la vista sale girada 90°: la cápsula se ve acostada y el mar de fondo. AMERIZAJE es la cámara para esa parte.

### 4.7 Panel y textos

- **`Flt.Entry`** (nueva; el grupo Flt tiene lugar para una pestaña más): altitud, velocidad relativa, Mach, g (actual y máxima), velocidad vertical, ángulo de trayectoria, alcance al objetivo y alcance lateral, alabeo comandado (magenta) y real, fase del guiado (rol inicial, *Up Control*, balística, final, terminal), calentamiento y temperatura, apagón, y la secuencia de paracaídas con su altura y su estado (cubierta, frenado con sus etapas, corte, pilotos, principales con sus etapas, agua, corte de bandas, bolsas, apagado), con el próximo en magenta, como `Flt.Count`. Como D7 del lanzamiento: arriba en la pantalla izquierda desde E13.
- **PFD:** en la entrada, el alabeo como lectura principal.
- **Placa de pirotecnia** (D6): `Drogue Deploy`, `Main Deploy` y `Riser Cut / Upright Deploy` (los rótulos de 12.png), que solo actúan con `Pyro Arm`; con la secuencia automática no hace falta tocarlas. Revierte lo que se descartó en la sesión 30, porque ahora el descenso existe. Si se agrega, el tutorial las señala con `data-press`.
- **Sys.Sum:** pirotecnia de los paracaídas y el apagón en Comm. **Procs:** procedimiento `ENTRY` de solo lectura, todo AUTO (separación, elevación, EI, apagón, frenado, principales, agua, seguro, apagado), como `LAUNCH`.
- **Alarmas:** WARNING si se predice rebote, más g que la curva de la tripulación de regreso de [STD3001] (§4.1) o tocar tierra; CAUTION si el amerizaje predicho queda a más de 10 km del objetivo, por el apagón (informativa) y por un paracaídas roto. La CAUTION del corredor sigue antes de la EI.
- **Houston** (`capcom.ts`): go para la separación, elevación, "entry interface", aviso del apagón, AOS, frenado, principales, "splashdown", el seguro y el apagado. **Log** con lo mismo (`log.entry.*` en `sim/i18n.ts`).
- **Barra de estado:** las etiquetas de fase de §4.1 y, en PRÓX, el próximo paso del descenso.
- **Mission.Tl:** E14 en la EI y E15 en el amerizaje (predicho o real).
- **Mapa y recuadro:** el objetivo y el punto de amerizaje como marcador de E15; la predicción punteada, en la entrada, es la del predictor del guiado (la de `propagate.ts` no lleva sustentación ni guiado).
- **Cartel final:** sale en el apagado. Distancia al objetivo, g y temperatura máximas, velocidad de amerizaje y MET; la nota de `end.note` cambia (lo que no se simula pasa a ser la recuperación); la foto, el original de `parachutes.jpg` ("Artemis II Recovery", NASA/Bill Ingalls; elección de Gastón, §2).

**Cómo quedó (etapa 4, sesión 63; decisión 64 de `process.md`):**

- **Pronóstico del regreso** (`sim/mission/entryForecast.ts`, nuevo): un solo cálculo alimenta la página, el mapa, Mission.Tl, la barra de estado y las alarmas.
  - Antes de la EI: vuelo kepleriano hasta la EI (coeficientes de Lagrange; sobre la atmósfera el modelo del predictor es de dos cuerpos) y, ahí, el ciclo del guiado hasta que converge (hasta 6 ciclos, 0,5 km).
  - En la entrada: el predictor del guiado con el perfil del guiado, con los pasos alineados con sus ciclos. Una predicción empezada entre dos ciclos terminaba el rol inicial un paso antes o después: ~100 km.
  - Bajo los paracaídas: una caída de punto en 2D (`predictFall` en `descent.ts`), con los principales a 5.400 ft si faltan.
  - Se rehace cada 2 s de MET o cuando cambia la secuencia, solo con la interfaz; nunca toca la física.
  - En el nominal: los de frenado y el amerizaje a menos de 5 s de lo volado, 7,60 m/s y a ~1 km del objetivo. Cuesta ~200 ms la primera vez y 10–30 ms las siguientes.
- **`Flt.Entry`** (`ui/panel/pages/Entry.tsx` y `entryData.ts`): el alabeo real grande y el comandado en magenta, el estado del guiado y el tiempo al próximo paso arriba; una grilla de 12 lecturas: altitud, velocidad relativa al aire, Mach, Ḣ, γ, g actual y máxima, alcance y alcance lateral al objetivo, error y velocidad de amerizaje predichos, flujo de calor actual y máximo, y enlace. Abajo, la lista de los 18 pasos del regreso, de la separación al apagado, con su disparo (EI−20 min, 400.000 ft, 23.400 ft, +8 s…), y su MET real o el tiempo que falta (magenta el próximo); la tecla `Scroll` la recorre. Desde E13 va arriba en la pantalla izquierda, como `Flt.Count` en la cuenta. La temperatura de superficie no se repite: está en la PFD y en el HUD del mapa (`thermal.ts`).
- **PFD:** con la cápsula sola, el bloque del encendido pasa a ser el del alabeo (real grande, comandado, estado del guiado y g máxima) y la aceleración pasa a ser la carga en g.
- **Placa F2:** desde E13 las palancas de separación (ya usadas) dejan su lugar a las de respaldo, así la fila de placas no crece. `data-press`: `drogue-lever`, `main-lever` y `riser-lever`. Fuera de su momento:
  - `Drogue Deploy` solo después de la EI y por debajo de 35.000 ft (el límite de [FBC15] para soltar la cubierta) y antes de que empiece la secuencia: dispara los morteros, y los de frenado salen 2,4 s después. A ~30.000 ft amerriza igual.
  - `Main Deploy` necesita la cubierta suelta: corta los de frenado y saca los principales rizados. Bajo los de frenado aguantan; justo después de la cubierta (~154 m/s) la segunda etapa del rizado rompe sus líneas (`chutes-broken`).
  - `Riser Cut / Upright Deploy`: en el aire corta todo lo abierto (los principales automáticos siguen saliendo a 5.400 ft si faltaban; bajo los principales es `splash-fast`); a flote infla las bolsas antes de tiempo. Las bolsas nunca se inflan en el aire *(supuesto)*.
  - Cada una vuelve `Pyro Arm` a seguro si actuó; si no, el log dice por qué no hizo nada.
- **Sys.Sum:** cubierta, de frenado y principales (abiertos de cuántos, cortados o rotos), bandas y bolsas; `Blackout` en Comm. **Procs:** `ENTRY` (E14), de solo lectura, todo AUTO.
- **Alarmas:** `skip` (WARNING, rebote predicho; tapa a las otras dos del pronóstico), `land` (WARNING), `landing-miss` (CAUTION, a más de 10 km), `blackout` (CAUTION; reemplaza a la de pérdida de señal y no va al log ni al eco de Houston) y `chute-broken` (CAUTION). La de g ahora también sale del pronóstico antes de la EI.
- **Houston:** elevación (y su fin, con la hora de la EI), el aviso del apagón, la vuelta de la señal con el pico de g, los de frenado y los principales en buen estado (los que siguen abiertos unos segundos después), el amerizaje con la velocidad y la distancia, el seguro del RCS y el apagado. El go de la separación también sale con la tripulación automática.
- **Barra de estado:** `DESCENSO` con los paracaídas y `A FLOTE` en el agua (solo etiquetas: la fase sigue siendo ENTRADA); en PRÓX, el próximo paso del regreso.
- **Mission.Tl:** E15 ("Amerizaje") predicho por el pronóstico. **Mapa y recuadro:** anillo magenta en el objetivo y un E15 punteado en el amerizaje predicho; la predicción punteada sale del pronóstico. **Traj:** desde la EI, latitud, longitud y alcance al objetivo en lugar de perigeo, apogeo y período.
- **Cartel final:** distancia al objetivo, g máxima, velocidad y MET del amerizaje. Sin la temperatura que pedía §4.7 (decisión de Gastón): el modelo térmico solo da el equilibrio radiativo (~1.870 °C en el nominal), lejos de los "más de 4.000 °F" de [HS].
- **Pendiente para la etapa 8:** pasos del tutorial que señalen `tab-entry` y las palancas.

### 4.8 Tutorial, guías, inicio y documentación

- **Tutorial:** pasos para la separación CM/SM, la entrada (apagón, alabeo, `Flt.Entry`), los paracaídas y el amerizaje (la mano en la cámara AMERIZAJE). Desde la demostración del regreso (D13) o con `?tour=n&met=…`. Una sola lista para los dos idiomas, tiempos desde las constantes.
- **Guías:** Etapas suma la entrada y el descenso con la tabla de [SPL]; Acerca de la nave, los paracaídas ([CPF], [CPAS26]) y el escudo ([HS]); la explicación de por qué en el simulador cae en el Atlántico (D2). Documentación: los enlaces que elija Gastón ([CPF], [SPL], [HS], [CPAS26]).
- **Inicio:** la segunda demostración (D13). **README:** la entrada y el descenso dejan de figurar en lo que no se simula.

## 5. Etapas (un chat por etapa)

Primero la física, para que el dibujo lea el estado real; la atmósfera antes que los paracaídas, porque su caída depende de la densidad; el panel antes del dibujo, para verificar con números.

| Etapa | Qué | Archivos | Verificación | Tamaño |
|---|---|---|---|---|
| 0 | Datos e imágenes: Gastón elige las imágenes; buscar lo de "Falta conseguir". **Hecha** (sesión 59): los datos y las siete imágenes | `docs/reference/entry/`, este plan (§2) | — | chico |
| 1 | Atmósfera baja de 1976 con temperatura y Mach (D4); recalibración. **Hecha** (sesión 60, decisión 61 de `process.md`): la norma bajo 25 km, empalmada con la tabla de Vallado entre 20,06 y 25 km; temperatura, velocidad del sonido y Mach hasta 86 km (`machNumber`); columna de 8,447 km; Mach 38,6 en la EI nominal | `sim/atmosphere.ts`, `params.json` | Tests: columna de aire ~8,4 km (±2 %), ρ(10 km) = 0,4135 kg/m³ (±1 %), velocidad del sonido al nivel del mar 340,3 m/s; `npm run tune` y los tests del ascenso | chico |
| 2 | Física de la entrada: aerodinámica, alabeo, guiado, encendido de elevación, EI no terminal, calor acumulado, apagón, objetivo en `params.json`; la física se corta por ahora a la altura de los de frenado. **Hecha** (sesión 61, decisión 62 de `process.md`): encendido de elevación de 17,98 s; de frenado en EI + 640 s a 1,4 km del objetivo; pico de 3,69 g; apagón de EI + 30 s a EI + 419 s; finales `entry-skip` y `entry-g`; el warp a ×10 en la EI (D12) va acá; `npm run entry` rehace solo la parte de la entrada del nominal | `sim/entry.ts`, `sim/mission/entryGuidance.ts`, `power.ts`, `advance.ts`, `events.ts`, `state.ts`, `comms.ts`, `scripts/lib/calibration.ts` | Tests: llega al objetivo a menos de 10 km; independiente de los frames; apagón ~6 min; finales por rebote y por g | grande |
| 3 | Paracaídas y amerizaje en la física: secuencia, rizado, carga, partes desprendidas, máscara de agua, a flote, secuencia hasta el apagado, finales, masa. **Hecha** (sesión 62, decisión 63 de `process.md`): morteros de la cubierta a ~24.590 ft, de frenado en EI + 640 s a 153 m/s, principales a 5.400 ft y 55 m/s (78 s después), amerizaje a 7,59 m/s a 1,15 km del objetivo (146 s bajo los principales; EI + 14,4 min), 10.008 kg al tocar el agua y 9.642 kg a flote (+3,7 % sobre [ORG]), apagado final 15 min después; finales `land`, `splash-fast` y `chutes-broken`; el warp a ×1 en los de frenado (D12); máscara de la textura de NASA (parche de ~1,85 km/px y la de 4K afuera, cada 1 km) | `sim/descent.ts` (nuevo), `power.ts`, `events.ts`, `advance.ts`, `vehicle.ts`, `constants.ts`, `state.ts`, `mission/trackWater.ts`, `scripts/extract-track-water.ts`, `track-water.json`, `scripts/lib/calibration.ts` | Tests de tiempos y velocidades contra [SPL] y [CPF] (§4.1) | mediano |
| 4 | Panel y textos: `Flt.Entry`, PFD, palancas de respaldo, Procs `ENTRY`, Houston, log, alarmas, barra de estado, Mission.Tl, mapa, cartel final. **Hecha** (sesión 63, decisión 64 de `process.md`; detalle en §4.7, "Cómo quedó"): pronóstico del regreso (predictor del guiado y caída bajo los paracaídas) para la página, el mapa, Mission.Tl y las alarmas; palancas de respaldo en la placa F2 desde E13 | `ui/panel/`, `capcom.ts`, `sim/i18n.ts`, `ui/i18n.ts`, `alarms.ts`, `EndScreen.tsx`, `scene.ts` (marcador) | Tests de mensajes y alarmas; capturas de `Flt.Entry` con `?met=` en la EI, el apagón, los de frenado, los principales y a flote | mediano |
| 5 | Plasma: capa de choque, estela, chispas, restos, escudo carbonizado (y el módulo de servicio), con los colores de `plasma.jpg` (§2). **Hecha** (sesión 64, decisión 65 de `process.md`; detalle en §4.3, "Cómo quedó"): todo función pura del flujo de calor, el calor acumulado, la velocidad relativa al aire y la actitud; brilla de ~EI + 7 s a ~EI + 8 min; el casco y el escudo se oscurecen con el calor; el módulo de servicio brilla y se parte a 78 km *(supuesto)* | `render/plasma.ts`, `render/vehicle.ts`, `scene.ts`, `extract-palette.ts` (cuatro colores de `plasma.jpg`) | Tests de la función pura (determinista, nada sin calentamiento, el color va del núcleo al borde con la intensidad); capturas con NAVE en EI + 1, 3, 5 y 8 min | mediano |
| 6 | Paracaídas y cubierta delantera en 3D: modelos, rizado, inflado, cortes. **Hecha** (sesión 65, decisión 66 de `process.md`; detalle en §4.4, "Cómo quedó"): los de la cubierta, los de frenado, los pilotos y los principales como gajos y líneas, función pura del estado y del MET; la falda sigue el CdS de la física y la copa respira; lo cortado o roto sigue a su parte desprendida; la cubierta como pieza propia, carbonizada, y el compartimento debajo; la cámara NAVE encuadra el descenso | `render/parachutes.ts`, `render/vehicle.ts`, `render/markers.ts`, `scene.ts`, `extract-palette.ts` (cuatro colores de `main-parachutes.jpg` y `drogue-parachute.jpg`) | Tests: el diámetro sigue al CdS de la física, las bandas siguen al aire, nada antes de su despliegue, lo cortado o roto sigue a su parte, determinista; capturas con NAVE en cada etapa | grande |
| 7 | Mar, malla recentrada, cámara AMERIZAJE, salpicadura, flotación, bolsas, principales en el agua. **Hecha** (sesión 66, decisión 67 de `process.md`; detalle en §4.2, §4.5 y §4.6, "Cómo quedó"): parche de 12 km con 8 ondas de Gerstner del mar de [NDBC] y 6 de rizado que solo sombrean; la malla polar girada al amerizaje con la cámara cerca; cámara AMERIZAJE del lado del Sol, y AUTO pasa a ella con los principales; salpicadura de ~13 m; la cápsula que flota con la línea de agua de Arquímedes; cinco bolsas desde `bagsAt`; los principales que caen, se tienden sobre el agua y se hunden antes de los 10 min | `render/ocean.ts`, `render/splash.ts`, `render/bodies.ts`, `render/parachutes.ts`, `scene.ts`, `TrajectoryView.tsx`, `store.ts`, `App.tsx`, `ui/i18n.ts`, `sim/constants.ts`, `extract-palette.ts` (cinco colores de `parachutes.jpg` y `bags-ocean.jpg`) | Tests: error de cuerda de la malla recentrada como el de la plataforma, olas deterministas; capturas con AMERIZAJE en los principales, el agua, +1 min y +10 min; TIERRA sin cambios | grande |
| 8 | Tutorial, guías, inicio (D13), documentación, foto del cartel (el original de `parachutes.jpg`, que baja Gastón) | `steps.tsx`, `guides/content.tsx`, `StartScreen.tsx`, `store.ts`, `ASSETS.md`, `README.md`, `CLAUDE.md` | `tests/tutorial.test.ts`; capturas con `?tour=`, `?guide=` y `?start` | mediano |
## 6. Riesgos

- **Rendimiento:** el mar con olas, los paracaídas de muchas líneas, el plasma aditivo y la malla recentrada, sumados a lo que ya está sin medir en una GPU (problemas abiertos de las sesiones 43 a 47). Las capturas de SwiftShader van a tardar; de a una.
- **El guiado:** que el predictor‑corrector converja y sea continuo en el estado, para que la misión dé lo mismo frame a frame. Un número fijo de iteraciones y un comando por ciclo lo acotan; el test de independencia de los frames lo vigila.
- **Tiempo de cálculo:** el predictor corre cada 2 s durante 14 min. Con el warp a ×10 en la entrada (D12) es ~1 ciclo por frame; la calibración no lo corre en su bucle.
- **Expectativas por la geografía:** el amerizaje en el Atlántico y la pasada sobre la plataforma se pueden leer como errores. La guía y el tutorial tienen que explicarlo (D2).
- **Datos que faltan:** la aerodinámica y el rizado aparecieron (etapa 0). Siguen siendo supuestos la masa de la cubierta, el Δv del encendido de elevación, los tiempos de inflado y los de las bolsas, ajustados a los tiempos del vuelo donde se pueda.
- **La actitud es cinemática:** no hay oscilación de la cápsula bajo los paracaídas ni inercia en las inversiones de alabeo; lo que se vea de eso es dibujo.
- **Imágenes:** hay colores de los principales (`main-parachutes.jpg`), del mar y de la salpicadura (`parachutes.jpg`), y el del plasma, de una ilustración de NASA (`plasma.jpg`), con un cuerpo negro de control. De la segunda tanda salen las bolsas, el casco chamuscado, el mar a flote y la forma de los de frenado y de la salpicadura (§2). Son cuadros chicos de las transmisiones de video de Artemis II: el color de los de frenado, a contraluz, no es seguro. `main-parachutes.jpg` (foto de NASA) da la cápsula colgada de los principales, la geometría bajo carga y el color de la tela.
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
