import * as THREE from 'three';
import {
  ARTBOARD_BOUNDS,
  LENS_FAN_ORIGIN_PT,
  LENS_FAN_ORIGIN_UV,
  LENSES,
  APERTURES,
  SHUTTERS,
  ISOS,
  SENSOR_FORMATS,
  EXPOSURE_TRIANGLE_BOUNDS_PT,
  CAMERA_HERO_UV,
  ptToUV
} from '../data/cameraSpecs.js';

export class InfographicWorkbench {
  constructor({ loadSimulatedSheet = true } = {}) {
    this.group = new THREE.Group();
    this.boardW = 8.485; // Exact A3 Landscape ratio (1190.55 / 841.89 = 1.41414) * 6.0
    this.boardH = 6.0;
    this.ptScale = this.boardW / ARTBOARD_BOUNDS.width; // ~0.007127 world units per Illustrator pt
    this.loadSimulatedSheet = loadSimulatedSheet;

    this.buildBoard();
    this.buildVectorHighlights();
  }

  uvToLocal(u, v, yLift = 0.018) {
    return new THREE.Vector3(
      (u - 0.5) * this.boardW,
      yLift,
      (v - 0.5) * this.boardH
    );
  }

  ptToLocal(xPt, yPt, yLift = 0.018) {
    const [u, v] = ptToUV(xPt, yPt);
    return this.uvToLocal(u, v, yLift);
  }

  buildBoard() {
    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(this.boardW + 0.14, 0.05, this.boardH + 0.14),
      new THREE.MeshStandardMaterial({
        color: 0x0c0c0e,
        roughness: 0.85,
        metalness: 0.08
      })
    );
    backing.position.y = -0.055;
    backing.receiveShadow = true;
    backing.visible = this.loadSimulatedSheet;
    this.group.add(backing);

    this.backingMesh = backing;
    if (this.loadSimulatedSheet) {
      const loader = new THREE.TextureLoader();
      const sheetTex = loader.load('./assets/infografico-ar-v2.webp');
      sheetTex.colorSpace = THREE.SRGBColorSpace;
      sheetTex.anisotropy = 8;

      this.sheetMat = new THREE.MeshStandardMaterial({
        map: sheetTex,
        roughness: 0.74,
        metalness: 0.04
      });
    } else {
      // Production AR-only mode: invisible raycast hit-plane with zero simulated poster texture
      this.sheetMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.0,
        depthWrite: false
      });
    }

    this.sheetMesh = new THREE.Mesh(new THREE.PlaneGeometry(this.boardW, this.boardH), this.sheetMat);
    this.sheetMesh.rotation.x = -Math.PI * 0.5;
    this.sheetMesh.receiveShadow = true;
    this.group.add(this.sheetMesh);

    // Pure coordinate anchor on the printed E-mount (no orange ring projection!)
    this.heroAnchorLocal = this.uvToLocal(CAMERA_HERO_UV[0], CAMERA_HERO_UV[1], 0.014);
  }

  buildVectorHighlights() {
    // 1. Exact Active Lens Vector Cone Highlight (matches Illustrator uuid 1268..1274!)
    this.fovOriginLocal = this.uvToLocal(LENS_FAN_ORIGIN_UV[0], LENS_FAN_ORIGIN_UV[1], 0.020);

    this.activeConeFill = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.group.add(this.activeConeFill);

    this.activeConeOutline = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xf4f4f2 })
    );
    this.group.add(this.activeConeOutline);

    // Subtle editorial monochrome indicators on bottom mm labels & top degree labels
    this.lensBotDot = this.makeIndicatorDot(0.082, 0xf4f4f2);
    this.lensTopDot = this.makeIndicatorDot(0.072, 0xf4f4f2);

    // 2. Exact Active Sensor Format Rectangle Highlight (matches Illustrator uuid 1252..1258!)
    this.sensorRectFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.sensorRectFill.rotation.x = -Math.PI * 0.5;
    this.sensorRectFill.visible = false;
    this.group.add(this.sensorRectFill);

    this.sensorRectBorder = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xf4f4f2 })
    );
    this.sensorRectBorder.visible = false;
    this.group.add(this.sensorRectBorder);

    // 3. Active Optical Viewfinder Reticle Markers for the Curved Arcs around Sony α6700
    this.apertureMarker = this.makeIndicatorRing(0.088, 0.114, 0xf4f4f2);
    this.shutterMarker = this.makeIndicatorRing(0.084, 0.110, 0xf4f4f2);
    this.isoMarker = this.makeIndicatorRing(0.068, 0.094, 0xe52b2b);

    // Vertical sliding diaphragm indicator inside the Objetivas lens illustration (uuid 3213)
    this.lensDiaBar = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.042),
      new THREE.MeshBasicMaterial({
        color: 0xe52b2b,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      })
    );
    this.lensDiaBar.rotation.x = -Math.PI * 0.5;
    this.group.add(this.lensDiaBar);

    // 4. 3D Joystick Puck inside the finalized Exposure Triangle (uuid 3491)
    const [tLeft, tTop, tRight, tBot] = EXPOSURE_TRIANGLE_BOUNDS_PT;
    const tMidX = (tLeft + tRight) * 0.5;
    this.triVerticesPt = {
      aperture: [tMidX, tTop + 10],        // Top vertex: Diafragma / Abertura
      shutter:  [tRight - 10, tBot - 8],   // Bottom-right vertex: Obturador
      iso:      [tLeft + 10, tBot - 8]     // Bottom-left vertex: ISO
    };

    this.triPuck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.064, 0.064, 0.024, 20),
      new THREE.MeshBasicMaterial({ color: 0xf4f4f2 })
    );
    this.group.add(this.triPuck);

    this.triPuckHalo = this.makeIndicatorRing(0.086, 0.114, 0xe52b2b);

    // 5. Monochrome Optical Light Emergence Portal Rings anchored at printed E-mount
    this.emergencePulse = null;
    this.emergenceRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.emergenceRing = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.40, 48), this.emergenceRingMat);
    this.emergenceRing.rotation.x = -Math.PI * 0.5;
    this.emergenceRing.position.set(this.heroAnchorLocal.x, 0.026, this.heroAnchorLocal.z);
    this.emergenceRing.visible = false;
    this.group.add(this.emergenceRing);

    this.emergenceOuterMat = new THREE.MeshBasicMaterial({
      color: 0xd4d4d8,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.emergenceOuterRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.46, 48), this.emergenceOuterMat);
    this.emergenceOuterRing.rotation.x = -Math.PI * 0.5;
    this.emergenceOuterRing.position.set(this.heroAnchorLocal.x, 0.025, this.heroAnchorLocal.z);
    this.emergenceOuterRing.visible = false;
    this.group.add(this.emergenceOuterRing);
  }

  makeIndicatorDot(radius, colorHex) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.55, radius, 20),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide
      })
    );
    m.rotation.x = -Math.PI * 0.5;
    this.group.add(m);
    return m;
  }

  makeIndicatorRing(innerR, outerR, colorHex) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(innerR, outerR, 24),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide
      })
    );
    m.rotation.x = -Math.PI * 0.5;
    this.group.add(m);
    return m;
  }

  updateLensSectorGeometry(lensSpec) {
    const r = lensSpec.fanRadiusPt * this.ptScale;
    const halfRad = THREE.MathUtils.degToRad(lensSpec.fanHalfAngleDeg);
    const ox = this.fovOriginLocal.x;
    const oy = this.fovOriginLocal.y;
    const oz = this.fovOriginLocal.z;

    const segs = 28;
    const triVerts = [];
    const lineVerts = [ox, oy + 0.003, oz];

    for (let i = 0; i <= segs; i++) {
      const a = -halfRad + (i / segs) * (halfRad * 2);
      const px = ox + Math.cos(a) * r;
      const pz = oz + Math.sin(a) * r;
      lineVerts.push(px, oy + 0.003, pz);

      if (i < segs) {
        const aNext = -halfRad + ((i + 1) / segs) * (halfRad * 2);
        triVerts.push(
          ox, oy, oz,
          px, oy, pz,
          ox + Math.cos(aNext) * r, oy, oz + Math.sin(aNext) * r
        );
      }
    }

    this.activeConeFill.geometry.dispose();
    const fillGeo = new THREE.BufferGeometry();
    fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(triVerts, 3));
    this.activeConeFill.geometry = fillGeo;

    this.activeConeOutline.geometry.dispose();
    const outGeo = new THREE.BufferGeometry();
    outGeo.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3));
    this.activeConeOutline.geometry = outGeo;
  }

  updateSensorRectHighlight(fmt) {
    if (!fmt || !fmt.rectBoundsPt) {
      this.sensorRectFill.visible = false;
      this.sensorRectBorder.visible = false;
      return;
    }

    const [l, t, r, b] = fmt.rectBoundsPt;
    const pTL = this.ptToLocal(l, t, 0.022);
    const pBR = this.ptToLocal(r, b, 0.022);
    const w = Math.abs(pBR.x - pTL.x);
    const h = Math.abs(pBR.z - pTL.z);
    const cx = (pTL.x + pBR.x) * 0.5;
    const cz = (pTL.z + pBR.z) * 0.5;

    this.sensorRectFill.visible = true;
    this.sensorRectFill.scale.set(w, h, 1);
    this.sensorRectFill.position.set(cx, 0.020, cz);

    const borderPts = [
      pTL.x, 0.024, pTL.z,
      pBR.x, 0.024, pTL.z,
      pBR.x, 0.024, pBR.z,
      pTL.x, 0.024, pBR.z
    ];
    this.sensorRectBorder.geometry.dispose();
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute('position', new THREE.Float32BufferAttribute(borderPts, 3));
    this.sensorRectBorder.geometry = bGeo;
    this.sensorRectBorder.visible = true;
  }

  /**
   * Syncs all visual vector overlays on the 3D infographic with current camera state
   */
  syncActiveState(state, lensSpec) {
    const lens = lensSpec || LENSES[0];
    const ap = APERTURES[state.apertureIdx];
    const sh = SHUTTERS[state.shutterIdx];
    const iso = ISOS[state.isoIdx];
    const fmt = SENSOR_FORMATS[state.formatIdx];

    // 1. Continuous Lens cone + top/bottom dots
    this.updateLensSectorGeometry(lens);
    this.lensBotDot.position.copy(this.uvToLocal(lens.hotspotUV[0], lens.hotspotUV[1], 0.022));
    this.lensTopDot.position.copy(this.uvToLocal(lens.topUV[0], lens.topUV[1], 0.022));

    // 2. Sensor Format box
    this.updateSensorRectHighlight(fmt);

    // 3. Curved Arcs around Sony α6700 + vertical diaphragm bar on Objetivas lens barrel (uuid 3213)
    this.apertureMarker.position.copy(this.uvToLocal(ap.hotspotUV[0], ap.hotspotUV[1], 0.042));
    this.shutterMarker.position.copy(this.uvToLocal(sh.hotspotUV[0], sh.hotspotUV[1], 0.042));
    this.isoMarker.position.copy(this.uvToLocal(iso.hotspotUV[0], iso.hotspotUV[1], 0.042));

    const apFrac = state.apertureIdx / (APERTURES.length - 1);
    const barYPt = 239.5 + apFrac * (352.3 - 239.5);
    this.lensDiaBar.position.copy(this.ptToLocal(-3201.1, barYPt, 0.046));

    // 4. Exposure Triangle 3D Puck position from current normalized weights
    // Open aperture (idx 0 -> 1.0), Slow shutter (idx 9 -> 1.0), High ISO (idx 8 -> 1.0)
    const sA = 1 - state.apertureIdx / (APERTURES.length - 1);
    const sS = state.shutterIdx / (SHUTTERS.length - 1);
    const sI = state.isoIdx / (ISOS.length - 1);
    const sum = sA + sS + sI;
    const wA = sum > 0.001 ? sA / sum : 1 / 3;
    const wS = sum > 0.001 ? sS / sum : 1 / 3;
    const wI = sum > 0.001 ? sI / sum : 1 / 3;

    const pxPt =
      wA * this.triVerticesPt.aperture[0] +
      wS * this.triVerticesPt.shutter[0] +
      wI * this.triVerticesPt.iso[0];
    const pyPt =
      wA * this.triVerticesPt.aperture[1] +
      wS * this.triVerticesPt.shutter[1] +
      wI * this.triVerticesPt.iso[1];

    const puckLocal = this.ptToLocal(pxPt, pyPt, 0.028);
    this.triPuck.position.copy(puckLocal);
    this.triPuckHalo.position.set(puckLocal.x, 0.022, puckLocal.z);
  }

  /**
   * Exact mathematical hit-test in Illustrator Artboard coordinates (xPt, yPt)
   * Returns an action object or null if blank space was clicked.
   */
  resolveSheetHit(uv) {
    const u = uv.x;
    const v = 1.0 - uv.y; // PlaneGeometry UV.y=1 is top (v=0)
    const xPt = ARTBOARD_BOUNDS.left + u * ARTBOARD_BOUNDS.width;
    const yPt = ARTBOARD_BOUNDS.top + v * ARTBOARD_BOUNDS.height;

    // A. Check Exposure Triangle Joystick (uuid 1725, padded by 12pt for finger touch)
    const [tL, tT, tR, tB] = EXPOSURE_TRIANGLE_BOUNDS_PT;
    if (xPt >= tL - 12 && xPt <= tR + 12 && yPt >= tT - 12 && yPt <= tB + 12) {
      const weights = this.computeBarycentricWeights(xPt, yPt);
      return { type: 'triangleJoystick', weights };
    }

    // B. Check Sensor Formats (uuid 1234: 7 text labels + 7 nested rectangles!)
    // 1) Text labels first (with ±6pt padding)
    for (let idx = 1; idx < SENSOR_FORMATS.length; idx++) {
      const lb = SENSOR_FORMATS[idx].labelBoundsPt;
      if (lb && xPt >= lb[0] - 6 && xPt <= lb[2] + 6 && yPt >= lb[1] - 5 && yPt <= lb[3] + 5) {
        return { type: 'format', index: idx };
      }
    }
    // 2) Nested rectangles (pick smallest-area containing rectangle!)
    let bestFmtIdx = -1;
    let bestArea = Infinity;
    for (let idx = 1; idx < SENSOR_FORMATS.length; idx++) {
      const rb = SENSOR_FORMATS[idx].rectBoundsPt;
      if (rb && xPt >= rb[0] - 2 && xPt <= rb[2] + 2 && yPt >= rb[1] - 2 && yPt <= rb[3] + 2) {
        const area = (rb[2] - rb[0]) * (rb[3] - rb[1]);
        if (area < bestArea) {
          bestArea = area;
          bestFmtIdx = idx;
        }
      }
    }
    if (bestFmtIdx !== -1) {
      return { type: 'format', index: bestFmtIdx };
    }

    // B2. Check Vertical Diaphragm Indicator on the Objetivas Lens Illustration (uuid 3213: xPt [-3268..-3145], yPt [205..390])
    if (xPt >= -3268 && xPt <= -3145 && yPt >= 205 && yPt <= 390) {
      const tNorm = Math.max(0, Math.min(1, (yPt - 239.5) / (352.3 - 239.5)));
      return { type: 'lensApertureBar', index: Math.round(tNorm * (APERTURES.length - 1)) };
    }

    // C. Check Objetivas: Bottom mm labels, Top degree labels, AND all 7 Vector Fan Cones (uuid 3035)
    if (xPt >= -3145 && xPt <= -2758 && yPt >= 186 && yPt <= 414) {
      // Bottom mm row (yPt ~ 391..403)
      if (yPt >= 384 && yPt <= 414) {
        let closestIdx = 0;
        let minDx = Infinity;
        LENSES.forEach((l, idx) => {
          const d = Math.abs(xPt - l.botLabelPt[0]);
          if (d < minDx) { minDx = d; closestIdx = idx; }
        });
        if (minDx < 28) return { type: 'lens', index: closestIdx };
      }
      // Top FOV degree row (yPt ~ 196..207)
      if (yPt >= 186 && yPt <= 214) {
        let closestIdx = 0;
        let minDx = Infinity;
        LENSES.forEach((l, idx) => {
          const d = Math.abs(xPt - l.topLabelPt[0]);
          if (d < minDx) { minDx = d; closestIdx = idx; }
        });
        if (minDx < 24) return { type: 'lens', index: closestIdx };
      }

      // Vector Fan Cones (nodal origin -3129.87, 299.60)
      const dx = xPt - LENS_FAN_ORIGIN_PT[0];
      const dy = yPt - LENS_FAN_ORIGIN_PT[1];
      if (dx >= -4) {
        const rPt = Math.hypot(Math.max(0, dx), dy);
        const angDeg = Math.abs((Math.atan2(dy, Math.max(0.1, dx)) * 180) / Math.PI);

        // Test from outermost telephoto reach inward, then angular bands inside semicircle
        if (rPt <= 338) {
          if (rPt > 299.6 && angDeg <= 6.5) return { type: 'lens', index: 6 }; // 400mm
          if (rPt > 276.3 && angDeg <= 10.5) return { type: 'lens', index: 5 }; // 200mm
          if (rPt > 221.2 && angDeg <= 16.0) return { type: 'lens', index: 4 }; // 135mm
          if (rPt > 166.1 && angDeg <= 22.5) return { type: 'lens', index: 3 }; // 50mm
          if (rPt > 111.2 && angDeg <= 30.0) return { type: 'lens', index: 2 }; // 35mm
          if (rPt > 84.6 && angDeg <= 54.0) return { type: 'lens', index: 1 };  // 24mm
          if (rPt <= 88.0 && angDeg <= 92.0) {
            if (angDeg > 50.5) return { type: 'lens', index: 0 }; // 8mm semicircle ears
            if (angDeg > 26.4) return { type: 'lens', index: 1 }; // 24mm
            if (angDeg > 19.5) return { type: 'lens', index: 2 }; // 35mm
            if (angDeg > 12.9) return { type: 'lens', index: 3 }; // 50mm
            if (angDeg > 7.1)  return { type: 'lens', index: 4 }; // 135mm
            if (angDeg > 3.7)  return { type: 'lens', index: 5 }; // 200mm
            return { type: 'lens', index: 6 };                    // 400mm central axis
          }
        }
      }
    }

    // D. Curved Aperture Arc ABOVE Sony α6700 (f/16..f/1.4: uuid 110392..110455)
    if (xPt >= -2630 && xPt <= -2300 && yPt >= -322 && yPt <= -195) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let idx = 0; idx < APERTURES.length; idx++) {
        if (!APERTURES[idx].hasArcIcon) continue;
        const [ax, ay] = APERTURES[idx].arcPt;
        const d = Math.hypot(xPt - ax, yPt - ay);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
      if (bestIdx !== -1 && bestDist <= 30) {
        return { type: 'aperture', index: bestIdx };
      }
    }

    // E. Curved Shutter Arc RIGHT of Sony α6700 (Exposição do obturador: uuid 110510)
    if (xPt >= -2258 && xPt <= -2162 && yPt >= -142 && yPt <= 86) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let idx = 0; idx < SHUTTERS.length; idx++) {
        const [sx, sy] = SHUTTERS[idx].arcPt;
        const d = Math.hypot(xPt - sx, yPt - sy);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
      if (bestIdx !== -1 && bestDist <= 34) {
        return { type: 'shutter', index: bestIdx };
      }
    }

    // F. Curved ISO Arc BELOW Sony α6700 (Sensibilidade à luz 100..3200 + moon/sun: uuid 110384/110567)
    if (xPt >= -2695 && xPt <= -2308 && yPt >= 58 && yPt <= 208) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let idx = 0; idx < ISOS.length; idx++) {
        const [ix, iy] = ISOS[idx].arcPt;
        const d = Math.hypot(xPt - ix, yPt - iy);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
      if (bestIdx !== -1 && bestDist <= 38) {
        return { type: 'iso', index: bestIdx };
      }
    }

    return null;
  }

  computeBarycentricWeights(xPt, yPt) {
    const vA = this.triVerticesPt.aperture;
    const vS = this.triVerticesPt.shutter;
    const vI = this.triVerticesPt.iso;

    const det = (vS[1] - vI[1]) * (vA[0] - vI[0]) + (vI[0] - vS[0]) * (vA[1] - vI[1]);
    let wA = ((vS[1] - vI[1]) * (xPt - vI[0]) + (vI[0] - vS[0]) * (yPt - vI[1])) / det;
    let wS = ((vI[1] - vA[1]) * (xPt - vI[0]) + (vA[0] - vI[0]) * (yPt - vI[1])) / det;
    let wI = 1.0 - wA - wS;

    wA = Math.max(0.02, wA);
    wS = Math.max(0.02, wS);
    wI = Math.max(0.02, wI);
    const sum = wA + wS + wI;
    return { wA: wA / sum, wS: wS / sum, wI: wI / sum };
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  /**
   * In live MindAR Tracking mode, we hide the opaque sheet & backing so the real
   * Illustrator monitor / printed poster shows through while keeping all glowing vector
   * highlights & invisible raycast hit-plane active!
   */
  setTransparentOverlayMode(isTransparent) {
    this.backingMesh.visible = !isTransparent;
    this.sheetMat.transparent = isTransparent;
    this.sheetMat.opacity = isTransparent ? 0.0 : 1.0;
    this.sheetMat.depthWrite = !isTransparent;
    this.sheetMat.needsUpdate = true;
  }

  triggerEmergencePulse() {
    this.emergencePulse = { progress: 0.0, duration: 0.95 };
    this.emergenceRing.visible = true;
    this.emergenceOuterRing.visible = true;
    this.emergenceRingMat.opacity = 0.95;
    this.emergenceOuterMat.opacity = 0.85;
    this.emergenceRing.scale.setScalar(0.55);
    this.emergenceOuterRing.scale.setScalar(0.70);
  }

  update(elapsed, dt = 0.016) {
    this.triPuckHalo.scale.setScalar(1 + Math.sin(elapsed * 4.2) * 0.08);

    if (this.emergencePulse) {
      this.emergencePulse.progress += dt / this.emergencePulse.duration;
      const p = Math.min(1.0, this.emergencePulse.progress);
      const easeOut = 1 - Math.pow(1 - p, 3);
      this.emergenceRing.scale.setScalar(0.55 + easeOut * 1.60);
      this.emergenceOuterRing.scale.setScalar(0.70 + easeOut * 2.15);
      this.emergenceRingMat.opacity = Math.max(0, (1 - p) * 0.95);
      this.emergenceOuterMat.opacity = Math.max(0, (1 - p * 0.92) * 0.78);

      if (this.emergencePulse.progress >= 1.0) {
        this.emergencePulse = null;
        this.emergenceRing.visible = false;
        this.emergenceOuterRing.visible = false;
      }
    }
  }
}
