---

title: "Infraestructura Segura Multi-Sitio: Integración de Domain Controller y pfSense con Wazuh SIEM en VPS"
date: 2026-08-22
draft: false
tags: ["Redes", "Arquitectura", "pfSense", "ActiveDirectory", "Wireguard"]
description: "Diseño e implementación de un lab con Domain Controller, cliente Windows 10, firewall pfSense y un SIEM Wazuh alojado en un VPS externo, interconectados por un túnel VPN site-to-site con WireGuard."
area: "IT"
content_type: "proyecto"
status: "completado"
featured: true
---


&ensp;

## El objetivo

Quería llevar mi lab de red al siguiente nivel: no solo levantar un dominio Windows y un firewall, sino conectar ese entorno con un SIEM real fuera del perímetro, de forma cifrada, y validar que la detección de amenazas funcionara de punta a punta.


El resultado es un entorno virtualizado (DC, cliente Windows 10 y pfSense corriendo en el mismo equipo de laboratorio) que se conecta a un VPS contratado en Contabo mediante un túnel VPN site-to-site con WireGuard, donde vive el stack completo de Wazuh.

&ensp;

![Fig 1](1)

&ensp;

![Fig 2](2)


&ensp;
&ensp;

---
&ensp;

## 🗺️ Arquitecturaa

&ensp;

![Fig 3](arquitectura.png)

&ensp;

- **Red local:** 192.168.10.0/24 — DC01 (Windows Server) y un cliente Windows 10, ambos detrás de pfSense.
- **Túnel VPN:** WireGuard site-to-site entre pfSense (10.0.0.2) y el VPS (10.0.0.1), sobre la red de tránsito 10.0.0.0/24.
- **VPS (Ubuntu Server):** aloja el stack Wazuh completo en modalidad all-in-one (Manager, Indexer, Dashboard).
- Todo el tráfico saliente de la red local hacia el exterior se fuerza a pasar por el túnel, no hay salida directa a Internet sin cifrar.

&ensp;

```text
📌 Stack utilizado:
   - Directorio: Active Directory Domain Services (Windows Server)
   - Firewall: pfSense Community Edition
   - VPN: WireGuard (site-to-site)
   - SIEM: Wazuh (Manager + Indexer + Dashboard, all-in-one)
   - Cloud: VPS Ubuntu Server (Contabo)
```
&ensp;

---

&ensp;

## 🏢 Active Directory: identidad centralizada#

Se desplegó un controlador de dominio con AD DS, integrando DHCP y DNS en el mismo servidor. La razón: como todos los clientes son Windows y deben quedar unidos al dominio, centralizar ambos servicios asegura que los equipos registren sus entradas DNS dinámicamente y reciban IP de forma coherente con la autenticación, desde el arranque de cada estación.

Sobre esa base se desplegó una GPO de hardening (GPO_Hardening_Seguridad) para restringir el acceso al panel de control y mitigar intentos de fuerza bruta local, política de bloqueo de cuenta tras 5 intentos fallidos, con 30 minutos de duración.

&ensp;

![Fig 4](gpo)

&ensp;
---
&ensp;

## 🧱 pfSense: perímetro con deny-all

El firewall se configuró bajo una política de denegación por defecto. Dos decisiones puntuales valen la pena destacar:

DHCP interno deshabilitado en pfSense: para evitar cualquier conflicto con el servidor DHCP de producción (el propio Windows Server), dejándolo como única fuente autorizada de asignación de IP.
Salida forzada por el túnel: la regla de LAN redirige todo el tráfico saliente hacia la interfaz WireGuard en lugar de permitir salida directa a Internet. Aunque la regla diga "cualquier destino", en la práctica todo sale cifrado.

&ensp;

![Fig 5](pfsensedhcp)

&ensp;
&ensp;

- **Validación:** un escaneo de puertos con **nmap -sS -sV -p- -Pn** contra la interfaz WAN desde una máquina externa fue bloqueado en su totalidad, el log del firewall muestra la regla Default deny rule IPv4 descartando cada intento en tiempo real.

&ensp;

![Fig 6](nmapscan)


&ensp;
&ensp;

---
&ensp;

## 🔐 WireGuard: por qué site-to-site y no exponer nada directo

La decisión de diseño central del proyecto: en vez de exponer los puertos de administración y recepción de telemetría del SIEM directamente a Internet, se estableció un túnel cifrado permanente entre pfSense y el VPS. Esto reduce la superficie de ataque de forma directa, todo el tráfico de control y los eventos de seguridad viajan por el túnel, nunca por la red pública.

&ensp;

```text
📌 Direccionamiento del túnel:
   - pfSense (Spoke): 10.0.0.2
   - VPS (Hub):       10.0.0.1
   - Red de tránsito:  10.0.0.0/24
```
&ensp;

![Fig 7](wgconf.png)

&ensp;

&ensp;

En el lado del VPS, se habilitó IP forwarding en el kernel (**net.ipv4.ip_forward = 1**) y reglas NAT vía iptables (**PostUp/PostDown**) para permitir el reenvío de paquetes entre la interfaz del túnel y la interfaz pública.


![Fig 8](enrut)

&ensp;

&ensp;


---


&ensp;

## 🛡️ Wazuh: detección y respuesta activa

Sobre el VPS se desplegó el stack completo de Wazuh (instalador oficial, modalidad all-in-one). Dos configuraciones post-instalación fueron clave:

&ensp;

![Fig 9](wazuh1)

&ensp;

- **Whitelist de IPs de administración** en `ossec.conf`, para evitar autobloqueos accidentales durante las pruebas de seguridad.
- **Active Response con `firewall-drop`**: ante alertas de nivel 5 o superior (fuerza bruta, autenticaciones fallidas repetidas), el Manager inyecta la IP ofensora en iptables durante 24 horas de forma automática.

**Prueba de detección**: se simularon intentos de login con credenciales incorrectas en el cliente Windows 10. Wazuh los identificó, correlacionó y clasificó correctamente como **T1110 – Brute Force** del framework MITRE ATT&CK, con severidad nivel 5 y contador de repeticiones (`firedtimes: 8`). Una segunda prueba —intento fallido de elevación de privilegios vía UAC con una cuenta­ inexistente— también fue detectada y diferenciada correctamente del primer escenario.

&ensp;

![Fig 10](wazuh2)

&nbsp;

---

&nbsp;

## 🔧 Hardening adicional

En el VPS:
- Puerto SSH no estándar, login como root deshabilitado, autenticación por contraseña desactivada, acceso exclusivo vía llaves **Ed25519**.
- Firewall local (UFW) con denegación por defecto: solo el puerto UDP de WireGuard queda abierto públicamente; los servicios de Wazuh (1514/1515/443) y Syslog (514) quedan restringidos exclusivamente a la subred de la VPN.

&ensp;

![Fig 11](ufw)

&nbsp;
---
&nbsp;

## ✅ Resultados de validación

| Componente | Resultado |
|---|---|
| Red / pfSense | Comunicación estable, enrutamiento correcto, escaneo de puertos bloqueado al 100% |
| Active Directory | Equipos unidos al dominio, autenticación centralizada operativa |
| WireGuard | Handshake exitoso, túnel activo, comunicación estable entre redes remotas |
| Wazuh | Agentes conectados, eventos recibidos, alertas correctamente clasificadas bajo MITRE ATT&CK |

&nbsp;

## 💡 Próximos pasos

- Extender el agente Wazuh a la totalidad de los equipos del entorno (por ahora limitado a los dos hosts principales por recursos del lab).
- Implementar MFA para el acceso administrativo a AD, pfSense y el dashboard de Wazuh.
- Rotar periódicamente las llaves del túnel WireGuard y las credenciales SSH del VPS.
- Evaluar un segundo nodo de VPS en alta disponibilidad, para eliminar el punto único de falla de la conectividad hacia la nube.
