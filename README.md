<div align="center">

<img src="docs/logo.png" width="140" alt="Logo de la boticaria">

# la boticaria CLI

El bot de WhatsApp de la boticaria para Termux, manejado desde la terminal. No hace falta ninguna app: todo se controla con el comando `boticaria`.

</div>

> ¿Preferís una app con botones? Bajá la boticaria para Android: https://github.com/ulises47123/la-boticaria

---

## Instalar

1. **Instalá Termux** desde [F-Droid](https://f-droid.org/packages/com.termux/) o desde [GitHub](https://github.com/termux/termux-app/releases).
   **No la instales desde Play Store**: esa versión está muy vieja y no sirve.
2. **Abrí Termux** y pegá este comando (todo en una línea):

   ```bash
   curl -fsSL https://raw.githubusercontent.com/ulises47123/boticaria-cli/main/instalar | bash
   ```

3. Esperá a que termine (la primera vez, varios minutos). Al final **se abre el menú solo** y te
   lleva directo a vincular tu WhatsApp.

Desde ahí en adelante, para entrar escribí una sola palabra, como cualquier app de terminal:

```bash
boticaria
```

Si WhatsApp ya está vinculado, el bot **se enciende solo** al abrir el menú. El comando `instalar`
actualiza o reinstala todo.

> **Importante**
> - Esto usa la app oficial de Termux. **No se puede instalar en el mismo celular que la boticaria 2.x**, porque las dos usan el mismo paquete (`com.termux`).
> - **Sí puede convivir con la boticaria 1.x.**
> - Las dos versiones comparten la carpeta de datos `~/.laboticaria`, así que **no corras dos bots a la vez**.

---

## Usar

Escribí `boticaria` para abrir el menú. Tiene estas opciones:

| Opción | Para qué sirve |
|---|---|
| **Encender / Apagar** | Prende o apaga el bot |
| **Vincular WhatsApp** | Te da un código de 8 caracteres. Ingresalo en WhatsApp del celular que va a ser el bot, en la opción de vincular con número de teléfono |
| **Panel de control web** | Abre el panel de la boticaria en el navegador |
| **Mica (IA)** | Configura la IA. Necesitás una clave gratis de Groq: https://console.groq.com/keys |
| **Estado y registro** | Muestra si el bot está andando y los últimos mensajes del registro |
| **Que no se apague** | Ayuda a que Android no corte el bot (ver más abajo) |
| **Actualizar** | Baja la última versión del bot |

### Comandos para usar desde scripts

| Comando | Qué hace |
|---|---|
| `boticaria estado` | Dice si el bot está encendido y qué versión tiene |
| `boticaria encender` | Enciende el bot |
| `boticaria apagar` | Apaga el bot |
| `boticaria vincular <número>` | Pide el código para vincular el número de WhatsApp |
| `boticaria panel` | Abre el panel web |
| `boticaria panel --red` | Abre el panel web y lo deja accesible desde la PC, en la misma Wi-Fi |
| `boticaria registro` | Muestra el registro del bot |
| `boticaria actualizar` | Actualiza el bot |
| `boticaria ayuda` | Muestra la ayuda de todos los comandos |

---

## Configurar

La configuración completa está en el **panel de control**, que se abre en el navegador del celular con un link privado (protegido con una clave).

- **También desde la PC:** si el celular y la PC están en la misma Wi-Fi, podés usar el panel desde la PC con `boticaria panel --red`.
- **Desde WhatsApp:** el dueño puede escribir `/bot` en su propio chat («Mensaje para mí») para ver el estado del bot y manejarlo sin abrir Termux.

---

## Que no se apague

Android suele cortar las apps que no se usan, y eso apaga el bot. Para que siga andando:

- **Quitá la restricción de batería para Termux:** en los ajustes de Android, buscá Termux y poné la batería en «Sin restricciones».
- **Bloqueo de CPU (wakelock):** la opción «Que no se apague» del menú lo activa mientras el bot está encendido.
- **Arranque automático:** instalá **Termux:Boot** desde [F-Droid](https://f-droid.org/packages/com.termux.boot/). Así el bot vuelve solo cuando prendés el celular. El menú puede configurarlo.

---

## Qué hace el bot

- **Stickers:** `/s` y `/sa` (esta última recorta las barras negras de la imagen).
- **Descargas:** `/play`, `/youtube`, `/tiktok` y `/descargar`.
- **Imágenes:** `/imagen` y `/circular`.
- **IA:** `/mica`, con tonos de respuesta y un límite diario.
- **Administración de grupos:** `/kill` y `/admitir`.
- **Juegos:** con monedas.
- **Varios:** `/bf`, `/gif` y `/foto`, y comandos personalizados.
- **Bienvenida:** `/ayuda` saluda con un GIF y explica los comandos.

---

## Problemas frecuentes

| Qué pasa | Qué hacer |
|---|---|
| Aparece `CANNOT LINK EXECUTABLE` | Escribí `pkg upgrade -y` y después `instalar` |
| La instalación dice que no hay internet | Revisá la conexión y volvé a escribir `instalar` |
| El código de vinculación venció | Pedí uno nuevo con `boticaria` → «Vincular WhatsApp» |
| Se instaló Termux desde Play Store | Esa versión es muy vieja: desinstalala e instalá Termux desde F-Droid o GitHub |

---

## Dónde están las cosas

| Qué | Dónde |
|---|---|
| Código del bot | `~/boticaria-cli` |
| Sesión de WhatsApp, configuración y registros | `~/.laboticaria` (privado: **no lo compartas nunca**) |

Comandos de mantenimiento:

```bash
instalar --actualizar                       # actualiza el bot
instalar --desinstalar                      # quita el bot y los comandos; tus datos quedan
instalar --desinstalar --borrar-datos       # quita todo, incluidos los datos (no se puede deshacer)
```

---

## Licencia

Código libre bajo la **GNU General Public License v3.0** (GPLv3). Ver [LICENSE.md](LICENSE.md).

Autor: ulises213.
