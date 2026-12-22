---
title: "De la Alerta al Bloqueo: Respuesta a Incidentes con un Botón en Telegram, n8n y Mínimo Privilegio"
date: 2026-09-03
tags: [Proyecto, n8n, IA, Wazuh, Telegram, UFW, DeepSeek, AbuseIPDB, SecOps]
description: "Cómo cerré el loop de mi SOC casero: de recibir alertas enriquecidas por IA a poder bloquear una IP con un botón desde el celular, sin sacrificar auditoría ni mínimo privilegio."
area: "IT"
content_type: "proyecto"
status: "completado"
featured: true
---
&ensp;

## El objetivo

En el post anterior ([Del JSON a Telegram](https://ratfl.github.io/Netrunner/posts/mcp-telegram/)) dejé resuelto el problema de la *visibilidad*: las alertas críticas llegaban traducidas a Telegram, y un agente MCP separado permitía investigación forense bajo demanda a través de la interfaz de Cherry Studio. Pero las dos capas compartían una limitación de diseño: **ambas eran de solo lectura.** Podía enterarme de un ataque y podía investigarlo, pero para responder tenía que abrir una terminal y SSH a mano.

Este post documenta el cierre de ese loop, convertir una alerta de Wazuh en una acción real de firewall, disparada con un botón, sin convertir el bot de Telegram en un vector de escalada de privilegios sobre mi propia VPS.

&ensp;

**El nuevo flujo queda así:**

1. La **capa de detección** sigue siendo Wazuh, con reglas custom y nuevas reglas destinadas también a vigilar lo que ocurre dentro de mis propios contenedores.
2. La **capa de enriquecimiento** se traslada de un script monolítico en Python a un **orquestador n8n**, que consulta AbuseIPDB además de DeepSeek antes de decidir qué mostrar.
3. Una **capa de acción**, nueva: un botón "Bloquear IP" en Telegram que termina ejecutando `ufw insert deny` en la VPS a través de un usuario Linux incapaz de hacer cualquier otra acción.

&ensp;


> El objetivo no era conseguir que Telegram tuviera acceso al firewall.
Sino más bien conseguir que una acción iniciada desde Telegram pudiera llegar al firewall sin darle a Telegram, ni al LLM, acceso directo a él.

&ensp;

![Fig 4](4.png)
`Primera alerta de ataque real en curso, momento en el cual aproveche de probar el flujo de bloqueo presionando el botón "Bloquear IP"`

&ensp;

![Fig 5](5.png)
`Comprobación del bloqueo de la IP atacante en UFW en la VPS`


&ensp;

---

&ensp;

## 🗺️ Arquitectura:

![Fig 8](esquema.png)

La pieza que quiero destacar de este diagrama es que **el bot de Telegram nunca toca el firewall directamente.** El camino real es: Telegram → n8n → SSH con clave dedicada → un usuario Linux sin shell útil → un único script → `sudo` limitado a ese único binario. Cada salto es un punto donde, si algo se compromete río arriba, el radio de daño sigue estando acotado.

&ensp;

---

&ensp;

## 🧠 Humano en el Loop como principio de Arquitectura 

En el diseño teórico es tentador crear un agente autónomo que detecte, analice y bloquee amenazas sin fricción humana. Sin embargo, no haberlo construido así fue una decisión de diseño deliberada, basada en tres principios de ciberseguridad:

1. **Costo asimétrico del error:** Las acciones (como bloquear una IP) son fáciles de revertir, pero un agente autónomo ejecutando sobre falsos positivos solo multiplica las interrupciones autoinfligidas (ej. bloquear tu propia IP o la salida NAT de una oficina).

2. **Mitigación de Log Poisoning (Prompt Injection):** Dado que los logs alimentan la detección, un atacante que logre inyectar instrucciones en los logs podría manipular a un agente ejecutor. Mantener al LLM estrictamente como asesor y redactador, jamás como ejecutor, anula este vector por diseño.

3. **Trazabilidad y Responsabilidad:** El log de auditoría exige una autoría clara. Un clic manual genera un punto de responsabilidad que un flujo 100% autónomo destruye.

El nivel de autonomía debe ser proporcional al radio de daño de la acción. Redactar mal un reporte tiene un costo bajo; ejecutar un sudo equivocado en producción, no. Por eso, el LLM analiza, AbuseIPDB enriquece y n8n prepara, pero la autoridad final para ejecutar es siempre humana.



![Fig 1](1.jpeg)




&ensp;

---

&ensp;

## 🎮 El botón que ejecuta código real


En Telegram, los botones inline a diferencia de los teclados habituales, no se envían como mensajes de texto en el chat, sino que van "pegados" directamente debajo de un mensaje específico. Al presionarlos, el cliente de Telegram no escribe nada en la conversación; en su lugar, la API genera internamente un evento llamado callback_query.

Este callback_query es esencialmente un paquete de datos que viaja hacia el bot conteniendo un identificador único y una carga útil (payload o callback_data), que en nuestro caso incluye la IP objetivo.

Estos botones no ejecutan nada por sí mismos: son solo una señal que un sistema externo debe escuchar e interpretar. En este flujo, el proceso funciona así:

1. Recepción del evento: Un flujo de n8n recibe el callback_query enviado por la API de Telegram.

2. Extracción de parámetros: n8n parsea el objeto JSON y extrae la IP que venía embebida en el callback_data del botón.

3. Ejecución remota limitada: Abre una conexión SSH hacia la VPS utilizando un usuario dedicado (netblock), completamente aislado del usuario con el que administro el resto de la infraestructura.

4. Hardening y Mínimo Privilegio: Ese usuario tiene una única entrada permitida en el archivo sudoers, limitada a un binario exacto (/usr/local/bin/block-ip.sh). No hay comodines de shell (*), ni recorridos de directorio (..), lo que evita cualquier posibilidad de inyección de argumentos o escalada de privilegios desde el lado de n8n.

![Fig 2](2.png)


&ensp;

---

&ensp;

&ensp;

## El script no confía en su propio input

`block-ip.sh` recibe la IP como argumento, pero no asume que llegó limpia solo porque viene de un flujo "de confianza":

- Valida que cada octeto esté en rango `0–255`, un regex que solo verifica la *forma* (`\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}`) deja pasar cosas como `999.999.999.999`.
- Antes de insertar la regla, revisa si UFW ya tiene una entrada idéntica para esa IP, para evitar reglas duplicadas que solo ensucian la tabla y complican la auditoría.
- Solo entonces se ejecuta el `ufw insert`.

Ninguna de estas dos validaciones es atípica, pero es exactamente el tipo de detalle que se salta cuando el objetivo inmediato es "que funcione", y que después se paga caro cuando alguien tiene que auditar por qué el firewall tiene 40 reglas para la misma IP.


![Fig 3](3.png)


&ensp;

---

&ensp;

## 🔒 Auditoría que resiste incluso si el sistema es comprometido

Un botón que bloquea direcciones IP sin dejar un registro claro es una solución a medias. Por eso, cada vez que el script block-ip.sh actua, deja constancia en **/var/log/soc-autoblock/actions.log** (en formato JSON Lines) aplicando tres medidas clave:

1. **Evitar que las notas se mezclen (Escritura atómica con flock):** Si dos alertas ocurren exactamente al mismo tiempo, el sistema se asegura de que escriban una por una. Así se evita que el registro final quede corrupto o ilegible.

2. **Nadie puede borrar el pasado (Atributo chattr +a):** El archivo se configura para que solo se le pueda añadir información al final, nunca modificar ni borrar lo anterior. Ni siquiera el propio script tiene permiso para borrar sus huellas. Si un atacante logra tomar el control con el mismo nivel de acceso que el script, aun así no podrá borrar el historial de sus acciones.

3. **Mantener la protección con el tiempo (Integración con logrotate):** Cuando los archivos de registro se renuevan periódicamente para no llenar el disco, la protección de "solo añadir" se vuelve a aplicar automáticamente al nuevo archivo. Sin este detalle, la seguridad se perdería en la primera rotación de registros.

Es una implementación sencilla (apenas unas líneas de código) pero garantiza un registro de auditoría confiable, incluso si parte del sistema ha sido atacado.

&ensp;

---

&ensp;

## 🐞 El error que reveló un problema de diseño, no de código

El problema: Al presionar "Bloquear IP", el firewall sí aplicaba el bloqueo, pero el mensaje en Telegram se quedaba congelado sin confirmar nada. El sistema funcionaba en el fondo, pero la pantalla mentía.

**¿Por qué pasó?**

n8n (el orquestador de la automatización) tardaba unos segundos de más en realizar las tareas de seguridad por SSH. Para cuando intentaba avisarle a Telegram "ya terminé", la ventana de tiempo que Telegram da para responder a un clic de botón ya había vencido. Al caducar esa respuesta, Telegram daba un error y la automatización se detenia a mitad de camino, sin alcanzar a cambiar el texto del mensaje para avisar al analista.

**La solución y la lección:**

Se modificó el flujo en n8n para que, incluso si la confirmación rápida a Telegram falla por tiempo, el proceso continúe y actualice el mensaje en pantalla de todos modos.

**La lección principal:** en respuesta a incidentes, la interfaz es tan crítica como la acción. Si un analista no ve la confirmación, dudará del automatismo y volverá a hacerlo a mano por SSH, arruinando el propósito de la herramienta.

&ensp;

---

&ensp;

## 🧪 Nuevas reglas en Wazuh: el SIEM también vigila hacia adentro

Ahora hay procesos con capacidad de ejecutar `sudo` en la VPS, y contenedores Docker corriendo servicios propios (Supabase, el servidor MCP, n8n, etc.). Eso justificó tres reglas nuevas en `local_rules.xml`, todas validadas con `wazuh-logtest` antes de tocar producción:

| Regla | Nivel | Propósito |
|---|---|---|
| `100050` | 0 | Silencia el ruido de *healthcheck* de los contenederos de Supabase, filtrando por `docker.Actor.Attributes.com.docker.compose.project` en vez de por nombre de contenedor |
| `100060` | 12 (MITRE T1609) | Alerta por sesiones de shell interactiva dentro de contenedores |
| `100061` | 12 (MITRE T1609) | Detecta patrones de shell reversa, acceso a credenciales y payloads basados en intérpretes, vía PCRE2 |

&ensp;

**Dos decisiones de diseño aquí valen la pena explicar:**

1. **Filtrar por la "identidad" del proyecto, no por su nombre.**

Los nombres de los contenedores engañan. Según cómo se levante el entorno, Docker puede bautizar a un contenedor con nombres poco predecibles (como realtime-dev.supabase-realtime). Si creamos un filtro de seguridad que dependa de buscar un nombre o prefijo exacto, a la mínima variación la regla se va a romper.

En lugar de eso, la regla busca un atributo interno y estable (docker.Actor.Attributes.com.docker.compose.project). Básicamente, no le preguntamos al contenedor "¿cómo te llamas?", sino "¿a qué proyecto perteneces?". Ese pequeño cambio conceptual hace que nuestros filtros sean robustos y sobrevivan a los nombres dinámicos.

2. **Probar qué pasa cuando dos reglas chocan.**

En un sistema de monitoreo, puedes tener una regla que dice "¡Alerta, actividad sospechosa!" y otra que dice "Tranquilo, esto es solo un chequeo de rutina (ignorar)".

Es muy fácil probar que ambas reglas funcionan bien por separado y darlas por buenas. Pero el verdadero problema de diseño ocurre cuando un mismo evento hace saltar las dos reglas al mismo tiempo. ¿Quién gana?

La validación más crítica aquí no fue probar cada regla de forma aislada, sino forzar un escenario donde ambas compitan por el mismo evento. Había que confirmar explícitamente que el motor de reglas respeta la jerarquía y que la regla de "ignorar" silencia correctamente a la de "alerta", evitando que el sistema nos inunde de falsos positivos.


&ensp;

---

&ensp;

## Probar sin gastar cuota ni contaminar producción

Para simular el pipeline completo de principio a fin (IP maliciosa entrando por n8n, pasando por AbuseIPDB, llegando a Telegram) sin quemar la cuota gratuita de AbuseIPDB ni ensuciar el log de auditoría real, uso el feature de *Pin Data* de n8n combinado con IPs del rango reservado **RFC 5737** (`203.0.113.0/24`). Son IPs que por definición no resuelven a nada real, así que cualquier bloqueo de prueba es inofensivo y cualquier respuesta simulada de AbuseIPDB puede fijarse manualmente sin llamar a la API real.


![Fig 6](6.png)
`Flujo A = Detección → Enriquecimiento → Notificación` 
**Recibe alertas de Wazuh vía webhook, enriquece la IP de origen con AbuseIPDB, genera el análisis con la LLM y notifica a Telegram con botones de acción.**

![Fig 7](7.png)
`Flujo B = Callback → Acción → Auditoría`
**Escucha las pulsaciones de los botones de Telegram, ejecuta block-ip.sh en la VPS vía el usuario restringido netblock, y confirma la acción editando el mensaje original.**



&ensp;

---

&ensp;

## ⚠️ Riesgos que decidí aceptar

Un detalle que creo que distingue a un proyecto documentado en serio de uno que solo presume que "funciona": nombrar explícitamente lo que *no* está resuelto.

- **Wazuh tiene acceso al socket de Docker.** Es un riesgo real (ese acceso podría usarse para pivotear entre contenedores) aceptado en este caso porque toda la red es interna y no hay puertos de Wazuh expuestos a Internet. Si eso cambiara, la decisión también tendría que cambiar.
- **Contenedores efímeros del servidor MCP** (nombres autogenerados tipo `gallant_beaver`) quedan visibles en los logs que Wazuh ingiere. Todavía no manejan datos sensibles, pero ya está anotado como punto a revisar, un log envenenado deliberadamente podría, en teoría, intentar manipular a un LLM que lea esos logs como parte de un flujo de análisis.

Ninguno de los dos bloquea el proyecto. Los dos están en la lista de seguimiento.

&ensp;

---
&ensp;

## 💡 Próximos pasos


1. **Migrar de *polling* a webhook nativo** (`Telegram Trigger`), lo que además elimina de raíz la clase de bug descrita arriba con `callback_query_id`.
2. **Correlacionar el log de auditoría con el contexto de AbuseIPDB** en el momento del bloqueo, no solo en el momento de la alerta.
3. **Interfaz de consulta del log de auditoría** vía Telegram o CLI, para no tener que hacer `cat` manual sobre un archivo append-only.

&ensp;

---

&ensp;

*Este proyecto sigue vivo, el próximo post probablemente cubra la migración de nodos o agregar un flujo de desbloqueo en caso de bloqueos accidentales, lo que se resuelva primero.*
