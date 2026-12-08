# opencode-contexto-lateral

Panel lateral para **OpenCode** que muestra en vivo el contexto, los modelos usados, los tokens, el proyecto, los servidores MCP, los agentes en curso y las cuotas de **OpenCode Go**.

Inspirado en [contexto-lateral](https://github.com/mixzplit/contexto-lateral) de mixzplit (MIT).

## Instalación

Agrega el paquete a tu configuración TUI de OpenCode (`~/.config/opencode/tui.json`):

```json
{
  "$schema": "https://opencode.ai/tui.json",
  "plugin": ["opencode-contexto-lateral"]
}
```

Reinicia OpenCode. El panel aparece en la barra lateral de la sesión.

## Qué muestra

- **Contexto**: barra, porcentaje, tokens usados, ventana del modelo y costo de la sesión.
- **Modelos**: turnos y tokens de entrada, salida y caché por modelo.
- **Proyecto**: nombre, rama y archivos sin comitear / comiteados desde que abrió la sesión.
- **MCP**: resumen de servidores conectados y con error.
- **Cuotas** (OpenCode Go): ventana de 5 horas, semanal y mensual, con porcentaje y tiempo de reinicio.
- **Agentes en curso**: sesiones hijas con modelo y tokens.

El comando `/contexto` muestra u oculta el panel.

## Requisitos

- OpenCode `1.18.29` o superior (probado con `1.19.4`).
- Para las cuotas: tener conectado el provider de **OpenCode Go** (`opencode-go` o `opencode`).

## Privacidad

Para las cuotas, el plugin lee la API key del provider `opencode-go` que ya tiene OpenCode y la envía únicamente a:

```
https://opencode.ai/zen/go/v1/usage
```

No hay telemetría ni otras llamadas de red. Sin el provider de OpenCode Go, la sección de cuotas se oculta.

## Desarrollo

```sh
npm install
npm run build
npm run typecheck
```

Prueba local apuntando `tui.json` al archivo compilado:

```json
{
  "plugin": ["/ruta/a/opencode-contexto-lateral/dist/tui.js"]
}
```

Reinicia OpenCode después de cada cambio.

## Licencia

MIT. Ver [LICENSE](LICENSE) y [NOTICE](NOTICE).
