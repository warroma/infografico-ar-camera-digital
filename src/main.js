import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import QRCode from 'qrcode';
import {
  LENSES,
  APERTURES,
  SHUTTERS,
  ISOS,
  SENSOR_FORMATS,
  PRESETS,
  MIN_FOCAL_MM,
  MAX_FOCAL_MM,
  sliderToFocalMm,
  focalMmToSlider,
  evaluateFocalSpec
} from './data/cameraSpecs.js';
import { createAllPresetTextures } from './presets/sceneGenerator.js';
import { ViewfinderEngine } from './optical/ViewfinderEngine.js';
import { SonyA6700LowPoly } from './scene/SonyA6700LowPoly.js';
import { InfographicWorkbench } from './scene/InfographicWorkbench.js';
import { ExposureTriangleJoystick } from './ui/ExposureTriangleJoystick.js';
import { MindARTracker } from './ar/MindARTracker.js';

// --- 1. Application Operational State ---
const appState = {
  envMode: 'sim',               // 'sim' (Infográfico 3D) | 'ar' (Câmera AR MindAR)
  bringVisorToUser: false,      // TRUE = Sony A6700 comes up to viewer & dims background
  surfaceOrientation: 'table',  // 'table' (Mesa horizontal) | 'wall' (Parede / Monitor vertical)
  arTargetLocked: false,        // TRUE when MindAR locks onto Prancheta 1 cópia
  presetIdx: 0,
  focalMm: 135,    // Continuous zoom 8mm .. 420mm
  apertureIdx: 2,  // f/2.8
  shutterIdx: 4,   // 1/250
  isoIdx: 3,       // ISO 800
  formatIdx: 0,
  autoEV: false,
  showHud: true
};

// --- 2. DOM References ---
const canvas = document.getElementById('webgl-canvas');
const arVideo = document.getElementById('ar-video');
const statusBanner = document.getElementById('status-banner');

const sliderLens = document.getElementById('slider-lens');
const sliderAperture = document.getElementById('slider-aperture');
const sliderShutter = document.getElementById('slider-shutter');
const sliderIso = document.getElementById('slider-iso');
const selectFormat = document.getElementById('select-format');

const outLens = document.getElementById('out-lens');
const outAperture = document.getElementById('out-aperture');
const outShutter = document.getElementById('out-shutter');
const outIso = document.getElementById('out-iso');

const hintLens = document.getElementById('hint-lens');
const hintAperture = document.getElementById('hint-aperture');
const hintShutter = document.getElementById('hint-shutter');
const hintIso = document.getElementById('hint-iso');
const descFormat = document.getElementById('desc-format');

const telLens = document.getElementById('tel-lens');
const telAperture = document.getElementById('tel-aperture');
const telShutter = document.getElementById('tel-shutter');
const telIso = document.getElementById('tel-iso');
const telEv = document.getElementById('tel-ev');

const btnBringVisor = document.getElementById('btn-bring-visor');
const btnSurfaceOrient = document.getElementById('btn-surface-orient');
const btnToggleEv = document.getElementById('btn-toggle-ev');
const btnFlipLcd = document.getElementById('btn-flip-lcd');
const btnAutoPreset = document.getElementById('btn-auto-preset');
const btnCollapseDeck = document.getElementById('btn-collapse-deck');
const deckControlsBody = document.getElementById('deck-controls-body');
const btnArGuide = document.getElementById('btn-ar-guide');
const arInfoDialog = document.getElementById('ar-info-dialog');
const joystickSvg = document.getElementById('exposure-joystick-svg');
const lanQrCanvas = document.getElementById('lan-qr-canvas');
const lanUrlText = document.getElementById('lan-url-text');

SENSOR_FORMATS.forEach((fmt, idx) => {
  const opt = document.createElement('option');
  opt.value = String(idx);
  opt.textContent = fmt.label;
  selectFormat.appendChild(opt);
});

const isLocalDev = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname.startsWith('192.168.');
const lanHost = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') ? '192.168.15.2' : location.hostname;
const targetQrUrl = isLocalDev ? `https://${lanHost}:5174/` : window.location.href;
lanUrlText.textContent = targetQrUrl;
QRCode.toCanvas(lanQrCanvas, targetQrUrl, { width: 168, margin: 1 }).catch(() => {});

// --- 3. WebGL Scene, Camera & Lighting ---
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.2, 55);
camera.position.set(2.1, 4.1, 5.9);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 1.4;
controls.maxDistance = 15.0;
controls.maxPolarAngle = Math.PI * 0.88;
controls.target.set(1.1, 0.95, -0.35);

const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e1b4b, 1.3);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.3);
keyLight.position.set(4.5, 7.5, 5.8);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.2);
rimLight.position.set(-5.0, 3.2, -4.0);
scene.add(rimLight);

const wallBackdrop = new THREE.Mesh(
  new THREE.PlaneGeometry(18, 11),
  new THREE.MeshStandardMaterial({
    color: 0x0d1017,
    roughness: 0.92,
    metalness: 0.05
  })
);
wallBackdrop.position.set(0, 2.35, -1.70);
wallBackdrop.visible = false;
scene.add(wallBackdrop);

// Subtle background dimming scrim that fades in behind the Sony A6700 when "Trazer Visor" is active
const visorScrimMat = new THREE.MeshBasicMaterial({
  color: 0x05080f,
  transparent: true,
  opacity: 0.0,
  depthWrite: false
});
const visorScrimMesh = new THREE.Mesh(new THREE.PlaneGeometry(36, 24), visorScrimMat);
visorScrimMesh.visible = false;
visorScrimMesh.renderOrder = 1;
scene.add(visorScrimMesh);

// --- 4. Instantiate Optical Presets, Viewfinder, Clean Floating Sony A6700 & Workbench ---
const presetTextures = createAllPresetTextures();
const vfEngine = new ViewfinderEngine(presetTextures);
const sonyCamera = new SonyA6700LowPoly(vfEngine.texture);
const workbench = new InfographicWorkbench();

const arAnchorGroup = new THREE.Group();
arAnchorGroup.matrixAutoUpdate = false;
arAnchorGroup.visible = false;
scene.add(arAnchorGroup);

const arBoardMount = new THREE.Group();
const arUnitScale = 1.0 / workbench.boardW;
arBoardMount.scale.setScalar(arUnitScale);
arBoardMount.rotation.x = Math.PI * 0.5;
arAnchorGroup.add(arBoardMount);

scene.add(workbench.group);
scene.add(sonyCamera.root);

const dockedPos = new THREE.Vector3();
const dockedQuat = new THREE.Quaternion();
const dockedScale = new THREE.Vector3(1, 1, 1);

// Interactive gesture states on the Sony A6700 3D object:
// 1. Pinch-to-scale (2 fingers): scales camera cleanly within [0.55 .. 2.15]
let userScaleFactor = 1.0;
// 2. Press-hold & drag rotation offset: allows inspecting body & looking directly into lens iris!
let inspectYawOffset = 0.0;
let inspectPitchOffset = 0.0;

let viewerCamGlide = null;

function glideViewerCameraTo(pos, target) {
  viewerCamGlide = { pos: pos.clone(), target: target.clone() };
}

// --- Automatic Gyroscope Orientation Detection (Mesa vs Parede) for Mobile AR ---
let gyroListenerBound = false;
function handleDeviceOrientation(e) {
  if (appState.envMode !== 'ar' || appState.arTargetLocked) return;
  if (typeof e.beta !== 'number') return;
  // beta ~0..40° => phone tilted down looking at a horizontal desk (Mesa)
  // beta >=45°   => phone held upright facing a vertical wall or computer monitor (Parede)
  const detected = Math.abs(e.beta) < 45 ? 'table' : 'wall';
  if (detected !== appState.surfaceOrientation) {
    appState.surfaceOrientation = detected;
    applyEnvironmentLayout(false);
  }
}

async function enableGyroAutoOrientation() {
  if (gyroListenerBound) return;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const perm = await DeviceOrientationEvent.requestPermission();
      if (perm !== 'granted') return;
    }
    window.addEventListener('deviceorientation', handleDeviceOrientation);
    gyroListenerBound = true;
  } catch {
    // Desktop or restricted sensor context: fallback quietly
  }
}

// MindAR real-time image tracker
const arTracker = new MindARTracker({
  videoEl: arVideo,
  camera,
  onStatus: (msg) => {
    statusBanner.textContent = msg;
  },
  onTargetFound: () => {
    appState.arTargetLocked = true;
    arAnchorGroup.visible = true;
    arBoardMount.add(workbench.group);
    workbench.group.position.set(0, 0, 0);
    workbench.group.rotation.set(0, 0, 0);
    workbench.setTransparentOverlayMode(true);
    workbench.setVisible(true);
    statusBanner.textContent = 'ALVO RASTREADO! Toque na Sony A6700 para trazer o visor, segure para girar ou use 2 dedos para escalar.';
  },
  onTargetLost: () => {
    appState.arTargetLocked = false;
    arAnchorGroup.visible = false;
    workbench.setVisible(false);
    statusBanner.textContent = 'Alvo fora de enquadramento — aponte para a Prancheta 1 cópia ou interaja com a A6700.';
  },
  onMatrixUpdate: (worldMat) => {
    arAnchorGroup.matrix.copy(worldMat);
    arAnchorGroup.updateMatrixWorld(true);

    const anchorPos = workbench.heroAnchorLocal.clone();
    workbench.group.localToWorld(anchorPos);

    const anchorQuat = new THREE.Quaternion();
    const anchorScl = new THREE.Vector3();
    const dummyPos = new THREE.Vector3();
    arAnchorGroup.matrix.decompose(dummyPos, anchorQuat, anchorScl);

    const normalOut = new THREE.Vector3(0, 0, 1).applyQuaternion(anchorQuat);
    const camScale = anchorScl.x * arUnitScale;
    dockedPos.copy(anchorPos).addScaledVector(normalOut, 1.35 * camScale);
    dockedQuat.copy(anchorQuat);
    dockedScale.setScalar(camScale);
  }
});

function applyEnvironmentLayout(animateViewerCam = true) {
  const isWall = appState.surfaceOrientation === 'wall';
  const isAR = appState.envMode === 'ar';

  // Manual Mesa/Parede toggle is only shown in Simulator mode (automatic via gyro/tracking in AR!)
  btnSurfaceOrient.hidden = isAR;
  btnSurfaceOrient.textContent = isWall ? 'Posição: Parede' : 'Posição: Mesa';
  btnSurfaceOrient.classList.toggle('is-wall', isWall);

  if (isAR) {
    wallBackdrop.visible = false;
    controls.enabled = false;

    viewerCamGlide = null;
    camera.position.set(0, 0, 0);
    camera.lookAt(0, 0, -3.5);
    camera.near = 0.2;
    camera.far = 600;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, -3.5);

    if (!appState.arTargetLocked) {
      workbench.setVisible(false);
      dockedPos.set(-0.28, isWall ? 0.12 : -0.04, -3.65);
      dockedQuat.setFromEuler(new THREE.Euler(isWall ? 0.02 : 0.22, -0.30, 0, 'YXZ'));
      dockedScale.setScalar(1.0);
    }
    return;
  }

  if (workbench.group.parent !== scene) {
    scene.add(workbench.group);
  }
  arAnchorGroup.visible = false;
  workbench.setTransparentOverlayMode(false);
  workbench.setVisible(true);
  dockedScale.setScalar(1.0);
  camera.fov = 42;
  camera.near = 0.2;
  camera.far = 55;
  camera.updateProjectionMatrix();
  controls.enabled = !appState.bringVisorToUser;

  if (!isWall) {
    wallBackdrop.visible = false;
    workbench.group.position.set(0, 0, 0);
    workbench.group.rotation.set(0, 0, 0);
    workbench.group.updateMatrixWorld(true);

    const anchorWorld = workbench.heroAnchorLocal.clone();
    workbench.group.localToWorld(anchorWorld);

    dockedPos.set(anchorWorld.x - 0.15, 1.48, anchorWorld.z + 0.15);
    dockedQuat.setFromEuler(new THREE.Euler(0, -0.28, 0));

    if (animateViewerCam) {
      glideViewerCameraTo(new THREE.Vector3(2.1, 4.1, 5.9), new THREE.Vector3(1.1, 0.95, -0.35));
    }
  } else {
    wallBackdrop.visible = true;
    workbench.group.position.set(0, 2.35, -1.60);
    workbench.group.rotation.set(Math.PI * 0.5, 0, 0);
    workbench.group.updateMatrixWorld(true);

    const anchorWorld = workbench.heroAnchorLocal.clone();
    workbench.group.localToWorld(anchorWorld);

    dockedPos.set(anchorWorld.x - 0.26, anchorWorld.y - 0.12, anchorWorld.z + 1.45);
    dockedQuat.setFromEuler(new THREE.Euler(0.02, -0.34, 0));

    if (animateViewerCam) {
      glideViewerCameraTo(new THREE.Vector3(0.55, 2.35, 6.15), new THREE.Vector3(0.35, 2.25, -0.35));
    }
  }
}

const _camForward = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _desiredLcdWorld = new THREE.Vector3();
const _lcdLocalOffset = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3();
const _targetCamQuat = new THREE.Quaternion();
const _targetCamScale = new THREE.Vector3(1, 1, 1);
const _rotYAlign = new THREE.Quaternion();
const _inspectQuat = new THREE.Quaternion();
const _yAxis = new THREE.Vector3(0, 1, 0);

function computeBroughtToViewerTransform(outPos, outQuat, outScale) {
  if (camera.near > 0.35) {
    camera.near = 0.2;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();

  outScale.setScalar(userScaleFactor);

  const safeFov = Math.max(25, Math.min(78, camera.fov || 42));
  const vFovRad = THREE.MathUtils.degToRad(safeFov);
  const tanHalf = Math.tan(vFovRad * 0.5);

  const distForHeight = ((0.94 * userScaleFactor) / 0.45) / (2 * tanHalf);
  const distForWidth = ((1.48 * userScaleFactor) / 0.88) / (2 * tanHalf * Math.max(0.35, camera.aspect));
  const dist = Math.max(1.8, Math.max(distForHeight, distForWidth));

  _camForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
  _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

  const upShift = 0.065 * (2 * dist * tanHalf);
  _desiredLcdWorld
    .copy(camera.position)
    .addScaledVector(_camForward, dist)
    .addScaledVector(_camUp, upShift);

  const hingeAngle = sonyCamera.lcdHinge.rotation.y;
  _rotYAlign.setFromAxisAngle(_yAxis, -hingeAngle);
  _inspectQuat.setFromEuler(new THREE.Euler(inspectPitchOffset, inspectYawOffset, 0, 'YXZ'));

  outQuat.copy(camera.quaternion).multiply(_rotYAlign).multiply(_inspectQuat);

  sonyCamera.getLcdLocalCenter(_lcdLocalOffset);
  _lcdLocalOffset.multiplyScalar(userScaleFactor).applyQuaternion(outQuat);
  outPos.copy(_desiredLcdWorld).sub(_lcdLocalOffset);

  visorScrimMesh.position.copy(camera.position).addScaledVector(_camForward, dist + 2.4 * userScaleFactor);
  visorScrimMesh.quaternion.copy(camera.quaternion);
}

// --- 5. Exposure Triangle Joystick Coupling ---
function applyTriangleJoystickWeights({ wA, wS, wI }) {
  const rec = PRESETS[appState.presetIdx].recommended;
  const baseA = 1 - rec.apertureIdx / (APERTURES.length - 1);
  const baseS = rec.shutterIdx / (SHUTTERS.length - 1);
  const baseI = rec.isoIdx / (ISOS.length - 1);
  const totalBudget = Math.max(0.65, Math.min(2.1, baseA + baseS + baseI));

  const targetANorm = Math.max(0, Math.min(1, wA * totalBudget));
  const targetSNorm = Math.max(0, Math.min(1, wS * totalBudget));
  const targetINorm = Math.max(0, Math.min(1, wI * totalBudget));

  appState.apertureIdx = Math.round((1 - targetANorm) * (APERTURES.length - 1));
  appState.shutterIdx = Math.round(targetSNorm * (SHUTTERS.length - 1));
  appState.isoIdx = Math.round(targetINorm * (ISOS.length - 1));

  refreshAllUI();
}

const hudJoystick = new ExposureTriangleJoystick(joystickSvg, (weights) => {
  applyTriangleJoystickWeights(weights);
  statusBanner.textContent = `Joystick da Exposição → ${APERTURES[appState.apertureIdx].label} · ${SHUTTERS[appState.shutterIdx].label}s · ${ISOS[appState.isoIdx].label}`;
});

// --- 6. UI Sync & Hints ---
function syncRangeCssVars(inputEl, valueText) {
  inputEl.style.setProperty('--attr-min', inputEl.min || '0');
  inputEl.style.setProperty('--attr-max', inputEl.max || '100');
  inputEl.style.setProperty('--control-value', inputEl.value);
  if (valueText) {
    inputEl.setAttribute('aria-valuetext', valueText);
  }
}

function getApertureHint(f) {
  if (f <= 2.8) return 'Diafragma aberto: entra muita luz e desfoca bastante os planos fora de foco.';
  if (f <= 11) return 'Abertura intermediária: nitidez equilibrada e entrada moderada de luz.';
  return 'Diafragma fechado: máxima profundidade de campo, pouca luz (escurece no modo M).';
}

function getShutterHint(seconds) {
  if (seconds <= 1 / 1000) return 'Alta velocidade: congela o salto/ação, mas deixa entrar pouquíssima luz.';
  if (seconds <= 1 / 125) return 'Velocidade intermediária equilibrada para fotos na mão.';
  return 'Longa exposição: entra bastante luz e cria rastro de movimento / água sedosa.';
}

function getIsoHint(iso) {
  if (iso <= 200) return 'ISO baixo: imagem limpa, mas escurece (subexpõe) se faltar luz na cena.';
  if (iso <= 1600) return 'Sensibilidade equilibrada com ótimo alcance dinâmico.';
  return 'ISO elevado: amplifica o brilho (pode estourar para branco) e gera ruído CMOS.';
}

function refreshAllUI() {
  const preset = PRESETS[appState.presetIdx];
  const lens = evaluateFocalSpec(appState.focalMm);
  const aperture = APERTURES[appState.apertureIdx];
  const shutter = SHUTTERS[appState.shutterIdx];
  const iso = ISOS[appState.isoIdx];
  const formatGuide = SENSOR_FORMATS[appState.formatIdx];

  sonyCamera.setLens(lens);
  sonyCamera.setAperture(aperture.f);

  const evStops = vfEngine.applyState({
    preset,
    lens,
    aperture,
    shutter,
    iso,
    formatGuide,
    autoEV: appState.autoEV,
    showHud: appState.showHud
  });

  workbench.syncActiveState(appState, lens);

  const apNorm = 1 - appState.apertureIdx / (APERTURES.length - 1);
  const shNorm = appState.shutterIdx / (SHUTTERS.length - 1);
  const isoNorm = appState.isoIdx / (ISOS.length - 1);
  hudJoystick.syncFromState(apNorm, shNorm, isoNorm, evStops, appState.autoEV);

  sliderLens.value = String(focalMmToSlider(appState.focalMm));
  const lensText = `${lens.mm}mm · ${lens.fovDeg}`;
  outLens.textContent = lensText;
  hintLens.textContent = lens.shortDesc;
  syncRangeCssVars(sliderLens, lens.label);

  document.querySelectorAll('.mini-pill').forEach((pill) => {
    const pillMm = Number(pill.dataset.mm);
    pill.classList.toggle('is-active', Math.abs(pillMm - appState.focalMm) <= (pillMm >= 135 ? 6 : 2));
  });

  sliderAperture.value = String(appState.apertureIdx);
  outAperture.textContent = aperture.label;
  hintAperture.textContent = getApertureHint(aperture.f);
  syncRangeCssVars(sliderAperture, aperture.label);

  sliderShutter.value = String(appState.shutterIdx);
  const shutterText = `${shutter.label}s`;
  outShutter.textContent = shutterText;
  hintShutter.textContent = getShutterHint(shutter.seconds);
  syncRangeCssVars(sliderShutter, shutterText);

  sliderIso.value = String(appState.isoIdx);
  outIso.textContent = iso.label;
  hintIso.textContent = getIsoHint(iso.iso);
  syncRangeCssVars(sliderIso, iso.label);

  selectFormat.value = String(appState.formatIdx);
  descFormat.textContent = formatGuide.desc;

  telLens.textContent = lensText;
  telAperture.textContent = aperture.label;
  telShutter.textContent = shutterText;
  telIso.textContent = iso.label;

  telEv.classList.remove('is-warn', 'is-under');
  if (appState.autoEV) {
    telEv.textContent = 'AUTO-EV (±0.0)';
  } else {
    const sign = evStops >= 0 ? '+' : '';
    telEv.textContent = `MM ${sign}${evStops.toFixed(1)} EV`;
    if (evStops > 1.5) telEv.classList.add('is-warn');
    else if (evStops < -1.5) telEv.classList.add('is-under');
  }

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.preset) === appState.presetIdx);
  });
}

// --- 7. Control Listeners ---
sliderLens.addEventListener('input', () => {
  appState.focalMm = sliderToFocalMm(sliderLens.value);
  refreshAllUI();
});

document.querySelectorAll('.mini-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    appState.focalMm = Number(pill.dataset.mm);
    refreshAllUI();
    statusBanner.textContent = `Objetiva selecionada: ${evaluateFocalSpec(appState.focalMm).label}`;
  });
});

sliderAperture.addEventListener('input', () => {
  appState.apertureIdx = Number(sliderAperture.value);
  refreshAllUI();
});

sliderShutter.addEventListener('input', () => {
  appState.shutterIdx = Number(sliderShutter.value);
  refreshAllUI();
});

sliderIso.addEventListener('input', () => {
  appState.isoIdx = Number(sliderIso.value);
  refreshAllUI();
});

selectFormat.addEventListener('change', () => {
  appState.formatIdx = Number(selectFormat.value);
  refreshAllUI();
});

document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.presetIdx = Number(btn.dataset.preset);
    const rec = PRESETS[appState.presetIdx].recommended;
    appState.focalMm = rec.focalMm;
    appState.apertureIdx = rec.apertureIdx;
    appState.shutterIdx = rec.shutterIdx;
    appState.isoIdx = rec.isoIdx;
    refreshAllUI();
    statusBanner.textContent = `${PRESETS[appState.presetIdx].planeBadge}: ${PRESETS[appState.presetIdx].subtitle}`;
  });
});

btnAutoPreset.addEventListener('click', () => {
  const rec = PRESETS[appState.presetIdx].recommended;
  appState.apertureIdx = rec.apertureIdx;
  appState.shutterIdx = rec.shutterIdx;
  appState.isoIdx = rec.isoIdx;
  refreshAllUI();
  statusBanner.textContent = 'Exposição equilibrada (±0.0 EV) restaurada para esta cena.';
});

btnToggleEv.addEventListener('click', () => {
  appState.autoEV = !appState.autoEV;
  btnToggleEv.setAttribute('aria-pressed', String(appState.autoEV));
  btnToggleEv.textContent = appState.autoEV ? 'Auto-EV (Isolado)' : 'Manual (M)';
  refreshAllUI();
  statusBanner.textContent = appState.autoEV
    ? 'Auto-EV ativo: brilho travado para comparar desfoque, zoom ou movimento.'
    : 'Modo Manual (M): ISO, obturador e abertura escurecem ou estouram a exposição real!';
});

btnFlipLcd.addEventListener('click', () => {
  const folded = sonyCamera.toggleLcdFold();
  btnFlipLcd.setAttribute('aria-pressed', String(folded));
  btnFlipLcd.textContent = folded ? 'LCD Atrás' : 'LCD Lateral';
  statusBanner.textContent = folded
    ? 'LCD articulado encaixado rente às costas da câmera.'
    : 'LCD articulado aberto na lateral da Sony A6700.';
});

function setBringVisor(active) {
  appState.bringVisorToUser = active;
  if (active) {
    inspectYawOffset = 0;
    inspectPitchOffset = 0;
  }
  btnBringVisor.setAttribute('aria-pressed', String(active));
  btnBringVisor.textContent = active ? 'Devolver Câmera' : 'Trazer Visor';

  if (appState.envMode === 'sim') {
    controls.enabled = !active;
  }

  statusBanner.textContent = active
    ? 'Visor em foco! Segure e arraste na câmera para girar e ver o diafragma na lente, ou use pinça (2 dedos) para escalar.'
    : 'A Sony A6700 voltou a flutuar sobre o infográfico.';
}

btnBringVisor.addEventListener('click', () => {
  setBringVisor(!appState.bringVisorToUser);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && appState.bringVisorToUser) {
    setBringVisor(false);
  }
});

btnSurfaceOrient.addEventListener('click', () => {
  appState.surfaceOrientation = appState.surfaceOrientation === 'table' ? 'wall' : 'table';
  applyEnvironmentLayout(true);
  statusBanner.textContent =
    appState.surfaceOrientation === 'wall'
      ? 'Modo Parede (Simulado): infográfico vertical e câmera projetada para frente.'
      : 'Modo Mesa (Simulado): infográfico horizontal e câmera emergindo acima.';
});

btnCollapseDeck.addEventListener('click', () => {
  const isHidden = deckControlsBody.hasAttribute('hidden');
  if (isHidden) {
    deckControlsBody.removeAttribute('hidden');
    btnCollapseDeck.setAttribute('aria-expanded', 'true');
    btnCollapseDeck.textContent = 'Recolher';
  } else {
    deckControlsBody.setAttribute('hidden', '');
    btnCollapseDeck.setAttribute('aria-expanded', 'false');
    btnCollapseDeck.textContent = 'Controles';
  }
});

// --- 8. Environment Modes: Infográfico 3D ('sim') vs Câmera AR MindAR ('ar') ---
async function setEnvMode(mode) {
  appState.envMode = mode;
  document.querySelectorAll('[data-env]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.env === mode);
  });

  if (mode !== 'ar') {
    arTracker.stop();
    appState.arTargetLocked = false;
    applyEnvironmentLayout(true);
    statusBanner.textContent = 'Infográfico 3D: toque na câmera (visor), segure para girar ou clique nos vetores da folha.';
    return;
  }

  await enableGyroAutoOrientation();
  applyEnvironmentLayout(false);
  await arTracker.start('./assets/infografico.mind');
}

document.querySelectorAll('[data-env]').forEach((btn) => {
  btn.addEventListener('click', () => setEnvMode(btn.dataset.env));
});

// --- 9. Native Dialog + Light-Dismiss Fallback ---
btnArGuide.addEventListener('click', () => {
  arInfoDialog.showModal();
});

if (!('closedBy' in HTMLDialogElement.prototype)) {
  arInfoDialog.addEventListener('click', (event) => {
    if (event.target !== arInfoDialog) return;
    const rect = arInfoDialog.getBoundingClientRect();
    const isDialogContent = (
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width
    );
    if (isDialogContent) return;
    arInfoDialog.close();
  });
}

// --- 10. Direct 3-Gesture Camera Interaction + Infographic Vector Hit-Testing ---
// a) Single tap on Sony A6700 -> Brings camera & visor to user! (tap outside returns it)
// b) Press-hold & drag on Sony A6700 -> Spins/inspects camera 3D freely (look inside lens iris!)
// c) Two-finger pinch -> Scales Sony A6700 larger/smaller in its space [0.55x .. 2.15x]!
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
let lastDragPos = { x: 0, y: 0 };
let draggingBoardTriangle = false;
let draggingLensAperture = false;
let interactingWithSony = false;
let didDragSony = false;

const activePointers = new Map();
let lastPinchDist = null;

function setRayFromClient(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
}

function hitsSonyCamera(clientX, clientY) {
  setRayFromClient(clientX, clientY);
  return raycaster.intersectObject(sonyCamera.root, true).length > 0;
}

function raycastBoardUV(clientX, clientY) {
  if (!workbench.group.visible) return null;
  setRayFromClient(clientX, clientY);
  const hits = raycaster.intersectObject(workbench.sheetMesh, false);
  return hits.length > 0 ? hits[0].uv : null;
}

function executeSheetAction(action) {
  if (!action) return;

  if (action.type === 'lens') {
    appState.focalMm = LENSES[action.index].mm;
    statusBanner.textContent = `Infográfico (Vetor Objetiva) → ${LENSES[action.index].label}`;
  } else if (action.type === 'format') {
    appState.formatIdx = appState.formatIdx === action.index ? 0 : action.index;
    statusBanner.textContent = `Infográfico (Vetor Sensor) → ${SENSOR_FORMATS[appState.formatIdx].label}`;
  } else if (action.type === 'aperture' || action.type === 'lensApertureBar') {
    appState.apertureIdx = action.index;
    statusBanner.textContent =
      action.type === 'lensApertureBar'
        ? `Anel Vertical da Objetiva → Diafragma ${APERTURES[action.index].label} (olhe dentro da lente 3D!)`
        : `Infográfico → Diafragma ${APERTURES[action.index].label}`;
  } else if (action.type === 'shutter') {
    appState.shutterIdx = action.index;
    statusBanner.textContent = `Infográfico → Obturador ${SHUTTERS[action.index].label}s`;
  } else if (action.type === 'iso') {
    appState.isoIdx = action.index;
    statusBanner.textContent = `Infográfico → ${ISOS[action.index].label}`;
  } else if (action.type === 'triangleJoystick') {
    applyTriangleJoystickWeights(action.weights);
    statusBanner.textContent = `Triângulo no Infográfico → ${APERTURES[appState.apertureIdx].label} · ${SHUTTERS[appState.shutterIdx].label}s · ${ISOS[appState.isoIdx].label}`;
    return;
  }

  refreshAllUI();
}

canvas.addEventListener('pointerdown', (e) => {
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (activePointers.size === 2) {
    const pts = [...activePointers.values()];
    lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    interactingWithSony = false;
    controls.enabled = false;
    return;
  }

  downPos = { x: e.clientX, y: e.clientY };
  lastDragPos = { x: e.clientX, y: e.clientY };
  didDragSony = false;

  // Priority 1: Direct touch/hold/drag on the 3D Sony A6700!
  if (hitsSonyCamera(e.clientX, e.clientY)) {
    interactingWithSony = true;
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    return;
  }

  if (appState.bringVisorToUser) return;

  // Priority 2: Direct drag on Exposure Triangle OR Vertical Aperture Ring on Objetivas lens!
  const uv = raycastBoardUV(e.clientX, e.clientY);
  if (uv) {
    const hit = workbench.resolveSheetHit(uv);
    if (hit && hit.type === 'triangleJoystick') {
      draggingBoardTriangle = true;
      controls.enabled = false;
      executeSheetAction(hit);
    } else if (hit && hit.type === 'lensApertureBar') {
      draggingLensAperture = true;
      controls.enabled = false;
      executeSheetAction(hit);
    }
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  // Gesture (c): Two-finger pinch scales the Sony A6700 3D object larger or smaller in its space!
  if (activePointers.size === 2) {
    const pts = [...activePointers.values()];
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    if (lastPinchDist && lastPinchDist > 10) {
      const ratio = dist / lastPinchDist;
      userScaleFactor = Math.max(0.55, Math.min(2.15, userScaleFactor * ratio));
      statusBanner.textContent = `Escala da Sony A6700: ${Math.round(userScaleFactor * 100)}%`;
    }
    lastPinchDist = dist;
    return;
  }

  // Gesture (b): Press-hold & drag on Sony A6700 rotates/inspects the 3D camera freely!
  if (interactingWithSony) {
    const dx = e.clientX - lastDragPos.x;
    const dy = e.clientY - lastDragPos.y;
    if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 5) {
      didDragSony = true;
    }
    lastDragPos = { x: e.clientX, y: e.clientY };
    inspectYawOffset += dx * 0.010;
    inspectPitchOffset = Math.max(-1.1, Math.min(1.1, inspectPitchOffset + dy * 0.008));
    return;
  }

  if (appState.bringVisorToUser) {
    canvas.style.cursor = hitsSonyCamera(e.clientX, e.clientY) ? 'grab' : 'pointer';
    return;
  }

  const uv = raycastBoardUV(e.clientX, e.clientY);
  if (draggingBoardTriangle && uv) {
    const [u, v] = [uv.x, 1.0 - uv.y];
    const xPt = -3329.753839 + u * 1190.551147;
    const yPt = -400.611048 + v * 841.889832;
    executeSheetAction({
      type: 'triangleJoystick',
      weights: workbench.computeBarycentricWeights(xPt, yPt)
    });
    return;
  }

  if (draggingLensAperture && uv) {
    const hit = workbench.resolveSheetHit(uv);
    if (hit && hit.type === 'lensApertureBar') {
      executeSheetAction(hit);
    }
    return;
  }

  if (hitsSonyCamera(e.clientX, e.clientY)) {
    canvas.style.cursor = 'pointer';
    return;
  }
  if (!uv) {
    canvas.style.cursor = 'grab';
    return;
  }
  const hit = workbench.resolveSheetHit(uv);
  canvas.style.cursor = hit ? 'pointer' : 'grab';
});

function endPointerInteraction(e) {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) {
    lastPinchDist = null;
    if (appState.envMode === 'sim' && !appState.bringVisorToUser) {
      controls.enabled = true;
    }
  }

  if (interactingWithSony) {
    interactingWithSony = false;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    if (appState.envMode === 'sim' && !appState.bringVisorToUser) {
      controls.enabled = true;
    }
    // Gesture (a): Single clean tap on the Sony A6700 brings the visor right to you!
    if (!didDragSony && !appState.bringVisorToUser) {
      setBringVisor(true);
    }
    return;
  }

  if (draggingBoardTriangle || draggingLensAperture) {
    draggingBoardTriangle = false;
    draggingLensAperture = false;
    controls.enabled = appState.envMode === 'sim' && !appState.bringVisorToUser;
    return;
  }

  const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  if (dist > 6) return;

  // Tapping outside the Sony A6700 while Visor is brought forward returns the camera to the infographic
  if (appState.bringVisorToUser) {
    setBringVisor(false);
    return;
  }

  const uv = raycastBoardUV(e.clientX, e.clientY);
  if (!uv) return;
  const action = workbench.resolveSheetHit(uv);
  executeSheetAction(action);
}

canvas.addEventListener('pointerup', endPointerInteraction);
canvas.addEventListener('pointercancel', (e) => {
  activePointers.delete(e.pointerId);
  lastPinchDist = null;
  interactingWithSony = false;
  draggingBoardTriangle = false;
  draggingLensAperture = false;
  if (appState.envMode === 'sim') {
    controls.enabled = !appState.bringVisorToUser;
  }
});

// --- 11. Resize & Render Loop ---
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (appState.envMode === 'ar') {
    arTracker.syncProjection();
  }
});

applyEnvironmentLayout(false);
sonyCamera.root.position.copy(dockedPos);
sonyCamera.root.quaternion.copy(dockedQuat);
refreshAllUI();

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (appState.envMode === 'sim') {
    if (viewerCamGlide && !appState.bringVisorToUser) {
      const step = Math.min(1, dt * 7.5);
      camera.position.lerp(viewerCamGlide.pos, step);
      controls.target.lerp(viewerCamGlide.target, step);
      if (
        camera.position.distanceTo(viewerCamGlide.pos) < 0.015 &&
        controls.target.distanceTo(viewerCamGlide.target) < 0.015
      ) {
        viewerCamGlide = null;
      }
    }
    if (controls.enabled) {
      controls.update();
    }
  }

  sonyCamera.update(dt);

  const flyLerp = Math.min(1, dt * 8.5);
  if (appState.bringVisorToUser) {
    computeBroughtToViewerTransform(_targetCamPos, _targetCamQuat, _targetCamScale);
    sonyCamera.root.position.lerp(_targetCamPos, flyLerp);
    sonyCamera.root.quaternion.slerp(_targetCamQuat, flyLerp);
    sonyCamera.root.scale.lerp(_targetCamScale, flyLerp);

    visorScrimMesh.visible = true;
    visorScrimMat.opacity += (0.72 - visorScrimMat.opacity) * flyLerp;
  } else {
    _targetCamPos.copy(dockedPos);
    // Pleasant gentle floating hover up & down (no orange ring or projection stem!)
    if (appState.envMode === 'sim') {
      if (appState.surfaceOrientation === 'table') {
        _targetCamPos.y += Math.sin(elapsed * 1.8) * 0.04;
      } else {
        _targetCamPos.z += Math.sin(elapsed * 1.8) * 0.04;
      }
    } else {
      _targetCamPos.y += Math.sin(elapsed * 1.8) * 0.025;
    }

    _inspectQuat.setFromEuler(new THREE.Euler(inspectPitchOffset, inspectYawOffset, 0, 'YXZ'));
    _targetCamQuat.copy(dockedQuat).multiply(_inspectQuat);
    _targetCamScale.copy(dockedScale).multiplyScalar(userScaleFactor);

    const followRate = appState.arTargetLocked ? Math.min(1, dt * 18.0) : flyLerp;
    sonyCamera.root.position.lerp(_targetCamPos, followRate);
    sonyCamera.root.quaternion.slerp(_targetCamQuat, followRate);
    sonyCamera.root.scale.lerp(_targetCamScale, followRate);

    visorScrimMat.opacity += (0.0 - visorScrimMat.opacity) * flyLerp;
    visorScrimMesh.visible = visorScrimMat.opacity > 0.01;
  }

  workbench.update(elapsed);
  renderer.setClearColor(0x000000, 0.0);
  vfEngine.render(renderer, dt, elapsed);
  renderer.render(scene, camera);
}

animate();
