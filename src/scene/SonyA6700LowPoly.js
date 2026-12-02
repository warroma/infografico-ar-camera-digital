import * as THREE from 'three';

const MM_TO_WORLD = 0.0114;
const MOUNT_INNER_R = 0.355;
const MOUNT_OUTER_R = 0.420;
const MOUNT_CINNABAR_R = 0.426;

const IRIS_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const IRIS_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uOpenR; // 0.05 (f/32) .. 0.82 (f/1.4)

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Matte-black outer barrel retaining rim
    float ringMask = smoothstep(0.90, 0.94, r);

    // Classic mechanical spiral iris rotation as aperture opens & closes
    float twist = (1.0 - uOpenR) * 0.85;
    float ct = cos(twist);
    float st = sin(twist);
    vec2 pr = vec2(ct * p.x - st * p.y, st * p.x + ct * p.y);

    // 7 crisp, interlacing overlapping spiral blades
    float minPosD = 999.0;
    float maxD = -999.0;
    float bestBlade = 0.0;
    float vertexX = -uOpenR * 0.48157;

    for (int i = 0; i < 7; i++) {
      float a = float(i) * 0.8975979;
      float ca = cos(a);
      float sa = sin(a);
      vec2 q = vec2(ca * pr.x + sa * pr.y, -sa * pr.x + ca * pr.y);

      float s = max(0.0, q.x - vertexX);
      float curveEdge = uOpenR + 0.16 * (s * s);
      float d = q.y - curveEdge;

      maxD = max(maxD, d);

      if (d >= 0.0 && q.x >= vertexX && d < minPosD) {
        minPosD = d;
        bestBlade = float(i);
      }
    }

    // Center polygonal opening: deep dark optical glass interior
    if (maxD < 0.0) {
      vec3 innerGlass = vec3(0.02, 0.028, 0.044);
      float glint = smoothstep(0.34, 0.0, length(p - vec2(-0.22, 0.24))) * 0.11;
      vec3 openCol = innerGlass + vec3(0.22, 0.34, 0.48) * glint;
      gl_FragColor = vec4(mix(openCol, vec3(0.06, 0.07, 0.09), ringMask), 1.0);
      return;
    }

    float stepShade = mod(bestBlade, 2.0) < 0.5 ? 1.0 : 0.86;
    vec3 bladeFlat = vec3(0.11, 0.125, 0.155) * stepShade;

    float seam = 1.0 - smoothstep(0.0, 0.020, minPosD);
    float crease = smoothstep(0.02, 0.16, minPosD);

    vec3 bladeCol = mix(bladeFlat * 0.72, bladeFlat * 1.12, crease);
    bladeCol = mix(bladeCol, vec3(0.34, 0.39, 0.46), seam * 0.85);

    vec3 finalCol = mix(bladeCol, vec3(0.06, 0.07, 0.09), ringMask);
    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

const CMOS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CMOS_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  uniform float uTime;
  uniform float uIsoNorm;      // 0..1 gain readout intensity
  uniform float uShutterSweep; // 0 = open, 0..1 = focal-plane curtain sweep
  uniform float uActiveHue;    // subtle accent tint shift

  float vTimeReadout(float t, float isoN) {
    return t * (0.35 + isoN * 1.15);
  }

  vec3 thinFilmSpectrum(float phase) {
    // Authentic silicon + low-pass dichroic rainbow iridescence
    return 0.5 + 0.5 * cos(6.2831853 * (phase + vec3(0.00, 0.28, 0.58)));
  }

  void main() {
    float ndv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
    float anglePhase = (1.0 - ndv) * 2.15 + vUv.x * 0.48 + vUv.y * 0.34 + sin(uTime * 0.55) * 0.08;
    vec3 filmCol = thinFilmSpectrum(anglePhase + uActiveHue);

    // Subtle RGBG Bayer microlens mosaic
    vec2 cell = floor(vUv * vec2(84.0, 56.0));
    float cx = mod(cell.x, 2.0);
    float cy = mod(cell.y, 2.0);
    vec3 bayerTint = vec3(0.18, 0.90, 0.42);
    if (cx < 0.5 && cy < 0.5) bayerTint = vec3(0.95, 0.28, 0.30);
    else if (cx > 0.5 && cy > 0.5) bayerTint = vec3(0.24, 0.56, 0.98);

    vec2 subCell = fract(vUv * vec2(84.0, 56.0)) - 0.5;
    float microLens = 1.0 - smoothstep(0.18, 0.62, length(subCell));

    vec3 siliconBase = vec3(0.03, 0.05, 0.075);
    float sheen = mix(0.28, 0.95, pow(1.0 - ndv, 0.85)) + 0.22 * microLens;
    vec3 cfaMix = mix(filmCol, filmCol * bayerTint * 1.45, 0.32);
    vec3 col = mix(siliconBase, cfaMix, clamp(sheen * 0.72, 0.0, 0.95));

    // Specular highlight band moving subtly across diagonal
    float diagDist = abs((vUv.x - 0.5) * 0.85 + (vUv.y - 0.5) * 0.55 - (ndv - 0.65) * 0.9);
    float specBand = exp(-diagDist * diagDist * 28.0) * 0.48;
    col += vec3(0.65, 0.92, 1.0) * specBand;

    // Electronic readout rolling scanline driven by ISO gain
    float scanY = fract(vTimeReadout(uTime, uIsoNorm));
    float scanDist = min(abs(vUv.y - scanY), 1.0 - abs(vUv.y - scanY));
    float scanPulse = smoothstep(0.08, 0.0, scanDist) * (0.08 + uIsoNorm * 0.28);
    col += vec3(0.22, 0.82, 0.98) * scanPulse;

    // Gold perimeter bond frame
    float edgeX = min(vUv.x, 1.0 - vUv.x);
    float edgeY = min(vUv.y, 1.0 - vUv.y);
    float borderDist = min(edgeX * 1.5, edgeY);
    float bondBorder = 1.0 - smoothstep(0.015, 0.035, borderDist);
    col = mix(col, vec3(0.86, 0.68, 0.26), bondBorder * 0.75);

    // Mechanical focal-plane shutter wipe when triggered
    if (uShutterSweep > 0.001) {
      float bladeY = 1.15 - uShutterSweep * 1.30;
      float bladeMask = 1.0 - smoothstep(0.10, 0.22, abs(vUv.y - bladeY));
      float bladeRib = 0.85 + 0.15 * sin(vUv.y * 120.0);
      col = mix(col, vec3(0.045, 0.048, 0.058) * bladeRib, bladeMask * 0.96);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

function makeTexture(width, height, drawFn, { crisp = false } = {}) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (crisp) {
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.anisotropy = 8;
  } else {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
  }
  return tex;
}

function makeRoundedBodyShape(w, h, r) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function makeNormalizedRoundedPlateGeo(w, h, r, curveSegments = 16) {
  const shape = makeRoundedBodyShape(w, h, r);
  const geo = new THREE.ShapeGeometry(shape, curveSegments);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x + w * 0.5) / w, (y + h * 0.5) / h);
  }
  uv.needsUpdate = true;
  return geo;
}

export class SonyA6700LowPoly {
  constructor(viewfinderTexture) {
    this.root = new THREE.Group();
    this.viewfinderTexture = viewfinderTexture;

    this.targetBarrelLen = 0.88;
    this.currentBarrelLen = 0.88;
    this.targetBarrelRadius = 0.41;
    this.currentBarrelRadius = 0.41;
    this.targetIrisOpen = 0.78;
    this.currentIrisOpen = 0.78;
    this.twistKick = 0.0;
    this.currentStyle = 'macro-tele';

    this.lcdFoldedToBack = false;
    this.lcdFlipProgress = 0.0;

    this.sensorInspect = false;
    this.sensorInspectProgress = 0.0;
    this.targetSensorW = 23.5 * MM_TO_WORLD;
    this.targetSensorH = 15.6 * MM_TO_WORLD;
    this.currentSensorW = this.targetSensorW;
    this.currentSensorH = this.targetSensorH;
    this.activeSensorId = 'apsc';
    this.isoNorm = 0.375;

    this.elapsed = 0.0;
    this.shutterCurtainAnim = null;
    this.emergenceAnim = null;
    this.lastShutterMs = 0;
    this.shutterBtnBaseY = 0.706;

    this.buildMaterials();
    this.buildBody();
    this.buildArticulatedLCD();
    this.buildDynamicLensAssembly();
  }

  buildMaterials() {
    // High-DPI anodized magnesium front plate (1024x512, calibrated to 2.04 x 1.14 body)
    // E-mount occupies px [368..796], py [110..492]; grip meets chassis at px <= 221
    const frontTex = makeTexture(1024, 512, (ctx, w, h) => {
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#252a36');
      bgGrad.addColorStop(0.18, '#1b1f28');
      bgGrad.addColorStop(1, '#14171e');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Machined top plate separation groove clear of SONY bridge
      ctx.fillStyle = '#0d0f14';
      ctx.fillRect(225, 96, w - 225, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(225, 100, w - 225, 2);

      // Bead-blasted magnesium micro speckle
      for (let i = 0; i < 4200; i++) {
        const px = 220 + ((i * 239) % (w - 220));
        const py = 104 + ((i * 173) % (h - 116));
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect(px, py, 2, 2);
      }

      // Precision SONY wordmark centered cleanly ABOVE E-mount bridge (py 66 vs bayonet top py 110)
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 48px Georgia, "Times New Roman", serif';
      ctx.fillText('SONY', 582, 66);

      // Stereo capsule mic grille discreetly on upper-left bridge
      ctx.fillStyle = '#090b0f';
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 4; c++) {
          ctx.beginPath();
          ctx.arc(306 + c * 13, 36 + r * 13, 3.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Sony Alpha cinnabar α symbol + 6700 cleanly in open upper-right corner (80px+ clear of mount)
      ctx.fillStyle = '#f97316';
      ctx.font = 'bold 72px Georgia, serif';
      ctx.fillText('α', 918, 92);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 30px system-ui, -apple-system, sans-serif';
      ctx.fillText('6700', 918, 148);

      // Subtle spec engraved in open bottom-right corner
      ctx.fillStyle = 'rgba(203, 213, 225, 0.45)';
      ctx.font = '600 17px ui-monospace, monospace';
      ctx.fillText('APS-C · E-MOUNT', 918, h - 34);
      ctx.textAlign = 'left';
    }, { crisp: true });

    // High-DPI anodized Sony α6700 rear chassis texture (1024x512)
    // UVs with rearPlate.rotation.y = PI map px 0 -> viewer's left (+X), px 1024 -> viewer's right (-X, grip side)
    const rearTex = makeTexture(1024, 512, (ctx, w, h) => {
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#222631');
      bgGrad.addColorStop(0.2, '#181c24');
      bgGrad.addColorStop(1, '#12151c');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle magnesium grain across rear chassis
      for (let i = 0; i < 3600; i++) {
        const px = (i * 251) % w;
        const py = (i * 179) % h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.07)';
        ctx.fillRect(px, py, 2, 2);
      }

      // Top control ridge line
      ctx.fillStyle = '#0d0f14';
      ctx.fillRect(280, 94, w - 280, 3);

      // Recessed Vari-Angle LCD nesting pocket on left/center (px 40..672, py 110..478)
      const rx = 40;
      const ry = 110;
      const rw = 632;
      const rh = 368;
      ctx.fillStyle = '#0c0e13';
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Inner flex-ribbon cavity detail visible when LCD flips out
      ctx.fillStyle = '#151922';
      ctx.beginPath();
      ctx.roundRect(rx + 28, ry + 26, rw - 56, rh - 52, 8);
      ctx.fill();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.font = '700 18px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('α6700 · EXMOR R BIONZ XR', rx + rw * 0.5, ry + rh * 0.5);

      // Engraved Sony α6700 rear button markings (calibrated to zero 3D mesh overlap)
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 16px system-ui, -apple-system, sans-serif';
      ctx.fillText('MENU', 540, 38);

      // Top right row labels cleanly below thumb rest (thumb rest bottom is at py ~ 85)
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText('C3', 753, 152);
      ctx.fillText('AF-ON', 833, 152);
      ctx.fillText('AEL', 924, 152);

      // Mid right: Fn button label cleanly above Fn button
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 16px system-ui, -apple-system, sans-serif';
      ctx.fillText('Fn', 758, 240);

      // Subtle beveled dial recess halo (cardinal icons live cleanly on the rotating control wheel face)
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(828, 323, 66, 0, Math.PI * 2);
      ctx.stroke();

      // Bottom right: PLAY & C2 labels clearly below wheel recess & above bottom buttons
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText('▶ PLAY', 763, 412);
      ctx.fillText('C2', 894, 412);

      // Access LED dot near card door
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(954, 260, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = 'left';
    }, { crisp: true });

    // Dedicated circular Sony α6700 control wheel faceplate texture (matches rearPlate orientation)
    const controlWheelTex = makeTexture(256, 256, (ctx) => {
      ctx.fillStyle = '#191d26';
      ctx.fillRect(0, 0, 256, 256);

      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(128, 128, 118, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(128, 128, 62, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 22px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('DISP', 128, 34);
      ctx.fillText('ISO', 214, 128);
      ctx.fillText('⏱', 42, 128);
      ctx.fillStyle = '#f97316';
      ctx.fillText('WB', 128, 220);
      ctx.textAlign = 'left';
    }, { crisp: true });

    // Pebbled leatherette grip bump map
    const gripBumpTex = makeTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 6500; i++) {
        const x = (i * 313 + (i % 19) * 11) % w;
        const y = (i * 197 + (i % 23) * 17) % h;
        const rad = 2.5 + (i % 3) * 1.4;
        ctx.fillStyle = i % 3 === 0 ? '#bcbcbc' : '#4a4a4a';
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }, { crisp: true });
    gripBumpTex.wrapS = THREE.RepeatWrapping;
    gripBumpTex.wrapT = THREE.RepeatWrapping;
    gripBumpTex.repeat.set(3, 3);

    const knurlTex = makeTexture(256, 32, (ctx, w, h) => {
      ctx.fillStyle = '#1b1f28';
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 6) {
        ctx.fillStyle = x % 12 === 0 ? '#383f4e' : '#0f1117';
        ctx.fillRect(x, 0, 3, h);
      }
    }, { crisp: true });
    knurlTex.wrapS = THREE.RepeatWrapping;
    knurlTex.repeat.set(6, 1);

    const modeDialTex = makeTexture(512, 512, (ctx) => {
      ctx.fillStyle = '#151820';
      ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(256, 256, 224, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(256, 256, 152, 0, Math.PI * 2);
      ctx.stroke();

      const labels = [
        ['M', 256, 86, '#f97316'],
        ['S', 392, 178, '#ffffff'],
        ['A', 376, 360, '#ffffff'],
        ['P', 136, 360, '#ffffff'],
        ['AUTO', 112, 180, '#4ade80']
      ];
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      labels.forEach(([txt, x, y, col]) => {
        ctx.fillStyle = col;
        ctx.font = txt.length > 1 ? 'bold 42px system-ui, sans-serif' : 'bold 58px system-ui, sans-serif';
        ctx.fillText(txt, x, y);
      });
    }, { crisp: true });

    this.mats = {
      bodyFront: new THREE.MeshStandardMaterial({
        map: frontTex,
        roughness: 0.44,
        metalness: 0.34,
        envMapIntensity: 1.1
      }),
      bodyRear: new THREE.MeshStandardMaterial({
        map: rearTex,
        roughness: 0.46,
        metalness: 0.32,
        envMapIntensity: 1.05
      }),
      bodyChassis: new THREE.MeshStandardMaterial({
        color: 0x1a1d24,
        roughness: 0.46,
        metalness: 0.38,
        envMapIntensity: 1.05
      }),
      topDeck: new THREE.MeshStandardMaterial({
        color: 0x242834,
        roughness: 0.36,
        metalness: 0.52,
        envMapIntensity: 1.15
      }),
      gripRubber: new THREE.MeshStandardMaterial({
        color: 0x16191f,
        bumpMap: gripBumpTex,
        bumpScale: 0.018,
        roughness: 0.84,
        metalness: 0.06
      }),
      darkCavity: new THREE.MeshStandardMaterial({
        color: 0x0b0d12,
        roughness: 0.88,
        metalness: 0.10,
        side: THREE.DoubleSide
      }),
      silverMount: new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        roughness: 0.22,
        metalness: 0.94,
        envMapIntensity: 1.35
      }),
      goldContact: new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        roughness: 0.22,
        metalness: 0.94,
        envMapIntensity: 1.3
      }),
      orangeRing: new THREE.MeshStandardMaterial({
        color: 0xf97316,
        roughness: 0.30,
        metalness: 0.68,
        envMapIntensity: 1.2
      }),
      afLamp: new THREE.MeshStandardMaterial({
        color: 0xfef3c7,
        emissive: 0xd97706,
        emissiveIntensity: 0.45,
        roughness: 0.18,
        metalness: 0.1
      }),
      cmosShader: new THREE.ShaderMaterial({
        vertexShader: CMOS_VERT,
        fragmentShader: CMOS_FRAG,
        uniforms: {
          uTime: { value: 0.0 },
          uIsoNorm: { value: 0.375 },
          uShutterSweep: { value: 0.0 },
          uActiveHue: { value: 0.0 }
        }
      }),
      cmosCoverGlass: new THREE.MeshPhysicalMaterial({
        color: 0x0f172a,
        metalness: 0.08,
        roughness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        iridescence: 1.0,
        iridescenceIOR: 1.38,
        iridescenceThicknessRange: [150, 480],
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        envMapIntensity: 1.6
      }),
      lensBlack: new THREE.MeshStandardMaterial({
        color: 0x161920,
        roughness: 0.36,
        metalness: 0.46,
        side: THREE.DoubleSide,
        envMapIntensity: 1.15
      }),
      lensGMasterWhite: new THREE.MeshStandardMaterial({
        color: 0xece9e2,
        roughness: 0.34,
        metalness: 0.22,
        side: THREE.DoubleSide,
        envMapIntensity: 1.05
      }),
      focusRing: new THREE.MeshStandardMaterial({
        color: 0x262b36,
        map: knurlTex,
        bumpMap: knurlTex,
        bumpScale: 0.015,
        roughness: 0.54,
        metalness: 0.36
      }),
      modeDialTop: new THREE.MeshStandardMaterial({
        map: modeDialTex,
        roughness: 0.38,
        metalness: 0.48
      }),
      controlWheelFace: new THREE.MeshStandardMaterial({
        map: controlWheelTex,
        roughness: 0.42,
        metalness: 0.36
      }),
      irisShader: new THREE.ShaderMaterial({
        vertexShader: IRIS_VERT,
        fragmentShader: IRIS_FRAG,
        uniforms: {
          uOpenR: { value: 0.62 }
        },
        side: THREE.DoubleSide
      }),
      frontGlass: new THREE.MeshPhysicalMaterial({
        color: 0xdbeafe,
        metalness: 0.1,
        roughness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        iridescence: 0.55,
        iridescenceIOR: 1.32,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        envMapIntensity: 1.5
      }),
      redRec: new THREE.MeshStandardMaterial({
        color: 0xef4444,
        roughness: 0.28,
        metalness: 0.35
      }),
      liveScreen: new THREE.MeshBasicMaterial({
        map: this.viewfinderTexture,
        toneMapped: false
      })
    };
  }

  buildBody() {
    const bodyGroup = new THREE.Group();

    // 1. True Sony α6700 proportion chassis (122 x 69 mm -> 2.04 x 1.14) with chamfered magnesium shell
    const bodyW = 2.04;
    const bodyH = 1.14;
    const bodyR = 0.09;

    const bodyShape = makeRoundedBodyShape(bodyW, bodyH, bodyR);
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.48,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.045,
      bevelSegments: 4,
      curveSegments: 16
    });
    bodyGeo.translate(0, 0, -0.24);
    const chassis = new THREE.Mesh(bodyGeo, this.mats.bodyChassis);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    bodyGroup.add(chassis);

    // Seamless normalized rounded front & rear plates (zero square sticker seams!)
    const frontPlate = new THREE.Mesh(
      makeNormalizedRoundedPlateGeo(bodyW, bodyH, bodyR, 16),
      this.mats.bodyFront
    );
    frontPlate.position.set(0, 0, 0.2825);
    bodyGroup.add(frontPlate);

    const rearPlate = new THREE.Mesh(
      makeNormalizedRoundedPlateGeo(bodyW, bodyH, bodyR, 16),
      this.mats.bodyRear
    );
    rearPlate.position.set(0, 0, -0.2825);
    rearPlate.rotation.y = Math.PI;
    bodyGroup.add(rearPlate);

    // Anodized top magnesium deck cap
    const topDeckShape = makeRoundedBodyShape(2.00, 0.46, 0.06);
    const topDeckGeo = new THREE.ExtrudeGeometry(topDeckShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.014,
      bevelSegments: 2,
      curveSegments: 10
    });
    topDeckGeo.rotateX(Math.PI * 0.5);
    const topCap = new THREE.Mesh(topDeckGeo, this.mats.topDeck);
    topCap.position.set(0, 0.625, 0);
    bodyGroup.add(topCap);

    // 2. Sculpted ergonomic α6700 handgrip + recessed front index dial + angled shutter bridge
    const gripProfile = new THREE.Shape();
    gripProfile.moveTo(-1.02, 0.06);
    gripProfile.lineTo(-0.58, 0.22);
    gripProfile.quadraticCurveTo(-0.60, 0.40, -0.66, 0.49);
    gripProfile.quadraticCurveTo(-0.80, 0.57, -0.96, 0.45);
    gripProfile.quadraticCurveTo(-1.04, 0.28, -1.02, 0.06);

    const gripGeo = new THREE.ExtrudeGeometry(gripProfile, {
      depth: 1.02,
      bevelEnabled: true,
      bevelThickness: 0.036,
      bevelSize: 0.028,
      bevelSegments: 4,
      curveSegments: 14
    });
    gripGeo.translate(0, 0, -0.51);
    gripGeo.rotateX(Math.PI * 0.5);
    const grip = new THREE.Mesh(gripGeo, this.mats.gripRubber);
    grip.position.set(0, -0.02, 0);
    grip.castShadow = true;
    grip.receiveShadow = true;
    bodyGroup.add(grip);

    // Recessed front dial bezel + horizontal knurled wheel inside grip shoulder
    const frontDialHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.145, 0.155, 0.055, 24),
      this.mats.bodyChassis
    );
    frontDialHousing.position.set(-0.79, 0.36, 0.445);
    frontDialHousing.rotation.x = 0.24;
    bodyGroup.add(frontDialHousing);

    const frontDial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.128, 0.128, 0.048, 28),
      this.mats.focusRing
    );
    frontDial.position.set(-0.79, 0.37, 0.468);
    frontDial.rotation.x = 0.24;
    bodyGroup.add(frontDial);

    // Angled shutter deck + power collar + satin metallic shutter release button
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.195, 0.14, 24), this.mats.topDeck);
    collar.position.set(-0.81, 0.615, 0.335);
    collar.rotation.x = 0.26;
    bodyGroup.add(collar);

    const powerLever = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.128, 0.03, 24), this.mats.bodyChassis);
    powerLever.position.set(-0.81, 0.675, 0.352);
    powerLever.rotation.x = 0.26;
    bodyGroup.add(powerLever);

    this.shutterBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.082, 0.055, 24), this.mats.silverMount);
    this.shutterBtn.position.set(-0.81, this.shutterBtnBaseY, 0.362);
    this.shutterBtn.rotation.x = 0.26;
    bodyGroup.add(this.shutterBtn);

    // AF Illuminator & Lens Release Button positioned cleanly in open front space
    const afHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.044, 0.022, 18), this.mats.bodyChassis);
    afHousing.rotation.x = Math.PI * 0.5;
    afHousing.position.set(-0.45, 0.26, 0.282);
    bodyGroup.add(afHousing);

    const afLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.028, 16), this.mats.afLamp);
    afLamp.rotation.x = Math.PI * 0.5;
    afLamp.position.set(-0.45, 0.26, 0.286);
    bodyGroup.add(afLamp);

    const lensReleaseBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.049, 0.038, 20), this.mats.bodyChassis);
    lensReleaseBtn.rotation.x = Math.PI * 0.5;
    lensReleaseBtn.position.set(-0.41, -0.18, 0.285);
    bodyGroup.add(lensReleaseBtn);

    const lensReleaseCap = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.030, 0.044, 20), this.mats.silverMount);
    lensReleaseCap.rotation.x = Math.PI * 0.5;
    lensReleaseCap.position.set(-0.41, -0.18, 0.289);
    bodyGroup.add(lensReleaseCap);

    // Dual brushed-metal strap eyelets
    [-1.06, 1.06].forEach((sideX) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.05, 16), this.mats.silverMount);
      post.rotation.z = Math.PI * 0.5;
      post.position.set(sideX, 0.36, -0.02);
      bodyGroup.add(post);

      const lugRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.011, 8, 18), this.mats.silverMount);
      lugRing.rotation.y = Math.PI * 0.5;
      lugRing.position.set(sideX + Math.sign(sideX) * 0.02, 0.32, -0.02);
      bodyGroup.add(lugRing);
    });

    // 3. Top plate dials, REC button & Multi-Interface Hot Shoe
    const subModeDial = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.21, 0.045, 28), this.mats.topDeck);
    subModeDial.position.set(-0.36, 0.652, -0.02);
    bodyGroup.add(subModeDial);

    const pasmMats = [this.mats.focusRing, this.mats.modeDialTop, this.mats.bodyChassis];
    const pasmDial = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.175, 0.092, 28), pasmMats);
    pasmDial.position.set(-0.36, 0.708, -0.02);
    bodyGroup.add(pasmDial);

    const rearTopDial = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.08, 28), this.mats.focusRing);
    rearTopDial.position.set(-0.69, 0.670, -0.15);
    bodyGroup.add(rearTopDial);

    const recBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.045, 18), this.mats.redRec);
    recBtn.position.set(-0.56, 0.656, 0.15);
    bodyGroup.add(recBtn);

    const shoeBase = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.024, 0.28), this.mats.darkCavity);
    shoeBase.position.set(0.14, 0.652, -0.02);
    bodyGroup.add(shoeBase);

    [-0.145, 0.145].forEach((railX) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.046, 0.28), this.mats.silverMount);
      rail.position.set(0.14 + railX, 0.668, -0.02);
      bodyGroup.add(rail);
    });
    const shoeBackLip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.046, 0.032), this.mats.silverMount);
    shoeBackLip.position.set(0.14, 0.668, -0.15);
    bodyGroup.add(shoeBackLip);

    // 4. Tactile Rear Rangefinder EVF Eyecup, Thumb Rest, Control Wheel & Buttons
    const evfHood = new THREE.Mesh(
      new THREE.ExtrudeGeometry(makeRoundedBodyShape(0.38, 0.26, 0.05), {
        depth: 0.12,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.015,
        bevelSegments: 2,
        curveSegments: 8
      }),
      this.mats.gripRubber
    );
    evfHood.position.set(0.74, 0.40, -0.40);
    bodyGroup.add(evfHood);

    const evfGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.15), this.mats.darkCavity);
    evfGlass.rotation.y = Math.PI;
    evfGlass.position.set(0.74, 0.40, -0.416);
    bodyGroup.add(evfGlass);

    const thumbRest = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.08), this.mats.gripRubber);
    thumbRest.position.set(-0.84, 0.44, -0.305);
    bodyGroup.add(thumbRest);

    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.118, 0.036, 28), this.mats.focusRing);
    wheel.rotation.x = Math.PI * 0.5;
    wheel.position.set(-0.63, -0.15, -0.295);
    bodyGroup.add(wheel);

    const wheelFace = new THREE.Mesh(new THREE.CircleGeometry(0.114, 28), this.mats.controlWheelFace);
    wheelFace.rotation.y = Math.PI;
    wheelFace.position.set(-0.63, -0.15, -0.315);
    bodyGroup.add(wheelFace);

    const wheelCenter = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.044, 20), this.mats.bodyChassis);
    wheelCenter.rotation.x = Math.PI * 0.5;
    wheelCenter.position.set(-0.63, -0.15, -0.298);
    bodyGroup.add(wheelCenter);

    // Tactile rear buttons aligned strictly below their rearTex silkscreen markings
    [
      [-0.05, 0.41, -0.290, 0.034],  // MENU
      [-0.48, 0.13, -0.290, 0.032],  // C3
      [-0.64, 0.13, -0.290, 0.038],  // AF-ON
      [-0.82, 0.13, -0.290, 0.034],  // AEL
      [-0.49, -0.02, -0.290, 0.032], // Fn
      [-0.50, -0.43, -0.290, 0.034], // PLAY
      [-0.76, -0.43, -0.290, 0.034]  // C2
    ].forEach(([bx, by, bz, br]) => {
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(br, br * 1.08, 0.032, 16), this.mats.topDeck);
      btn.rotation.x = Math.PI * 0.5;
      btn.position.set(bx, by, bz);
      bodyGroup.add(btn);
    });

    // 5. E-mount Bayonet Flange (authentic Sony proportion), Flush Cinnabar Collar, Screws, Pins & Scaling CMOS
    this.mountCenter = new THREE.Vector3(0.14, -0.10, 0.282);

    // Thin cinnabar trim tucked cleanly behind the stainless steel flange
    const cinnabarRing = new THREE.Mesh(
      new THREE.CylinderGeometry(MOUNT_CINNABAR_R, MOUNT_CINNABAR_R + 0.004, 0.030, 36, 1, true),
      this.mats.orangeRing
    );
    cinnabarRing.rotation.x = Math.PI * 0.5;
    cinnabarRing.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.015));
    bodyGroup.add(cinnabarRing);

    const mountShape = new THREE.Shape();
    mountShape.absarc(0, 0, MOUNT_OUTER_R, 0, Math.PI * 2, false);
    const holePath = new THREE.Path();
    holePath.absarc(0, 0, MOUNT_INNER_R, 0, Math.PI * 2, true);
    mountShape.holes.push(holePath);

    const bayonetGeo = new THREE.ExtrudeGeometry(mountShape, {
      depth: 0.064,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 2,
      curveSegments: 36
    });
    const silverBayonet = new THREE.Mesh(bayonetGeo, this.mats.silverMount);
    silverBayonet.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.022));
    bodyGroup.add(silverBayonet);

    // Optical baffle sleeve & chamber floor
    const darkThroat = new THREE.Mesh(
      new THREE.CylinderGeometry(MOUNT_INNER_R + 0.001, MOUNT_INNER_R + 0.001, 0.078, 36, 1, true),
      this.mats.darkCavity
    );
    darkThroat.rotation.x = Math.PI * 0.5;
    darkThroat.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.048));
    bodyGroup.add(darkThroat);

    const chamberBack = new THREE.Mesh(new THREE.CircleGeometry(MOUNT_INNER_R - 0.001, 36), this.mats.darkCavity);
    chamberBack.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.014));
    bodyGroup.add(chamberBack);

    // 4 recessed stainless mounting screws + orange mount index dot
    [0.25, 0.75, 1.25, 1.75].forEach((mult) => {
      const a = Math.PI * mult;
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.016, 12), this.mats.topDeck);
      screw.rotation.x = Math.PI * 0.5;
      screw.position.set(
        this.mountCenter.x + Math.cos(a) * 0.388,
        this.mountCenter.y + Math.sin(a) * 0.388,
        this.mountCenter.z + 0.088
      );
      bodyGroup.add(screw);
    });

    const mountDot = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.012, 12), this.mats.orangeRing);
    mountDot.rotation.x = Math.PI * 0.5;
    mountDot.position.set(this.mountCenter.x, this.mountCenter.y + 0.390, this.mountCenter.z + 0.089);
    bodyGroup.add(mountDot);

    // 10 gold electronic E-mount contacts along bottom inner throat
    for (let i = 0; i < 10; i++) {
      const ang = THREE.MathUtils.lerp(-Math.PI * 0.68, -Math.PI * 0.32, i / 9);
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.017, 0.020), this.mats.goldContact);
      pin.position.set(
        this.mountCenter.x + Math.cos(ang) * 0.318,
        this.mountCenter.y + Math.sin(ang) * 0.318,
        this.mountCenter.z + 0.068
      );
      bodyGroup.add(pin);
    }

    // Scaling Ceramic Substrate + Iridescent CMOS Wafer + Physical Optical Low-Pass Coverglass
    this.sensorAssembly = new THREE.Group();
    this.sensorAssembly.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.028));

    this.sensorSubstrate = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 0.012),
      new THREE.MeshStandardMaterial({ color: 0x0f1a1c, roughness: 0.45, metalness: 0.35 })
    );
    this.sensorAssembly.add(this.sensorSubstrate);

    this.sensorMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mats.cmosShader);
    this.sensorMesh.position.z = 0.009;
    this.sensorAssembly.add(this.sensorMesh);

    this.sensorCoverGlass = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mats.cmosCoverGlass);
    this.sensorCoverGlass.position.z = 0.013;
    this.sensorAssembly.add(this.sensorCoverGlass);

    bodyGroup.add(this.sensorAssembly);

    // Nested Millimeter Comparison Reference Guides inside chamber
    this.sensorGuidesGroup = new THREE.Group();
    this.sensorGuidesGroup.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.050));
    this.sensorGuidesGroup.visible = false;

    const guideDefs = [
      { wMm: 43.8, hMm: 32.9, col: 0x22d3ee, opacity: 0.45 }, // Medium Format
      { wMm: 36.0, hMm: 24.0, col: 0x60a5fa, opacity: 0.50 }, // Full Frame
      { wMm: 23.5, hMm: 15.6, col: 0xf97316, opacity: 0.85 }  // APS-C native reference
    ];
    this.staticGuideMats = [];
    guideDefs.forEach(({ wMm, hMm, col, opacity }) => {
      const mat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity });
      this.staticGuideMats.push({ mat, baseOpacity: opacity });
      const hw = (wMm * MM_TO_WORLD) * 0.5;
      const hh = (hMm * MM_TO_WORLD) * 0.5;
      const pts = [
        new THREE.Vector3(-hw, -hh, 0),
        new THREE.Vector3(hw, -hh, 0),
        new THREE.Vector3(hw, hh, 0),
        new THREE.Vector3(-hw, hh, 0)
      ];
      this.sensorGuidesGroup.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), mat));
    });

    this.activeSensorBorderMat = new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.95 });
    const unitPts = [
      new THREE.Vector3(-0.5, -0.5, 0.003),
      new THREE.Vector3(0.5, -0.5, 0.003),
      new THREE.Vector3(0.5, 0.5, 0.003),
      new THREE.Vector3(-0.5, 0.5, 0.003)
    ];
    this.activeSensorBorder = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(unitPts), this.activeSensorBorderMat);
    this.sensorGuidesGroup.add(this.activeSensorBorder);

    bodyGroup.add(this.sensorGuidesGroup);
    this.root.add(bodyGroup);
  }

  buildArticulatedLCD() {
    this.lcdHinge = new THREE.Group();
    this.lcdHinge.position.set(1.04, -0.08, -0.318);

    const hingeJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.32, 16), this.mats.topDeck);
    this.lcdHinge.add(hingeJoint);

    this.lcdPanel = new THREE.Group();
    const bezelShape = makeRoundedBodyShape(1.34, 0.88, 0.035);
    const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, {
      depth: 0.044,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
      curveSegments: 8
    });
    bezelGeo.translate(0, 0, -0.022);
    const bezel = new THREE.Mesh(bezelGeo, this.mats.bodyChassis);
    bezel.position.set(0.68, 0, 0);
    bezel.castShadow = true;
    this.lcdPanel.add(bezel);

    const frontScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.80), this.mats.liveScreen);
    frontScreen.position.set(0.68, 0, 0.036);
    this.lcdPanel.add(frontScreen);

    const backScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.80), this.mats.liveScreen);
    backScreen.position.set(0.68, 0, -0.036);
    backScreen.rotation.y = Math.PI;
    this.lcdPanel.add(backScreen);

    this.lcdHinge.add(this.lcdPanel);
    this.root.add(this.lcdHinge);
  }

  buildDynamicLensAssembly() {
    this.lensGroup = new THREE.Group();
    this.lensBasePos = new THREE.Vector3(0.14, -0.10, 0.352);
    this.lensGroup.position.copy(this.lensBasePos);

    this.rearCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.385, 0.415, 0.14, 32), this.mats.lensBlack);
    this.rearCollar.rotation.x = Math.PI * 0.5;
    this.rearCollar.position.z = 0.070;
    this.rearCollar.castShadow = true;
    this.lensGroup.add(this.rearCollar);

    const mountIndexDot = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.028, 0.022), this.mats.silverMount);
    mountIndexDot.position.set(0, 0.405, 0.055);
    this.lensGroup.add(mountIndexDot);

    this.mainBarrel = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.94, 1, 32, 1, true), this.mats.lensBlack);
    this.mainBarrel.rotation.x = Math.PI * 0.5;
    this.mainBarrel.castShadow = true;
    this.lensGroup.add(this.mainBarrel);

    this.focusRingMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.03, 1.03, 0.24, 32, 1, true), this.mats.focusRing);
    this.focusRingMesh.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.focusRingMesh);

    this.apertureRingMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.985, 0.985, 0.12, 32, 1, true),
      this.mats.focusRing
    );
    this.apertureRingMesh.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.apertureRingMesh);

    this.afSwitchBlock = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.16, 0.14), this.mats.topDeck);
    this.lensGroup.add(this.afSwitchBlock);

    this.gmRing = new THREE.Mesh(new THREE.CylinderGeometry(1.018, 1.018, 0.042, 32, 1, true), this.mats.orangeRing);
    this.gmRing.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.gmRing);

    this.frontHood = new THREE.Mesh(
      new THREE.CylinderGeometry(1.10, 1.0, 0.24, 32, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x13151a,
        roughness: 0.46,
        metalness: 0.36,
        side: THREE.DoubleSide
      })
    );
    this.frontHood.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.frontHood);

    this.irisMesh = new THREE.Mesh(
      new THREE.CircleGeometry(0.95, 48),
      this.mats.irisShader
    );
    this.lensGroup.add(this.irisMesh);

    this.frontGlassMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.42),
      this.mats.frontGlass
    );
    this.frontGlassMesh.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.frontGlassMesh);

    this.root.add(this.lensGroup);
  }

  setLens(lensSpec) {
    this.targetBarrelLen = lensSpec.barrelLen;
    // Scale outer barrel slightly leaner so proportions match E-mount flange
    this.targetBarrelRadius = Math.max(0.36, Math.min(0.49, lensSpec.barrelRadius * 0.92));
    this.currentStyle = lensSpec.barrelStyle;
    this.twistKick = 0.32;

    const isWhiteGM = lensSpec.barrelStyle === 'gmaster-tele' || lensSpec.barrelStyle === 'gmaster-super';
    this.mainBarrel.material = isWhiteGM ? this.mats.lensGMasterWhite : this.mats.lensBlack;
    this.gmRing.visible = lensSpec.mm >= 135;
    this.frontHood.visible = lensSpec.mm >= 50;
    this.afSwitchBlock.visible = lensSpec.mm >= 35;
  }

  setAperture(fStop) {
    const logMin = Math.log2(1.4);
    const logMax = Math.log2(32);
    const t = 1 - (Math.log2(fStop) - logMin) / (logMax - logMin);
    this.targetIrisOpen = Math.max(0.08, Math.min(1.0, t));
  }

  setSensorInspect(active) {
    this.sensorInspect = Boolean(active);
    return this.sensorInspect;
  }

  setSensorFormat(sensorSpec) {
    const wMm = sensorSpec?.widthMm ?? 23.5;
    const hMm = sensorSpec?.heightMm ?? 15.6;
    this.targetSensorW = wMm * MM_TO_WORLD;
    this.targetSensorH = hMm * MM_TO_WORLD;
    this.activeSensorId = sensorSpec?.id ?? 'apsc';

    const hueMap = {
      mf: 0.14,
      ff: 0.06,
      apsh: 0.03,
      apsc: 0.0,
      'compare-off': 0.0,
      mft: -0.07,
      '1in': -0.14,
      '1-32': -0.22
    };
    this.mats.cmosShader.uniforms.uActiveHue.value = hueMap[this.activeSensorId] ?? 0.0;
  }

  setIsoNorm(norm) {
    this.isoNorm = Math.max(0.0, Math.min(1.0, norm));
    this.mats.cmosShader.uniforms.uIsoNorm.value = this.isoNorm;
  }

  triggerShutterCurtain(shutterSeconds = 1 / 250) {
    const now = performance.now();
    if (now - this.lastShutterMs < 450) return false;
    this.lastShutterMs = now;
    this.shutterCurtainAnim = {
      progress: 0,
      duration: Math.max(0.16, Math.min(0.42, 0.16 + shutterSeconds * 0.55))
    };
    return true;
  }

  triggerEmergence({ reducedMotion = false } = {}) {
    if (reducedMotion) {
      this.emergenceAnim = null;
      this.lcdFlipProgress = this.lcdFoldedToBack ? 1.0 : 0.0;
      return;
    }
    this.emergenceAnim = { progress: 0, duration: 1.05 };
    this.twistKick = 0.52;
    this.lcdFlipProgress = 1.0;
  }

  toggleLcdFold() {
    this.lcdFoldedToBack = !this.lcdFoldedToBack;
    return this.lcdFoldedToBack;
  }

  getLcdWorldCenter(outVec = new THREE.Vector3()) {
    this.lcdPanel.updateWorldMatrix(true, false);
    outVec.set(0.68, 0, 0);
    return this.lcdPanel.localToWorld(outVec);
  }

  getLcdLocalCenter(outVec = new THREE.Vector3()) {
    const angle = this.lcdHinge.rotation.y;
    outVec.set(
      1.04 + 0.68 * Math.cos(angle),
      -0.08,
      -0.318 - 0.68 * Math.sin(angle)
    );
    return outVec;
  }

  getMountLocalCenter(outVec = new THREE.Vector3()) {
    return outVec.copy(this.mountCenter);
  }

  update(dt) {
    this.elapsed += dt;
    const k = Math.min(1, dt * 11.0);
    this.currentBarrelLen += (this.targetBarrelLen - this.currentBarrelLen) * k;
    this.currentBarrelRadius += (this.targetBarrelRadius - this.currentBarrelRadius) * k;
    this.currentIrisOpen += (this.targetIrisOpen - this.currentIrisOpen) * k;
    this.twistKick += (0 - this.twistKick) * Math.min(1, dt * 9.0);

    // Emergence choreography modifiers
    let emLenMult = 1.0;
    let emTwist = 0.0;
    let emIrisOverride = null;
    if (this.emergenceAnim) {
      this.emergenceAnim.progress += dt / this.emergenceAnim.duration;
      const pEm = Math.min(1.0, this.emergenceAnim.progress);
      const easeOut = 1 - Math.pow(1 - pEm, 3);
      emLenMult = 0.48 + 0.52 * easeOut;
      emTwist = (1 - easeOut) * 0.42;

      if (pEm > 0.15 && pEm < 0.85) {
        const irisSweep = Math.sin(((pEm - 0.15) / 0.70) * Math.PI);
        emIrisOverride = 0.06 + irisSweep * 0.68;
      }

      if (this.emergenceAnim.progress >= 1.0) {
        this.emergenceAnim = null;
      }
    }

    // Smooth CMOS Sensor wafer scaling when switching formats
    this.currentSensorW += (this.targetSensorW - this.currentSensorW) * Math.min(1, dt * 10.0);
    this.currentSensorH += (this.targetSensorH - this.currentSensorH) * Math.min(1, dt * 10.0);

    const subW = Math.min(0.55, this.currentSensorW + 0.042);
    const subH = Math.min(0.42, this.currentSensorH + 0.042);
    this.sensorSubstrate.scale.set(subW, subH, 1);
    this.sensorMesh.scale.set(this.currentSensorW, this.currentSensorH, 1);
    this.sensorCoverGlass.scale.set(this.currentSensorW, this.currentSensorH, 1);
    this.activeSensorBorder.scale.set(this.currentSensorW, this.currentSensorH, 1);

    this.mats.cmosShader.uniforms.uTime.value = this.elapsed;

    // Shutter curtain & shutter button physical press feedback
    if (this.shutterCurtainAnim) {
      this.shutterCurtainAnim.progress += dt / this.shutterCurtainAnim.duration;
      if (this.shutterCurtainAnim.progress >= 1.0) {
        this.shutterCurtainAnim = null;
        this.mats.cmosShader.uniforms.uShutterSweep.value = 0.0;
        this.shutterBtn.position.y = this.shutterBtnBaseY;
      } else {
        const sProg = this.shutterCurtainAnim.progress;
        this.mats.cmosShader.uniforms.uShutterSweep.value = sProg;
        const dip = Math.sin(Math.min(1, sProg * 2) * Math.PI) * 0.016;
        this.shutterBtn.position.y = this.shutterBtnBaseY - dip;
      }
    }

    // Smooth detachable lens bayonet twist & slide out to expose E-mount & CMOS sensor
    const inspectTarget = this.sensorInspect ? 1.0 : 0.0;
    this.sensorInspectProgress += (inspectTarget - this.sensorInspectProgress) * Math.min(1, dt * 7.5);
    const p = this.sensorInspectProgress;

    this.lensGroup.visible = p < 0.90;
    this.lensGroup.position.set(
      this.lensBasePos.x + p * 1.45,
      this.lensBasePos.y - p * 0.35,
      this.lensBasePos.z + p * 0.95
    );
    this.lensGroup.scale.setScalar(Math.max(0.15, 1.0 - p * 0.85));
    this.lensGroup.rotation.z = this.twistKick + emTwist - p * 0.72;

    this.sensorGuidesGroup.visible = p > 0.25;
    if (this.sensorGuidesGroup.visible) {
      const fade = Math.min(1, (p - 0.25) / 0.45);
      this.staticGuideMats.forEach(({ mat, baseOpacity }) => {
        mat.opacity = baseOpacity * fade;
      });
      this.activeSensorBorderMat.opacity = 0.95 * fade;
    }

    const r = this.currentBarrelRadius;
    const len = this.currentBarrelLen * emLenMult;

    this.mainBarrel.scale.set(r, len, r);
    this.mainBarrel.position.z = 0.12 + len * 0.5;

    this.apertureRingMesh.scale.set(r, 1, r);
    this.apertureRingMesh.position.z = 0.12 + Math.min(0.18, len * 0.25);

    this.focusRingMesh.scale.set(r, 1, r);
    this.focusRingMesh.position.z = 0.12 + len * 0.62;

    this.afSwitchBlock.position.set(r * 0.99, 0.04, 0.12 + len * 0.36);

    this.gmRing.scale.set(r, 1, r);
    this.gmRing.position.z = 0.12 + len * 0.38;

    this.frontHood.scale.set(r, 1, r);
    this.frontHood.position.z = 0.12 + len + 0.10;

    this.irisMesh.position.z = 0.12 + len - 0.07;
    this.irisMesh.scale.set(r, r, 1);
    const irisNorm = emIrisOverride !== null ? emIrisOverride : this.currentIrisOpen;
    this.mats.irisShader.uniforms.uOpenR.value = 0.04 + irisNorm * 0.76;

    const isFisheye = this.currentStyle === 'fisheye';
    const domeZScale = isFisheye ? r * 0.52 : r * 0.14;
    this.frontGlassMesh.scale.set(r * 0.88, domeZScale, r * 0.88);
    this.frontGlassMesh.position.z = 0.12 + len - 0.015;

    // Articulated LCD Vari-Angle smooth fold/unfold
    const targetFold = this.lcdFoldedToBack ? 1.0 : 0.0;
    const lcdRate = this.emergenceAnim ? 4.2 : 8.5;
    this.lcdFlipProgress += (targetFold - this.lcdFlipProgress) * Math.min(1, dt * lcdRate);
    this.lcdHinge.rotation.y = THREE.MathUtils.lerp(-0.24, Math.PI, this.lcdFlipProgress);
  }
}
