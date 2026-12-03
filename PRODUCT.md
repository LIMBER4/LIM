# PRODUCT.md — Preset Bridge

- **Producto:** Preset Bridge — compilador móvil Android 100 % offline que convierte recetas JSON de Gemini en presets `.xmp` nativos para Adobe Lightroom Mobile (con Máscaras IA `SUJETO_AI` / `FONDO_AI` y deslizador de intensidad `SupportsAmount="True"`) y LUTs 3D `.cube` (`33x33x33`) para CapCut y DaVinci Resolve.
- **Modo de superficie:** **Operate** (herramienta profesional de precisión para flujo de 10 segundos con una sola mano en móvil `390x844`).
- **Audiencia y contexto de uso:** Fotógrafos y coloristas móviles editando en Lightroom Mobile y CapCut desde el teléfono, frecuentemente sin conexión o en exteriores/estudios donde cualquier tinte en la interfaz distorsiona la percepción cromática.
- **Principio rector:** Simplicidad radical — cero sliders manuales de edición fotográfica; el usuario pega el JSON de Gemini, audita riesgos con el Semáforo Pre-Vuelo, ajusta intensidad global (`0–150 %`) y exporta `.xmp`/`.cube` o guarda en Bóveda.
- **Sistema visual fijado:**
  - Paleta acromática neutra estricta (`R === G === B`): `#121212`, `#1A1A1A`, `#242424`, `#2E2E2E`, texto `#F0F0F0` / `#A3A3A3`, cero `slate`/azulados.
  - Estados funcionales semánticos solo donde significan estado (Semáforo Seguro / Revisar / Riesgo).
  - Tipografía del sistema sin CDNs (0 peticiones externas), `font-variant-numeric: tabular-nums` en todas las cifras, EV y porcentajes.
  - Tres destinos en barra inferior fija (`>= 44x44 px`): **Convertir**, **Prompt**, **Bóveda**.
