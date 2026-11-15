# 006 — Frontend, integración y criterios de cierre

**Prioridad:** P0 + P1 explícitos. **Dependencias:** 001–005. **Estado:** pendiente. **Sin fechas.**

## Frontend AIOps y laboratorio (P0)
Dos React/TypeScript independientes con `features` y `shared`, Material Design 3, CSS Modules, mobile-first, tablet y desktop. Identidad Banco Guayaquil; semilla magenta propuesta `#A80058` **aproximación, no certificada**; contrastar con material oficial provisto y mantener editable exclusivamente por tokens. Temas claro y oscuro, tokens de color semántico calculados a partir de semillas (HCT/material color utilities o OKLCH determinista), variantes y estados de contraste WCAG AA. El usuario alterna claro/oscuro, ADMIN no altera paleta desde UI.

- Navbar inferior estilo WhatsApp con **5 destinos** AIOps; adaptación lateral en escritorio si procede. Iconos al lado del texto (preferentemente detrás/a la derecha), no arriba; un solo encabezado de nivel de página, sin títulos redundantes; radios y bordes prominentes, sombras discretas, no estética genérica excesivamente decorada.
- Icono, texto y su superficie usan semántica cromática consistente, pero fondo puede neutralizarse cuando la variante tintada pierda contraste; evitar borde redundante.
- Páginas y estados de error/empty/loading, 403/404/500, accesibilidad teclado, feedback en recuperación, máscaras de información y limpieza de mocks al integrar.
- WebSocket eventos inmediatos; componentes React sin consultas redundantes. Grafo React Flow de dependencias reales. WebRTC DataChannel de colaboración entre operadores es P1.

## Integración de equipos
Agente Backend (integrador) y agente Frontend trabajan en **worktrees Git independientes**, ramas separadas. Backend controla `aiops/app`, `laboratorio/*` backend, contratos, db, observabilidad, ML, tests e integración; Frontend controla `aiops/client`, `laboratorio/client` y tokens dentro de sus apps. Contratos API y eventos versionados antes de dividir. No editar simultáneamente `.env.example`, `AGENTS.md`, índices o archivos raíz; cambios mediante propuesta al integrador. Backend hace merges revisados tras compilación/pruebas, nunca sobrescribe trabajo de frontend. `main` protegida, PR y semántica Git `feat`, `fix`, `chore`, `docs`, `security`, `test`, `refactor`.

## README mínimo obligatorio
Solo: título con nombre de app, un párrafo breve, tabla de tecnologías, tabla SOLID **S O L I D** con archivo/caso real para cada letra, tabla ACID **A C I D** con transacción/invariante/aislamiento/durabilidad y referencia concreta. No agregar guía de instalación, estructura, cronograma ni extras en README; toda documentación operativa en `docs/`.

## Priorización y cierre
- **P0:** 001–005, login y paneles mínimos, 3 microservicios, 5 fallos, ML diagnóstico + predicción con validación real, monitorización, recuperaciones seguras, auditoría, k6 modular e integral, seguridad, criterios estrictos y CI razonable.
- **P1:** WebRTC DataChannel en incidente, rollback ONNX y mejora de UX sin alterar núcleo, automatización de respaldo más avanzada, tema oscuro refinado donde no afecte al P0. El **tema claro/oscuro base** y la capacidad de versionar/activar modelos permanecen requisitos definidos; mejoras de calidad de experiencia son P1.
- La entrega debe incluir evidencia real de todos los P0 y diferencias entre P1 terminado/no terminado. Sin fecha de calendario en las instrucciones de ejecución.

## Documentación continua
Por cada etapa registrar avances, decisiones, comandos/outputs de pruebas, commits, bloqueos, próximos pasos en `docs/avance/` y actualizar matriz de criterios. No inventar pruebas ni marcar completado algo que no se validó. El integrador consolida al cerrar cada merge.
