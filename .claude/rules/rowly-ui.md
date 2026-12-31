## Restricciones permanentes de interfaz (app de escritorio)

Antes de diseñar, revisar o implementar interfaz, carga la skill `rowly-ui-discipline`. En un conflicto gana sobre las skills externas.

- Autoridad: `app/src/lib/styles`, `app/src/lib/theming` y los componentes reales. `DESIGN.md` describe la web, no la app.
- Reutiliza controles, diálogos, pestañas, menús, iconos, tooltips y atajos. Solo tokens semánticos.
- Teclado, foco visible, contraste AA, movimiento reducido y cinco idiomas (es, en, pt-BR, fr, de).
- Jerarquía con espacio, no con bordes ni tarjetas. Textos breves: primero decide si se pueden eliminar.
- Sin chat propio ni botones de continuación. El agente actúa en las pestañas existentes.
- La simplificación visual nunca debilita confirmaciones ni permisos.
