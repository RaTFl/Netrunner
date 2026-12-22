---
title: "Netrunner Industrial Lab #01 — Simulación de un proceso industrial con PLC, HMI y Modbus TCP"
description: "Diseño de un proceso de almacenamiento de agua simulado, con lógica PLC en Python, supervisión HMI, telemetría Modbus TCP e historian SQLite."
date: 2026-12-22
draft: false

area: "OT/ICS"
content_type: "laboratorio"
status: "completado"
featured: true
cover: "images/hmi.png"

categories: ["OT/ICS"]
tags: ["OT", "ICS", "PLC", "HMI", "Modbus TCP", "Python", "Docker"]
---



Después de realizar algunos laboratorios de seguridad industrial, me interesó comprender estos sistemas desde una perspectiva diferente: no limitarme a observar las comunicaciones de un PLC, sino construir mi propio proceso industrial, modelar su comportamiento y entender cómo se relacionan sus variables físicas con la red.

Así nació **Netrunner Industrial Lab**, un entorno de entrenamiento OT/ICS que estoy desarrollando progresivamente con un enfoque orientado a la defensa, la visibilidad de red y la continuidad operacional. El proyecto se ejecuta sobre una laptop Debian con 8 GB de RAM, utilizando herramientas de código abierto y componentes ligeros.

En esta primera entrega presento la base del laboratorio: un proceso de almacenamiento de agua, un PLC implementado en software, una interfaz de supervisión HMI y un historian de variables de proceso. La segmentación IT/OT y la detección de amenazas industriales serán objeto de otras entregas.


![Sinóptico del proceso de almacenamiento de agua de Netrunner Industrial Lab](images/hmi-proceso.png)

*Figura 1. Interfaz HMI del proceso industrial simulado.*

## 1. Objetivo y arquitectura del laboratorio

El objetivo inicial fue reproducir las funciones básicas de un sistema de control industrial en un entorno local, sin depender de equipos PLC físicos ni de plataformas comerciales. Para ello separé tres responsabilidades: la simulación del proceso, las decisiones de control y la supervisión de las variables.

![Arquitectura funcional del PLC, HMI e historian](images/arquitectura-plc-hmi.png)

*Figura 2. Arquitectura funcional de la primera etapa del laboratorio. Es un esquema de componentes y comunicaciones, no una topología de red segmentada ni un plano de instalación industrial.*

| Componente | Tecnología | Función |
|---|---|---|
| Proceso simulado | Python | Representar el tanque, los caudales, sensores y actuadores. |
| PLC software | Python y PyModbus | Ejecutar la lógica de control y exponer variables mediante Modbus TCP. |
| HMI | FastAPI, Uvicorn, HTML, CSS y JavaScript | Consultar y representar el estado operacional. |
| Historian | SQLite | Registrar muestras de variables de proceso y su calidad. |
| Análisis de red | Wireshark / TShark | Inspeccionar las comunicaciones Modbus TCP. |
| Entorno de ejecución | Docker Compose | Separar servicios y facilitar la reproducción del laboratorio. |
| Validación | unittest | Verificar componentes y comportamiento integrado. |

El PLC contiene la lógica de control. La HMI actúa como cliente de telemetría y no necesita tomar las decisiones de llenado o vaciado. Esta separación es importante: una falla de supervisión no debería convertirse automáticamente en una falla de control. Su comportamiento efectivo frente a una pérdida de comunicación debe comprobarse mediante pruebas.

## 2. Modelado del proceso industrial

El proceso representa un depósito intermedio de agua, con una capacidad simulada de **10.000 litros**. Una bomba permite su llenado y una válvula de salida permite distribuir el agua hacia otra etapa de la planta.

Utilicé identificadores de instrumentación para que el sinóptico represente funciones concretas:

| Identificador | Elemento | Función |
|---|---|---|
| TK-101 | Tanque | Almacenamiento de agua. |
| P-101 | Bomba | Alimentación del tanque. |
| XV-101 | Válvula | Apertura y cierre de la salida. |
| LT-101 | Transmisor de nivel | Medición del nivel en porcentaje. |
| LSL-101 | Señal de nivel bajo (L) | Identificar la condición de bajo nivel. |
| LSH-101 | Señal de nivel alto (H) | Identificar la condición de alto nivel. |
| LSHH-101 | Señal de nivel alto-alto (HH) | Identificar una condición anormal de nivel elevado. |

El modelo físico se basa en un balance de volumen: el agua acumulada aumenta con el caudal de entrada y disminuye con el caudal de salida. En cada intervalo de simulación, el volumen queda limitado entre cero y la capacidad máxima del tanque.

El nivel porcentual se obtiene dividiendo el volumen por la capacidad total y multiplicando por cien. Así, un volumen de 8.000 litros corresponde a un nivel de 80 %.

Separar el modelo del tanque de la lógica del PLC permite verificar el comportamiento de cada componente. Por ejemplo, puedo probar el llenado, el vaciado, el equilibrio de caudales y los límites físicos sin depender de la interfaz web ni de una conexión Modbus.

## 3. Lógica de control del PLC

En lugar de utilizar la HMI para gobernar el proceso, implementé en el PLC una máquina de estados que decide cuándo alimentar y cuándo distribuir el agua.

| Estado | Comportamiento |
|---|---|
| FILLING | Bomba en marcha y válvula de salida cerrada. |
| DISTRIBUTING | Bomba detenida y válvula de salida abierta. |
| HIGH_HIGH | Condición prioritaria de control ante nivel alto-alto. |

Durante la operación normal, el tanque se llena hasta alcanzar el umbral alto. El PLC cambia entonces al estado de distribución. Cuando el nivel desciende hasta el umbral bajo, comienza un nuevo ciclo de llenado.

Esta estrategia incorpora **histéresis**: se utilizan dos umbrales diferentes para decidir el cambio de estado. De esa forma se evita una conmutación continua de los actuadores alrededor de un único punto de control.


<video autoplay loop muted playsinline controls
       style="width: 100%; border-radius: 8px;">
  <source src="images/ciclo-proceso.mp4" type="video/mp4">
</video>

*Figura 3. Evolución temporal del nivel del tanque y referencias de operación.*

El umbral alto de la configuración ensayada es de 80 %. La condición alto-alto tiene prioridad sobre la secuencia normal; su tratamiento y recuperación forman parte de las pruebas de lógica del PLC.

Es importante distinguir entre una indicación de alarma y una acción automática de protección. El comportamiento programado en el simulador permite estudiar estas relaciones, pero no constituye un sistema instrumentado de seguridad independiente ni certificado.

## 4. Comunicación mediante Modbus TCP

Para comunicar la HMI con el PLC utilicé Modbus TCP mediante PyModbus. El PLC cumple el rol de servidor y la HMI el de cliente: periódicamente, la HMI solicita un bloque de registros que representa el estado del proceso.

El puerto convencional de Modbus TCP es el 502. En este laboratorio utilicé **1502/TCP**, un puerto alternativo elegido para el entorno de pruebas. Esto no representa por sí mismo una medida de seguridad.

La lectura normal utiliza el código de función 03 (*Read Holding Registers*). La petición solicita nueve registros consecutivos de 16 bits, desde la dirección de protocolo 0, con identificador de unidad 1.

```python
response = await client.read_holding_registers(
    address=0,
    count=9,
    device_id=1
)
```

El mapa de registros funciona como un contrato entre el PLC y la HMI:

| Dirección PDU | Variable | Representación |
|---:|---|---|
| 0 | Nivel | Centésimas de porcentaje; se divide por 100. |
| 1 | Alto nivel | 0 / 1 |
| 2 | Alto-alto nivel | 0 / 1 |
| 3 | Bajo nivel | 0 / 1 |
| 4 | Bomba | 0 = detenida, 1 = en marcha. |
| 5 | Válvula | 0 = cerrada, 1 = abierta. |
| 6 | Modo PLC | 0 = FILLING, 1 = DISTRIBUTING, 2 = HIGH_HIGH. |
| 7 | Volumen | Litros. |
| 8 | Versión del mapa | 1 en la versión documentada. |

La escala del primer registro permite representar, por ejemplo, el 59,00 % mediante el valor entero 5900. La versión del mapa permite que el cliente detecte una codificación incompatible con la que espera.

No debe confundirse una dirección PDU basada en cero con la numeración de registros utilizada en la documentación de un fabricante. Tampoco debe interpretarse el identificador de unidad como un mecanismo de autenticación.

### Lectura directa de los registros Modbus

Para comprobar la correspondencia entre las variables del proceso y su representación digital, realicé una lectura periódica de los nueve holding registers mediante un cliente Modbus TCP de diagnóstico.

La observación de los registros permite identificar las variaciones del nivel y volumen del tanque, así como las transiciones de la bomba, la válvula y el estado lógico del PLC.

Esta comprobación complementa la información presentada por la HMI y permite validar la coherencia entre la telemetría industrial y el mapa de registros definido.

![Lectura en terminal de los holding registers en terminal](images/Lectura-protocolo-terminal.png)

### Análisis del tráfico con Wireshark

La captura de red permitió observar el patrón de comunicación normal: una solicitud de lectura seguida de su respuesta correspondiente, aproximadamente una vez por segundo.


![Solicitudes y respuestas Modbus TCP correspondientes a la lectura periódica de registros](images/wireshark-modbus-fc03.png)

*Figura 4. Patrón de lectura Modbus TCP de la HMI hacia el PLC.*

Al inspeccionar la captura, el identificador de transacción del encabezado MBAP permite relacionar una solicitud con su respuesta. El código de función permite determinar qué operación se está realizando.

Este comportamiento ofrece una primera línea base para futuras etapas de seguridad: un cliente HMI conocido, un servidor PLC, un bloque de nueve registros y lecturas periódicas FC03. Una desviación de este patrón requiere análisis; no constituye por sí sola evidencia de un ataque.

## 5. Desarrollo de la HMI y el historian

La HMI presenta las variables que necesita un operador para comprender el estado del proceso: nivel, volumen, modo del PLC, estados de actuadores y alarmas. También incluye un gráfico de tendencias.

La adquisición de telemetría se realiza de manera asíncrona. El cliente valida la cantidad de registros y la versión del mapa antes de decodificar los datos. La aplicación conserva la última lectura y su timestamp, además de calcular su antigüedad.

La interfaz HTTP permite consultar el estado y el historial:

| Endpoint | Función |
|---|---|
| GET /api/state | Estado de comunicación y últimas variables decodificadas. |
| GET /api/history?seconds=30 | Muestras históricas del intervalo solicitado. |

Durante las pruebas, una respuesta de estado mostró un nivel de 59 %, un volumen de 5.900 litros, la bomba activa, la válvula cerrada y el modo FILLING. Estos datos son coherentes con la lógica del proceso y con la escala definida para los registros.

Uno de los aspectos que consideré fue no confundir una lectura antigua con una lectura en vivo. En la configuración implementada, la telemetría se considera online si la conexión sigue activa y la antigüedad de la última muestra no supera los tres segundos. Cuando se pierde la comunicación, el último valor conocido puede conservarse, pero debe interpretarse junto con su estado de disponibilidad y antigüedad.

El historian utiliza SQLite para conservar muestras con su timestamp, nivel, volumen, estados de actuadores, señales de alarma, modo y calidad. Las escrituras se ejecutan fuera del bucle asíncrono de adquisición mediante asyncio.to_thread, evitando que la escritura síncrona a disco bloquee directamente ese bucle.

En un sistema industrial, el valor de una muestra no es el único dato relevante; también importan su calidad y su instante de adquisición. El historian permite reconstruir tendencias y, en etapas posteriores del proyecto, será útil para contrastar eventos de seguridad con el comportamiento del proceso.

## 6. Validación funcional

Para validar el diseño utilicé pruebas unitarias y pruebas de integración de los componentes simulados. No me limité a verificar que el líquido del tanque cambiara de nivel en el navegador: también comprobé el comportamiento de los componentes que generan y presentan esos datos.

| Componente | Casos verificados en esta etapa |
|---|---|
| Tanque | Llenado, vaciado, equilibrio, límites de capacidad y avance temporal. |
| Actuadores | Estado inicial, arranque y parada de bomba, apertura y cierre de válvula y caudales configurados. |
| Sensores | Medición del nivel, umbrales y señales discretas. |
| PLC | Transiciones, histéresis, prioridad y recuperación de alto-alto, proceso integrado. |
| Historian | Persistencia de muestras, calidad de datos, orden cronológico y retención. |

En una ejecución registrada en la primera versión desplegada con Docker obtuve el siguiente resultado:

```text
Ran 33 tests in 0.086s

OK
```


<!-- ![Resultado de las pruebas automatizadas de la etapa inicial](images/pruebas-base.webp) -->

La HMI y sus endpoints se verificaron también durante la operación del proceso. La captura Modbus y las muestras históricas proporcionaron evidencia adicional de que la comunicación y la visualización eran coherentes con el estado simulado.

Durante la implementación aparecieron problemas que ayudaron a distinguir las diferentes capas del sistema. En una ocasión, la API entregaba telemetría correctamente mientras la HMI permanecía esperando la primera lectura. El problema era un error de sintaxis JavaScript, no una caída del PLC ni un error de comunicación Modbus. El diagnóstico requirió revisar tanto la respuesta HTTP como la consola del navegador.

## 7. Consideraciones de ciberseguridad OT

Aunque esta entrega se centra en la construcción del proceso, desde el comienzo identifiqué varios aspectos que resultan relevantes para su protección.

- **Separación de control y supervisión:** la lógica PLC y la visualización HMI desempeñan funciones diferentes. La pérdida de visibilidad puede ser crítica incluso cuando el proceso continúa operando.
- **Línea base de comunicaciones:** identificar los activos, roles y operaciones habituales permite reconocer comportamientos fuera de lo esperado.
- **Limitaciones del protocolo:** Modbus TCP clásico no incorpora autenticación ni cifrado por defecto. Cambiar de puerto o utilizar un identificador de unidad no resuelve estas limitaciones.
- **Contexto operacional:** una observación de red no demuestra necesariamente que se haya modificado el estado del proceso. Para investigar un posible impacto es necesario contrastar la evidencia de red con las variables, alarmas y registros de operación.
- **Disponibilidad:** las medidas de seguridad deben considerar el efecto sobre las comunicaciones y la continuidad operacional, especialmente en sistemas industriales.

El laboratorio es una simulación educativa. No reproduce todas las propiedades de un PLC físico, sus tiempos deterministas, el comportamiento eléctrico de la instrumentación ni los mecanismos de seguridad funcional de una planta real. Las pruebas del software validan el comportamiento ensayado, no una certificación industrial.

## Conclusiones

Construir el proceso desde cero me permitió entender que una comunicación industrial no puede analizarse únicamente como tráfico de red. Detrás de cada variable existe una representación del proceso; detrás de una decisión de control existen condiciones de operación y prioridades.

La combinación de un PLC software, una HMI, un historian y capturas de red proporciona una base sobre la cual experimentar y aprender de forma controlada. Además, demuestra que es posible comenzar a desarrollar un entorno de entrenamiento OT/ICS utilizando recursos limitados, sin perder de vista las restricciones que tendría una implementación real.

En la siguiente entrega abordaré la separación de las redes IT y OT, el diseño de políticas de firewall y la validación de los flujos de comunicación permitidos y denegados dentro de Netrunner Industrial Lab.

## Referencias técnicas

- [Modbus Organization — MODBUS Application Protocol Specification V1.1b3](https://www.modbus.org/file/secure/modbusprotocolspecification.pdf).
- [NIST SP 800-82 Rev. 3 — Guide to Operational Technology (OT) Security](https://csrc.nist.gov/pubs/sp/800/82/r3/final).

Las capturas, resultados y diagramas del artículo corresponden al laboratorio propio; las referencias apoyan los conceptos técnicos generales.
