import * as THREE from 'three';

/**
 * Lightweight MindAR Image Tracking wrapper using a single shared Three.js WebGLRenderer.
 * Returns structured permission/initialization results for explicit user feedback.
 */
export class MindARTracker {
  constructor({ videoEl, camera, onTargetFound, onTargetLost, onMatrixUpdate, onStatus }) {
    this.videoEl = videoEl;
    this.camera = camera;
    this.onTargetFound = onTargetFound;
    this.onTargetLost = onTargetLost;
    this.onMatrixUpdate = onMatrixUpdate;
    this.onStatus = onStatus;

    this.controller = null;
    this.postMatrix = new THREE.Matrix4();
    this.tempMatrix = new THREE.Matrix4();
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
        filterMinCF: 0.0008,
        filterBeta: 0.008,
        warmupTolerance: 3,
        missTolerance: 6,
        maxTrack: 1,
        onUpdate: (data) => {
          if (data.type !== 'updateMatrix') return;
          const { worldMatrix } = data;
          if (worldMatrix !== null) {
            this.tempMatrix.elements = [...worldMatrix];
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
      const pos = new THREE.Vector3(w / 2, w / 2 + (h - w) / 2, 0);
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3(w, w, w);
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

  syncProjection() {
    if (!this.controller || !this.videoEl.videoWidth) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const proj = this.controller.getProjectionMatrix();
    const inputAspect = this.controller.inputWidth / this.controller.inputHeight;
    const viewAspect = vw / vh;

    let scaleRatio;
    if (inputAspect > viewAspect) {
      scaleRatio = vh / (vh * (this.videoEl.videoWidth / this.controller.inputWidth));
    } else {
      const h = (vw / this.controller.inputWidth) * this.controller.inputHeight;
      scaleRatio = vh / h;
    }

    const fov = (2 * Math.atan((1 / proj[5]) * scaleRatio) * 180) / Math.PI;
    const far = proj[14] / (proj[10] + 1);

    this.camera.fov = fov;
    this.camera.near = 0.2;
    this.camera.far = Math.min(2000, Math.max(400, far));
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
