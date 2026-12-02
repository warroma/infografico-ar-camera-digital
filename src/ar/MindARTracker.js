import * as THREE from 'three';

/**
 * Lightweight MindAR Image Tracking wrapper using a single shared Three.js WebGLRenderer.
 * Returns structured permission/initialization results for explicit user feedback.
 */
export class MindARTracker {
  constructor({ videoEl, camera, worldWidth = 8.485, onTargetFound, onTargetLost, onMatrixUpdate, onStatus }) {
    this.videoEl = videoEl;
    this.camera = camera;
    this.worldWidth = worldWidth;
    this.onTargetFound = onTargetFound;
    this.onTargetLost = onTargetLost;
    this.onMatrixUpdate = onMatrixUpdate;
    this.onStatus = onStatus;

    this.controller = null;
    this.postMatrix = new THREE.Matrix4();
    this.tempMatrix = new THREE.Matrix4();
    this.worldScale = 1.0;
    this.isRunning = false;
    this.isLocked = false;
  }

  async start(targetMindUrl = './assets/infografico.mind') {
    if (this.isRunning) return { ok: true };

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const message = 'Acesso à câmera requer conexão segura (HTTPS). Abra pelo endereço oficial.';
      this.onStatus?.(message);
      return { ok: false, reason: 'no-https', message };
    }

    this.onStatus?.('Solicitando acesso à câmera traseira...');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        const message = 'Permissão de câmera negada. Libere o acesso à câmera nas configurações do navegador e toque em Tentar Novamente.';
        this.onStatus?.(message);
        return { ok: false, reason: 'denied', message };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
        const message = 'Nenhuma câmera traseira compatível foi encontrada neste dispositivo.';
        this.onStatus?.(message);
        return { ok: false, reason: 'no-camera', message };
      }
      if (name === 'NotReadableError' || name === 'AbortError') {
        const message = 'A câmera está ocupada por outro aplicativo. Feche outros apps e tente novamente.';
        this.onStatus?.(message);
        return { ok: false, reason: 'busy', message };
      }
      const message = 'Não foi possível iniciar a câmera AR. Verifique as permissões e tente novamente.';
      this.onStatus?.(message);
      return { ok: false, reason: 'error', message };
    }

    this.stream = stream;
    this.videoEl.srcObject = stream;
    this.videoEl.classList.add('is-active');

    await new Promise((resolve) => {
      if (this.videoEl.readyState >= 1 && this.videoEl.videoWidth > 0) {
        resolve();
      } else {
        this.videoEl.addEventListener('loadedmetadata', resolve, { once: true });
      }
    });
    await this.videoEl.play();

    this.videoEl.setAttribute('width', this.videoEl.videoWidth);
    this.videoEl.setAttribute('height', this.videoEl.videoHeight);

    try {
      this.onStatus?.('Calibrando rastreador óptico MindAR...');
      const { Controller } = await import('../vendor/mindar/mindar-image.prod.js');

      this.controller = new Controller({
        inputWidth: this.videoEl.videoWidth,
        inputHeight: this.videoEl.videoHeight,
        filterMinCF: 0.0002,
        filterBeta: 0.003,
        warmupTolerance: 2,
        missTolerance: 35,
        maxTrack: 1,
        onUpdate: (data) => {
          if (data.type !== 'updateMatrix') return;
          const { worldMatrix } = data;
          if (worldMatrix !== null) {
            this.tempMatrix.elements = [...worldMatrix];
            // Normalize target pixel units into Three.js workbench units (pure scale = 1, Z in -8..-45!)
            // Uniform scaling of camera space is an exact perspective similarity transform (0px screen shift).
            this.tempMatrix.elements[12] *= this.worldScale;
            this.tempMatrix.elements[13] *= this.worldScale;
            this.tempMatrix.elements[14] *= this.worldScale;
            this.tempMatrix.multiply(this.postMatrix);
            if (!this.isLocked) {
              this.isLocked = true;
              this.onTargetFound?.();
            }
            this.onMatrixUpdate?.(this.tempMatrix);
          } else if (this.isLocked) {
            this.isLocked = false;
            this.onTargetLost?.();
          }
        }
      });

      const { dimensions } = await this.controller.addImageTargets(targetMindUrl);
      const [w, h] = dimensions[0];
      this.targetWidth = w;
      this.targetHeight = h;
      this.worldScale = this.worldWidth / Math.max(1, w);
      const worldH = (h / Math.max(1, w)) * this.worldWidth;
      const pos = new THREE.Vector3(this.worldWidth * 0.5, worldH * 0.5, 0);
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3(1, 1, 1);
      this.postMatrix.compose(pos, quat, scl);

      this.syncProjection();
      await this.controller.dummyRun(this.videoEl);
      this.controller.processVideo(this.videoEl);
      this.isRunning = true;
      this.onStatus?.('Aponte a câmera para o infográfico Luz, Câmera, Ação.');
      return { ok: true };
    } catch (err) {
      console.warn('MindAR tracker initialization error:', err);
      this.stop();
      const message = 'Falha ao carregar o rastreador do infográfico. Recarregue a página para tentar novamente.';
      this.onStatus?.(message);
      return { ok: false, reason: 'tracker-error', message };
    }
  }

  syncProjection({ focusNear = false } = {}) {
    if (!this.controller || !this.videoEl.videoWidth) return;
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const proj = this.controller.getProjectionMatrix();
    const inputW = this.controller.inputWidth;
    const inputH = this.controller.inputHeight;
    const inputAspect = inputW / inputH;
    const viewAspect = vw / Math.max(1, vh);

    // Match official MindAR Three.js cover projection exact formula (handles portrait & landscape phones)
    let renderedH;
    if (inputAspect > viewAspect) {
      renderedH = vh;
    } else {
      renderedH = (vw / inputW) * inputH;
    }
    const scaleRatio = vh / Math.max(1, renderedH);

    const fov = (2 * Math.atan((1 / proj[5]) * scaleRatio) * 180) / Math.PI;

    this.camera.fov = fov;
    // Normalized world space places poster at Z = -8..-45 units: crisp depth precision & zero far clipping at any distance!
    this.camera.near = 0.2;
    this.camera.far = 500;
    this.camera.aspect = viewAspect;
    this.camera.updateProjectionMatrix();
  }

  stop() {
    if (this.controller) {
      try {
        this.controller.stopProcessVideo();
      } catch {
        // ignore stop errors
      }
      this.controller = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.videoEl.srcObject = null;
    this.videoEl.classList.remove('is-active');
    this.isRunning = false;
    this.isLocked = false;
  }
}
