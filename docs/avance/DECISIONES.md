# Decisiones de avance

## Registro

| Decisión | Motivo | Consecuencia |
|---|---|---|
| Mantener inicialmente los seis archivos de etapa en la raíz y corregir sus enlaces en `requerimientos.md`. | En la extracción inicial `etapas_aiops/` no existía. | Decisión supersedida por la resolución de ruta que sigue; el historial de la bitácora conserva la corrección inicial. |
| No usar `app-distribuidas` ni `universidad/proyecto_2p` como base de AIOps. | Su contenido corresponde a sistemas distintos y tienen otros requerimientos. | El código de esos proyectos no se reutiliza como implementación AIOps. |
| Inicializar este directorio como repositorio Git `app-personal-distribuidas`, con rama `main` y visibilidad privada. | El usuario confirmó que el proyecto aún no existe y pidió crearlo mediante GitHub CLI. | Esta carpeta queda como raíz del repositorio nuevo; el código y sus contratos aún deben implementarse según las etapas. |
| Usar `etapas_aiops/` como ruta canónica de las seis etapas y ajustar el índice. | `AGENTS.md` exige leer esas rutas antes de modificar código, mientras la extracción las dejó en la raíz; etapa 001 mencionaba otra ruta (`requerimientos/`). | Se mueven los mismos archivos sin cambiar IDs ni contenido funcional y se actualizan las referencias. Esto cumple el contrato operativo de `AGENTS.md`; no cambia prioridades ni alcance. |
| Usar Spring Boot 4.1.2 y PostgreSQL 18.7 para la base inicial. | Son versiones GA actuales con soporte compatible con el JDK 25 local según documentación oficial consultada. | Adoptar starters y dependencias administrados por Spring Boot; mantener PostgreSQL como único servicio de Compose. Revisar versión en renovaciones de seguridad. |
| Publicar solo `/actuator/health` en OpenAPI por ahora y denegar el resto de rutas por defecto. | Los requerimientos no definen rutas de negocio concretas, y `AGENTS.md` prohíbe inventarlas o entregar mocks. | Se pueden validar build, seguridad y base sin crear un contrato falso. Cada ruta REST/WS se añade al existir implementación revisada. |
| Dejar pendiente la conexión Windows–WSL del Recovery Executor hasta implementar ese proceso aislado. | No existe executor en etapa 001 y las instrucciones prohíben entregar el socket Docker al backend o exponer Docker TCP. | La aceptación de fundamentos 001 no habilita acciones correctivas; el canal se prueba en etapa 004 antes de permitirlas. |
