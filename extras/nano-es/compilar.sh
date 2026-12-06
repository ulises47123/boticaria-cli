#!/data/data/com.termux/files/usr/bin/bash
# Compila nano en español para Termux y deja un paquete listo para instalar.
#
# Termux compila todos sus paquetes sin traducciones (--disable-nls) y no trae libintl, así que su
# nano está solo en inglés. Acá se compila el nano original con -DENABLE_NLS y, en lugar de libintl,
# con traduccion.c: una tabla con la traducción oficial al español de nano (po/es.po).
#
# Uso: bash compilar.sh <archivo-de-salida.tar.xz>
#   El paquete tiene bin/, share/ y etc/ de nano, para descomprimir en $PREFIX.
# Necesita: clang make ncurses libandroid-support libmagic curl (el instalador los pone).
set -euo pipefail

VERSION_NANO=9.3
SHA256_NANO=a9affc52c9596ee0682bcdd4ceb3c0b235eb221d83d733dfd9b0dff45897cb0d
# Desde algunas redes nano-editor.org no responde: se prueban también los espejos de GNU.
URLS_NANO=(
  "https://ftpmirror.gnu.org/nano/nano-${VERSION_NANO}.tar.xz"
  "https://ftp.gnu.org/gnu/nano/nano-${VERSION_NANO}.tar.xz"
  "https://www.nano-editor.org/dist/v9/nano-${VERSION_NANO}.tar.xz"
)

SALIDA="${1:?Uso: bash compilar.sh <archivo-de-salida.tar.xz>}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
PREFIJO="${PREFIX:-/data/data/com.termux/files/usr}"
TRABAJO="$(mktemp -d "${TMPDIR:-$PREFIJO/tmp}/nano-es.XXXXXX")"
# Todo lo que dicen configure y make queda acá; si algo falla se muestran las últimas líneas.
REGISTRO="${TMPDIR:-$PREFIJO/tmp}/nano-es-compilacion.log"
: > "$REGISTRO"
al_salir() {
  local codigo=$?
  if [ "$codigo" != 0 ]; then
    echo "ERROR: no se pudo compilar nano en español. Últimas líneas ($REGISTRO):" >&2
    tail -n 15 "$REGISTRO" >&2
  fi
  rm -rf "$TRABAJO"
}
trap al_salir EXIT

cd "$TRABAJO"
# El código de nano queda guardado: si hay que reintentar no se vuelve a bajar.
GUARDADO="${TMPDIR:-$PREFIJO/tmp}/nano-${VERSION_NANO}.tar.xz"
if ! echo "${SHA256_NANO}  $GUARDADO" | sha256sum -c --quiet >/dev/null 2>&1; then
  echo "Bajando nano ${VERSION_NANO}..."
  bajado=no
  for url in "${URLS_NANO[@]}"; do
    if curl -fsSL --connect-timeout 20 --retry 1 -o "$GUARDADO.parcial" "$url" &&
       echo "${SHA256_NANO}  $GUARDADO.parcial" | sha256sum -c --quiet >/dev/null 2>&1; then
      bajado=si
      break
    fi
  done
  if [ "$bajado" != si ]; then
    rm -f "$GUARDADO.parcial"
    echo "ERROR: no se pudo bajar el código de nano (sin internet o servidores caídos)." >&2
    exit 1
  fi
  mv "$GUARDADO.parcial" "$GUARDADO"
fi
tar xf "$GUARDADO"
cd "nano-${VERSION_NANO}"

cp "$AQUI/libintl-es.h" "$AQUI/traduccion.c" "$AQUI/traduccion-tabla.h" .
# Termux no trae <libintl.h> y gnulib (lib/gettext.h) lo incluye siempre que hay ENABLE_NLS.
mkdir -p incluir && cp libintl-es.h incluir/libintl.h
clang -O2 -fPIC -c traduccion.c -o traduccion.o >>"$REGISTRO" 2>&1

echo "Preparando la compilación..."
# En Termux configure se cree que está en «linux-gnu» y da por hechas funciones que Android recién
# trae en versiones nuevas (getrandom es de Android 9). Diciéndole que es Android, gnulib pone las suyas.
case "$(uname -m)" in
  aarch64) SISTEMA=aarch64-linux-android ;;
  arm*) SISTEMA=arm-linux-androideabi ;;
  x86_64) SISTEMA=x86_64-linux-android ;;
  i?86) SISTEMA=i686-linux-android ;;
  *) SISTEMA="$(uname -m)-linux-android" ;;
esac
# Las mismas opciones que usa Termux para su nano, más la traducción. Sin -include: configure pasa
# CPPFLAGS por el preprocesador para armar sus avisos y el contenido del encabezado terminaba como
# opciones de clang. nano ya incluye <libintl.h> (el de incluir/) porque configure lo encuentra.
./configure --build="$SISTEMA" --host="$SISTEMA" --prefix="$PREFIJO" --disable-nls --enable-utf8 \
  ac_cv_header_glob_h=no ac_cv_header_pwd_h=no gl_cv_func_strcasecmp_works=yes \
  CC=clang CFLAGS="-O2" \
  CPPFLAGS="-DENABLE_NLS -I$PWD/incluir" \
  LIBS="$PWD/traduccion.o -landroid-support" >>"$REGISTRO" 2>&1

echo "Compilando (un par de minutos)..."
make -j"$(nproc 2>/dev/null || echo 2)" >>"$REGISTRO" 2>&1

DESTINO="$TRABAJO/destino"
make install DESTDIR="$DESTINO" >>"$REGISTRO" 2>&1
RAIZ_PAQUETE="$DESTINO$PREFIJO"
# Coloreado de sintaxis, igual que el nano de Termux
mkdir -p "$RAIZ_PAQUETE/etc"
echo "include \"$PREFIJO/share/nano/*nanorc\"" > "$RAIZ_PAQUETE/etc/nanorc"
mkdir -p "$RAIZ_PAQUETE/share/nano-es"
echo "$VERSION_NANO" > "$RAIZ_PAQUETE/share/nano-es/VERSION"
# No hace falta la documentación grande
rm -rf "$RAIZ_PAQUETE/share/doc" "$RAIZ_PAQUETE/share/info"

# Prueba: tiene que decir «Salir» en la ayuda de las teclas
if ! grep -aq "Guardar el b" "$RAIZ_PAQUETE/bin/nano"; then
  echo "ERROR: el nano compilado no quedó en español." >&2
  exit 1
fi

tar -C "$RAIZ_PAQUETE" -cJf "$SALIDA" .
echo "Listo: $SALIDA"
