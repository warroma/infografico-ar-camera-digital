// Artboard 2 ("Prancheta 1 cópia") exact Illustrator bounds (points, Y-down):
// left = -3329.7538, top = -400.6110, width = 1190.5511, height = 841.8898
export const ARTBOARD_BOUNDS = {
  left: -3329.753839,
  top: -400.611048,
  width: 1190.551147,
  height: 841.889832
};

export function ptToUV(xPt, yPt) {
  return [
    (xPt - ARTBOARD_BOUNDS.left) / ARTBOARD_BOUNDS.width,
    (yPt - ARTBOARD_BOUNDS.top) / ARTBOARD_BOUNDS.height
  ];
}

// Nodal origin of all 7 Objetivas vector fan cones in finalized Illustrator Artboard 2 (uuid 3036..3042)
export const LENS_FAN_ORIGIN_PT = [-3129.87, 299.80];
export const LENS_FAN_ORIGIN_UV = ptToUV(LENS_FAN_ORIGIN_PT[0], LENS_FAN_ORIGIN_PT[1]);

// Telephoto high-res center plate covers 1 / TELE_PLATE_SCALE of the wide plate width & height
export const TELE_PLATE_SCALE = 4.5;

// Continuous zoom range with extra telephoto slack ("folga no zoom" up to 420mm)
export const MIN_FOCAL_MM = 8;
export const MAX_FOCAL_MM = 420;

export function sliderToFocalMm(sliderVal) {
  const t = Math.max(0, Math.min(1, Number(sliderVal) / 1000));
  return Math.round(MIN_FOCAL_MM * Math.pow(MAX_FOCAL_MM / MIN_FOCAL_MM, t));
}

export function focalMmToSlider(mm) {
  const clamped = Math.max(MIN_FOCAL_MM, Math.min(MAX_FOCAL_MM, mm));
  const t = Math.log(clamped / MIN_FOCAL_MM) / Math.log(MAX_FOCAL_MM / MIN_FOCAL_MM);
  return Math.round(t * 1000);
}

// 7 Reference anchor lenses matching the finalized printed infographic cones & labels (uuid 3035)
export const LENSES = [
  {
    mm: 8,
    fovNum: 180.0,
    fovDeg: '180°',
    zoom: 1.0,
    fisheyeMix: 1.0,
    dofMultiplier: 0.18,
    distortion: 0.0,
    barrelStyle: 'fisheye',
    barrelLen: 0.30,
    barrelRadius: 0.45,
    fanRadiusPt: 84.64,
    fanHalfAngleDeg: 90.0,
    topLabelPt: [-3119.24, 201.63],
    botLabelPt: [-3117.65, 397.06],
    label: '8mm · Olho de Peixe Circular (180°)',
    shortDesc: 'Projeção esférica circular de 180° no sensor: curva linhas retas e abrange os 3 planos inteiros.'
  },
  {
    mm: 24,
    fovNum: 80.0,
    fovDeg: '80°',
    zoom: 1.04,
    fisheyeMix: 0.0,
    dofMultiplier: 0.55,
    distortion: 0.07,
    barrelStyle: 'prime',
    barrelLen: 0.44,
    barrelRadius: 0.40,
    fanRadiusPt: 111.18,
    fanHalfAngleDeg: 50.5,
    topLabelPt: [-3041.58, 201.63],
    botLabelPt: [-3058.83, 397.06],
    label: '24mm · Grande Angular (80°)',
    shortDesc: 'Quadro retangular amplo: evidencia o primeiro plano e afasta visualmente o fundo.'
  },
  {
    mm: 35,
    fovNum: 50.0,
    fovDeg: '50°',
    zoom: 1.58,
    fisheyeMix: 0.0,
    dofMultiplier: 0.85,
    distortion: 0.02,
    barrelStyle: 'prime',
    barrelLen: 0.50,
    barrelRadius: 0.39,
    fanRadiusPt: 166.12,
    fanHalfAngleDeg: 26.35,
    topLabelPt: [-2975.07, 201.63],
    botLabelPt: [-2988.45, 397.06],
    label: '35mm · Plano Geral / Rua (50°)',
    shortDesc: 'Equilibra o sujeito em plano médio mantendo bastante informação do ambiente.'
  },
  {
    mm: 50,
    fovNum: 37.5,
    fovDeg: '37,5°',
    zoom: 2.35,
    fisheyeMix: 0.0,
    dofMultiplier: 1.25,
    distortion: 0.0,
    barrelStyle: 'prime',
    barrelLen: 0.54,
    barrelRadius: 0.40,
    fanRadiusPt: 221.19,
    fanHalfAngleDeg: 19.50,
    topLabelPt: [-2909.23, 201.63],
    botLabelPt: [-2933.95, 397.06],
    label: '50mm · Normal (37,5°)',
    shortDesc: 'Campo e proporções próximos à visão natural humana, sem distorção geométrica.'
  },
  {
    mm: 135,
    fovNum: 25.0,
    fovDeg: '25°',
    zoom: 4.60,
    fisheyeMix: 0.0,
    dofMultiplier: 2.35,
    distortion: -0.01,
    barrelStyle: 'macro-tele',
    barrelLen: 0.90,
    barrelRadius: 0.45,
    fanRadiusPt: 276.25,
    fanHalfAngleDeg: 12.88,
    topLabelPt: [-2859.24, 201.63],
    botLabelPt: [-2882.66, 397.06],
    label: '135mm · Tele / Macro (25°)',
    shortDesc: 'Salto forte de aproximação: comprime os planos e derrete o fundo em bokeh.'
  },
  {
    mm: 200,
    fovNum: 14.0,
    fovDeg: '14°',
    zoom: 7.80,
    fisheyeMix: 0.0,
    dofMultiplier: 3.10,
    distortion: -0.015,
    barrelStyle: 'gmaster-tele',
    barrelLen: 1.32,
    barrelRadius: 0.48,
    fanRadiusPt: 299.58,
    fanHalfAngleDeg: 7.11,
    topLabelPt: [-2823.95, 201.63],
    botLabelPt: [-2833.59, 397.06],
    label: '200mm · Teleobjetiva (14°)',
    shortDesc: 'Zoom intenso de longa distância: isola o sujeito central com fundo comprimido.'
  },
  {
    mm: 400,
    fovNum: 6.0,
    fovDeg: '6°',
    zoom: 13.50,
    fisheyeMix: 0.0,
    dofMultiplier: 4.10,
    distortion: -0.02,
    barrelStyle: 'gmaster-super',
    barrelLen: 1.76,
    barrelRadius: 0.54,
    fanRadiusPt: 328.23,
    fanHalfAngleDeg: 3.70,
    topLabelPt: [-2805.49, 201.63],
    botLabelPt: [-2785.21, 397.06],
    label: '400mm · Super Teleobjetiva (6°)',
    shortDesc: 'Magnificação extrema (6°): preenche o visor com detalhes invisíveis a olho nu.'
  }
].map((l) => ({
  ...l,
  topUV: ptToUV(l.topLabelPt[0], l.topLabelPt[1]),
  hotspotUV: ptToUV(l.botLabelPt[0], l.botLabelPt[1])
}));

/**
 * Evaluates smooth continuous optical properties for ANY focal length between 8mm and 420mm
 * (allowing continuous variable zoom lenses like 24-70mm, 70-200mm, 100-400mm + telephoto slack!).
 */
export function evaluateFocalSpec(rawMm) {
  const mm = Math.max(MIN_FOCAL_MM, Math.min(MAX_FOCAL_MM, Math.round(rawMm)));

  // Slack above 400mm (400..420mm)
  if (mm > 400) {
    const last = LENSES[LENSES.length - 1];
    const extra = (mm - 400) / 20;
    const fovVal = Math.max(5.2, 6.0 - extra * 0.45);
    return {
      ...last,
      mm,
      fovNum: fovVal,
      fovDeg: `${fovVal.toFixed(1).replace('.', ',')}°`,
      zoom: 13.5 + extra * 1.3,
      dofMultiplier: 4.1 + extra * 0.25,
      barrelLen: 1.76 + extra * 0.08,
      nearestPresetIdx: 6,
      label: `${mm}mm · Super Tele + Folga (${fovVal.toFixed(1).replace('.', ',')}°)`,
      shortDesc: 'Folga extra de super-teleobjetiva (acima de 400mm) para recorte máximo.'
    };
  }

  // Exact match on one of the 7 anchor primes
  const exactIdx = LENSES.findIndex((l) => l.mm === mm);
  if (exactIdx !== -1) {
    return { ...LENSES[exactIdx], nearestPresetIdx: exactIdx };
  }

  // Find bracketing anchor lenses [a, b]
  let idxA = 0;
  for (let i = 0; i < LENSES.length - 1; i++) {
    if (mm >= LENSES[i].mm && mm <= LENSES[i + 1].mm) {
      idxA = i;
      break;
    }
  }
  const a = LENSES[idxA];
  const b = LENSES[idxA + 1];
  // Logarithmic interpolation matches optical focal progression naturally
  const t = (Math.log(mm) - Math.log(a.mm)) / (Math.log(b.mm) - Math.log(a.mm));
  const lerp = (v0, v1) => v0 + (v1 - v0) * t;

  // Fisheye transitions smoothly from 8mm (1.0) to 16mm (0.0)
  const fisheyeMix = mm < 16 ? Math.pow(1 - (mm - 8) / 8, 1.4) : 0.0;
  const fovNum = lerp(a.fovNum, b.fovNum);
  const fovStr = fovNum >= 20 ? `${Math.round(fovNum)}°` : `${fovNum.toFixed(1).replace('.', ',')}°`;

  let barrelStyle = 'prime';
  if (mm <= 12) barrelStyle = 'fisheye';
  else if (mm >= 170) barrelStyle = mm >= 300 ? 'gmaster-super' : 'gmaster-tele';
  else if (mm >= 100) barrelStyle = 'macro-tele';

  let zoomRangeTag = 'Zoom Variável';
  if (mm < 24) zoomRangeTag = 'Zoom Ultra-Angular (8–24mm)';
  else if (mm < 70) zoomRangeTag = 'Zoom Padrão (24–70mm)';
  else if (mm <= 200) zoomRangeTag = 'Zoom Telefoto (70–200mm)';
  else zoomRangeTag = 'Super Zoom (200–400mm)';

  const nearestPresetIdx = t < 0.5 ? idxA : idxA + 1;

  return {
    mm,
    fovNum,
    fovDeg: fovStr,
    zoom: lerp(a.zoom, b.zoom),
    fisheyeMix,
    dofMultiplier: lerp(a.dofMultiplier, b.dofMultiplier),
    distortion: lerp(a.distortion, b.distortion),
    barrelStyle,
    barrelLen: lerp(a.barrelLen, b.barrelLen),
    barrelRadius: lerp(a.barrelRadius, b.barrelRadius),
    fanRadiusPt: lerp(a.fanRadiusPt, b.fanRadiusPt),
    fanHalfAngleDeg: lerp(a.fanHalfAngleDeg, b.fanHalfAngleDeg),
    topUV: [lerp(a.topUV[0], b.topUV[0]), a.topUV[1]],
    hotspotUV: [lerp(a.hotspotUV[0], b.hotspotUV[0]), a.hotspotUV[1]],
    nearestPresetIdx,
    label: `${mm}mm · ${zoomRangeTag} (${fovStr})`,
    shortDesc: `Variação contínua de objetiva zoom (${zoomRangeTag}): ajuste fino entre ${a.mm}mm e ${b.mm}mm.`
  };
}

// Exact curved arc coordinates ABOVE the Sony α6700 (uuid 110457..110394: f/1.4 right -> f/16 left)
const APERTURE_ARC_PTS = [
  [-2327.8, -233.7], // f/1.4 (uuid 110457)
  [-2360.3, -259.0], // f/2.0 (uuid 110448)
  [-2397.0, -277.8], // f/2.8 (uuid 110439)
  [-2436.5, -289.4], // f/4.0 (uuid 110430)
  [-2477.6, -293.2], // f/5.6 (uuid 110421)
  [-2518.6, -289.4], // f/8.0 (uuid 110412)
  [-2558.2, -277.9], // f/11  (uuid 110403)
  [-2594.9, -259.1], // f/16  (uuid 110394)
  [-2594.9, -259.1], // f/22  (extreme closed on lens barrel scale)
  [-2594.9, -259.1]  // f/32  (extreme closed on lens barrel scale)
];

export const APERTURES = [1.4, 2.0, 2.8, 4.0, 5.6, 8.0, 11, 16, 22, 32].map((f, idx) => {
  const arcPt = APERTURE_ARC_PTS[idx];
  return {
    f,
    label: `f/${f}`,
    arcPt,
    hasArcIcon: idx <= 7,
    hotspotUV: ptToUV(arcPt[0], arcPt[1])
  };
});

// Exact pixel-verified centroids of the 4 printed Shutter runner icons (uuid 110562 bottom fast -> 110511 top slow blur)
export const SHUTTER_RUNNER_ICONS = [
  { id: 'fast',     pt: [-2230.06, 57.77],   defaultIdx: 1, altIdx: 0 }, // 1/2000 (alt 1/4000) — frozen action
  { id: 'med-fast', pt: [-2208.89, 5.73],    defaultIdx: 4, altIdx: 3 }, // 1/250  (alt 1/500)  — crisp stride
  { id: 'med-slow', pt: [-2198.78, -54.23],  defaultIdx: 6, altIdx: 7 }, // 1/60   (alt 1/30)   — motion lines
  { id: 'slow',     pt: [-2198.16, -117.12], defaultIdx: 8, altIdx: 9 }  // 1/8    (alt 1/2)    — heavy motion blur
];

// Each shutter speed snaps cleanly to the exact centroid of its corresponding printed runner icon (never floating in gaps!)
const SHUTTER_ICON_FOR_IDX = [0, 0, 0, 1, 1, 2, 2, 2, 3, 3];

export const SHUTTERS = [
  { label: '1/4000', seconds: 1 / 4000, blur: 0.00 },
  { label: '1/2000', seconds: 1 / 2000, blur: 0.02 },
  { label: '1/1000', seconds: 1 / 1000, blur: 0.05 },
  { label: '1/500',  seconds: 1 / 500,  blur: 0.12 },
  { label: '1/250',  seconds: 1 / 250,  blur: 0.22 },
  { label: '1/125',  seconds: 1 / 125,  blur: 0.40 },
  { label: '1/60',   seconds: 1 / 60,   blur: 0.62 },
  { label: '1/30',   seconds: 1 / 30,   blur: 0.80 },
  { label: '1/8',    seconds: 1 / 8,    blur: 0.94 },
  { label: '1/2',    seconds: 1 / 2,    blur: 1.00 }
].map((s, idx) => {
  const iconIdx = SHUTTER_ICON_FOR_IDX[idx];
  const arcPt = SHUTTER_RUNNER_ICONS[iconIdx].pt;
  return {
    ...s,
    runnerIconIdx: iconIdx,
    arcPt,
    hotspotUV: ptToUV(arcPt[0], arcPt[1])
  };
});

// Exact pixel-verified polar geometry of the semi-circular ISO gradient bar below Sony α6700 (uuid 110567)
// Spans strictly inside the printed curved bar from left endcap (136.0° Moon / Mín) to right endcap (56.5° Sun / Máx)
export const ISO_ARC_SPEC = {
  centerPt: [-2478.0, -74.0],
  rInnerPt: 209.5,
  rOuterPt: 244.5,
  rMidPt: 227.0,
  angleMinDeg: 136.0, // Exact left endcap next to Moon (Mínimo)
  angleMaxDeg: 56.5,  // Exact right endcap before Sun (Máximo)
  thumbInsetDeg: 3.4  // Keeps the circular orbital thumb 100% inside both endcaps
};

export function isoNormToArcPt(tNorm, radiusPt = ISO_ARC_SPEC.rMidPt, { insetEnds = false } = {}) {
  const t = Math.max(0, Math.min(1, tNorm));
  const aStart = insetEnds ? ISO_ARC_SPEC.angleMinDeg - ISO_ARC_SPEC.thumbInsetDeg : ISO_ARC_SPEC.angleMinDeg;
  const aEnd = insetEnds ? ISO_ARC_SPEC.angleMaxDeg + ISO_ARC_SPEC.thumbInsetDeg : ISO_ARC_SPEC.angleMaxDeg;
  const deg = aStart - t * (aStart - aEnd);
  const rad = (deg * Math.PI) / 180;
  return [
    ISO_ARC_SPEC.centerPt[0] + Math.cos(rad) * radiusPt,
    ISO_ARC_SPEC.centerPt[1] + Math.sin(rad) * radiusPt
  ];
}

export const ISOS = [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600].map((iso, idx, arr) => {
  const tNorm = idx / (arr.length - 1);
  const arcPt = isoNormToArcPt(tNorm);
  return {
    iso,
    tNorm,
    label: `ISO ${iso}`,
    noise: Math.pow(tNorm, 2.0),
    arcPt,
    hotspotUV: ptToUV(arcPt[0], arcPt[1])
  };
});

// Exact finalized Illustrator bounds for all 7 nested Sensor Format rectangles & text labels (uuid 3000)
// Enriched with real physical dimensions (mm), surface area (mm²), 35mm crop factor, noise gain & DoF factor
export const SENSOR_FORMATS = [
  {
    id: 'compare-off',
    label: 'Visor Limpo (Sem Máscara)',
    shortLabel: 'APS-C (Nativo)',
    scale: 1.0,
    aspect: 1.5,
    widthMm: 23.5,
    heightMm: 15.6,
    cropFactor: 1.53,
    areaMm2: 367,
    noiseMultiplier: 1.0,
    dofSensorFactor: 1.0,
    dimLabel: '23,5 × 15,6 mm',
    rectBoundsPt: null,
    labelBoundsPt: null,
    desc: 'Mostra todo o visor com o sensor APS-C nativo da A6700 sem guias de corte.'
  },
  {
    id: 'mf',
    label: 'Medium Format (43,8×32,9mm)',
    shortLabel: 'Médio Formato',
    scale: 0.95,
    aspect: 4 / 3,
    widthMm: 43.8,
    heightMm: 32.9,
    cropFactor: 0.79,
    areaMm2: 1441,
    noiseMultiplier: 0.50,
    dofSensorFactor: 1.94,
    dimLabel: '43,8 × 32,9 mm',
    rectBoundsPt: [-2557.76, 257.43, -2413.37, 401.81],
    labelBoundsPt: [-2556.99, 245.19, -2486.38, 255.27],
    desc: 'Médio Formato (0.79×): captura máxima luz, baixíssimo ruído e bokeh muito raso.'
  },
  {
    id: 'ff',
    label: 'Full Frame (36×24mm)',
    shortLabel: 'Full Frame',
    scale: 0.84,
    aspect: 3 / 2,
    widthMm: 36.0,
    heightMm: 24.0,
    cropFactor: 1.00,
    areaMm2: 864,
    noiseMultiplier: 0.68,
    dofSensorFactor: 1.53,
    dimLabel: '36,0 × 24,0 mm',
    rectBoundsPt: [-2564.25, 276.91, -2406.88, 382.33],
    labelBoundsPt: [-2545.95, 267.01, -2501.79, 277.09],
    desc: 'Referência 35mm (1.0×): campo amplo sem corte e ótimo controle de ruído.'
  },
  {
    id: 'apsh',
    label: 'APS-H (27,9×18,6mm)',
    shortLabel: 'APS-H',
    scale: 0.65,
    aspect: 3 / 2,
    widthMm: 27.9,
    heightMm: 18.6,
    cropFactor: 1.29,
    areaMm2: 519,
    noiseMultiplier: 0.86,
    dofSensorFactor: 1.19,
    dimLabel: '27,9 × 18,6 mm',
    rectBoundsPt: [-2546.72, 288.60, -2424.41, 370.64],
    labelBoundsPt: [-2394.45, 282.22, -2370.26, 291.46],
    desc: 'Corte de 1.29× em relação ao Full Frame com área intermediária.'
  },
  {
    id: 'apsc',
    label: 'APS-C · Sony A6700 (23,5×15,6mm)',
    shortLabel: 'APS-C (A6700)',
    scale: 0.55,
    aspect: 3 / 2,
    widthMm: 23.5,
    heightMm: 15.6,
    cropFactor: 1.53,
    areaMm2: 367,
    noiseMultiplier: 1.00,
    dofSensorFactor: 1.00,
    dimLabel: '23,5 × 15,6 mm',
    isNative: true,
    rectBoundsPt: [-2537.41, 295.09, -2433.72, 364.15],
    labelBoundsPt: [-2594.94, 288.55, -2569.66, 297.79],
    desc: 'Sensor CMOS Exmor R nativo da A6700 (corte 1.53×, equilíbrio ideal).'
  },
  {
    id: 'mft',
    label: '4/3” Micro Four Thirds (17,3×13mm)',
    shortLabel: '4/3”',
    scale: 0.42,
    aspect: 4 / 3,
    widthMm: 17.3,
    heightMm: 13.0,
    cropFactor: 2.00,
    areaMm2: 225,
    noiseMultiplier: 1.32,
    dofSensorFactor: 0.76,
    dimLabel: '17,3 × 13,0 mm',
    rectBoundsPt: [-2523.77, 300.72, -2447.36, 358.52],
    labelBoundsPt: [-2394.45, 295.46, -2377.41, 304.70],
    desc: 'Corte 2.0× (proporção 4:3): metade da diagonal Full Frame, maior alcance.'
  },
  {
    id: '1in',
    label: '1” (13,2×8,8mm)',
    shortLabel: '1”',
    scale: 0.31,
    aspect: 3 / 2,
    widthMm: 13.2,
    heightMm: 8.8,
    cropFactor: 2.73,
    areaMm2: 116,
    noiseMultiplier: 1.80,
    dofSensorFactor: 0.56,
    dimLabel: '13,2 × 8,8 mm',
    rectBoundsPt: [-2514.03, 310.24, -2457.10, 349.00],
    labelBoundsPt: [-2394.45, 308.70, -2385.73, 317.94],
    desc: 'Corte 2.73×: aproveita o centro da lente, com mais ruído e profundidade.'
  },
  {
    id: '1-32',
    label: '1/3,2” Celular (4,5×3,4mm)',
    shortLabel: '1/3,2”',
    scale: 0.14,
    aspect: 4 / 3,
    widthMm: 4.54,
    heightMm: 3.42,
    cropFactor: 7.62,
    areaMm2: 15.5,
    noiseMultiplier: 2.75,
    dofSensorFactor: 0.22,
    dimLabel: '4,5 × 3,4 mm',
    rectBoundsPt: [-2496.15, 321.45, -2474.97, 337.79],
    labelBoundsPt: [-2593.68, 317.60, -2569.66, 326.84],
    desc: 'Sensor diminuto (~7.62×): quase tudo em foco, exige muito mais ganho no escuro.'
  }
];

export function computeEquivalentMm(focalMm, sensorFormat) {
  return Math.round(focalMm * (sensorFormat?.cropFactor ?? 1.53));
}

export function evaluateShotDiagnosis({ evStops, autoEV, shutterSeconds, iso, sensorFormat, apertureF }) {
  const fmtName = sensorFormat?.shortLabel ?? 'APS-C';
  const eqMm = sensorFormat?.cropFactor ? ` (eq. ${sensorFormat.cropFactor.toFixed(1)}×)` : '';

  if (!autoEV && evStops > 1.5) {
    return `Superexposta (+${evStops.toFixed(1)} EV): feche o diafragma, reduza o ISO ou acelere o obturador.`;
  }
  if (!autoEV && evStops < -1.5) {
    return `Subexposta (${evStops.toFixed(1)} EV): entre com mais luz abrindo f/ ou aumentando ISO/tempo.`;
  }
  if (shutterSeconds >= 1 / 30) {
    return 'Obturador lento: rastro de movimento visível — exige tripé ou firmeza na mão.';
  }
  if (((sensorFormat?.noiseMultiplier ?? 1.0) >= 1.3 && iso >= 1600) || iso >= 6400) {
    return `Ruído CMOS evidente no sensor ${fmtName} em ISO ${iso}${eqMm}.`;
  }
  if (apertureF <= 2.8 && (sensorFormat?.dofSensorFactor ?? 1.0) >= 1.0) {
    return `Disparo equilibrado! Bokeh raso em f/${apertureF} no sensor ${fmtName}.`;
  }
  return `Clique equilibrado no sensor ${fmtName}! Boa nitidez e alcance dinâmico.`;
}

// Finalized Exposure Triangle geometry (updated bold rounded triangle in Artboard 2)
export const EXPOSURE_TRIANGLE_BOUNDS_PT = [-3043.75, -6.29, -2899.31, 125.87];
export const EXPOSURE_TRIANGLE_CENTER_UV = ptToUV(
  (EXPOSURE_TRIANGLE_BOUNDS_PT[0] + EXPOSURE_TRIANGLE_BOUNDS_PT[2]) * 0.5,
  (EXPOSURE_TRIANGLE_BOUNDS_PT[1] + EXPOSURE_TRIANGLE_BOUNDS_PT[3]) * 0.5
);

// Exact CMOS sensor center inside the printed Sony α6700 E-mount bayonet
export const CAMERA_HERO_UV = [0.7597, 0.3990];

export const PRESETS = [
  {
    id: 'macro',
    planeBadge: '1º Plano · Curta Distância',
    title: 'Macro · Joaninha',
    subtitle: 'Poucos centímetros da lente → fundo distante no jardim',
    focusDepth: 0.25,
    recommended: { focalMm: 135, apertureIdx: 2, shutterIdx: 4, isoIdx: 3 },
    baseEV: { f: 2.8, shutter: 1 / 250, iso: 800 }
  },
  {
    id: 'skate',
    planeBadge: '2º Plano · Média Distância',
    title: 'Plano Médio · Skatista',
    subtitle: 'Sujeito a poucos metros em movimento no pôr do sol',
    focusDepth: 0.45,
    recommended: { focalMm: 35, apertureIdx: 3, shutterIdx: 1, isoIdx: 4 },
    baseEV: { f: 4.0, shutter: 1 / 2000, iso: 1600 }
  },
  {
    id: 'landscape',
    planeBadge: '3º Plano · Longa Distância',
    title: 'Grande Paisagem · Serra',
    subtitle: 'De pedras próximas (8mm) até o vale alpino remoto (400mm)',
    focusDepth: 0.82,
    recommended: { focalMm: 24, apertureIdx: 5, shutterIdx: 5, isoIdx: 3 },
    baseEV: { f: 8.0, shutter: 1 / 125, iso: 800 }
  }
];
