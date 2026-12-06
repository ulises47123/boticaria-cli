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

La primera vez te pregunta **tu nombre o alias**: con eso arma la bienvenida de Termux («Hola,
…»). Si no querés, dejalo vacío y tocá Enter: se salta y Termux arranca sin cartel ni saludo
(después se cambia en el menú → **Tu nombre**). El instalador también pone la fuente **JetBrainsMono Nerd Font** para que la terminal se vea
linda (si ya tenías una fuente propia en `~/.termux/font.ttf`, no la toca).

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
| **Música de YouTube** | Buscás una canción y la escuchás desde la terminal (ytfzf + mpv) |
| **Archivos** | Explorador de archivos (ranger) |
| **Tu nombre** | Cambia el nombre o alias del saludo (vacío = sin cartel ni saludo) |
| **Actualizar** | Baja la última versión y vuelve a abrir el menú |
| **Modo desarrollador** | Editor visual de flujos estilo n8n (ver abajo) |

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
| `boticaria bateria` | Muestra los pasos para que Android no corte Termux (alias: `segundo-plano`). Solo en el celular |
| `boticaria desarrollador on \| off \| estado \| claves \| abrir` | Enciende o apaga el modo desarrollador, dice cómo está, carga las claves de las IAs o abre el editor de flujos |
| `boticaria ayuda` | Muestra la ayuda de todos los comandos |

---

## Modo desarrollador: flujos con nodos

Para usuarios avanzados: un editor visual, al estilo de **n8n**, que se abre en el navegador
(`boticaria` → **Modo desarrollador**). Se arman automatizaciones uniendo bloques con líneas:

> **Viene apagado.** Se enciende con `boticaria desarrollador on` (o desde el menú → **Modo desarrollador**),
> se apaga con `boticaria desarrollador off`, y `boticaria desarrollador estado` y `boticaria desarrollador claves`
> muestran el estado y cargan las claves de las IAs. Solo se enciende desde Termux para que nadie pueda prenderlo
> desde el panel web: con el modo encendido, los flujos pueden correr comandos en el celu y bajar archivos.
>
> **Ojo:** cualquiera que tenga el enlace del panel podría programar flujos con el modo encendido. No lo compartas.

| Bloques | Ejemplos |
|---|---|
| **Disparadores** (cuándo arranca) | un comando propio (`/hola`), una palabra clave, cualquier mensaje, una foto o video que llega, cada tantos minutos, todos los días a una hora |
| **Condiciones** (sí / no) | el texto contiene algo o coincide con una expresión, comparar números, si es un grupo, quién escribió, entre qué horas, probabilidad |
| **Lógica** | guardar variables (solo esa vez, por chat, por persona o para todos), contadores, esperar, camino al azar, **código JavaScript**, sacar datos del texto (enlaces, #etiquetas, @menciones, números, correos) |
| **Acciones** | responder, enviar a otro chat, reaccionar, usar cualquier comando del bot (`/s`, `/yt`...), preguntarle a Mica, **pedidos a internet** (APIs con JSON), anotar en el historial |
| **Avanzado** (IAs, bases, archivos, grupo, Termux) | **Preguntar a una IA** (Gemini, Grok, NVIDIA, OpenRouter, Groq, DeepSeek, OpenAI, Mistral, Ollama u otra compatible con OpenAI), **Base de datos SQLite** (con `?` para los valores), **Bajar video o página** (yt-dlp: video, audio, texto o .txt; busca en YouTube si no hay enlace), **Mandar archivo o imagen**, **Administrar el grupo** (cerrar/abrir, nombre, descripción, sacar, admin), **Comando de Termux** (`$1`, `$BOTI_TEXTO`...) |

En los textos se usan variables entre llaves: `{autor}`, `{args}`, `{texto}`, `{respuesta}`, `{resultado.campo}`...

- **Probar**: corre el flujo con un mensaje de prueba y muestra paso a paso por dónde pasó y qué
  habría contestado, sin mandar nada a WhatsApp.
- **Exportar / Importar**: cada flujo (o todos juntos) se guarda como un archivo `.json` para
  compartirlo o tener copias. Los flujos también viajan en la copia completa (`.boticaria` con todo) del panel.
- **Ejemplos**: trae flujos armados para arrancar (saludo con contador, pregunta a la IA, frase del día,
  contar palabras con código, bajar videos, música por #etiqueta, cerrar el grupo de noche, charla con Gemini,
  notas en una base, aviso en el celu).
  > «Aviso en el celu» necesita la app Termux:API (F-Droid) además del paquete `termux-api`.
- Al guardar, el bot los usa al instante, sin reiniciar. Un flujo con un comando propio le gana a un
  comando del bot que se llame igual.

Es más cómodo en la PC: elegí **También desde la PC (misma Wi-Fi)** al abrir el panel.

### Claves de IA

Las IAs (Gemini, Grok, NVIDIA, OpenRouter...) necesitan una clave. Se cargan en el editor (**Claves de IA**)
o con `boticaria desarrollador claves`. Quedan en el celu, en `claves-ia.json`, aparte de la configuración:
no se exportan con los flujos ni con las copias de seguridad, y nunca vuelven al panel (solo se ve si cada una
está cargada o no). Ollama no necesita clave.

## Extras para la terminal

El instalador también deja la terminal lista para usar:

| Programa | Qué es | En español |
|---|---|---|
| **nano** | Editor de texto (alias `nota`) | El de Termux, en inglés |
| **mpv** | Reproductor | Todos los mensajes de las teclas en español (`~/.config/mpv`) |
| **ranger** | Explorador de archivos | Comandos en español (`:borrar`, `:renombrar`, `:carpeta`, `:nueva_carpeta`, `:ir_descargas`) y ayuda en español con `g?` |
| **ytfzf** | Buscar y escuchar YouTube | Solo audio, con miniaturas dibujadas en la terminal |
| **fzf**, **figlet**, **chafa** | Buscador, letras grandes, imágenes en la terminal | — |

Además pone la fuente **JetBrainsMono Nerd Font** y una bienvenida con **tu nombre en letras
grandes** cada vez que abrís Termux. Las configuraciones solo se copian si no tenías unas propias.

> ranger y mpv no traen sistema de traducción: lo que está en español son los mensajes, comandos y
> ayudas que agregamos nosotros. La ayuda original de ranger (`?`) sigue en inglés.

---

## Configurar

La configuración completa está en el **panel de control**, que se abre en el navegador del celular con un link privado (protegido con una clave).

- **También desde la PC:** si el celular y la PC están en la misma Wi-Fi, podés usar el panel desde la PC con `boticaria panel --red`.
- **Desde WhatsApp:** el dueño puede escribir `/bot` en su propio chat («Mensaje para mí») para ver el estado del bot y manejarlo sin abrir Termux.

---

## Que no se apague

Android suele cortar las apps que no se usan, y eso apaga el bot. Para que siga andando:

- **Quitá la restricción de batería para Termux:** en los ajustes de Android, buscá Termux y poné la batería en «Sin restricciones».
- **Bloqueo de CPU (wakelock):** el bot lo pide solo al encenderse (`termux-wake-lock`). Si en la notificación de Termux no dice «wake lock held», tocá «Acquire wakelock».
- **Arranque automático:** instalá **Termux:Boot** desde [F-Droid](https://f-droid.org/packages/com.termux.boot/). Así el bot vuelve solo cuando prendés el celular. El menú puede configurarlo.

---

## Que no se apague (Termux minimizado)

### Por qué pasa

Android (y más todavía Xiaomi/HyperOS, Samsung y otros) cierra o congela las apps que no están en pantalla para ahorrar batería. Si Termux queda minimizado, el bot se corta con él.

### Cómo hacerlo

Entrá una vez a **menú → Que no se apague**, o escribí `boticaria bateria` (también sirve `boticaria segundo-plano`). La boticaria te va guiando paso a paso:

1. **Mantener despierto (wake lock):** corre `termux-wake-lock`. Si Android pregunta si Termux puede funcionar en segundo plano, tocá «Permitir». (Si falta, instalá `termux-tools` con `pkg install termux-tools`.)
2. **Sin optimización de batería:** tocá «Permitir» (o buscá Termux y elegí «No optimizar»).
3. **Solo Xiaomi:** en **Inicio automático** activá Termux, y en **Ahorro de batería** elegí «Sin restricciones».
4. **En otros celulares:** en **Batería** de Termux elegí «Sin restricciones». En Samsung además: Ajustes → Batería → Límites de uso en segundo plano → sacá Termux de «Apps en suspensión».
5. **Fijar Termux en recientes:** abrí las apps recientes, mantené apretada la tarjeta de Termux y tocá el candado. Así el limpiador no la cierra. (En Xiaomi: deslizá la tarjeta hacia abajo o mantenela apretada y tocá el candado.)
6. **Android 12 o más nuevo:** Android corta los procesos que arranca Termux (el bot). En **Opciones de desarrollador** activá «Desactivar restricciones de procesos secundarios» (en inglés «Disable child process restrictions»). Para ver las Opciones de desarrollador: Ajustes → Acerca del teléfono → tocá 7 veces «Número de compilación» (en Xiaomi: «Versión de HyperOS/MIUI»). Opcional, desde una PC con adb: `adb shell settings put global settings_enable_monitor_phantom_procs false`.

La primera vez que se enciende el bot en Termux, la boticaria también avisa de esto una sola vez.

---

## Qué hace el bot

- **Stickers:** `/s` con fotos, videos y textos, y `/sa` con sonido. Si el video tiene barras negras, las recorta solo.
- **Descargas:** `/play`, `/youtube`, `/tiktok` y `/descargar`.
- **Conversiones:** `/imagen` (sticker → imagen) y `/circular` (video → mensaje circular).
- **IA:** `/mica`, con tonos de respuesta y un límite diario. El nombre se cambia en el panel.
- **Administración de grupos:** `/kill` y `/admitir`.
- **Juegos:** con monedas.
- **Varios:** `/bf` (imágenes y GIF), `/foto` (foto de perfil) y tus comandos propios.
- **Presentación:** `/ayuda` saluda con la imagen o GIF que elijas en el panel y muestra los comandos.

---

## Problemas frecuentes

| Qué pasa | Qué hacer |
|---|---|
| Aparece `CANNOT LINK EXECUTABLE` | Escribí `pkg upgrade -y` y después `instalar` |
| La instalación dice que no hay internet | Revisá la conexión y volvé a escribir `instalar` |
| ¿Escribís y no se ve? | Escribí `arreglar` (o `stty sane`) y Enter. La boticaria lo arregla sola en cada prompt |
| El bot se corta con Termux minimizado | Entrá a menú → Que no se apague (o `boticaria bateria`) y hacé los pasos |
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
