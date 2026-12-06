# mpv en Boticaria CLI (Termux)

Configuración de mpv con mensajes en español para escuchar audio de YouTube (ytfzf).
Se copia a `~/.config/mpv/` solo si todavía no existen `mpv.conf` ni `input.conf` ahí.

## Teclas

| Tecla | Acción |
|-------|--------|
| SPACE / p | Pausa o sigue |
| → / ← | Adelante / atrás 5 s |
| ↑ / ↓ | Adelante / atrás 60 s |
| 9 / / | Bajar volumen 2 |
| 0 / * | Subir volumen 2 |
| m | Silenciar o activar sonido |
| > / < | Siguiente / anterior |
| ENTER | Siguiente |
| l | Bucle A-B (marcá A, después B, después lo limpia) |
| L | Repetir la canción actual (sí / no) |
| [ / ] | Velocidad -10 % / +10 % |
| BS | Velocidad normal (1.0x) |
| i | Estadísticas técnicas |
| o | Mostrar barra de progreso |
| O | Cambiar nivel de OSD |
| s | Mostrar el título (no hay capturas útiles en Termux) |
| ESC | Salir de pantalla completa |
| q | Salir |
| Q | Salir y recordar la posición |

## Instalación manual

```sh
mkdir -p ~/.config/mpv
cp mpv.conf input.conf ~/.config/mpv/   # solo si no existen ya
```

## Notas

- Los mensajes salen en pantalla (OSD) o en la línea de estado de la terminal.
- No se cambian `ao` ni `vo`: Termux usa su configuración (`ao=opensles`).
