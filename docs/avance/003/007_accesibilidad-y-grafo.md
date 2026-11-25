# 003-007 — accesibilidad y grafo

Estado: **EN_PROGRESO** · Prioridad: **P0 / orden 007**

Dependencias: 005, 006. Responsable: Frontend/integrador.

## Objetivo

Completar evidencias pendientes de cinco vistas, grafo y accesibilidad.

## Trabajo

Verificar teclado/foco, nombres accesibles, alternativa textual, contraste, móvil y ausencia de overflow; corregir defectos encontrados.

## Criterio de finalización

Informe reproducible y correcciones con rutas; cerrar criterio interfaz solo con todo su alcance.

## Modelo

No requiere ML.

## Validación y evidencia

Build/Vitest y navegación real; distinguir revisión automática de lector de pantalla.

## Verificación parcial — 2026-11-24 20:35 -05:00

Cliente: selector Material claro/oscuro con preferencia visual persistida, skip-link con foco visible, Escape y retorno de foco en avisos. Vitest PASS19, build PASS; lint exit0 con dos warnings preexistentes.

Run `stage003-events-20261125013229-a85c7201`: Chromium 1440×1000 y 390×844, cada uno PASS1 escenario eventos y PASS2 accesibilidad. Cinco rutas con teclado/nombres/aria-current; tema real light/dark y cuatro pares de contraste ≥4.5; alternativa textual del grafo; sin overflow; detalle de incidente persistido y navegación de retorno. Se corrigieron selectores de pruebas para apuntar al incidente por UUID y al main: panel oculto y ciclos anteriores no constituyen el incidente actual.

Evidencia: `../evidencias/etapa-003/rust-client-accessibility-20261125.json`. Telemetría fixture sintética; API/DB/React reales. No lector de pantalla ni certificación WCAG completa. Pendiente grafo con telemetría real (006); el P0 interfaz sigue EN_PROGRESO.
