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
  surfaceOrientation: 'table',
  arTargetLocked: false,
  presetIdx: 0,
  focalMm: 135,
  apertureIdx: 2,  // f/2.8
  shutterIdx: 4,   // 1/250
  isoIdx: 3,       // ISO 800
  formatIdx: 4,    // Default APS-C (native A6700) so sensor scale & info read vividly
  sensorCropMode: 'overlay', // 'overlay' | 'fill'
  autoEV: false,
  showHud: true
};

let lastTouchedExposure = 'aperture';
let toastTimer = null;

// --- 2. DOM References ---
const canvas = document.getElementById('webgl-canvas');
const arVideo = document.getElementById('ar-video');
const statusBanner = document.getElementById('status-banner');

const arLaunchGate = document.getElementById('ar-launch-gate');
const btnStartArGate = document.getElementById('btn-start-ar-gate');
const btnGateGuide = document.getElementById('btn-gate-guide');
const arScanReticle = document.getElementById('ar-scan-reticle');
const envSwitch = document.getElementById('env-switch');
const arCamBadge = document.getElementById('ar-cam-badge');
const arCamDot = arCamBadge.querySelector('.rec-dot');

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
const btnInspectSensor = document.getElementById('btn-inspect-sensor');
const btnSceneInspectSensor = document.getElementById('btn-scene-inspect-sensor');
const visorQuickBar = document.getElementById('visor-quick-bar');
const btnQuickLcd = document.getElementById('btn-quick-lcd');
const btnQuickSensor = document.getElementById('btn-quick-sensor');
const btnQuickReturn = document.getElementById('btn-quick-return');
const btnShutterClick = document.getElementById('btn-shutter-click');

const btnOptionsMenu = document.getElementById('btn-options-menu');
const optionsPopover = document.getElementById('camera-options-popover');
const btnSurfaceOrient = document.getElementById('btn-surface-orient');
const labelSurfaceOrient = document.getElementById('label-surface-orient');
const btnToggleEv = document.getElementById('btn-toggle-ev');
const labelToggleEv = document.getElementById('label-toggle-ev');
const btnFlipLcd = document.getElementById('btn-flip-lcd');
const labelFlipLcd = document.getElementById('label-flip-lcd');
const btnAutoPreset = document.getElementById('btn-auto-preset');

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
    }, 3600);
  }
}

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

// --- 3. WebGL Scene, Studio PBR Environment, Camera & Lighting ---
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

const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e1b4b, 1.15);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.2);
keyLight.position.set(4.5, 7.5, 5.8);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.25);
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

// --- 4. Instantiate Optical Presets, Viewfinder, PBR Sony A6700 & Workbench ---
const presetTextures = createAllPresetTextures();
const vfEngine = new ViewfinderEngine(presetTextures);
const sonyCamera = new SonyA6700LowPoly(vfEngine.texture);
const workbench = new InfographicWorkbench({ loadSimulatedSheet: allowSimulator });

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

let userScaleFactor = 1.0;
let inspectYawOffset = 0.0;
let inspectPitchOffset = 0.0;
let viewerCamGlide = null;

function glideViewerCameraTo(pos, target) {
  viewerCamGlide = { pos: pos.clone(), target: target.clone() };
}

function getSimCameraPose(isWall) {
  const isPortrait = camera.aspect < 0.85;
  if (!isWall) {
    return isPortrait
      ? { fov: 48, pos: new THREE.Vector3(2.6, 5.9, 10.2), target: new THREE.Vector3(1.68, 0.80, -0.22) }
      : { fov: 42, pos: new THREE.Vector3(2.1, 4.1, 5.9), target: new THREE.Vector3(1.1, 0.95, -0.35) };
  }
  return isPortrait
    ? { fov: 48, pos: new THREE.Vector3(1.45, 2.35, 10.2), target: new THREE.Vector3(1.45, 2.25, -0.35) }
    : { fov: 42, pos: new THREE.Vector3(0.55, 2.35, 6.15), target: new THREE.Vector3(0.35, 2.25, -0.35) };
}

const initialPose = getSimCameraPose(false);
camera.fov = initialPose.fov;
camera.position.copy(initialPose.pos);
camera.updateProjectionMatrix();
controls.target.copy(initialPose.target);

// --- Automatic Gyroscope Orientation Detection (Mesa vs Parede) for Mobile AR ---
let gyroListenerBound = false;
function handleDeviceOrientation(e) {
  if (appState.envMode !== 'ar' || appState.arTargetLocked) return;
  if (typeof e.beta !== 'number') return;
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
    const isStickyMsg = /Procurando|Alvo fora|Aguardando/i.test(msg);
    showToast(msg, { sticky: isStickyMsg });
  },
  onTargetFound: () => {
    appState.arTargetLocked = true;
    arScanReticle.setAttribute('hidden', '');
    arCamDot.style.background = '#4ade80';
    arAnchorGroup.visible = true;
    arBoardMount.add(workbench.group);
    workbench.group.position.set(0, 0, 0);
    workbench.group.rotation.set(0, 0, 0);
    workbench.setTransparentOverlayMode(true);
    workbench.setVisible(true);
    showToast('ALVO RASTREADO! Toque na A6700 para o visor ou em CMOS para ver o sensor.');
  },
  onTargetLost: () => {
    appState.arTargetLocked = false;
    arScanReticle.removeAttribute('hidden');
    arCamDot.style.background = '#f97316';
    arAnchorGroup.visible = false;
    workbench.setVisible(false);
    showToast('Alvo fora de enquadramento — aponte para a folha Luz, Câmera, Ação.', { sticky: true });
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

  btnSurfaceOrient.hidden = isAR || !allowSimulator;
  labelSurfaceOrient.textContent = isWall ? 'Posição: Parede' : 'Posição: Mesa';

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
  workbench.setTransparentOverlayMode(!allowSimulator);
  workbench.setVisible(allowSimulator);
  dockedScale.setScalar(1.0);

  const pose = getSimCameraPose(isWall);
  camera.fov = pose.fov;
  camera.near = 0.2;
  camera.far = 55;
  camera.updateProjectionMatrix();
  controls.enabled = !(appState.bringVisorToUser || appState.sensorInspectActive);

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
      glideViewerCameraTo(pose.pos, pose.target);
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
      glideViewerCameraTo(pose.pos, pose.target);
    }
  }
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

  if (appState.sensorInspectActive) {
    // Frame front-on E-mount chamber & iridescent scaling CMOS wafer cleanly
    const distForHeight = ((1.06 * userScaleFactor) / 0.44) / (2 * tanHalf);
    const distForWidth = ((1.72 * userScaleFactor) / 0.86) / (2 * tanHalf * Math.max(0.35, camera.aspect));
    const dist = Math.max(1.75, Math.max(distForHeight, distForWidth));

    const upShift = 0.05 * (2 * dist * tanHalf);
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

  const distForHeight = ((0.94 * userScaleFactor) / 0.45) / (2 * tanHalf);
  const distForWidth = ((1.48 * userScaleFactor) / 0.88) / (2 * tanHalf * Math.max(0.35, camera.aspect));
  const dist = Math.max(1.8, Math.max(distForHeight, distForWidth));

  const upShift = 0.055 * (2 * dist * tanHalf);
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

// --- 5. Mobile-First Bottom Tabbed Drawer & Native Popover ---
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
    // Fallback when browser lacks native popover support
  }
}

if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  btnOptionsMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    optionsPopover.classList.toggle(':popover-open');
  });
  document.addEventListener('click', (e) => {
    if (!optionsPopover.classList.contains(':popover-open')) return;
    if (optionsPopover.contains(e.target) || btnOptionsMenu.contains(e.target)) return;
    optionsPopover.classList.remove(':popover-open');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && optionsPopover.classList.contains(':popover-open')) {
      optionsPopover.classList.remove(':popover-open');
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

// --- 6. Exposure Triangle Joystick Coupling ---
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

// --- 7. UI Sync & Hints ---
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

const SHORT_PRESET_NAMES = ['Macro', 'Médio', 'Paisagem'];

function syncFocusControlsUI() {
  const isAnyFocus = appState.bringVisorToUser || appState.sensorInspectActive;
  btnBringVisor.setAttribute('aria-pressed', String(appState.bringVisorToUser));
  btnBringVisor.textContent = appState.bringVisorToUser ? 'Voltar' : 'Visor';

  btnInspectSensor.setAttribute('aria-pressed', String(appState.sensorInspectActive));
  btnQuickSensor.setAttribute('aria-pressed', String(appState.sensorInspectActive));
  btnSceneInspectSensor.setAttribute('aria-pressed', String(appState.sensorInspectActive));
  btnSceneInspectSensor.textContent = appState.sensorInspectActive ? 'Fechar CMOS 3D' : 'Ver CMOS 3D';

  visorQuickBar.hidden = !isAnyFocus;
  if (appState.envMode === 'sim') {
    controls.enabled = !isAnyFocus;
  }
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
  sonyCamera.setSensorFormat(formatGuide);
  sonyCamera.setIsoNorm(appState.isoIdx / (ISOS.length - 1));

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
  const isoNorm = appState.isoIdx / (ISOS.length - 1);
  hudJoystick.syncFromState(apNorm, shNorm, isoNorm, evStops, appState.autoEV);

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
    if (active) {
      scrollTabIntoViewSafely(pill);
    }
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

  selectFormat.value = String(appState.formatIdx);
  descFormat.textContent = formatGuide.desc;
  sensorMetaBadge.textContent = `${formatGuide.dimLabel} · Corte ${formatGuide.cropFactor.toFixed(2)}× · Eq. ${eqMm}mm`;

  document.querySelectorAll('[data-sensor-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.sensorMode === appState.sensorCropMode);
  });

  // Compact Bottom Tab Telemetry (keep CENA concise so shutter + collapse buttons never crowd 390px)
  telPreset.textContent = SHORT_PRESET_NAMES[appState.presetIdx] || 'Cena';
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
  const pinPercent = Math.max(6, Math.min(94, 50 + (meterVal / 3) * 44));
  evMeterPin.style.left = `${pinPercent.toFixed(1)}%`;

  if (appState.autoEV) {
    telEv.textContent = 'AUTO';
    drawerEvPill.textContent = 'AUTO-EV (±0.0)';
    triReadoutEv.textContent = 'AUTO-EV';
    evMeterPin.style.background = '#38bdf8';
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
      evMeterPin.style.background = '#fb7185';
    } else if (evStops < -1.5) {
      telEv.classList.add('is-under');
      drawerEvPill.classList.add('is-under');
      triReadoutEv.classList.add('is-under');
      evMeterPin.style.background = '#38bdf8';
    } else {
      evMeterPin.style.background = '#4ade80';
    }
  }

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.preset) === appState.presetIdx);
  });
}

// --- 8. Control Listeners ---
sliderLens.addEventListener('input', () => {
  appState.focalMm = sliderToFocalMm(sliderLens.value);
  refreshAllUI();
});

document.querySelectorAll('.mini-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    appState.focalMm = Number(pill.dataset.mm);
    refreshAllUI();
    showToast(`Objetiva: ${evaluateFocalSpec(appState.focalMm).label}`);
  });
});

sliderAperture.addEventListener('input', () => {
  lastTouchedExposure = 'aperture';
  appState.apertureIdx = Number(sliderAperture.value);
  refreshAllUI();
});

sliderShutter.addEventListener('input', () => {
  lastTouchedExposure = 'shutter';
  appState.shutterIdx = Number(sliderShutter.value);
  refreshAllUI();
  if (appState.sensorInspectActive) {
    sonyCamera.triggerShutterCurtain(SHUTTERS[appState.shutterIdx].seconds);
  }
});

sliderIso.addEventListener('input', () => {
  lastTouchedExposure = 'iso';
  appState.isoIdx = Number(sliderIso.value);
  refreshAllUI();
});

selectFormat.addEventListener('change', () => {
  appState.formatIdx = Number(selectFormat.value);
  refreshAllUI();
  const fmt = SENSOR_FORMATS[appState.formatIdx];
  showToast(`Sensor: ${fmt.shortLabel} (${fmt.dimLabel}, corte ${fmt.cropFactor.toFixed(2)}×)`);
});

document.querySelectorAll('[data-sensor-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.sensorCropMode = btn.dataset.sensorMode;
    if (appState.formatIdx === 0) {
      appState.formatIdx = 5; // Jump from "Visor Limpo" to 4/3" for instant comparison feedback
    }
    refreshAllUI();
    showToast(
      appState.sensorCropMode === 'fill'
        ? `Recorte real preenchido ativo (${SENSOR_FORMATS[appState.formatIdx].shortLabel}).`
        : `Moldura comparativa ativa (${SENSOR_FORMATS[appState.formatIdx].shortLabel}).`
    );
  });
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
    showToast(`${PRESETS[appState.presetIdx].planeBadge}: ${PRESETS[appState.presetIdx].subtitle}`);
  });
});

function restorePresetBalance() {
  const rec = PRESETS[appState.presetIdx].recommended;
  appState.apertureIdx = rec.apertureIdx;
  appState.shutterIdx = rec.shutterIdx;
  appState.isoIdx = rec.isoIdx;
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
  refreshAllUI();
  closeOptionsPopover();
  showToast(
    appState.autoEV
      ? 'Auto-EV ativo: brilho travado para comparar zoom ou sensor.'
      : 'Modo Manual (M): ISO, obturador e abertura alteram a luz real!'
  );
}

btnToggleEv.addEventListener('click', toggleAutoEvState);
btnDrawerEv.addEventListener('click', toggleAutoEvState);

function toggleLcdFoldState() {
  const folded = sonyCamera.toggleLcdFold();
  const label = folded ? 'LCD Atrás' : 'LCD Lateral';
  btnFlipLcd.setAttribute('aria-pressed', String(folded));
  labelFlipLcd.textContent = label;
  btnQuickLcd.setAttribute('aria-pressed', String(folded));
  btnQuickLcd.textContent = label;
  closeOptionsPopover();
  showToast(
    folded
      ? 'LCD articulado encaixado rente às costas da câmera.'
      : 'LCD articulado aberto na lateral da Sony A6700.'
  );
}

btnFlipLcd.addEventListener('click', toggleLcdFoldState);
btnQuickLcd.addEventListener('click', toggleLcdFoldState);

function setBringVisor(active) {
  if (active) {
    appState.sensorInspectActive = false;
    sonyCamera.setSensorInspect(false);
    inspectYawOffset = 0;
    inspectPitchOffset = 0;
    if (window.matchMedia('(max-width: 767px)').matches) {
      closeDeckDrawer();
    }
  }
  appState.bringVisorToUser = active;
  syncFocusControlsUI();

  showToast(
    active
      ? 'Visor em foco! Arraste para girar a câmera ou use pinça para escalar.'
      : 'A Sony A6700 voltou a flutuar sobre o infográfico.'
  );
}

function setSensorInspect(active) {
  if (active) {
    appState.bringVisorToUser = false;
    inspectYawOffset = 0;
    inspectPitchOffset = 0;
    if (window.matchMedia('(max-width: 767px)').matches) {
      closeDeckDrawer();
    }
  }
  appState.sensorInspectActive = active;
  sonyCamera.setSensorInspect(active);
  syncFocusControlsUI();

  if (active) {
    const fmt = SENSOR_FORMATS[appState.formatIdx];
    showToast(`Lente desmontada! Sensor ${fmt.shortLabel} (${fmt.dimLabel}) — arraste para ver o brilho no silício.`);
  } else {
    showToast('Objetiva encaixada novamente na baioneta E-mount.');
  }
}

function exitFocusMode() {
  appState.bringVisorToUser = false;
  appState.sensorInspectActive = false;
  sonyCamera.setSensorInspect(false);
  syncFocusControlsUI();
  showToast('A Sony A6700 voltou a flutuar sobre o infográfico.');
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

btnQuickReturn.addEventListener('click', exitFocusMode);

btnShutterClick.addEventListener('click', () => {
  const aperture = APERTURES[appState.apertureIdx];
  const shutter = SHUTTERS[appState.shutterIdx];
  const iso = ISOS[appState.isoIdx];
  const formatGuide = SENSOR_FORMATS[appState.formatIdx];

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
    exitFocusMode();
  }
});

btnSurfaceOrient.addEventListener('click', () => {
  appState.surfaceOrientation = appState.surfaceOrientation === 'table' ? 'wall' : 'table';
  applyEnvironmentLayout(true);
  closeOptionsPopover();
  showToast(
    appState.surfaceOrientation === 'wall'
      ? 'Posição: Parede (Simulado) — folha vertical.'
      : 'Posição: Mesa (Simulado) — folha horizontal.'
  );
});

// --- 9. Environment Modes: Infográfico 3D ('sim') vs Câmera AR MindAR ('ar') ---
async function setEnvMode(mode) {
  if (!allowSimulator && mode !== 'ar') return;
  appState.envMode = mode;
  document.querySelectorAll('[data-env]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.env === mode);
  });

  if (mode !== 'ar') {
    arTracker.stop();
    appState.arTargetLocked = false;
    arScanReticle.setAttribute('hidden', '');
    applyEnvironmentLayout(true);
    showToast('Modo 3D: toque na câmera para o visor ou em CMOS para ver o sensor.');
    return;
  }

  closeDeckDrawer();
  arScanReticle.removeAttribute('hidden');
  await enableGyroAutoOrientation();
  applyEnvironmentLayout(false);
  await arTracker.start('./assets/infografico.mind');
}

document.querySelectorAll('[data-env]').forEach((btn) => {
  btn.addEventListener('click', () => setEnvMode(btn.dataset.env));
});

btnStartArGate.addEventListener('click', async () => {
  arLaunchGate.setAttribute('hidden', '');
  await setEnvMode('ar');
});

btnGateGuide.addEventListener('click', () => {
  arInfoDialog.showModal();
});

// --- 10. Native Dialog + Light-Dismiss Fallback ---
btnArGuide.addEventListener('click', () => {
  closeOptionsPopover();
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

// --- 11. Direct 3-Gesture Camera Interaction + Infographic Vector Hit-Testing ---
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
    showToast(`Objetiva no Infográfico → ${LENSES[action.index].label}`);
  } else if (action.type === 'format') {
    appState.formatIdx = appState.formatIdx === action.index ? 0 : action.index;
    showToast(`Sensor no Infográfico → ${SENSOR_FORMATS[appState.formatIdx].label}`);
  } else if (action.type === 'aperture' || action.type === 'lensApertureBar') {
    lastTouchedExposure = 'aperture';
    appState.apertureIdx = action.index;
    showToast(
      action.type === 'lensApertureBar'
        ? `Anel Vertical → Diafragma ${APERTURES[action.index].label}`
        : `Infográfico → Diafragma ${APERTURES[action.index].label}`
    );
  } else if (action.type === 'shutter') {
    lastTouchedExposure = 'shutter';
    appState.shutterIdx = action.index;
    showToast(`Infográfico → Obturador ${SHUTTERS[action.index].label}s`);
  } else if (action.type === 'iso') {
    lastTouchedExposure = 'iso';
    appState.isoIdx = action.index;
    showToast(`Infográfico → ${ISOS[action.index].label}`);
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
      showToast(`Escala da Sony A6700: ${Math.round(userScaleFactor * 100)}%`);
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

  if (draggingBoardTriangle || draggingLensAperture) {
    draggingBoardTriangle = false;
    draggingLensAperture = false;
    controls.enabled = appState.envMode === 'sim' && !isAnyFocus;
    return;
  }

  const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  if (dist > 6) return;

  if (isAnyFocus) {
    exitFocusMode();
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
    controls.enabled = !(appState.bringVisorToUser || appState.sensorInspectActive);
  }
});

// --- 12. Resize, Environment Boot & Render Loop ---
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  if (appState.envMode === 'sim') {
    camera.fov = camera.aspect < 0.85 ? 48 : 42;
  }
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (appState.envMode === 'ar') {
    arTracker.syncProjection();
  }
});

if (!allowSimulator) {
  envSwitch.setAttribute('hidden', '');
  arCamBadge.removeAttribute('hidden');
  btnSurfaceOrient.hidden = true;
  arLaunchGate.removeAttribute('hidden');
} else {
  arLaunchGate.setAttribute('hidden', '');
  arCamBadge.setAttribute('hidden', '');
  envSwitch.removeAttribute('hidden');
}

applyEnvironmentLayout(false);
sonyCamera.root.position.copy(dockedPos);
sonyCamera.root.quaternion.copy(dockedQuat);
syncFocusControlsUI();
refreshAllUI();

if (!allowSimulator || window.matchMedia('(max-width: 767px)').matches) {
  closeDeckDrawer();
} else {
  openDeckTab('lens');
}

showToast(
  allowSimulator
    ? 'Toque na A6700 para o visor, em CMOS para ver o sensor, ou no botão disparador.'
    : 'Toque em Iniciar Câmera AR e aponte para o infográfico impresso.'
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
    computeBroughtToViewerTransform(_targetCamPos, _targetCamQuat, _targetCamScale);
    sonyCamera.root.position.lerp(_targetCamPos, flyLerp);
    sonyCamera.root.quaternion.slerp(_targetCamQuat, flyLerp);
    sonyCamera.root.scale.lerp(_targetCamScale, flyLerp);

    visorScrimMesh.visible = true;
    visorScrimMat.opacity += (0.72 - visorScrimMat.opacity) * flyLerp;
  } else {
    _targetCamPos.copy(dockedPos);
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
