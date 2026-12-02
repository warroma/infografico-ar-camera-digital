import * as THREE from 'three';

function auxRGB(depth, motion = 0, angleRad = 0) {
  const r = Math.round(Math.max(0, Math.min(1, depth)) * 255);
  const g = Math.round(Math.max(0, Math.min(1, motion)) * 255);
  const normAngle = ((angleRad % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const b = Math.round((normAngle / (Math.PI * 2)) * 255);
  return `rgb(${r},${g},${b})`;
}

function makeAuxCanvas(drawFn) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 342;
  const ctx = c.getContext('2d');
  drawFn(ctx, c.width, c.height);
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Spatial Depth (R) + Motion Magnitude (G) + Motion Direction (B) maps
 * calibrated to our 3 real high-resolution DSLR photographs:
 * 1. Macro: Coccinella septempunctata centered on moss bed (focusDepth = 0.25)
 * 2. Skate: Central Park skateboarder mid-air over 3 stacked decks (focusDepth = 0.45)
 * 3. Landscape: Lauterbrunnen Swiss valley with chalet, waterfall & distant village (focusDepth = 0.82)
 */
function buildMacroAux() {
  return makeAuxCanvas((ctx, w, h) => {
    // Background forest bark & distant moss (depth 0.88)
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, auxRGB(0.55, 0.12, 0.2));
    bg.addColorStop(0.55, auxRGB(0.45, 0.15, 0.2));
    bg.addColorStop(1, auxRGB(0.92, 0.05, 0));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Close foreground moss fronds on bottom-left (depth 0.08)
    ctx.filter = 'blur(14px)';
    ctx.fillStyle = auxRGB(0.09, 0.35, -0.3);
    ctx.beginPath();
    ctx.ellipse(w * 0.22, h * 0.72, w * 0.26, h * 0.32, 0.3, 0, Math.PI * 2);
    ctx.fill();

    // Surrounding mid-moss ring with gentle wind sway (depth 0.34, motion 0.65)
    ctx.fillStyle = auxRGB(0.34, 0.65, 0.25);
    ctx.beginPath();
    ctx.ellipse(w * 0.56, h * 0.44, w * 0.28, h * 0.30, -0.2, 0, Math.PI * 2);
    ctx.fill();

    // Central Ladybug + immediate moss perch at exact optical center (depth = 0.25, gentle crawl motion 0.55)
    ctx.filter = 'blur(5px)';
    ctx.fillStyle = auxRGB(0.25, 0.55, 0.35);
    ctx.beginPath();
    ctx.ellipse(w * 0.50, h * 0.50, w * 0.095, h * 0.155, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.filter = 'none';
  });
}

function buildSkateAux() {
  return makeAuxCanvas((ctx, w, h) => {
    // Upper half: Central Park hillside, barricades, stone stairs & columns (depth 0.90, static)
    ctx.fillStyle = auxRGB(0.90, 0.0, 0);
    ctx.fillRect(0, 0, w, h * 0.48);

    // Lower plaza asphalt receding from close foreground (depth 0.16 at bottom -> 0.58 at stairs)
    const ground = ctx.createLinearGradient(0, h * 0.48, 0, h);
    ground.addColorStop(0, auxRGB(0.60, 0.0, 0));
    ground.addColorStop(0.55, auxRGB(0.44, 0.0, 0));
    ground.addColorStop(1, auxRGB(0.16, 0.0, 0));
    ctx.fillStyle = ground;
    ctx.fillRect(0, h * 0.48, w, h * 0.52);

    // Mid-air Skateboarder (arms, red shirt, shorts, legs & airborne deck — FAST MOTION = 1.0 along jump arc!)
    ctx.filter = 'blur(8px)';
    ctx.fillStyle = auxRGB(0.45, 1.0, -0.18);
    // Outstretched arms + upper torso + head (x=0.36..0.69, y=0.09..0.38)
    ctx.beginPath();
    ctx.ellipse(w * 0.52, h * 0.24, w * 0.165, h * 0.145, -0.16, 0, Math.PI * 2);
    ctx.fill();
    // Denim shorts, knees, sneaker & airborne vertical deck (x=0.39..0.57, y=0.32..0.71)
    ctx.beginPath();
    ctx.ellipse(w * 0.48, h * 0.50, w * 0.105, h * 0.21, 0.04, 0, Math.PI * 2);
    ctx.fill();

    // 3 Stacked static skateboards on ground (depth = 0.44, painted AFTER skater so they stay crisp & static!)
    ctx.filter = 'blur(3px)';
    ctx.fillStyle = auxRGB(0.44, 0.0, 0);
    ctx.fillRect(w * 0.35, h * 0.71, w * 0.28, h * 0.28);
    ctx.filter = 'none';
  });
}

function buildLandscapeAux() {
  return makeAuxCanvas((ctx, w, h) => {
    // Distant sky & clouds (depth 1.0, horizontal cloud drift motion = 0.65)
    ctx.fillStyle = auxRGB(1.0, 0.65, 0.0);
    ctx.fillRect(0, 0, w, h * 0.34);

    // Deep central valley & distant snow peaks (depth = 0.82 exact focus plane!)
    ctx.fillStyle = auxRGB(0.82, 0.0, 0);
    ctx.fillRect(0, h * 0.32, w, h * 0.68);

    ctx.filter = 'blur(10px)';
    // Right granite cliff wall (depth 0.58)
    ctx.fillStyle = auxRGB(0.58, 0.12, 0);
    ctx.fillRect(w * 0.56, h * 0.24, w * 0.44, h * 0.62);

    // Staubbach Waterfall plunging straight down (x=0.77, y=0.48..0.74 -> silky water at slow shutter!)
    ctx.fillStyle = auxRGB(0.58, 1.0, Math.PI * 0.5);
    ctx.beginPath();
    ctx.ellipse(w * 0.77, h * 0.61, w * 0.045, h * 0.18, 0.02, 0, Math.PI * 2);
    ctx.fill();
    // Drifting alpine mist & fog ribbons
    ctx.fillStyle = auxRGB(0.68, 0.80, -0.25);
    ctx.beginPath();
    ctx.ellipse(w * 0.58, h * 0.46, w * 0.15, h * 0.16, -0.3, 0, Math.PI * 2);
    ctx.fill();

    // Close 1st-plane foreground: Swiss wooden chalet, road & green meadow on bottom-left (depth 0.14)
    ctx.fillStyle = auxRGB(0.14, 0.0, 0);
    ctx.beginPath();
    ctx.moveTo(0, h * 0.66);
    ctx.quadraticCurveTo(w * 0.34, h * 0.68, w * 0.60, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    ctx.filter = 'none';
  });
}

function loadPhotoTexture(loader, url) {
  const tex = loader.load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createAllPresetTextures() {
  const loader = new THREE.TextureLoader();

  return {
    macro: {
      wideTex: loadPhotoTexture(loader, './presets/macro_wide.jpg'),
      teleTex: loadPhotoTexture(loader, './presets/macro_tele.jpg'),
      auxTex: buildMacroAux()
    },
    skate: {
      wideTex: loadPhotoTexture(loader, './presets/skate_wide.jpg'),
      teleTex: loadPhotoTexture(loader, './presets/skate_tele.jpg'),
      auxTex: buildSkateAux()
    },
    landscape: {
      wideTex: loadPhotoTexture(loader, './presets/landscape_wide.jpg'),
      teleTex: loadPhotoTexture(loader, './presets/landscape_tele.jpg'),
      auxTex: buildLandscapeAux()
    }
  };
}
