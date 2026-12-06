/* Traducción al español para nano, sin libintl.
 *
 * nano marca sus textos con _() y P_(); compilado con -DENABLE_NLS eso llama a gettext() y
 * ngettext(). Acá están esas funciones: buscan el texto en inglés en una tabla ordenada (sacada del
 * es.po oficial de nano) y devuelven el español. Si un texto no está, queda en inglés.
 *
 * Para usar nano en inglés igual: NANO_INGLES=1 nano archivo
 *
 * Licencia: GPLv3 o posterior, como nano. */
#include <stdlib.h>
#include <string.h>
#include "libintl-es.h"

struct traduccion {
	const char *original;
	const char *singular;
	const char *plural; /* NULL si el texto no tiene plural */
};

#include "traduccion-tabla.h"

static int apagada = -1;

static int en_ingles(void)
{
	if (apagada < 0)
		apagada = getenv("NANO_INGLES") != NULL;
	return apagada;
}

static int comparar(const void *clave, const void *fila)
{
	return strcmp((const char *)clave, ((const struct traduccion *)fila)->original);
}

static const struct traduccion *buscar(const char *texto)
{
	if (texto == NULL || *texto == '\0' || en_ingles())
		return NULL;
	return bsearch(texto, TABLA, sizeof(TABLA) / sizeof(TABLA[0]), sizeof(TABLA[0]), comparar);
}

char *gettext(const char *msgid)
{
	const struct traduccion *t = buscar(msgid);
	return (char *)(t ? t->singular : msgid);
}

char *ngettext(const char *singular, const char *plural, unsigned long int n)
{
	const struct traduccion *t = buscar(singular);
	if (t && t->plural)
		return (char *)(n == 1 ? t->singular : t->plural);
	return (char *)(n == 1 ? singular : plural);
}

/* nano las llama al arrancar; acá no hace falta hacer nada. */
char *bindtextdomain(const char *domainname, const char *dirname)
{
	(void)domainname;
	return (char *)dirname;
}

char *textdomain(const char *domainname)
{
	return (char *)domainname;
}

char *dgettext(const char *domainname, const char *msgid)
{
	(void)domainname;
	return gettext(msgid);
}

char *dcgettext(const char *domainname, const char *msgid, int category)
{
	(void)domainname;
	(void)category;
	return gettext(msgid);
}

char *dngettext(const char *domainname, const char *singular, const char *plural, unsigned long int n)
{
	(void)domainname;
	return ngettext(singular, plural, n);
}

char *dcngettext(const char *domainname, const char *singular, const char *plural, unsigned long int n,
                 int category)
{
	(void)domainname;
	(void)category;
	return ngettext(singular, plural, n);
}
