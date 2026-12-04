import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import QRCode from 'qrcode';
import {
  LENSES,
  APERTURES,
  SHUTTERS,
  ISOS,
  SENSOR_FORMATS,
  PRESETS,
  sliderToFocalMm,
  focalMmToSlider,
  evaluateFocalSpec,
  computeEquivalentMm,
  evaluateShotDiagnosis
} from './data/cameraSpecs.js';
import { createAllPresetTextures } from './presets/sceneGenerator.js';
import { ViewfinderEngine } from './optical/ViewfinderEngine.js';
import { SonyA6700LowPoly } from './scene/SonyA6700LowPoly.js';
import { InfographicWorkbench } from './scene/InfographicWorkbench.js';
import { ExposureTriangleJoystick } from './ui/ExposureTriangleJoystick.js';
import { MindARTracker } from './ar/MindARTracker.js';

// Strict local-only simulator gate: GitHub Pages production runs strictly AR-only for physical infographic
const allowSimulator =
  Boolean(import.meta.env.DEV) ||
  location.hostname === 'localhost' ||
  location.hostname === '127.0.0.1' ||
  location.hostname.startsWith('192.168.');

// --- 1. Application Operational State ---
const appState = {
  envMode: allowSimulator ? 'sim' : 'ar',
  bringVisorToUser: false,
  sensorInspectActive: false,
  arTargetLocked: false,
  gridVisible: false,
  soundEnabled: true,
  presetIdx: 0,
  focalMm: 135,
  apertureIdx: 2,  // f/2.8
  shutterIdx: 4,   // 1/250
  isoIdx: 3,       // ISO 800
  formatIdx: 4,    // Native α6700 APS-C
  sensorCropMode: 'overlay', // 'overlay' | 'fill'
  autoEV: false,
  showHud: true
};

let lastTouchedExposure = 'aperture';
let toastTimer = null;
let arLockReticleTimer = null;
let arHoldTimer = null;
let arHoldActive = false;
let arHasEverLocked = false;
let arFullLostAt = 0;
let arHasSmoothPose = false;
let pendingArEmergence = false;
let fullscreenDismissedByUser = false;
let lastFullscreenState = false;
let audioCtx = null;

const AR_HOLD_GRACE_MS = 6000;
const _arRawPos = new THREE.Vector3();
const _arRawQuat = new THREE.Quaternion();
const _arRawScl = new THREE.Vector3();
const _arSmoothPos = new THREE.Vector3();
const _arSmoothQuat = new THREE.Quaternion();
const _arUnitScl = new THREE.Vector3(1, 1, 1);

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function hapticTick(ms = 6) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Ignore vibration errors in unsupported browsers
  }
}

// --- Synthesized Mechanical Leica/Sony Detents & Focal-Plane Shutter Snap ---
function ensureAudioCtx() {
  if (!appState.soundEnabled) return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playMechanicalTick() {
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.012);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp((-i / len) * 6.0);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.Q.setValueAtTime(3.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.012);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  } catch {
    // Silent fallback when audio is blocked
  }
}

function playShutterSnap() {
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    [0, 0.022].forEach((offset, idx) => {
      const now = ctx.currentTime + offset;
      const len = Math.floor(ctx.sampleRate * 0.024);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp((-i / len) * 4.8);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(idx === 0 ? 1850 : 1450, now);
      filter.Q.setValueAtTime(1.8, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(idx === 0 ? 0.11 : 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
    });
  } catch {
    // Silent fallback
  }
}

// --- 2. DOM References ---
const canvas = document.getElementById('webgl-canvas');
const arVideo = document.getElementById('ar-video');
const statusBanner = document.getElementById('status-banner');
const bottomDeck = document.getElementById('bottom-deck');

const vfHudOverlay = document.getElementById('vf-hud-overlay');
const vfThirdsGrid = document.getElementById('vf-thirds-grid');
const vfLevelBar = document.getElementById('vf-level-bar');
const vfLevelDeg = document.getElementById('vf-level-deg');
const topSpecPill = document.getElementById('top-spec-pill');

const arLaunchGate = document.getElementById('ar-launch-gate');
const gatePermissionError = document.getElementById('gate-permission-error');
const btnStartArGate = document.getElementById('btn-start-ar-gate');
const btnGateGuide = document.getElementById('btn-gate-guide');

const arScanReticle = document.getElementById('ar-scan-reticle');
const reticleHint = document.getElementById('reticle-hint');
const envSwitch = document.getElementById('env-switch');
const arCamBadge = document.getElementById('ar-cam-badge');
const arCamState = document.getElementById('ar-cam-state');
const arCamDot = arCamBadge.querySelector('.rec-dot');

const histCanvas = document.getElementById('hud-histogram');
const histCtx = histCanvas.getContext('2d');

const sliderLens = document.getElementById('slider-lens');
const sliderAperture = document.getElementById('slider-aperture');
const sliderShutter = document.getElementById('slider-shutter');
const sliderIso = document.getElementById('slider-iso');
const sensorChipsWrap = document.getElementById('sensor-chips');

const outLens = document.getElementById('out-lens');
const outAperture = document.getElementById('out-aperture');
const outShutter = document.getElementById('out-shutter');
const outIso = document.getElementById('out-iso');

const hintLens = document.getElementById('hint-lens');
const descFormat = document.getElementById('desc-format');
const sensorMetaBadge = document.getElementById('sensor-meta-badge');
const exposureLiveHint = document.getElementById('exposure-live-hint');

const telPreset = document.getElementById('tel-preset');
const telLens = document.getElementById('tel-lens');
const telExposureCompact = document.getElementById('tel-exposure-compact');
const telIso = document.getElementById('tel-iso');
const telEv = document.getElementById('tel-ev');

const drawerEvPill = document.getElementById('drawer-ev-pill');
const evMeterPin = document.getElementById('ev-meter-pin');
const btnDrawerEv = document.getElementById('btn-drawer-ev');
const btnDrawerReset = document.getElementById('btn-drawer-reset');

const triReadoutA = document.getElementById('tri-readout-a');
const triReadoutS = document.getElementById('tri-readout-s');
const triReadoutI = document.getElementById('tri-readout-i');
const triReadoutEv = document.getElementById('tri-readout-ev');
const btnTriReset = document.getElementById('btn-tri-reset');

const btnBringVisor = document.getElementById('btn-bring-visor');
const labelBringVisor = document.getElementById('label-bring-visor');
const btnInspectSensor = document.getElementById('btn-inspect-sensor');
const btnSceneInspectSensor = document.getElementById('btn-scene-inspect-sensor');
const visorQuickBar = document.getElementById('visor-quick-bar');
const btnQuickLcd = document.getElementById('btn-quick-lcd');
const btnQuickSensor = document.getElementById('btn-quick-sensor');
const btnQuickReturn = document.getElementById('btn-quick-return');
const btnShutterClick = document.getElementById('btn-shutter-click');

const btnOptionsMenu = document.getElementById('btn-options-menu');
const optionsPopover = document.getElementById('camera-options-popover');
const btnToggleEv = document.getElementById('btn-toggle-ev');
const labelToggleEv = document.getElementById('label-toggle-ev');
const btnFlipLcd = document.getElementById('btn-flip-lcd');
const labelFlipLcd = document.getElementById('label-flip-lcd');
const btnAutoPreset = document.getElementById('btn-auto-preset');
const btnToggleGrid = document.getElementById('btn-toggle-grid');
const labelToggleGrid = document.getElementById('label-toggle-grid');
const btnToggleSound = document.getElementById('btn-toggle-sound');
const labelToggleSound = document.getElementById('label-toggle-sound');
const btnPopFullscreen = document.getElementById('btn-pop-fullscreen');
const labelPopFullscreen = document.getElementById('label-pop-fullscreen');
const btnReplayEmergence = document.getElementById('btn-replay-emergence');

const dockTablist = document.getElementById('dock-tablist');
const dockTabs = [...dockTablist.querySelectorAll('.dock-tab[role="tab"]')];
const tabPanels = {
  scene: document.getElementById('panel-scene'),
  lens: document.getElementById('panel-lens'),
  exposure: document.getElementById('panel-exposure'),
  triangle: document.getElementById('panel-triangle')
};
const deckControlsBody = document.getElementById('deck-controls-body');
const btnCollapseDeck = document.getElementById('btn-collapse-deck');

const btnArGuide = document.getElementById('btn-ar-guide');
const arInfoDialog = document.getElementById('ar-info-dialog');
const joystickSvg = document.getElementById('exposure-joystick-svg');
const lanQrCanvas = document.getElementById('lan-qr-canvas');
const lanUrlText = document.getElementById('lan-url-text');

function showToast(message, { sticky = false } = {}) {
  statusBanner.textContent = message;
  statusBanner.classList.remove('is-hidden');
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (!sticky) {
    toastTimer = setTimeout(() => {
      statusBanner.classList.add('is-hidden');
    }, 3400);
  }
}

// Build tactile monochrome sensor format chip strip replacing generic <select>
SENSOR_FORMATS.forEach((fmt, idx) => {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'sensor-chip';
  chip.dataset.formatIdx = String(idx);
  chip.textContent = fmt.shortLabel;
  chip.addEventListener('click', () => {
    appState.formatIdx = idx;
    hapticTick(7);
    playMechanicalTick();
    refreshAllUI();
    showToast(`Sensor: ${fmt.shortLabel} (${fmt.dimLabel}, corte ${fmt.cropFactor.toFixed(2)}×)`);
  });
  sensorChipsWrap.appendChild(chip);
});

const lanHost = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') ? '192.168.15.2' : location.hostname;
const targetQrUrl = allowSimulator ? `https://${lanHost}:5174/` : window.location.href;
lanUrlText.textContent = targetQrUrl;
QRCode.toCanvas(lanQrCanvas, targetQrUrl, { width: 168, margin: 1 }).catch(() => {});

// --- 3. Fullscreen & Viewport Adaptation on User Interaction ---
function isFullscreenActive() {
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
}

function requestImmersiveFullscreen({ force = false } = {}) {
  if (isFullscreenActive()) return;
  if (!force && fullscreenDismissedByUser) return;

  const rootEl = document.documentElement;
  const reqFn = rootEl.requestFullscreen || rootEl.webkitRequestFullscreen;
  if (!reqFn) return;

  try {
    const res = reqFn.call(rootEl, { navigationUI: 'hide' });
    if (res && typeof res.catch === 'function') {
      res.catch(() => {});
    }
  } catch {
    try {
      const res2 = reqFn.call(rootEl);
      if (res2 && typeof res2.catch === 'function') {
        res2.catch(() => {});
      }
    } catch {
      // Graceful silent no-op when browser disallows fullscreen
    }
  }
}

function exitImmersiveFullscreen() {
  fullscreenDismissedByUser = true;
  const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
  if (!exitFn || !isFullscreenActive()) return;
  try {
    const res = exitFn.call(document);
    if (res && typeof res.catch === 'function') {
      res.catch(() => {});
    }
  } catch {
    // ignore
  }
}

function toggleImmersiveFullscreen() {
  if (isFullscreenActive()) {
    exitImmersiveFullscreen();
  } else {
    fullscreenDismissedByUser = false;
    requestImmersiveFullscreen({ force: true });
  }
  closeOptionsPopover();
}

function syncFullscreenUI() {
  const active = isFullscreenActive();
  if (lastFullscreenState && !active) {
    fullscreenDismissedByUser = true;
  }
  lastFullscreenState = active;

  btnPopFullscreen.setAttribute('aria-pressed', String(active));
  labelPopFullscreen.textContent = active ? 'Sair' : 'Ativar';
  handleViewportResize();
}

document.addEventListener('fullscreenchange', syncFullscreenUI);
document.addEventListener('webkitfullscreenchange', syncFullscreenUI);

// Automatically expand into fullscreen on first click inside experience
document.addEventListener(
  'click',
  (e) => {
    if (fullscreenDismissedByUser || isFullscreenActive()) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (
      target.closest('#btn-pop-fullscreen') ||
      target.closest('#btn-gate-guide') ||
      target.closest('dialog')
    ) {
      return;
    }
    requestImmersiveFullscreen();
  },
  { capture: true }
);

btnPopFullscreen.addEventListener('click', () => {
  hapticTick(8);
  playMechanicalTick();
  toggleImmersiveFullscreen();
});

// --- 4. WebGL Scene, Studio Lighting & Environment ---
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();

const pmremGenerator = new THREE.PMREMGenerator(renderer);
const roomEnvTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = roomEnvTex;
pmremGenerator.dispose();

const isInitialPortrait = window.innerWidth / Math.max(1, window.innerHeight) < 0.85;
const camera = new THREE.PerspectiveCamera(
  isInitialPortrait ? 48 : 42,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.2,
  55
);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 1.4;
controls.maxDistance = 16.0;
controls.maxPolarAngle = Math.PI * 0.88;

const hemiLight = new THREE.HemisphereLight(0xf4f4f2, 0x18181b, 1.15);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfffcf7, 2.25);
keyLight.position.set(4.5, 7.5, 5.8);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0xe4e4e7, 1.15);
rimLight.position.set(-5.0, 3.2, -4.0);
scene.add(rimLight);

const visorScrimMat = new THREE.MeshBasicMaterial({
  color: 0x070708,
  transparent: true,
  opacity: 0.0,
  depthWrite: false
});
const visorScrimMesh = new THREE.Mesh(new THREE.PlaneGeometry(36, 24), visorScrimMat);
visorScrimMesh.visible = false;
visorScrimMesh.renderOrder = 1;
scene.add(visorScrimMesh);

// --- 5. Instantiate Optical Presets, Viewfinder, Sony α6700 & Workbench ---
const presetTextures = createAllPresetTextures();
const vfEngine = new ViewfinderEngine(presetTextures);
const sonyCamera = new SonyA6700LowPoly(vfEngine.texture);
const workbench = new InfographicWorkbench({ loadSimulatedSheet: allowSimulator });

const arAnchorGroup = new THREE.Group();
arAnchorGroup.matrixAutoUpdate = false;
arAnchorGroup.visible = false;
scene.add(arAnchorGroup);

const arBoardMount = new THREE.Group();
// MindARTracker normalizes target coordinates into exact workbench world units (scale = 1.0)
arBoardMount.scale.setScalar(1.0);
arBoardMount.rotation.x = Math.PI * 0.5;
arAnchorGroup.add(arBoardMount);

scene.add(workbench.group);
scene.add(sonyCamera.root);

const dockedPos = new THREE.Vector3();
const dockedQuat = new THREE.Quaternion();
const dockedScale = new THREE.Vector3(1, 1, 1);

const lastAnchorPos = new THREE.Vector3();
const lastAnchorNormal = new THREE.Vector3(0, 1, 0);
let lastAnchorScale = 1.0;
let emergenceAnim = null;

let userScaleFactor = 1.0;
let inspectYawOffset = 0.0;
let inspectPitchOffset = 0.0;
let viewerCamGlide = null;

function glideViewerCameraTo(pos, target) {
  viewerCamGlide = { pos: pos.clone(), target: target.clone() };
}

function isCompactMobileViewport() {
  return window.matchMedia('(max-width: 767px), (max-height: 540px)').matches;
}

function getSimCameraPose() {
  const vh = window.visualViewport?.height ?? window.innerHeight;
  if (camera.aspect < 0.85) {
    return { fov: 48, pos: new THREE.Vector3(2.95, 6.25, 10.8), target: new THREE.Vector3(2.08, 0.80, -0.15) };
  }
  if (camera.aspect >= 1.85 || vh <= 520) {
    // Wide horizontal / mobile landscape framing: centers the entire A3 landscape sheet & Sony α6700 cleanly
    return { fov: 39, pos: new THREE.Vector3(0.95, 4.45, 6.45), target: new THREE.Vector3(0.42, 0.76, -0.12) };
  }
  return { fov: 42, pos: new THREE.Vector3(2.2, 4.15, 6.0), target: new THREE.Vector3(1.25, 0.95, -0.30) };
}

const initialPose = getSimCameraPose();
camera.fov = initialPose.fov;
camera.position.copy(initialPose.pos);
camera.updateProjectionMatrix();
controls.target.copy(initialPose.target);

// --- Electronic Horizon Level Indicator from Mobile Gyroscope (Portrait + Landscape aware!) ---
let gyroListenerBound = false;
function handleDeviceOrientation(e) {
  if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
  const rawAngle = window.screen?.orientation?.angle ?? (typeof window.orientation === 'number' ? window.orientation : 0);
  const angle = ((rawAngle % 360) + 360) % 360;

  let roll;
  if (angle === 90) {
    roll = e.beta;
  } else if (angle === 270) {
    roll = -e.beta;
  } else if (angle === 180) {
    roll = -e.gamma;
  } else {
    roll = Math.abs(e.beta) > 65 ? e.gamma * 0.4 : e.gamma;
  }

  const clamped = Math.max(-28, Math.min(28, roll));
  vfLevelBar.style.transform = `rotate(${clamped.toFixed(1)}deg)`;
  vfLevelBar.classList.toggle('is-level', Math.abs(clamped) <= 2.2);
  if (vfLevelDeg) {
    vfLevelDeg.textContent = `${Math.round(clamped)}°`;
  }
}

async function enableGyroLevel() {
  if (gyroListenerBound) return;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const perm = await DeviceOrientationEvent.requestPermission();
      if (perm !== 'granted') return;
    }
    window.addEventListener('deviceorientation', handleDeviceOrientation);
    gyroListenerBound = true;
  } catch {
    // Fallback quietly when sensor is unavailable
  }
}

// --- AR Visibility & Emergence Choreography ---
function isArAnchorActive() {
  return appState.arTargetLocked || arHoldActive;
}

function syncArVisibilityState() {
  if (appState.envMode === 'sim') {
    sonyCamera.root.visible = true;
    bottomDeck.classList.remove('is-ar-waiting');
    return;
  }
  const isAnyFocus = appState.bringVisorToUser || appState.sensorInspectActive;
  const visible = isArAnchorActive() || isAnyFocus;
  sonyCamera.root.visible = visible;
  bottomDeck.classList.toggle('is-ar-waiting', !visible);
}

function clearArHoldState() {
  if (arHoldTimer) {
    clearTimeout(arHoldTimer);
    arHoldTimer = null;
  }
  arHoldActive = false;
  arCamBadge.classList.remove('is-hold');
}

function finalizeArTargetLoss() {
  clearArHoldState();
  appState.arTargetLocked = false;
  pendingArEmergence = false;
  arHasSmoothPose = false;
  arFullLostAt = performance.now();
  if (arLockReticleTimer) clearTimeout(arLockReticleTimer);
  arCamState.textContent = 'SCAN';
  arCamDot.style.background = '#8e8e93';
  arCamBadge.classList.remove('is-locked', 'is-hold');
  vfHudOverlay.classList.remove('is-ar-locked');
  arAnchorGroup.visible = false;
  workbench.setVisible(false);

  if (!(appState.bringVisorToUser || appState.sensorInspectActive)) {
    arScanReticle.classList.remove('is-locked');
    reticleHint.textContent = 'ENQUADRE O INFOGRÁFICO IMPRESSO';
    arScanReticle.removeAttribute('hidden');
    emergenceAnim = null;
  }

  syncArVisibilityState();
  showToast('Enquadre o cartaz Luz, Câmera, Ação para ancorar a α6700.', { sticky: true });
}

function startCameraEmergence() {
  workbench.triggerEmergencePulse();
  sonyCamera.triggerEmergence({ reducedMotion: prefersReducedMotion.matches });

  if (prefersReducedMotion.matches) {
    emergenceAnim = null;
    sonyCamera.root.position.copy(dockedPos);
    sonyCamera.root.quaternion.copy(dockedQuat);
    sonyCamera.root.scale.copy(dockedScale).multiplyScalar(userScaleFactor);
    return;
  }

  emergenceAnim = { progress: 0.0, duration: 0.95 };
  sonyCamera.root.position.copy(lastAnchorPos);
  sonyCamera.root.quaternion.copy(dockedQuat);
  sonyCamera.root.scale.copy(dockedScale).multiplyScalar(0.14 * userScaleFactor);
}

// MindAR Real-Time Image Tracker (Normalized 1:1 workbench units + Pose Hold on partial framing)
const arTracker = new MindARTracker({
  videoEl: arVideo,
  camera,
  worldWidth: workbench.boardW,
  onStatus: (msg) => {
    const isStickyMsg = /Enquadre|Aponte|Solicitando|Calibrando/i.test(msg);
    showToast(msg, { sticky: isStickyMsg });
  },
  onTargetFound: () => {
    const resumingFromHold = arHoldActive;
    clearArHoldState();
    appState.arTargetLocked = true;

    const shouldPlayEmergence = !resumingFromHold && (!arHasEverLocked || (performance.now() - arFullLostAt) > 4500);
    pendingArEmergence = shouldPlayEmergence;
    arHasEverLocked = true;

    arCamState.textContent = 'LOCK';
    arCamDot.style.background = '#e52b2b';
    arCamBadge.classList.add('is-locked');
    vfHudOverlay.classList.add('is-ar-locked');

    if (arLockReticleTimer) clearTimeout(arLockReticleTimer);
    if (resumingFromHold) {
      arScanReticle.setAttribute('hidden', '');
      arScanReticle.classList.remove('is-locked');
    } else {
      arScanReticle.classList.add('is-locked');
      reticleHint.textContent = '● TRACKING ACTIVE';
      arLockReticleTimer = setTimeout(() => {
        if (isArAnchorActive()) {
          arScanReticle.setAttribute('hidden', '');
          arScanReticle.classList.remove('is-locked');
        }
      }, 280);
    }

    if (workbench.group.parent !== arBoardMount) {
      arBoardMount.add(workbench.group);
    }
    workbench.group.position.set(0, 0, 0);
    workbench.group.rotation.set(0, 0, 0);
    workbench.setTransparentOverlayMode(true);
    workbench.setVisible(true);
    arAnchorGroup.visible = true;

    if (shouldPlayEmergence) {
      hapticTick(18);
      playMechanicalTick();
      sonyCamera.root.scale.setScalar(0.001);
      showToast('Cartaz reconhecido — toque nos arcos ao redor da câmera ou na α6700.');
    }
    syncArVisibilityState();
  },
  onTargetLost: () => {
    appState.arTargetLocked = false;
    pendingArEmergence = false;
    if (arLockReticleTimer) clearTimeout(arLockReticleTimer);

    // Keep 3D camera + vector selections anchored smoothly during partial framing (HOLD mode)
    if (arHasSmoothPose) {
      arHoldActive = true;
      arCamState.textContent = 'HOLD';
      arCamDot.style.background = '#f4f4f2';
      arCamBadge.classList.remove('is-locked');
      arCamBadge.classList.add('is-hold');
      vfHudOverlay.classList.remove('is-ar-locked');
      arAnchorGroup.visible = true;
      workbench.setVisible(true);
      syncArVisibilityState();

      if (arHoldTimer) clearTimeout(arHoldTimer);
      arHoldTimer = setTimeout(() => {
        if (!appState.arTargetLocked && !(appState.bringVisorToUser || appState.sensorInspectActive)) {
          finalizeArTargetLoss();
        }
      }, AR_HOLD_GRACE_MS);

      showToast('Âncora mantida — controles e seleções seguem ativos.');
      return;
    }

    finalizeArTargetLoss();
  },
  onMatrixUpdate: (worldMat) => {
    worldMat.decompose(_arRawPos, _arRawQuat, _arRawScl);

    // Reject impossible depth outliers (single-frame homography spikes)
    if (
      !Number.isFinite(_arRawPos.x) ||
      !Number.isFinite(_arRawPos.y) ||
      !Number.isFinite(_arRawPos.z) ||
      _arRawPos.z > -0.8 ||
      _arRawPos.z < -220
    ) {
      return;
    }

    if (!arHasSmoothPose) {
      _arSmoothPos.copy(_arRawPos);
      _arSmoothQuat.copy(_arRawQuat);
      arHasSmoothPose = true;
    } else {
      // Adaptive exponential filter: steady when holding phone still, crisp when panning/pulling back
      const moveDist = _arSmoothPos.distanceTo(_arRawPos);
      const posAlpha = moveDist > 1.8 ? 0.52 : moveDist > 0.35 ? 0.34 : 0.22;
      const rotAlpha = moveDist > 1.2 ? 0.45 : 0.26;
      _arSmoothPos.lerp(_arRawPos, posAlpha);
      _arSmoothQuat.slerp(_arRawQuat, rotAlpha);
    }

    arAnchorGroup.matrix.compose(_arSmoothPos, _arSmoothQuat, _arUnitScl);
    arAnchorGroup.updateMatrixWorld(true);

    const anchorPos = workbench.heroAnchorLocal.clone();
    workbench.group.localToWorld(anchorPos);

    const normalOut = new THREE.Vector3(0, 0, 1).applyQuaternion(_arSmoothQuat).normalize();
    const camScale = 1.0;

    lastAnchorPos.copy(anchorPos);
    lastAnchorNormal.copy(normalOut);
    lastAnchorScale = camScale;

    // Rest Sony α6700 cleanly hovering right in front of the printed camera at exact 1:1 scale
    dockedPos.copy(anchorPos).addScaledVector(normalOut, 1.32);
    dockedQuat.copy(_arSmoothQuat);
    dockedScale.setScalar(camScale);

    if (pendingArEmergence) {
      pendingArEmergence = false;
      startCameraEmergence();
    }
  }
});

function applyEnvironmentLayout(animateViewerCam = true) {
  const isAR = appState.envMode === 'ar';

  if (isAR) {
    controls.enabled = false;
    viewerCamGlide = null;
    camera.position.set(0, 0, 0);
    camera.lookAt(0, 0, -3.5);
    camera.near = 0.2;
    camera.far = 500;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, -3.5);
    if (arTracker.isRunning) {
      arTracker.syncProjection();
    }

    if (!isArAnchorActive()) {
      arAnchorGroup.visible = false;
      workbench.setVisible(false);
    }
    syncArVisibilityState();
    return;
  }

  if (workbench.group.parent !== scene) {
    scene.add(workbench.group);
  }
  arAnchorGroup.visible = false;
  workbench.setTransparentOverlayMode(!allowSimulator);
  workbench.setVisible(allowSimulator);
  dockedScale.setScalar(1.0);
  lastAnchorNormal.set(0, 1, 0);
  lastAnchorScale = 1.0;

  const pose = getSimCameraPose();
  camera.fov = pose.fov;
  camera.near = 0.2;
  camera.far = 55;
  camera.updateProjectionMatrix();
  controls.enabled = !(appState.bringVisorToUser || appState.sensorInspectActive);

  workbench.group.position.set(0, 0, 0);
  workbench.group.rotation.set(0, 0, 0);
  workbench.group.updateMatrixWorld(true);

  const anchorWorld = workbench.heroAnchorLocal.clone();
  workbench.group.localToWorld(anchorWorld);
  lastAnchorPos.copy(anchorWorld);

  dockedPos.set(anchorWorld.x - 0.15, 1.48, anchorWorld.z + 0.15);
  dockedQuat.setFromEuler(new THREE.Euler(0, -0.28, 0));

  if (animateViewerCam) {
    glideViewerCameraTo(pose.pos, pose.target);
  }
  syncArVisibilityState();
}

const _camForward = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _desiredTargetWorld = new THREE.Vector3();
const _localPivotOffset = new THREE.Vector3();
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

  _camForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
  _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

  const drawerOpen = !deckControlsBody.hidden;
  const vh = window.visualViewport?.height ?? window.innerHeight;
  const isShortLandscape = vh <= 540 && camera.aspect > 1.15;

  if (appState.sensorInspectActive) {
    const vFill = isShortLandscape ? 0.38 : 0.44;
    const distForHeight = ((1.10 * userScaleFactor) / vFill) / (2 * tanHalf);
    const distForWidth = ((1.82 * userScaleFactor) / 0.86) / (2 * tanHalf * Math.max(0.35, camera.aspect));
    const dist = Math.max(1.85, Math.max(distForHeight, distForWidth));

    const shiftFrac = isShortLandscape ? (drawerOpen ? 0.165 : 0.085) : (drawerOpen ? 0.14 : 0.055);
    const upShift = shiftFrac * (2 * dist * tanHalf);
    _desiredTargetWorld
      .copy(camera.position)
      .addScaledVector(_camForward, dist)
      .addScaledVector(_camUp, upShift);

    _inspectQuat.setFromEuler(new THREE.Euler(0.08 + inspectPitchOffset, -0.20 + inspectYawOffset, 0, 'YXZ'));
    outQuat.copy(camera.quaternion).multiply(_inspectQuat);

    sonyCamera.getMountLocalCenter(_localPivotOffset);
    _localPivotOffset.multiplyScalar(userScaleFactor).applyQuaternion(outQuat);
    outPos.copy(_desiredTargetWorld).sub(_localPivotOffset);

    visorScrimMesh.position.copy(camera.position).addScaledVector(_camForward, dist + 2.4 * userScaleFactor);
    visorScrimMesh.quaternion.copy(camera.quaternion);
    return;
  }

  const vFill = isShortLandscape ? 0.39 : 0.45;
  const distForHeight = ((0.94 * userScaleFactor) / vFill) / (2 * tanHalf);
  const distForWidth = ((1.48 * userScaleFactor) / 0.88) / (2 * tanHalf * Math.max(0.35, camera.aspect));
  const dist = Math.max(1.8, Math.max(distForHeight, distForWidth));

  const shiftFrac = isShortLandscape ? (drawerOpen ? 0.17 : 0.088) : (drawerOpen ? 0.145 : 0.055);
  const upShift = shiftFrac * (2 * dist * tanHalf);
  _desiredTargetWorld
    .copy(camera.position)
    .addScaledVector(_camForward, dist)
    .addScaledVector(_camUp, upShift);

  const hingeAngle = sonyCamera.lcdHinge.rotation.y;
  _rotYAlign.setFromAxisAngle(_yAxis, -hingeAngle);
  _inspectQuat.setFromEuler(new THREE.Euler(inspectPitchOffset, inspectYawOffset, 0, 'YXZ'));

  outQuat.copy(camera.quaternion).multiply(_rotYAlign).multiply(_inspectQuat);

  sonyCamera.getLcdLocalCenter(_localPivotOffset);
  _localPivotOffset.multiplyScalar(userScaleFactor).applyQuaternion(outQuat);
  outPos.copy(_desiredTargetWorld).sub(_localPivotOffset);

  visorScrimMesh.position.copy(camera.position).addScaledVector(_camForward, dist + 2.4 * userScaleFactor);
  visorScrimMesh.quaternion.copy(camera.quaternion);
}

// --- 6. Monochrome Live Luma Histogram (Frameless Optical Waveform) ---
const SCENE_TONAL_PROFILES = [
  { c1: 0.36, w1: 0.14, a1: 0.55, c2: 0.64, w2: 0.16, a2: 0.92 },
  { c1: 0.24, w1: 0.11, a1: 0.85, c2: 0.72, w2: 0.15, a2: 0.78 },
  { c1: 0.20, w1: 0.12, a1: 0.72, c2: 0.78, w2: 0.13, a2: 0.96 }
];

function renderLumaHistogram(evStops, isoNorm, presetIdx, autoEV) {
  if (!histCtx) return;
  const w = histCanvas.width;
  const h = histCanvas.height;
  const effectiveEV = autoEV ? 0 : evStops;
  const shift = effectiveEV * 0.115;
  const prof = SCENE_TONAL_PROFILES[presetIdx] || SCENE_TONAL_PROFILES[0];

  histCtx.clearRect(0, 0, w, h);

  // Faint bottom baseline rule
  histCtx.strokeStyle = 'rgba(244, 244, 242, 0.22)';
  histCtx.lineWidth = 1;
  histCtx.beginPath();
  histCtx.moveTo(0, h - 0.5);
  histCtx.lineTo(w, h - 0.5);
  histCtx.stroke();

  const bins = 27;
  const barW = w / bins;
  const clipOver = effectiveEV > 1.5;
  const clipUnder = effectiveEV < -1.5;

  for (let i = 0; i < bins; i++) {
    const xNorm = i / (bins - 1);
    const d1 = (xNorm - (prof.c1 + shift)) / (prof.w1 + isoNorm * 0.04);
    const d2 = (xNorm - (prof.c2 + shift)) / (prof.w2 + isoNorm * 0.04);

    let mag = prof.a1 * Math.exp(-d1 * d1) + prof.a2 * Math.exp(-d2 * d2) + isoNorm * 0.10;
    if (i >= bins - 2 && shift > 0.05) mag += Math.min(0.9, shift * 2.1);
    else if (i <= 1 && shift < -0.05) mag += Math.min(0.9, -shift * 2.1);

    const barH = Math.max(1.5, Math.min(h - 2, mag * (h - 3)));
    const bx = i * barW;
    const by = h - barH - 1;

    const isClipEdge = (clipOver && i >= bins - 2) || (clipUnder && i <= 1);
    histCtx.fillStyle = isClipEdge ? '#ffffff' : 'rgba(244, 244, 242, 0.55)';
    histCtx.fillRect(bx, by, Math.max(1, barW - 0.6), barH);
  }
}

// --- 7. Bottom Tabbed Control Deck & Native Popover ---
let activeTabName = null;

function closeOptionsPopover() {
  if (optionsPopover.classList.contains(':popover-open')) {
    optionsPopover.classList.remove(':popover-open');
  }
  try {
    if (typeof optionsPopover.hidePopover === 'function' && optionsPopover.matches(':popover-open')) {
      optionsPopover.hidePopover();
    }
  } catch {
    // Fallback
  }
}

optionsPopover.addEventListener('toggle', (e) => {
  const isOpen = e.newState === 'open';
  btnOptionsMenu.setAttribute('aria-expanded', String(isOpen));
});

if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  btnOptionsMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = optionsPopover.classList.toggle(':popover-open');
    btnOptionsMenu.setAttribute('aria-expanded', String(isOpen));
  });
  document.addEventListener('click', (e) => {
    if (!optionsPopover.classList.contains(':popover-open')) return;
    if (optionsPopover.contains(e.target) || btnOptionsMenu.contains(e.target)) return;
    optionsPopover.classList.remove(':popover-open');
    btnOptionsMenu.setAttribute('aria-expanded', 'false');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && optionsPopover.classList.contains(':popover-open')) {
      optionsPopover.classList.remove(':popover-open');
      btnOptionsMenu.setAttribute('aria-expanded', 'false');
    }
  });
}

function scrollTabIntoViewSafely(tabBtn) {
  try {
    tabBtn.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
  } catch {
    tabBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function closeDeckDrawer() {
  activeTabName = null;
  deckControlsBody.setAttribute('hidden', '');
  btnCollapseDeck.setAttribute('aria-expanded', 'false');
  btnCollapseDeck.setAttribute('hidden', '');

  dockTabs.forEach((tab, idx) => {
    tab.setAttribute('aria-selected', 'false');
    tab.toggleAttribute('focusgroupstart', idx === 0);
    const panel = tabPanels[tab.dataset.tab];
    if (panel) {
      panel.setAttribute('hidden', '');
      panel.removeAttribute('tabindex');
    }
  });
}

function openDeckTab(tabName) {
  if (!tabPanels[tabName]) return;
  activeTabName = tabName;
  deckControlsBody.removeAttribute('hidden');
  btnCollapseDeck.removeAttribute('hidden');
  btnCollapseDeck.setAttribute('aria-expanded', 'true');

  dockTabs.forEach((tab) => {
    const isSelected = tab.dataset.tab === tabName;
    tab.setAttribute('aria-selected', String(isSelected));
    tab.toggleAttribute('focusgroupstart', isSelected);
    const panel = tabPanels[tab.dataset.tab];
    if (panel) {
      if (isSelected) {
        panel.removeAttribute('hidden');
        panel.setAttribute('tabindex', '0');
      } else {
        panel.setAttribute('hidden', '');
        panel.removeAttribute('tabindex');
      }
    }
    if (isSelected) {
      scrollTabIntoViewSafely(tab);
    }
  });
}

dockTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    hapticTick(5);
    playMechanicalTick();
    const target = tab.dataset.tab;
    if (activeTabName === target) {
      closeDeckDrawer();
    } else {
      openDeckTab(target);
    }
  });
});

btnCollapseDeck.addEventListener('click', closeDeckDrawer);

if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
  dockTablist.addEventListener('keydown', (e) => {
    const idx = dockTabs.indexOf(document.activeElement);
    if (idx === -1) return;
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % dockTabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + dockTabs.length) % dockTabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = dockTabs.length - 1;
    else return;

    e.preventDefault();
    const nextTab = dockTabs[nextIdx];
    nextTab.focus();
    openDeckTab(nextTab.dataset.tab);
  });
}

// --- 8. Exposure Triangle Joystick Coupling ---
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
  showToast(`Triângulo → ${APERTURES[appState.apertureIdx].label} · ${SHUTTERS[appState.shutterIdx].label}s · ${ISOS[appState.isoIdx].label}`);
});

// --- 9. UI Sync, Monochrome Histogram & Optical State Propagation ---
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
  if (seconds <= 1 / 1000) return 'Alta velocidade: congela a ação, mas deixa entrar pouquíssima luz.';
  if (seconds <= 1 / 125) return 'Velocidade intermediária equilibrada para fotos na mão.';
  return 'Longa exposição: entra bastante luz e cria rastro de movimento.';
}

function getIsoHint(iso) {
  if (iso <= 200) return 'ISO baixo: imagem limpa, mas escurece se faltar luz na cena.';
  if (iso <= 1600) return 'Sensibilidade equilibrada com ótimo alcance dinâmico.';
  return 'ISO elevado: amplifica o brilho (risco de estouro) e aumenta grão no CMOS.';
}

const SHORT_PRESET_NAMES = ['Macro', 'Médio', 'Paisagem'];

function syncFocusControlsUI() {
  const isAnyFocus = appState.bringVisorToUser || appState.sensorInspectActive;
  btnBringVisor.setAttribute('aria-pressed', String(appState.bringVisorToUser));
  if (labelBringVisor) {
    labelBringVisor.textContent = appState.bringVisorToUser ? 'Retornar' : 'Visor';
  }

  btnInspectSensor.setAttribute('aria-pressed', String(appState.sensorInspectActive));
  btnQuickSensor.setAttribute('aria-pressed', String(appState.sensorInspectActive));
  btnSceneInspectSensor.setAttribute('aria-pressed', String(appState.sensorInspectActive));
  btnSceneInspectSensor.textContent = appState.sensorInspectActive ? 'Fechar Sensor 3D' : 'Abrir Sensor 3D';

  visorQuickBar.hidden = !isAnyFocus;
  if (appState.envMode === 'sim') {
    controls.enabled = !isAnyFocus;
  }
  syncArVisibilityState();
}

function refreshAllUI() {
  const preset = PRESETS[appState.presetIdx];
  const lens = evaluateFocalSpec(appState.focalMm);
  const aperture = APERTURES[appState.apertureIdx];
  const shutter = SHUTTERS[appState.shutterIdx];
  const iso = ISOS[appState.isoIdx];
  const formatGuide = SENSOR_FORMATS[appState.formatIdx];
  const isoNorm = appState.isoIdx / (ISOS.length - 1);

  sonyCamera.setLens(lens);
  sonyCamera.setAperture(aperture.f);
  sonyCamera.setSensorFormat(formatGuide);
  sonyCamera.setIsoNorm(isoNorm);

  const evStops = vfEngine.applyState({
    preset,
    lens,
    aperture,
    shutter,
    iso,
    formatGuide,
    sensorCropMode: appState.sensorCropMode,
    autoEV: appState.autoEV,
    showHud: appState.showHud
  });

  workbench.syncActiveState(appState, lens);

  const apNorm = 1 - appState.apertureIdx / (APERTURES.length - 1);
  const shNorm = appState.shutterIdx / (SHUTTERS.length - 1);
  hudJoystick.syncFromState(apNorm, shNorm, isoNorm, evStops, appState.autoEV);
  renderLumaHistogram(evStops, isoNorm, appState.presetIdx, appState.autoEV);

  const eqMm = computeEquivalentMm(lens.mm, formatGuide);

  sliderLens.value = String(focalMmToSlider(appState.focalMm));
  const lensText = `${lens.mm}mm · ${lens.fovDeg} (Eq. ${eqMm}mm)`;
  outLens.textContent = lensText;
  hintLens.textContent = lens.shortDesc;
  syncRangeCssVars(sliderLens, lens.label);

  document.querySelectorAll('.mini-pill').forEach((pill) => {
    const pillMm = Number(pill.dataset.mm);
    const active = Math.abs(pillMm - appState.focalMm) <= (pillMm >= 135 ? 6 : 2);
    pill.classList.toggle('is-active', active);
    if (active) scrollTabIntoViewSafely(pill);
  });

  sliderAperture.value = String(appState.apertureIdx);
  outAperture.textContent = aperture.label;
  syncRangeCssVars(sliderAperture, aperture.label);

  sliderShutter.value = String(appState.shutterIdx);
  const shutterText = `${shutter.label}s`;
  outShutter.textContent = shutterText;
  syncRangeCssVars(sliderShutter, shutterText);

  sliderIso.value = String(appState.isoIdx);
  outIso.textContent = iso.label;
  syncRangeCssVars(sliderIso, iso.label);

  if (lastTouchedExposure === 'shutter') {
    exposureLiveHint.textContent = getShutterHint(shutter.seconds);
  } else if (lastTouchedExposure === 'iso') {
    exposureLiveHint.textContent = getIsoHint(iso.iso);
  } else {
    exposureLiveHint.textContent = getApertureHint(aperture.f);
  }

  // Sync monochrome sensor chip strip
  document.querySelectorAll('.sensor-chip').forEach((chip) => {
    const isSel = Number(chip.dataset.formatIdx) === appState.formatIdx;
    chip.classList.toggle('is-active', isSel);
    if (isSel) scrollTabIntoViewSafely(chip);
  });

  descFormat.textContent = formatGuide.desc;
  sensorMetaBadge.textContent = `${formatGuide.dimLabel} · ${formatGuide.cropFactor.toFixed(2)}× · Eq. ${eqMm}mm`;
  if (topSpecPill) {
    topSpecPill.textContent = `${formatGuide.shortLabel.toUpperCase()} · EQ ${eqMm}MM`;
  }

  document.querySelectorAll('[data-sensor-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.sensorMode === appState.sensorCropMode);
  });

  telPreset.textContent = SHORT_PRESET_NAMES[appState.presetIdx] || 'Plano';
  telLens.textContent = `${lens.mm}mm`;
  telExposureCompact.textContent = `${aperture.label} · ${shutter.label}`;
  telIso.textContent = iso.label;

  triReadoutA.textContent = aperture.label;
  triReadoutS.textContent = shutterText;
  triReadoutI.textContent = iso.label;

  telEv.classList.remove('is-warn', 'is-under');
  drawerEvPill.classList.remove('is-warn', 'is-under');
  triReadoutEv.classList.remove('is-warn', 'is-under');

  const meterVal = appState.autoEV ? 0 : Math.max(-3, Math.min(3, evStops));
  const pinPercent = Math.max(2, Math.min(98, 50 + (meterVal / 3) * 48));
  evMeterPin.style.left = `${pinPercent.toFixed(1)}%`;

  if (appState.autoEV) {
    telEv.textContent = 'AUTO';
    drawerEvPill.textContent = 'AUTO-EV (±0.0)';
    triReadoutEv.textContent = 'AUTO-EV';
  } else {
    const sign = evStops >= 0 ? '+' : '';
    const shortEv = `${sign}${evStops.toFixed(1)}`;
    const fullEv = `MM ${shortEv} EV`;
    telEv.textContent = shortEv;
    drawerEvPill.textContent = fullEv;
    triReadoutEv.textContent = `${shortEv} EV`;

    if (evStops > 1.5) {
      telEv.classList.add('is-warn');
      drawerEvPill.classList.add('is-warn');
      triReadoutEv.classList.add('is-warn');
    } else if (evStops < -1.5) {
      telEv.classList.add('is-under');
      drawerEvPill.classList.add('is-under');
      triReadoutEv.classList.add('is-under');
    }
  }

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    const active = Number(btn.dataset.preset) === appState.presetIdx;
    btn.classList.toggle('is-active', active);
    if (btn.hasAttribute('aria-pressed')) {
      btn.setAttribute('aria-pressed', String(active));
    }
  });
}

// --- 10. Control Listeners & Reset Helper ---
function resetToInitialPose({ closeDrawer = false, showFeedback = false } = {}) {
  appState.bringVisorToUser = false;
  appState.sensorInspectActive = false;
  sonyCamera.setSensorInspect(false);
  inspectYawOffset = 0;
  inspectPitchOffset = 0;
  userScaleFactor = 1.0;

  if (closeDrawer) {
    closeDeckDrawer();
  }

  if (appState.envMode === 'sim') {
    const pose = getSimCameraPose();
    glideViewerCameraTo(pose.pos, pose.target);
    controls.enabled = true;
  } else if (arHoldActive && !appState.arTargetLocked) {
    if (arHoldTimer) clearTimeout(arHoldTimer);
    arHoldTimer = setTimeout(() => {
      if (!appState.arTargetLocked && !(appState.bringVisorToUser || appState.sensorInspectActive)) {
        finalizeArTargetLoss();
      }
    }, AR_HOLD_GRACE_MS);
  }

  syncFocusControlsUI();
  if (showFeedback) {
    showToast('Sony α6700 retornou à posição inicial.');
  }
}

sliderLens.addEventListener('input', () => {
  appState.focalMm = sliderToFocalMm(sliderLens.value);
  refreshAllUI();
});

document.querySelectorAll('.mini-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    hapticTick(8);
    playMechanicalTick();
    appState.focalMm = Number(pill.dataset.mm);
    refreshAllUI();
    showToast(`Objetiva: ${evaluateFocalSpec(appState.focalMm).label}`);
  });
});

sliderAperture.addEventListener('input', () => {
  lastTouchedExposure = 'aperture';
  appState.apertureIdx = Number(sliderAperture.value);
  hapticTick(6);
  playMechanicalTick();
  refreshAllUI();
});

sliderShutter.addEventListener('input', () => {
  lastTouchedExposure = 'shutter';
  appState.shutterIdx = Number(sliderShutter.value);
  hapticTick(6);
  playMechanicalTick();
  refreshAllUI();
  if (appState.sensorInspectActive) {
    sonyCamera.triggerShutterCurtain(SHUTTERS[appState.shutterIdx].seconds);
  }
});

sliderIso.addEventListener('input', () => {
  lastTouchedExposure = 'iso';
  appState.isoIdx = Number(sliderIso.value);
  hapticTick(6);
  playMechanicalTick();
  refreshAllUI();
});

document.querySelectorAll('[data-sensor-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    hapticTick(7);
    playMechanicalTick();
    appState.sensorCropMode = btn.dataset.sensorMode;
    if (appState.formatIdx === 0) {
      appState.formatIdx = 5;
    }
    refreshAllUI();
    showToast(
      appState.sensorCropMode === 'fill'
        ? `Recorte real ativo (${SENSOR_FORMATS[appState.formatIdx].shortLabel}).`
        : `Moldura comparativa ativa (${SENSOR_FORMATS[appState.formatIdx].shortLabel}).`
    );
  });
});

function selectScenePreset(idx) {
  hapticTick(8);
  playMechanicalTick();
  appState.presetIdx = idx;
  const rec = PRESETS[appState.presetIdx].recommended;
  appState.focalMm = rec.focalMm;
  appState.apertureIdx = rec.apertureIdx;
  appState.shutterIdx = rec.shutterIdx;
  appState.isoIdx = rec.isoIdx;
  refreshAllUI();
  showToast(`${PRESETS[appState.presetIdx].planeBadge}: ${PRESETS[appState.presetIdx].subtitle}`);
}

document.querySelectorAll('[data-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectScenePreset(Number(btn.dataset.preset));
  });
});

function restorePresetBalance() {
  const rec = PRESETS[appState.presetIdx].recommended;
  appState.apertureIdx = rec.apertureIdx;
  appState.shutterIdx = rec.shutterIdx;
  appState.isoIdx = rec.isoIdx;
  hapticTick(8);
  playMechanicalTick();
  refreshAllUI();
  closeOptionsPopover();
  showToast('Exposição equilibrada (±0.0 EV) restaurada.');
}

btnAutoPreset.addEventListener('click', restorePresetBalance);
btnDrawerReset.addEventListener('click', restorePresetBalance);
btnTriReset.addEventListener('click', restorePresetBalance);

function toggleAutoEvState() {
  appState.autoEV = !appState.autoEV;
  const label = appState.autoEV ? 'Auto-EV' : 'Manual (M)';
  btnToggleEv.setAttribute('aria-pressed', String(appState.autoEV));
  labelToggleEv.textContent = label;
  btnDrawerEv.setAttribute('aria-pressed', String(appState.autoEV));
  btnDrawerEv.textContent = label;

  hapticTick(8);
  playMechanicalTick();
  refreshAllUI();
  closeOptionsPopover();
  showToast(
    appState.autoEV
      ? 'Auto-EV ativo: brilho estabilizado para comparar zoom ou sensor.'
      : 'Modo Manual (M): ISO, obturador e abertura alteram a exposição real.'
  );
}

btnToggleEv.addEventListener('click', toggleAutoEvState);
btnDrawerEv.addEventListener('click', toggleAutoEvState);

function toggleGridState() {
  appState.gridVisible = !appState.gridVisible;
  vfThirdsGrid.classList.toggle('is-grid-on', appState.gridVisible);
  btnToggleGrid.setAttribute('aria-pressed', String(appState.gridVisible));
  labelToggleGrid.textContent = appState.gridVisible ? 'Ativa' : 'Oculta';
  hapticTick(6);
  playMechanicalTick();
  closeOptionsPopover();
  showToast(appState.gridVisible ? 'Grade Regra dos Terços ativada.' : 'Grade ocultada.');
}

btnToggleGrid.addEventListener('click', toggleGridState);

btnToggleSound.addEventListener('click', () => {
  appState.soundEnabled = !appState.soundEnabled;
  btnToggleSound.setAttribute('aria-pressed', String(appState.soundEnabled));
  labelToggleSound.textContent = appState.soundEnabled ? 'Ativo' : 'Mudo';
  if (appState.soundEnabled) playMechanicalTick();
  closeOptionsPopover();
  showToast(appState.soundEnabled ? 'Cliques mecânicos ativados.' : 'Som silenciado.');
});

btnReplayEmergence.addEventListener('click', () => {
  closeOptionsPopover();
  if (!allowSimulator) return;
  if (appState.bringVisorToUser || appState.sensorInspectActive) {
    resetToInitialPose();
  }
  startCameraEmergence();
  showToast('Animação de aparição da Sony α6700 executada.');
});

function toggleLcdFoldState() {
  const folded = sonyCamera.toggleLcdFold();
  const labelMenu = folded ? 'Fechada' : 'Lateral';
  const labelQuick = folded ? 'Atrás' : 'LCD';
  btnFlipLcd.setAttribute('aria-pressed', String(folded));
  labelFlipLcd.textContent = labelMenu;
  btnQuickLcd.setAttribute('aria-pressed', String(folded));
  btnQuickLcd.textContent = labelQuick;
  hapticTick(7);
  playMechanicalTick();
  closeOptionsPopover();
  showToast(
    folded
      ? 'LCD articulado encaixado rente às costas da câmera.'
      : 'LCD articulado aberto na lateral da Sony α6700.'
  );
}

btnFlipLcd.addEventListener('click', toggleLcdFoldState);
btnQuickLcd.addEventListener('click', toggleLcdFoldState);

function setBringVisor(active) {
  if (active && appState.envMode === 'ar' && !isArAnchorActive()) {
    showToast('Enquadre o infográfico impresso para revelar a Sony α6700 primeiro.');
    return;
  }
  if (active) {
    appState.sensorInspectActive = false;
    sonyCamera.setSensorInspect(false);
    inspectYawOffset = 0;
    inspectPitchOffset = 0;
    if (isCompactMobileViewport()) {
      closeDeckDrawer();
    }
    appState.bringVisorToUser = true;
    syncFocusControlsUI();
    hapticTick(8);
    playMechanicalTick();
    showToast('Visor em foco — arraste para girar ou toque fora para retornar.');
  } else {
    hapticTick(6);
    playMechanicalTick();
    resetToInitialPose({ showFeedback: true });
  }
}

function setSensorInspect(active) {
  if (active && appState.envMode === 'ar' && !isArAnchorActive()) {
    showToast('Enquadre o infográfico impresso para revelar a Sony α6700 primeiro.');
    return;
  }
  if (active) {
    appState.bringVisorToUser = false;
    inspectYawOffset = 0;
    inspectPitchOffset = 0;
    if (isCompactMobileViewport()) {
      closeDeckDrawer();
    }
    appState.sensorInspectActive = true;
    sonyCamera.setSensorInspect(true);
    syncFocusControlsUI();
    hapticTick(8);
    playMechanicalTick();
    const fmt = SENSOR_FORMATS[appState.formatIdx];
    showToast(`Objetiva desmontada — sensor ${fmt.shortLabel} (${fmt.dimLabel}).`);
  } else {
    hapticTick(6);
    playMechanicalTick();
    resetToInitialPose();
    showToast('Objetiva encaixada na baioneta E-mount.');
  }
}

btnBringVisor.addEventListener('click', () => {
  setBringVisor(!appState.bringVisorToUser);
});

btnInspectSensor.addEventListener('click', () => {
  setSensorInspect(!appState.sensorInspectActive);
});

btnQuickSensor.addEventListener('click', () => {
  setSensorInspect(!appState.sensorInspectActive);
});

btnSceneInspectSensor.addEventListener('click', () => {
  setSensorInspect(!appState.sensorInspectActive);
});

btnQuickReturn.addEventListener('click', () => {
  hapticTick(6);
  playMechanicalTick();
  resetToInitialPose({ showFeedback: true });
});

btnShutterClick.addEventListener('click', () => {
  const aperture = APERTURES[appState.apertureIdx];
  const shutter = SHUTTERS[appState.shutterIdx];
  const iso = ISOS[appState.isoIdx];
  const formatGuide = SENSOR_FORMATS[appState.formatIdx];

  hapticTick(16);
  playShutterSnap();
  vfEngine.triggerShutterFlash(shutter.seconds);
  sonyCamera.triggerShutterCurtain(shutter.seconds);

  const diag = evaluateShotDiagnosis({
    evStops: vfEngine.currentEV ?? 0,
    autoEV: appState.autoEV,
    shutterSeconds: shutter.seconds,
    iso: iso.iso,
    sensorFormat: formatGuide,
    apertureF: aperture.f
  });
  showToast(diag);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (appState.bringVisorToUser || appState.sensorInspectActive)) {
    resetToInitialPose({ showFeedback: true });
  }
});

// --- 11. Environment Modes: Local 3D Simulator vs Live MindAR Camera ---
async function setEnvMode(mode) {
  if (!allowSimulator && mode !== 'ar') return { ok: false };
  appState.envMode = mode;
  document.querySelectorAll('[data-env]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.env === mode);
  });

  if (mode !== 'ar') {
    arTracker.stop();
    clearArHoldState();
    appState.arTargetLocked = false;
    arHasSmoothPose = false;
    arHasEverLocked = false;
    pendingArEmergence = false;
    arCamBadge.classList.remove('is-locked', 'is-hold');
    vfHudOverlay.classList.remove('is-ar-locked');
    arScanReticle.setAttribute('hidden', '');
    arScanReticle.classList.remove('is-locked');
    applyEnvironmentLayout(true);
    showToast('Modo 3D: toque nos arcos ao redor da câmera, na α6700 ou em Sensor.');
    return { ok: true };
  }

  closeDeckDrawer();
  resetToInitialPose();
  clearArHoldState();
  appState.arTargetLocked = false;
  arHasSmoothPose = false;
  arHasEverLocked = false;
  syncArVisibilityState();
  applyEnvironmentLayout(false);

  await enableGyroLevel();
  const result = await arTracker.start('./assets/infografico.mind');
  if (!result.ok) {
    arScanReticle.setAttribute('hidden', '');
    return result;
  }

  reticleHint.textContent = 'ENQUADRE O INFOGRÁFICO IMPRESSO';
  arScanReticle.classList.remove('is-locked');
  arScanReticle.removeAttribute('hidden');
  return { ok: true };
}

document.querySelectorAll('[data-env]').forEach((btn) => {
  btn.addEventListener('click', () => {
    hapticTick(6);
    playMechanicalTick();
    setEnvMode(btn.dataset.env);
  });
});

btnStartArGate.addEventListener('click', async () => {
  requestImmersiveFullscreen({ force: true });
  hapticTick(10);
  playMechanicalTick();

  btnStartArGate.disabled = true;
  btnStartArGate.textContent = 'Solicitando Câmera...';
  gatePermissionError.setAttribute('hidden', '');

  const res = await setEnvMode('ar');
  btnStartArGate.disabled = false;

  if (res.ok) {
    arLaunchGate.setAttribute('hidden', '');
  } else {
    gatePermissionError.textContent = res.message || 'Não foi possível acessar a câmera.';
    gatePermissionError.removeAttribute('hidden');
    btnStartArGate.textContent = 'Tentar Novamente';
  }
});

btnGateGuide.addEventListener('click', () => {
  arInfoDialog.showModal();
});

// --- 12. Native Dialog + Top-Layer Exit & Light-Dismiss Fallback ---
let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeDialogSmoothly(dialogEl) {
  if (!dialogEl.open) return;
  if (!supportsTopLayerExit()) {
    dialogEl.setAttribute('data-closing', '');
    const anims = dialogEl.getAnimations({ subtree: true });
    if (anims.length > 0) {
      await Promise.race([
        Promise.allSettled(anims.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400))
      ]);
    }
    if (!dialogEl.hasAttribute('data-closing')) return;
    dialogEl.removeAttribute('data-closing');
  }
  dialogEl.close();
}

btnArGuide.addEventListener('click', () => {
  closeOptionsPopover();
  arInfoDialog.showModal();
});

arInfoDialog.addEventListener('cancel', (event) => {
  if (!supportsTopLayerExit()) {
    event.preventDefault();
    closeDialogSmoothly(arInfoDialog);
  }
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
    closeDialogSmoothly(arInfoDialog);
  });
}

// --- 13. Direct Camera Gestures, Infographic Hit-Test (incl. Curved Arcs) & Click-Outside Reset ---
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
let lastDragPos = { x: 0, y: 0 };
let draggingBoardTriangle = false;
let draggingLensAperture = false;
let draggingArcType = null; // 'aperture' | 'shutter' | 'iso' | null
let lastArcDragIdx = -1;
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
  if (!sonyCamera.root.visible) return false;
  setRayFromClient(clientX, clientY);
  return raycaster.intersectObject(sonyCamera.root, true).length > 0;
}

function raycastBoardUV(clientX, clientY) {
  if (!workbench.group.visible) return null;
  setRayFromClient(clientX, clientY);
  const hits = raycaster.intersectObject(workbench.sheetMesh, false);
  return hits.length > 0 ? hits[0].uv : null;
}

function executeSheetAction(action, { isDrag = false } = {}) {
  if (!action) return;

  playMechanicalTick();
  hapticTick(6);

  if (action.type === 'lens') {
    appState.focalMm = LENSES[action.index].mm;
    showToast(`Objetiva → ${LENSES[action.index].label}`);
  } else if (action.type === 'format') {
    appState.formatIdx = appState.formatIdx === action.index ? 0 : action.index;
    showToast(`Sensor → ${SENSOR_FORMATS[appState.formatIdx].label}`);
  } else if (action.type === 'aperture' || action.type === 'lensApertureBar') {
    lastTouchedExposure = 'aperture';
    appState.apertureIdx = action.index;
    showToast(`Abertura → ${APERTURES[action.index].label}`);
  } else if (action.type === 'shutter') {
    lastTouchedExposure = 'shutter';
    let targetIdx = action.index;
    if (!isDrag && action.altIndex !== undefined && appState.shutterIdx === action.index) {
      targetIdx = action.altIndex;
    }
    appState.shutterIdx = targetIdx;
    showToast(`Obturador → ${SHUTTERS[targetIdx].label}s`);
  } else if (action.type === 'iso') {
    lastTouchedExposure = 'iso';
    appState.isoIdx = action.index;
    const endLabel = action.index === 0 ? ' (Mín)' : action.index === ISOS.length - 1 ? ' (Máx)' : '';
    showToast(`Sensibilidade → ${ISOS[action.index].label}${endLabel}`);
  } else if (action.type === 'triangleJoystick') {
    applyTriangleJoystickWeights(action.weights);
    showToast(`Triângulo → ${APERTURES[appState.apertureIdx].label} · ${SHUTTERS[appState.shutterIdx].label}s · ${ISOS[appState.isoIdx].label}`);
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

  if (hitsSonyCamera(e.clientX, e.clientY)) {
    interactingWithSony = true;
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    return;
  }

  if (appState.bringVisorToUser || appState.sensorInspectActive) return;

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
    } else if (hit && (hit.type === 'aperture' || hit.type === 'shutter' || hit.type === 'iso')) {
      draggingArcType = hit.type;
      lastArcDragIdx = hit.index;
      controls.enabled = false;
      if (hit.type === 'iso' && typeof hit.tNorm === 'number') {
        workbench.setIsoContinuousNorm(hit.tNorm, true);
      }
      executeSheetAction(hit);
    }
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  if (activePointers.size === 2) {
    const pts = [...activePointers.values()];
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    if (lastPinchDist && lastPinchDist > 10) {
      const ratio = dist / lastPinchDist;
      userScaleFactor = Math.max(0.55, Math.min(2.15, userScaleFactor * ratio));
      showToast(`Escala: ${Math.round(userScaleFactor * 100)}%`);
    }
    lastPinchDist = dist;
    return;
  }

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

  const isAnyFocus = appState.bringVisorToUser || appState.sensorInspectActive;
  if (isAnyFocus) {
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

  if (draggingArcType && uv) {
    const hit = draggingArcType === 'iso'
      ? workbench.resolveIsoArcDrag(uv)
      : workbench.resolveSheetHit(uv);
    if (hit && hit.type === 'iso' && typeof hit.tNorm === 'number') {
      // Glide visual bar continuously under finger without clunky step-jumping
      workbench.setIsoContinuousNorm(hit.tNorm, true);
    }
    if (hit && hit.type === draggingArcType && hit.index !== lastArcDragIdx) {
      lastArcDragIdx = hit.index;
      executeSheetAction(hit, { isDrag: true });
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
  const isAnyFocus = appState.bringVisorToUser || appState.sensorInspectActive;
  if (activePointers.size < 2) {
    lastPinchDist = null;
    if (appState.envMode === 'sim' && !isAnyFocus) {
      controls.enabled = true;
    }
  }

  if (interactingWithSony) {
    interactingWithSony = false;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    if (appState.envMode === 'sim' && !isAnyFocus) {
      controls.enabled = true;
    }
    if (!didDragSony && !isAnyFocus) {
      setBringVisor(true);
    }
    return;
  }

  if (draggingBoardTriangle || draggingLensAperture || draggingArcType) {
    if (draggingArcType === 'iso') {
      // Smoothly settle handle onto exact snapped stop after releasing drag
      workbench.setIsoContinuousNorm(appState.isoIdx / (ISOS.length - 1), false);
    }
    draggingBoardTriangle = false;
    draggingLensAperture = false;
    draggingArcType = null;
    lastArcDragIdx = -1;
    controls.enabled = appState.envMode === 'sim' && !isAnyFocus;
    return;
  }

  const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  if (dist > 6) return;

  // Clicking empty background outside camera when focused returns camera to initial pose
  if (isAnyFocus) {
    playMechanicalTick();
    resetToInitialPose({ showFeedback: true });
    return;
  }

  // Clicking outside the infographic image restores initial docked pose & closes drawer
  const uv = raycastBoardUV(e.clientX, e.clientY);
  if (!uv) {
    playMechanicalTick();
    resetToInitialPose({ closeDrawer: true, showFeedback: true });
    return;
  }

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
  if (draggingArcType === 'iso') {
    workbench.setIsoContinuousNorm(appState.isoIdx / (ISOS.length - 1), false);
  }
  draggingArcType = null;
  lastArcDragIdx = -1;
  if (appState.envMode === 'sim') {
    controls.enabled = !(appState.bringVisorToUser || appState.sensorInspectActive);
  }
});

// --- 14. Resize, Orientation Adaptation, Environment Boot & Render Loop ---
let lastWasLandscape = window.innerWidth > window.innerHeight;

function handleViewportResize() {
  const vw = window.visualViewport?.width ?? window.innerWidth;
  const vh = window.visualViewport?.height ?? window.innerHeight;
  const nowLandscape = vw > vh;
  const orientationFlipped = nowLandscape !== lastWasLandscape;
  lastWasLandscape = nowLandscape;

  camera.aspect = vw / Math.max(1, vh);
  if (appState.envMode === 'sim') {
    const pose = getSimCameraPose();
    camera.fov = pose.fov;
    if (orientationFlipped && !(appState.bringVisorToUser || appState.sensorInspectActive)) {
      glideViewerCameraTo(pose.pos, pose.target);
    }
  }
  camera.updateProjectionMatrix();
  renderer.setSize(vw, vh);
  if (appState.envMode === 'ar') {
    arTracker.syncProjection();
  }
}

function handleOrientationChange() {
  handleViewportResize();
  setTimeout(handleViewportResize, 140);
  setTimeout(handleViewportResize, 340);
}

window.addEventListener('resize', handleViewportResize);
window.visualViewport?.addEventListener('resize', handleViewportResize);
window.addEventListener('orientationchange', handleOrientationChange);
window.screen?.orientation?.addEventListener?.('change', handleOrientationChange);

if (!allowSimulator) {
  envSwitch.setAttribute('hidden', '');
  btnReplayEmergence.setAttribute('hidden', '');
  arCamBadge.removeAttribute('hidden');
  arLaunchGate.removeAttribute('hidden');
} else {
  arLaunchGate.setAttribute('hidden', '');
  arCamBadge.setAttribute('hidden', '');
  envSwitch.removeAttribute('hidden');
  btnReplayEmergence.removeAttribute('hidden');
}

applyEnvironmentLayout(false);
sonyCamera.root.position.copy(dockedPos);
sonyCamera.root.quaternion.copy(dockedQuat);
syncFocusControlsUI();
refreshAllUI();

if (allowSimulator) {
  startCameraEmergence();
  if (isCompactMobileViewport()) {
    closeDeckDrawer();
  } else {
    openDeckTab('lens');
  }
} else {
  closeDeckDrawer();
}

showToast(
  allowSimulator
    ? 'Toque na α6700 para o visor, em Sensor para desmontar, ou fora para retornar.'
    : 'Permita a câmera e aponte para o infográfico impresso.'
);

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;
  const isAnyFocus = appState.bringVisorToUser || appState.sensorInspectActive;

  if (appState.envMode === 'sim') {
    if (viewerCamGlide && !isAnyFocus) {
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
  if (isAnyFocus) {
    emergenceAnim = null;
    computeBroughtToViewerTransform(_targetCamPos, _targetCamQuat, _targetCamScale);
    sonyCamera.root.position.lerp(_targetCamPos, flyLerp);
    sonyCamera.root.quaternion.slerp(_targetCamQuat, flyLerp);
    sonyCamera.root.scale.lerp(_targetCamScale, flyLerp);

    visorScrimMesh.visible = true;
    visorScrimMat.opacity += (0.72 - visorScrimMat.opacity) * flyLerp;
  } else if (emergenceAnim) {
    emergenceAnim.progress = Math.min(1.0, emergenceAnim.progress + dt / emergenceAnim.duration);
    const t = emergenceAnim.progress;
    const liftEase = 1 - Math.pow(1 - t, 3);
    const backOut = 1 + 2.1 * Math.pow(t - 1, 3) + 1.1 * Math.pow(t - 1, 2);
    const sFactor = 0.14 + (backOut - 0.14) * liftEase;

    sonyCamera.root.position.lerpVectors(lastAnchorPos, dockedPos, liftEase);
    _inspectQuat.setFromEuler(new THREE.Euler(inspectPitchOffset, inspectYawOffset, 0, 'YXZ'));
    _targetCamQuat.copy(dockedQuat).multiply(_inspectQuat);
    sonyCamera.root.quaternion.slerp(_targetCamQuat, Math.max(0.25, liftEase));
    sonyCamera.root.scale.copy(dockedScale).multiplyScalar(sFactor * userScaleFactor);

    visorScrimMat.opacity += (0.0 - visorScrimMat.opacity) * flyLerp;
    visorScrimMesh.visible = visorScrimMat.opacity > 0.01;

    if (t >= 1.0) {
      emergenceAnim = null;
    }
  } else {
    _targetCamPos.copy(dockedPos);
    const bobAmp = appState.envMode === 'sim' ? 0.04 : 0.025 * lastAnchorScale;
    _targetCamPos.addScaledVector(lastAnchorNormal, Math.sin(elapsed * 1.8) * bobAmp);

    _inspectQuat.setFromEuler(new THREE.Euler(inspectPitchOffset, inspectYawOffset, 0, 'YXZ'));
    _targetCamQuat.copy(dockedQuat).multiply(_inspectQuat);
    _targetCamScale.copy(dockedScale).multiplyScalar(userScaleFactor);

    const followRate = isArAnchorActive() ? Math.min(1, dt * 16.0) : flyLerp;
    sonyCamera.root.position.lerp(_targetCamPos, followRate);
    sonyCamera.root.quaternion.slerp(_targetCamQuat, followRate);
    sonyCamera.root.scale.lerp(_targetCamScale, followRate);

    visorScrimMat.opacity += (0.0 - visorScrimMat.opacity) * flyLerp;
    visorScrimMesh.visible = visorScrimMat.opacity > 0.01;
  }

  workbench.update(elapsed, dt, prefersReducedMotion.matches);
  renderer.setClearColor(0x000000, 0.0);
  vfEngine.render(renderer, dt, elapsed);
  renderer.render(scene, camera);
}

animate();
