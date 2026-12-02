import * as THREE from 'three';

/**
 * Lightweight MindAR Image Tracking wrapper using a single shared Three.js WebGLRenderer.
 * Lazy-loads the MindAR Controller only when the user enters "Câmera AR" mode.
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
    if (this.isRunning) return true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.onStatus?.('Câmera bloqueada sem HTTPS. Abra esta experiência por um endereço HTTPS (como o GitHub Pages).');
      return false;
    }

    this.onStatus?.('Abrindo câmera traseira...');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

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
      this.onStatus?.('Carregando rastreador óptico MindAR...');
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
      this.onStatus?.('Aponte a câmera para a Prancheta 1 cópia no monitor ou papel!');
      return true;
    } catch (err) {
      console.warn('MindAR fallback to free AR camera:', err);
      this.isRunning = true;
      this.onStatus?.('Câmera AR ativa (modo livre). Aponte para o ambiente ou toque em "Trazer Visor".');
      return true;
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
    // Balanced near/far (0.2..800) prevents both near-plane clipping AND mobile Z-fighting flicker!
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
