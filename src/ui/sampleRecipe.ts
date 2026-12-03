export const SAMPLE_GEMINI_JSON = `{
  "name": "Editorial Skin Warm",
  "category": "Retrato",
  "description": "Contraste suave con pieles protegidas y separación sutil sujeto/fondo.",
  "tags": ["retrato", "editorial", "piel-natural"],
  "basic": {
    "exposure": 0.15,
    "temp_delta": 4,
    "tint_delta": -2,
    "contrast": 10,
    "highlights": -18,
    "shadows": 16,
    "whites": -6,
    "blacks": -8,
    "texture": 5,
    "clarity": -4,
    "dehaze": 4,
    "vibrance": 8,
    "saturation": -4
  },
  "tone_curve_rgb": [
    [0, 0],
    [64, 58],
    [128, 132],
    [192, 198],
    [255, 255]
  ],
  "hsl": {
    "red": { "hue": 0, "sat": 0, "lum": 0 },
    "orange": { "hue": 2, "sat": -6, "lum": 6 },
    "yellow": { "hue": -8, "sat": -10, "lum": 0 },
    "green": { "hue": 4, "sat": -14, "lum": -4 },
    "aqua": { "hue": 0, "sat": -6, "lum": 0 },
    "blue": { "hue": -4, "sat": -10, "lum": -4 },
    "purple": { "hue": 0, "sat": 0, "lum": 0 },
    "magenta": { "hue": 0, "sat": 0, "lum": 0 }
  },
  "color_grading": {
    "shadows": { "hue": 208, "sat": 8, "lum": -2 },
    "midtones": { "hue": 35, "sat": 4, "lum": 1 },
    "highlights": { "hue": 42, "sat": 6, "lum": 1 },
    "blending": 60,
    "balance": -5
  },
  "grain": {
    "amount": 10,
    "size": 25,
    "roughness": 50
  },
  "masks_hint": {
    "enabled": true,
    "subject_exposure": 0.20,
    "subject_texture": -5,
    "subject_clarity": 5,
    "background_exposure": -0.30,
    "background_texture": -5,
    "background_clarity": -10
  },
  "manual_extras": [
    "Viñeta posterior al recorte: -14 (Punto medio 45, Desvanecer 70)",
    "Desenfoque de lente (Lens Blur): Cantidad 28, Bokeh circular",
    "Filtro radial suave sobre ojos: Exposición +0.15 EV, Claridad +8"
  ]
}`;
