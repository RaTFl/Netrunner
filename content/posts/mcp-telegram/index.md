
---
title: "Del JSON a Telegram: Pipeline de Alertas con IA sobre Wazuh y Agente MCP para Análisis Forense"
date: 2026-08-27
tags: ["Proyecto", "MCP", "IA", "Wazuh", "Telegram", "DeepSeek", "Docker", "pfSense"]
description: "Un pipeline automático enriquece con IA las alertas críticas de Wazuh y las envía a Telegram, mientras un agente MCP separado permite investigación forense bajo demanda desde Cherry Studio."
---


&ensp;

---

&ensp;

## El objetivo

Quería resolver dos problemas distintos del mismo lab: primero, que las alertas críticas de Wazuh llegaran traducidas y legibles a mi celular sin que tuviera que estar pegado al dashboard; segundo, tener una forma de pedirle a una IA un análisis forense profundo bajo demanda, sin que ese análisis dependiera de estar frente al SIEM.

**`El resultado son dos capas independientes:`**

1. Capa Pasiva (Alertas en Tiempo Real): Un script en Python integrado en Wazuh que aplica flood control, enriquece las alertas críticas con IA y las envía resumidas a Telegram.
2. Capa Activa (Análisis Forense Bajo Demanda): Un Agente MCP aislado en un contenedor Docker efímero y en modo solo lectura (:ro), al que un analista puede consultar desde un cliente local (Cherry Studio) para investigar logs crudos de Wazuh sin exponer la infraestructura.


💡 `¿Por qué esta arquitectura y qué es MCP?`

Al administrar un SIEM, enfrentas dos problemas comunes:



&nbsp;

---

&nbsp;

## 🗺️ Arquitectura: dos capas, no un solo agente

```bash
Capa 1 (automática):
Wazuh Manager → wazuh-integratord → custom-deepseek.py
   → filtro por ID de regla → caché de flood control (/tmp)
   → DeepSeek API → Telegram Bot

Capa 2 (bajo demanda):
Cherry Studio (local) → túnel SSH dedicado
   → contenedor Docker efímero (--rm -i)
   → Servidor MCP (src/main.py)
       ├─ check_wazuh_status  → API Wazuh (auth)
       └─ get_wazuh_alerts    → alerts.json montado :ro
   → LLM analiza el JSON real en el chat
```
&ensp;

La distinción importa: el script de Telegram **no usa IA para decidir si algo es una amenaza**, decide por una lista fija de IDs de reglas Wazuh. La IA solo entra para *redactar* el reporte. El agente MCP, en cambio, sí expone datos crudos a un LLM para que razonesobre ellos, pero **nunca se ejecuta solo**, cada consulta la dispara el analista a mano, con un prompt explícito.

![Fig 1](1)

`Estructura real del proyecto del agente MCP: Dockerfile, deploy.sh, requirements.txt y src/main.py.`


&nbsp;

---

&nbsp;

## 📡 Capa 1: notificaciones automáticas a Telegram

El script `custom-deepseek.py` vive en `/var/ossec/integrations/` de la VPS y Wazuh lo invoca automáticamente vía `wazuh-integratord` cada vez que se genera una alerta, pero solo actúa si el ID de regla está en la lista permitida:

```python
REGLAS_PERMITIDAS = ["5503", "5760", "31509", "100102"]
if rule_id not in REGLAS_PERMITIDAS:
    sys.exit(0)
```

**Control de inundación (flood control):** para el caso de escaneos de puertos (regla `100102` de pfSense), el script no dispara una alerta por cada paquete bloqueado, acumula timestamps en un caché en `/tmp` durante una ventana de tiempo, y solo emite **una** alerta consolidada al cruzar el umbral:

```python
TIME_WINDOW = 20      # segundos
THRESHOLD_ALERT = 5   # subir a 30+ en producción real
```
&ensp;

![Fig 2](tel1)

`Resultado real: 30 bloqueos individuales consolidados en un solo mensaje de Telegram.`


&ensp;

El reporte lo redacta DeepSeek a partir de un system prompt fijo que exige: qué ocurrió, IP de origen, y dos acciones de mitigación, en español, con emojis, máximo 4 párrafos. Cuando la alerta ya trae una técnica MITRE identificable (como un intento de fuerza bruta contra `/wp-login.php`), el modelo la incluye directamente en el reporte:

&ensp;

![Fig 3](tel2)

&ensp;

**`Hardening del script:`**
- Propiedad `root:wazuh` y permisos `750` — solo el grupo del SIEM puede ejecutarlo.
- El validador XML de `ossec.conf` **rechaza etiquetas personalizadas** dentro de `<integration>` — solo acepta `<name>`, `<hook_url>` y `<alert_format>`. Por eso todo el filtrado de reglas vive en el backend de Python, no en el XML.
- Las credenciales (API key de DeepSeek, token de Telegram, chat ID) viajan compactadas en un solo string dentro de `<hook_url>`, separadas por `;`, no hay forma de declarar campos separados en el esquema oficial.
- Como `ossec.log` puede imprimir argumentos de ejecución en texto plano durante depuración, es obligatorio **rotar las API keys y tokens** después de las pruebas.


&nbsp;

---

&nbsp;


## 🖥️ Capa 2: agente MCP para investigación bajo demanda

El agente expone dos herramientas al LLM a través del SDK oficial de MCP:

- **`check_wazuh_status`** —> autentica contra la API real de Wazuh (`/security/user/authenticate`) para confirmar que el manager responde.
- **`get_wazuh_alerts`** —> lee directamente `alerts.json`, **montado como volumen de solo lectura** dentro del contenedor, filtrando por nivel mínimo de severidad y un límite de resultados.

**Por qué solo lectura importa:** el archivo real de logs (`/var/ossec/logs/alerts/alerts.json`) se monta con el flag `:ro`. La IA puede leer la telemetría, pero es **físicamente incapaz de alterarla o borrarla** — no es una política, es una restricción a nivel de sistema de archivos.

**Por qué contenedores efímeros:** en vez de dejar el agente corriendo en segundo plano (lo cual, además, causaba un bucle de reinicio por EOF en el canal stdio), el cliente local dispara un contenedor nuevo por cada consulta:

```python
ssh -T -p <PUERTO_SSH> -i /home/usuario/.ssh/id_mcp usuario@<TU_IP_VPS> \
  docker run --rm -i --env-file /home/usuario/mcp-agent/.env \
  -v /var/ossec/logs/alerts/alerts.json:/app/alerts.json:ro \
  mcp-security-agent:latest python src/main.py
```



El resultado: **0 MB de RAM en reposo**, y entre 30-50 MB solo durante los segundos que dura cada consulta. El túnel usa una llave `ed25519` dedicada exclusivamente a este agente, y el usuario de la VPS está en el grupo `docker` para no depender de `sudo` interactivo (que un cliente automatizado no puede resolver).

**Detalle de integración con Cherry Studio** que vale la pena documentar porque no es obvio, hay que activar el ícono del martillo 🔨 **dentro de cada ventana de chat** para autorizar la ejecución de herramientas en esa conversación puntual.

&nbsp;

---

&nbsp;

## 🔎 Análisis forense bajo demanda: qué entrega el LLM

Cuando le pido al agente algo como:

> *"Ejecuta la herramienta get_wazuh_alerts con un límite de 15. Analiza el JSON crudo devuelto del servidor real."*

El modelo recibe los eventos reales (no simulados) y devuelve un desglose forense completo: IOC, geolocalización de la IP atacante, táctica y sub-técnica MITRE ATT&CK, y el log original esperado, todo estructurado en tabla:

![Fig 4](cherry1)


Un detalle de diseño de prompt que marcó la diferencia: usar **lenguaje imperativo explícito** ("Ejecuta de forma obligatoria...") en vez de pedirlo de forma conversacional, tiende a mejorar el nivel de detalle del análisis.


&nbsp;

---

&nbsp;

## 🐞 Troubleshooting que vale la pena mencionar.

- **Bucle de reinicio del contenedor:** al correrlo con `-d` en segundo plano, `stdin` recibía EOF inmediato, el transporte stdio lo interpretaba como cierre de sesión legítimo, y Docker lo reiniciaba en bucle. Se resolvió cambiando todo el paradigma a contenedores efímeros bajo demanda.
- **`ENOENT` / `Connection closed` en Cherry Studio:** Node.js (`spawn`) no interpreta bien comandos compuestos como un solo string. Hubo que desglosar cada argumento en una línea separada, sin espacios residuales, y usar rutas absolutas — el entorno de Cherry Studio no resuelve `~` ni `$HOME`.
- **Inestabilidad del SDK de MCP:** cambios de firma entre subversiones rompían `server.get_capabilities()`. Se resolvió delegando la inicialización al método dinámico `server.create_initialization_options()`.

&nbsp;

## 💡 Próximos pasos

- Subir `THRESHOLD_ALERT` del flood control a un valor realista de producción (30+), el actual (5) es solo para pruebas.
- Evaluar una LLM local para el análisis forense, evitando enviar telemetría a una API pública.
- Rotar periódicamente la API key de DeepSeek, el token de Telegram y la llave SSH dedicada del agente.
- Ampliar el set de reglas permitidas en el pipeline automático más allá de fuerza bruta y escaneos.
