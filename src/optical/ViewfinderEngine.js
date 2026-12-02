import * as THREE from 'three';
import { TELE_PLATE_SCALE, computeEquivalentMm } from '../data/cameraSpecs.js';

const VERT_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAG_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D uWideTex;
  uniform sampler2D uTeleTex;
  uniform sampler2D uAuxTex;
  uniform sampler2D uHudTex;

  uniform float uTeleScale;
  uniform float uZoom;
  uniform float uFisheyeMix;
  uniform float uDistortion;
  uniform float uAperture;
  uniform float uDofMultiplier;
  uniform float uFocusDepth;
  uniform float uShutterBlur;
  uniform float uExposureStops;
  uniform float uIsoNoise;
  uniform float uTime;
  uniform float uShutterCurtain;
  uniform float uSensorAspect;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 sampleDualScaleLinear(vec2 uv) {
    vec2 clampedWide = clamp(uv, vec2(0.002), vec2(0.998));
    vec3 wideSrgb = texture2D(uWideTex, clampedWide).rgb;

    vec2 teleUv = (uv - 0.5) * uTeleScale + 0.5;
    float inTeleBounds = step(0.005, teleUv.x) * step(teleUv.x, 0.995) * step(0.005, teleUv.y) * step(teleUv.y, 0.995);

    vec3 colSrgb = wideSrgb;
    if (inTeleBounds > 0.5 && uZoom > 1.8) {
      vec3 teleSrgb = texture2D(uTeleTex, clamp(teleUv, vec2(0.002), vec2(0.998))).rgb;
      float borderDist = min(min(teleUv.x, 1.0 - teleUv.x), min(teleUv.y, 1.0 - teleUv.y));
      float spatialFeather = smoothstep(0.01, 0.12, borderDist);
      float zoomFeather = smoothstep(1.8, 3.6, uZoom);
      colSrgb = mix(wideSrgb, teleSrgb, spatialFeather * zoomFeather);
    }

    // Convert sRGB to physical linear light!
    return pow(max(colSrgb, vec3(0.0)), vec3(2.2));
  }

  void main() {
    // 1A. Rectilinear projection (24mm to 400mm)
    vec2 centered = vUv - 0.5;
    float r2 = dot(centered, centered);
    vec2 rectProj = (centered / max(uZoom, 0.2)) * (1.0 + uDistortion * r2 * 2.2);
    vec2 rectUv = rectProj + 0.5;

    // 1B. True 180° Circular Equisolid Fisheye ("bolinha" esférica 8mm no sensor 3:2!)
    vec2 metric = centered * vec2(1.5, 1.0); // 3:2 aspect ratio metric space
    float dist = length(metric);
    float fisheyeRadius = 0.455; // Fits full circle inside sensor height [-0.5, +0.5]
    float rho = clamp(dist / fisheyeRadius, 0.0, 1.0);
    vec2 dir = metric / max(dist, 0.0001);

    // Spherical barrel curve: magnifies center & wraps outer periphery onto circular rim
    float radialMap = 0.18 * rho + 0.52 * pow(rho, 2.15);
    vec2 fisheyeUv = 0.5 + dir * radialMap * vec2(0.96, 1.02);

    // Crisp circular image-circle mask + subtle optical lens rim shading
    float fisheyeCircleMask = 1.0 - smoothstep(fisheyeRadius - 0.012, fisheyeRadius + 0.004, dist);
    float fisheyeGlassShading = 1.0 - 0.28 * pow(rho, 3.5);

    vec2 baseUv = mix(rectUv, fisheyeUv, uFisheyeMix);
    float imageCircleMask = mix(1.0, fisheyeCircleMask, uFisheyeMix);
    float lensVignette = mix(1.0 - 0.12 * r2, fisheyeGlassShading, uFisheyeMix);

    // Sample depth & motion metadata
    vec2 safeAuxUv = clamp(baseUv, vec2(0.003), vec2(0.997));
    vec4 auxSample = texture2D(uAuxTex, safeAuxUv);
    float depth = auxSample.r;
    float centerMotionRaw = auxSample.g;
    float centerAngle = auxSample.b * 6.2831853;

    // Scatter-as-gather neighborhood probe so fast-moving subjects (e.g. skateboarder!) smear vividly across static background!
    float shutterPow = pow(clamp(uShutterBlur, 0.0, 1.0), 1.15);
    // Generous screen-space directional sweep (up to ~20% of frame width at 1/2s!), normalized by zoom
    float baseSweep = (0.195 * shutterPow) / max(uZoom * 0.85, 0.9);
    // Subtle handheld camera-shake blur kicks in below 1/30s (shutterPow > 0.65)
    float handheldShake = smoothstep(0.58, 1.0, uShutterBlur) * (0.022 / max(sqrt(uZoom), 1.0));

    // Probe along horizontal/diagonal & vertical axes to detect nearby moving subject bleeding into current pixel
    float neighborMotion = centerMotionRaw;
    float activeAngle = centerAngle;
    if (shutterPow > 0.04 && imageCircleMask > 0.002) {
      vec2 probeDirs[4];
      probeDirs[0] = vec2(1.0, -0.18);
      probeDirs[1] = vec2(-1.0, 0.18);
      probeDirs[2] = vec2(0.0, 1.0);
      probeDirs[3] = vec2(0.0, -1.0);
      for (int p = 0; p < 4; p++) {
        vec4 pAux1 = texture2D(uAuxTex, clamp(baseUv + probeDirs[p] * (baseSweep * 0.45), vec2(0.003), vec2(0.997)));
        vec4 pAux2 = texture2D(uAuxTex, clamp(baseUv + probeDirs[p] * (baseSweep * 0.85), vec2(0.003), vec2(0.997)));
        if (pAux1.g > neighborMotion) {
          neighborMotion = pAux1.g;
          activeAngle = pAux1.b * 6.2831853;
        }
        if (pAux2.g * 0.85 > neighborMotion) {
          neighborMotion = pAux2.g * 0.85;
          activeAngle = pAux2.b * 6.2831853;
        }
      }
    }

    vec2 motionDir = vec2(cos(activeAngle), -sin(activeAngle));
    vec2 subjectMotionVec = motionDir * (baseSweep * neighborMotion);
    vec2 shakeVec = vec2(0.82, 0.57) * handheldShake;

    // 2. Optical Circle of Confusion (Depth of Field from Aperture f-stop & Focal Length)
    float defocus = abs(depth - uFocusDepth);
    float rawCoc = (defocus * uDofMultiplier * 1.85) / pow(uAperture, 0.90);
    float diffraction = smoothstep(16.0, 32.0, uAperture) * (0.0022 / max(sqrt(uZoom), 1.0));
    float screenCoc = clamp(rawCoc * 0.026, 0.0, 0.038);
    float uvCoc = (screenCoc / max(uZoom, 1.0)) + diffraction;

    // 3A. Golden-Angle Optical Bokeh (16 taps in Linear Light)
    vec3 bokehLin = vec3(0.0);
    float totalW = 0.0;

    if (imageCircleMask > 0.002) {
      for (int i = 0; i < 16; i++) {
        float fi = float(i);
        float fracIdx = fi / 15.0;

        float theta = fi * 2.39996323;
        float rad = sqrt(fracIdx) * uvCoc;
        vec2 bokehOff = vec2(cos(theta), sin(theta) * 1.5) * rad;

        vec2 sUv = baseUv + bokehOff;
        vec3 sLin = sampleDualScaleLinear(sUv);
        float sDepth = texture2D(uAuxTex, clamp(sUv, vec2(0.003), vec2(0.997))).r;

        float sDefocus = abs(sDepth - uFocusDepth);
        float depthGate = mix(1.0, smoothstep(0.0, 0.07, sDefocus + 0.018), step(0.004, screenCoc));

        float lumaLin = dot(sLin, vec3(0.2126, 0.7152, 0.0722));
        float highlightBoost = 1.0 + lumaLin * 3.8 * (screenCoc * 45.0);

        float w = max(0.12, depthGate * highlightBoost);
        bokehLin += sLin * w;
        totalW += w;
      }
    }

    vec3 sharpOrBokehLin = (totalW > 0.0) ? (bokehLin / totalW) : vec3(0.0);

    // 3B. Dedicated 17-Tap Physical Shutter Motion Blur Pass (dramatic streak on moving skater/waterfall + slow-shutter shake!)
    vec3 linearPhoto = sharpOrBokehLin;
    float totalBlurLen = length(subjectMotionVec) + handheldShake;
    if (imageCircleMask > 0.002 && totalBlurLen > 0.0018) {
      vec3 motionAccum = vec3(0.0);
      float motionW = 0.0;
      for (int k = -8; k <= 8; k++) {
        float tNorm = float(k) / 8.0; // -1 .. +1
        // Bias slightly trailing behind direction of motion for authentic action streak feel
        vec2 mOff = subjectMotionVec * (tNorm * 0.92 - 0.08) + shakeVec * tNorm;
        vec2 mUv = baseUv + mOff;
        vec4 mAux = texture2D(uAuxTex, clamp(mUv, vec2(0.003), vec2(0.997)));
        vec3 mLin = (k == 0) ? sharpOrBokehLin : sampleDualScaleLinear(mUv);

        // Moving taps bleed freely across background; static background taps only blur via handheldShake!
        float tapIsMoving = smoothstep(0.12, 0.55, max(centerMotionRaw, mAux.g));
        float gaussianFalloff = exp(-tNorm * tNorm * 1.15);
        float w = (k == 0)
          ? (1.0 - 0.55 * tapIsMoving * shutterPow)
          : (gaussianFalloff * mix(smoothstep(0.58, 1.0, uShutterBlur) * 0.65, 1.0, tapIsMoving));

        motionAccum += mLin * w;
        motionW += w;
      }
      if (motionW > 0.001) {
        linearPhoto = motionAccum / motionW;
      }
    }

    linearPhoto *= lensVignette * imageCircleMask;

    // 4. Physical Exposure Value (EV) Gain — ISO, Shutter & Aperture truly darken & brighten!
    float evMultiplier = pow(2.0, clamp(uExposureStops, -7.5, 7.5));
    linearPhoto *= evMultiplier;

    // 5. Realistic Sensor Highlight Roll-off & Saturation Clipping (white blow-out at +EV, deep black at -EV)
    // Below 0.75 linear stays faithful; above 1.0 saturates to clipped sensor white (1.0)
    vec3 exposedSrgb = pow(clamp(linearPhoto / (1.0 + max(linearPhoto - vec3(0.85), vec3(0.0)) * 0.22), 0.0, 1.0), vec3(1.0 / 2.2));

    // 6. CMOS Sensor Read & Shot Noise (amplified by high ISO!)
    if (uIsoNoise > 0.004) {
      vec2 nCoord = floor(vUv * vec2(600.0, 400.0)) + vec2(fract(uTime * 15.1) * 89.0, fract(uTime * 11.3) * 67.0);
      float nLuma = (hash12(nCoord) - 0.5) * 2.0;
      float nR = (hash12(nCoord + vec2(19.3, 7.1)) - 0.5) * 2.0;
      float nG = (hash12(nCoord + vec2(41.7, 13.9)) - 0.5) * 2.0;
      float nB = (hash12(nCoord + vec2(5.3, 31.7)) - 0.5) * 2.0;

      float brightness = dot(exposedSrgb, vec3(0.333));
      // Shadows & midtones exhibit strongest visible ISO grain; clipped white (1.0) saturates
      float noiseMask = (1.0 - smoothstep(0.92, 1.0, brightness)) * mix(1.35, 0.72, brightness);
      // Unilluminated border outside 8mm fisheye circle shows subtle dark-current read noise at extreme ISO!
      float circleFactor = mix(0.28, 1.0, imageCircleMask);

      vec3 cmosNoise = vec3(nLuma * 0.17 + nR * 0.10, nLuma * 0.16 + nG * 0.05, nLuma * 0.17 + nB * 0.11);
      exposedSrgb = clamp(exposedSrgb + cmosNoise * uIsoNoise * noiseMask * circleFactor, 0.0, 1.0);
    }

    // 6B. Clean 4:3 pillarbox matte when simulating real crop on Micro 4/3 or Medium Format
    if (uSensorAspect < 1.45) {
      float halfW = (uSensorAspect / 1.5) * 0.5;
      float edgeMask = step(abs(vUv.x - 0.5), halfW);
      exposedSrgb = mix(vec3(0.02, 0.02, 0.022), exposedSrgb, edgeMask);
    }

    // 7. Composite Sony A6700 OSD + Sensor Crop Guide overlay
    vec4 hud = texture2D(uHudTex, vUv);
    vec3 outCol = mix(exposedSrgb, hud.rgb, hud.a);

    // 8. Smooth focal-plane mechanical shutter curtain sweep when shutter triggers
    if (uShutterCurtain > 0.001) {
      float bladeCenter = 1.18 - uShutterCurtain * 1.36;
      float bladeDist = abs(vUv.y - bladeCenter);
      float curtainDarken = 1.0 - smoothstep(0.08, 0.20, bladeDist);
      outCol = mix(outCol, vec3(0.015, 0.02, 0.03), curtainDarken * 0.92);
    }

    gl_FragColor = vec4(outCol, 1.0);
  }
`;

export class ViewfinderEngine {
  constructor(presetsMap) {
    this.presetsMap = presetsMap;

    this.renderTarget = new THREE.WebGLRenderTarget(960, 640, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false
    });
    this.renderTarget.texture.colorSpace = THREE.SRGBColorSpace;

    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.width = 960;
    this.hudCanvas.height = 640;
    this.hudCtx = this.hudCanvas.getContext('2d');
    this.hudTex = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTex.minFilter = THREE.LinearFilter;
    this.hudTex.magFilter = THREE.LinearFilter;

    const initial = presetsMap.macro;

    this.uniforms = {
      uWideTex: { value: initial.wideTex },
      uTeleTex: { value: initial.teleTex },
      uAuxTex: { value: initial.auxTex },
      uHudTex: { value: this.hudTex },
      uTeleScale: { value: TELE_PLATE_SCALE },
      uZoom: { value: 4.6 },
      uFisheyeMix: { value: 0.0 },
      uDistortion: { value: -0.01 },
      uAperture: { value: 2.8 },
      uDofMultiplier: { value: 2.35 },
      uFocusDepth: { value: 0.25 },
      uShutterBlur: { value: 0.20 },
      uExposureStops: { value: 0.0 },
      uIsoNoise: { value: 0.08 },
      uTime: { value: 0.0 },
      uShutterCurtain: { value: 0.0 },
      uSensorAspect: { value: 1.5 }
    };

    this.targets = {
      zoom: 4.6,
      fisheyeMix: 0.0,
      distortion: -0.01,
      aperture: 2.8,
      dofMultiplier: 2.35,
      focusDepth: 0.25,
      shutterBlur: 0.20,
      exposureStops: 0.0,
      isoNoise: 0.08,
      sensorAspect: 1.5
    };

    this.shutterAnim = null;
    this.lastShutterMs = 0;

    this.vfScene = new THREE.Scene();
    this.vfCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: VERT_SHADER,
        fragmentShader: FRAG_SHADER,
        uniforms: this.uniforms,
        depthWrite: false,
        depthTest: false
      })
    );
    this.vfScene.add(quad);
  }

  get texture() {
    return this.renderTarget.texture;
  }

  applyState(state) {
    const {
      preset,
      lens,
      aperture,
      shutter,
      iso,
      formatGuide,
      sensorCropMode = 'overlay',
      autoEV,
      showHud
    } = state;
    const bundle = this.presetsMap[preset.id];
    if (bundle) {
      this.uniforms.uWideTex.value = bundle.wideTex;
      this.uniforms.uTeleTex.value = bundle.teleTex;
      this.uniforms.uAuxTex.value = bundle.auxTex;
    }

    const isFillCrop = sensorCropMode === 'fill' && formatGuide && formatGuide.id !== 'compare-off';
    const cropMult = isFillCrop
      ? Math.max(0.62, Math.min(3.8, (formatGuide.cropFactor ?? 1.53) / 1.53))
      : 1.0;

    this.targets.zoom = lens.zoom * cropMult;
    this.targets.fisheyeMix = cropMult > 1.15
      ? lens.fisheyeMix * Math.max(0.0, 1.0 - (cropMult - 1.1) * 0.8)
      : lens.fisheyeMix;
    this.targets.distortion = lens.distortion;
    this.targets.aperture = aperture.f;

    const dofFactor = formatGuide?.dofSensorFactor ?? 1.0;
    this.targets.dofMultiplier = lens.dofMultiplier * Math.pow(dofFactor, 0.78);
    this.targets.focusDepth = preset.focusDepth;
    this.targets.shutterBlur = shutter.blur;

    const noiseMult = formatGuide?.noiseMultiplier ?? 1.0;
    const smallSensorFloor = Math.max(0, (noiseMult - 1.1) * 0.045);
    this.targets.isoNoise = Math.min(2.2, iso.noise * noiseMult + smallSensorFloor);
    this.targets.sensorAspect = isFillCrop ? (formatGuide.aspect ?? 1.5) : 1.5;

    // Physical Exposure Value (EV) in stops relative to scene ambient light
    const { f: baseF, shutter: baseS, iso: baseIso } = preset.baseEV;
    const rawStops = Math.log2(
      ((baseF * baseF) / (aperture.f * aperture.f)) *
      (shutter.seconds / baseS) *
      (iso.iso / baseIso)
    );

    this.currentEV = rawStops;
    this.targets.exposureStops = autoEV ? 0.0 : rawStops;

    this.drawSonyHud(state, rawStops, showHud);
    return rawStops;
  }

  triggerShutterFlash(shutterSeconds = 1 / 250) {
    const now = performance.now();
    if (now - this.lastShutterMs < 450) return false;
    this.lastShutterMs = now;
    this.shutterAnim = {
      progress: 0,
      duration: Math.max(0.16, Math.min(0.42, 0.16 + shutterSeconds * 0.55))
    };
    return true;
  }

  drawSonyHud(state, rawStops, showHud = true) {
    const ctx = this.hudCtx;
    const W = this.hudCanvas.width;
    const H = this.hudCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const { preset, lens, aperture, shutter, iso, formatGuide, sensorCropMode = 'overlay', autoEV } = state;
    const eqMm = computeEquivalentMm(lens.mm, formatGuide);

    // 1. Sensor Format Crop Guide Overlay vs Real Crop Badge
    if (formatGuide && formatGuide.id !== 'compare-off') {
      if (sensorCropMode === 'overlay') {
        const maxBoxW = W * 0.88;
        const maxBoxH = H * 0.74;

        let gw = maxBoxW * formatGuide.scale;
        let gh = gw / formatGuide.aspect;
        if (gh > maxBoxH * formatGuide.scale) {
          gh = maxBoxH * formatGuide.scale;
          gw = gh * formatGuide.aspect;
        }
        const gx = (W - gw) * 0.5;
        const gy = (H - gh) * 0.49;

        ctx.save();
        ctx.fillStyle = 'rgba(6, 6, 7, 0.58)';
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        ctx.rect(gx, gy, gw, gh);
        ctx.fill('evenodd');

        if (!formatGuide.isNative) {
          const natW = maxBoxW * 0.55;
          const natH = natW / 1.5;
          const nx = (W - natW) * 0.5;
          const ny = (H - natH) * 0.49;
          ctx.strokeStyle = 'rgba(244, 244, 242, 0.34)';
          ctx.setLineDash([6, 6]);
          ctx.lineWidth = 1.4;
          ctx.strokeRect(nx, ny, natW, natH);
          ctx.setLineDash([]);
        }

        ctx.strokeStyle = formatGuide.isNative ? '#f4f4f2' : 'rgba(244, 244, 242, 0.85)';
        ctx.lineWidth = 2.0;
        ctx.strokeRect(gx, gy, gw, gh);

        const cLen = Math.min(18, gw * 0.16);
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(gx, gy + cLen); ctx.lineTo(gx, gy); ctx.lineTo(gx + cLen, gy);
        ctx.moveTo(gx + gw - cLen, gy); ctx.lineTo(gx + gw, gy); ctx.lineTo(gx + gw, gy + cLen);
        ctx.moveTo(gx, gy + gh - cLen); ctx.lineTo(gx, gy + gh); ctx.lineTo(gx + cLen, gy + gh);
        ctx.moveTo(gx + gw - cLen, gy + gh); ctx.lineTo(gx + gw, gy + gh); ctx.lineTo(gx + gw, gy + gh - cLen);
        ctx.stroke();

        ctx.font = '700 14px ui-monospace, SFMono-Regular, Consolas, monospace';
        const badgeTxt = `${formatGuide.shortLabel.toUpperCase()} (${formatGuide.dimLabel}) · EQ ${eqMm}mm`;
        const tw = ctx.measureText(badgeTxt).width + 18;
        ctx.fillStyle = 'rgba(9, 9, 10, 0.90)';
        const labelY = Math.max(50, gy - 26);
        ctx.fillRect(gx, labelY, tw, 22);
        ctx.strokeStyle = 'rgba(244, 244, 242, 0.48)';
        ctx.lineWidth = 1;
        ctx.strokeRect(gx, labelY, tw, 22);
        ctx.fillStyle = '#f4f4f2';
        ctx.fillText(badgeTxt, gx + 9, labelY + 15.5);
        ctx.restore();
      } else {
        ctx.save();
        if (formatGuide.aspect < 1.45) {
          const activeW = W * (formatGuide.aspect / 1.5);
          const barX = (W - activeW) * 0.5;
          ctx.strokeStyle = 'rgba(244, 244, 242, 0.42)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(barX, 46); ctx.lineTo(barX, H - 56);
          ctx.moveTo(W - barX, 46); ctx.lineTo(W - barX, H - 56);
          ctx.stroke();
        }
        ctx.font = '700 14px ui-monospace, SFMono-Regular, Consolas, monospace';
        const badgeTxt = `RECORTE · ${formatGuide.shortLabel.toUpperCase()} (${formatGuide.cropFactor.toFixed(1)}×) · EQ ${eqMm}mm`;
        const tw = ctx.measureText(badgeTxt).width + 18;
        const bx = W - tw - 16;
        ctx.fillStyle = 'rgba(9, 9, 10, 0.90)';
        ctx.fillRect(bx, 56, tw, 22);
        ctx.strokeStyle = 'rgba(244, 244, 242, 0.48)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, 56, tw, 22);
        ctx.fillStyle = '#f4f4f2';
        ctx.fillText(badgeTxt, bx + 9, 71.5);
        ctx.restore();
      }
    }

    if (!showHud) {
      this.hudTex.needsUpdate = true;
      return;
    }

    // 2. Minimalist Rule-of-Thirds Grid + Monochrome AF Center Frame
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(W / 3, 46); ctx.lineTo(W / 3, H - 56);
    ctx.moveTo((2 * W) / 3, 46); ctx.lineTo((2 * W) / 3, H - 56);
    ctx.moveTo(0, H / 3); ctx.lineTo(W, H / 3);
    ctx.moveTo(0, (2 * H) / 3); ctx.lineTo(W, (2 * H) / 3);
    ctx.stroke();

    const afSize = 52;
    const afX = W * 0.5 - afSize * 0.5;
    const afY = H * 0.49 - afSize * 0.5;
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.88)';
    ctx.lineWidth = 2.0;
    const tick = 12;
    ctx.beginPath();
    ctx.moveTo(afX, afY + tick); ctx.lineTo(afX, afY); ctx.lineTo(afX + tick, afY);
    ctx.moveTo(afX + afSize - tick, afY); ctx.lineTo(afX + afSize, afY); ctx.lineTo(afX + afSize, afY + tick);
    ctx.moveTo(afX, afY + afSize - tick); ctx.lineTo(afX, afY + afSize); ctx.lineTo(afX + tick, afY + afSize);
    ctx.moveTo(afX + afSize - tick, afY + afSize); ctx.lineTo(afX + afSize, afY + afSize); ctx.lineTo(afX + afSize, afY + afSize - tick);
    ctx.stroke();

    // Surgical crimson center focus-lock dot (CAMERA INTERFACE VECTOR KIT)
    ctx.fillStyle = '#e52b2b';
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.49, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // 3. Top Cinema Pro Camera Interface Status Slate
    ctx.fillStyle = 'rgba(5, 5, 6, 0.88)';
    ctx.fillRect(0, 0, W, 46);
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 46); ctx.lineTo(W, 46);
    ctx.stroke();

    if (autoEV) {
      ctx.strokeStyle = '#f4f4f2';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(14, 10, 86, 26);
      ctx.fillStyle = '#f4f4f2';
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Consolas, monospace';
      ctx.fillText('AUTO-EV', 24, 28);
    } else {
      ctx.strokeStyle = '#f4f4f2';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(14, 10, 56, 26);
      ctx.fillStyle = '#f4f4f2';
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Consolas, monospace';
      ctx.fillText('PRO · M', 20, 28);
    }

    ctx.font = '600 14px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = '#f4f4f2';
    ctx.fillText(`${lens.mm}MM · EQ ${eqMm}MM`, autoEV ? 114 : 84, 28);

    ctx.fillStyle = '#a1a1aa';
    ctx.font = '600 13px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText(`${preset.planeBadge.split('·')[0].trim().toUpperCase()} · ${(formatGuide?.shortLabel ?? 'APS-C').toUpperCase()}`, W * 0.48, 28);

    // Surgical crimson LIVE dot + RAW 14B badge
    ctx.fillStyle = '#e52b2b';
    ctx.beginPath();
    ctx.arc(W - 152, 23, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f4f4f2';
    ctx.font = '700 13px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText('LIVE', W - 142, 28);

    ctx.strokeStyle = 'rgba(244, 244, 242, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(W - 92, 11, 78, 24);
    ctx.fillStyle = '#f4f4f2';
    ctx.font = '600 13px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText('RAW 14B', W - 82, 28);

    // 4. Bottom Cinema Pro Boxed Readout Strip + Exposure Scale
    ctx.fillStyle = 'rgba(5, 5, 6, 0.90)';
    ctx.fillRect(0, H - 58, W, 58);
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, H - 58); ctx.lineTo(W, H - 58);
    ctx.stroke();

    const drawReadoutBox = (x, w, text, accent = false) => {
      ctx.strokeStyle = accent ? '#e52b2b' : 'rgba(244, 244, 242, 0.36)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x, H - 46, w, 34);
      ctx.fillStyle = '#f4f4f2';
      ctx.font = '600 17px ui-monospace, SFMono-Regular, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(text, x + w * 0.5, H - 23);
      ctx.textAlign = 'left';
    };

    drawReadoutBox(16, 114, shutter.label);
    drawReadoutBox(140, 96, `F ${aperture.f}`);

    const clampedEV = Math.max(-9.9, Math.min(9.9, autoEV ? 0 : rawStops));
    const evSign = clampedEV >= 0 ? '+' : '';
    const evStr = `${evSign}${clampedEV.toFixed(1)}`;
    const isUnder = !autoEV && rawStops < -1.5;
    const isOver = !autoEV && rawStops > 1.5;

    drawReadoutBox(246, 134, `EV ${evStr}`, isOver || isUnder);

    // Crisp Camera Interface Exposure Comp Scale (-3 .. 0 .. +3) with red inverted-triangle pointer
    const scaleX = 412;
    const scaleW = 280;
    const scaleY = H - 24;
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(scaleX, scaleY);
    ctx.lineTo(scaleX + scaleW, scaleY);
    ctx.stroke();

    ctx.font = '600 11px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.textAlign = 'center';
    for (let s = -3; s <= 3; s++) {
      const tx = scaleX + ((s + 3) / 6) * scaleW;
      const th = s === 0 ? 11 : 7;
      ctx.strokeStyle = s === 0 ? '#f4f4f2' : 'rgba(244, 244, 242, 0.55)';
      ctx.beginPath();
      ctx.moveTo(tx, scaleY);
      ctx.lineTo(tx, scaleY - th);
      ctx.stroke();
      ctx.fillStyle = s === 0 ? '#f4f4f2' : '#9a9aa0';
      ctx.fillText(s > 0 ? `+${s}` : String(s), tx, scaleY + 14);
    }
    ctx.textAlign = 'left';

    const markerNorm = (Math.max(-3, Math.min(3, clampedEV)) + 3) / 6;
    const mx = scaleX + markerNorm * scaleW;
    ctx.fillStyle = '#e52b2b';
    ctx.beginPath();
    ctx.moveTo(mx, scaleY - 12);
    ctx.lineTo(mx - 6, scaleY - 22);
    ctx.lineTo(mx + 6, scaleY - 22);
    ctx.closePath();
    ctx.fill();

    drawReadoutBox(W - 154, 138, `ISO ${iso.iso}`);

    this.hudTex.needsUpdate = true;
  }

  render(renderer, dt, elapsed) {
    this.syncUniforms(dt, elapsed);

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.renderTarget);
    renderer.render(this.vfScene, this.vfCam);
    renderer.setRenderTarget(prevTarget);
  }

  syncUniforms(dt, elapsed) {
    const lerpSpeed = Math.min(1, dt * 11.0);
    this.uniforms.uZoom.value += (this.targets.zoom - this.uniforms.uZoom.value) * lerpSpeed;
    this.uniforms.uFisheyeMix.value += (this.targets.fisheyeMix - this.uniforms.uFisheyeMix.value) * lerpSpeed;
    this.uniforms.uDistortion.value += (this.targets.distortion - this.uniforms.uDistortion.value) * lerpSpeed;
    this.uniforms.uAperture.value += (this.targets.aperture - this.uniforms.uAperture.value) * lerpSpeed;
    this.uniforms.uDofMultiplier.value += (this.targets.dofMultiplier - this.uniforms.uDofMultiplier.value) * lerpSpeed;
    this.uniforms.uFocusDepth.value += (this.targets.focusDepth - this.uniforms.uFocusDepth.value) * lerpSpeed;
    this.uniforms.uShutterBlur.value += (this.targets.shutterBlur - this.uniforms.uShutterBlur.value) * lerpSpeed;
    this.uniforms.uExposureStops.value += (this.targets.exposureStops - this.uniforms.uExposureStops.value) * lerpSpeed;
    this.uniforms.uIsoNoise.value += (this.targets.isoNoise - this.uniforms.uIsoNoise.value) * lerpSpeed;
    this.uniforms.uSensorAspect.value = this.targets.sensorAspect;
    this.uniforms.uTime.value = elapsed;

    if (this.shutterAnim) {
      this.shutterAnim.progress += dt / this.shutterAnim.duration;
      if (this.shutterAnim.progress >= 1.0) {
        this.shutterAnim = null;
        this.uniforms.uShutterCurtain.value = 0.0;
      } else {
        this.uniforms.uShutterCurtain.value = this.shutterAnim.progress;
      }
    }
  }

  /**
   * Renders the optical shader cleanly at native retina sharpness into an on-screen 3:2 viewport rect
   * when Camera Viewfinder HUD Mode is active.
   */
  renderDirectViewport(renderer, cssX, cssYFromBottom, cssW, cssH, dt, elapsed) {
    this.syncUniforms(dt, elapsed);
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(null);
    renderer.setScissorTest(true);
    renderer.setViewport(cssX, cssYFromBottom, cssW, cssH);
    renderer.setScissor(cssX, cssYFromBottom, cssW, cssH);
    renderer.render(this.vfScene, this.vfCam);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    renderer.setRenderTarget(prevTarget);
  }
}
