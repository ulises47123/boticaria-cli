# ytfzf para Termux (la boticaria CLI): buscar en YouTube y escuchar desde la terminal.
# Se copia a ~/.config/ytfzf/conf.sh solo si no tenías uno. Todas las opciones están en: man 5 ytfzf
#
# Uso:  ytfzf <búsqueda>      (o desde el menú: boticaria → Música de YouTube)
#   Flechas o escribir para elegir, Tab marca varias, Enter reproduce, Esc sale.
#   Mientras suena (mpv en español): espacio pausa, ← → adelanta/atrasa, 9 0 volumen, q siguiente/salir.

# Solo audio: en Android no hay ventana de video y así gasta mucho menos internet.
is_audio_only=1
audio_pref="bestaudio[ext=m4a]/bestaudio/best"

# Al terminar de sonar, vuelve a la lista de resultados para elegir otra.
is_loop=1

# Miniaturas dibujadas con letras (chafa): se ven en cualquier terminal.
show_thumbnails=1
load_thumbnail_viewer "chafa"

# Una página de resultados alcanza y es más rápido con datos móviles.
pages_to_scrape=1

# Guarda lo que escuchaste (ytfzf -H para verlo).
enable_hist=1
