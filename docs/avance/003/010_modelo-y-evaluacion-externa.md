# 003-010 — modelo y evaluacion externa

Estado: **PENDIENTE** · Prioridad: **P0 / orden 010**

Dependencias: 003; usuario aporta artefactos cuando corresponda. Responsable: Usuario ML / integrador.

## Objetivo

Recibir y validar modelo/evaluación independiente sin reentrenar automáticamente.

## Trabajo

Usuario hace entrenamiento por separado si hace falta; integrador entrega schema/faltantes. Recibir dos ONNX, preprocesamiento, labels, manifiesto, hashes y evidencia independiente.

## Criterio de finalización

F1 macro diagnóstico >=0.85, recall fallos >=0.90, F1 predictivo >=0.80, particiones sin fuga y cobertura válidas; NO_EVALUABLE_FOLDS permanece pendiente.

## Modelo

Acción ML externa del usuario; nunca iniciarla sin aviso/instrucción.

## Validación y evidencia

Validación de artefacto no equivale a evaluación estadística; no alterar thresholds.
