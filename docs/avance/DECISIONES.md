# Decisiones de avance

## Registro

| Decisión | Motivo | Consecuencia |
|---|---|---|
| Mantener los seis archivos de etapa en la raíz y corregir sus enlaces en `requerimientos.md`. | El índice apuntaba a `etapas_aiops/`, carpeta inexistente; los seis archivos están presentes en la raíz con sus nombres correspondientes. | Los enlaces localizan los documentos existentes sin moverlos ni cambiar sus IDs. |
| No usar `app-distribuidas` ni `universidad/proyecto_2p` como base de AIOps. | Su contenido corresponde a sistemas distintos y tienen otros requerimientos. | El código de esos proyectos no se reutiliza como implementación AIOps. |
| Inicializar este directorio como repositorio Git `app-personal-distribuidas`, con rama `main` y visibilidad privada. | El usuario confirmó que el proyecto aún no existe y pidió crearlo mediante GitHub CLI. | Esta carpeta queda como raíz del repositorio nuevo; el código y sus contratos aún deben implementarse según las etapas. |
