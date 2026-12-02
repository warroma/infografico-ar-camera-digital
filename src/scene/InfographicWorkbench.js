import * as THREE from 'three';
import {
  ARTBOARD_BOUNDS,
  LENS_FAN_ORIGIN_PT,
  LENS_FAN_ORIGIN_UV,
  LENSES,
  APERTURES,
  SHUTTERS,
  SHUTTER_RUNNER_ICONS,
  ISOS,
  ISO_ARC_SPEC,
  isoNormToArcPt,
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
    this.orbitalReticles = [];

    // 1. Exact Active Lens Vector Cone Highlight (matches Illustrator uuid 3036..3042)
    this.fovOriginLocal = this.uvToLocal(LENS_FAN_ORIGIN_UV[0], LENS_FAN_ORIGIN_UV[1], 0.011);

    this.activeConeFill = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
    );
    this.group.add(this.activeConeFill);

    this.activeConeOutline = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xf4f4f2 })
    );
    this.group.add(this.activeConeOutline);

    // Compact counter-rotating orbital reticles on bottom mm labels & top degree labels
    this.lensBotDot = this.createOrbitalReticle({ baseR: 0.072, speedScale: 1.0, compact: true });
    this.lensTopDot = this.createOrbitalReticle({ baseR: 0.062, speedScale: -0.9, compact: true });

    // 2. Exact Active Sensor Format Rectangle Highlight (matches Illustrator uuid 3018..3024)
    this.sensorRectFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.15,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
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

    // 3. Semi-Circular Continuous ISO Vector Slider Track + Active Fill + Contained Handle (uuid 110567)
    this.isoTrackOutline = this.buildIsoTrackOutline();
    this.group.add(this.isoTrackOutline);

    this.isoArcFill = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xe52b2b,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
    );
    this.group.add(this.isoArcFill);

    this.isoArcOutline = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xe52b2b, transparent: true, opacity: 0.92 })
    );
    this.group.add(this.isoArcOutline);

    // Crisp radial indicator needle spanning strictly inside [rInner+1.5, rOuter-1.5]
    this.isoNeedle = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xe52b2b, transparent: true, opacity: 0.98 })
    );
    this.group.add(this.isoNeedle);

    // Smoothly interpolated visual ISO slider progress (0..1) for fluid gliding
    this.isoVisualNorm = 0.375;
    this.isoTargetNorm = 0.375;
    this.isoDraggingLive = false;

    // 4. Counter-Rotating Orbital Reticles for All Circular Selections (Aperture, Shutter, Contained ISO Thumb)
    this.apertureMarker = this.createOrbitalReticle({ baseR: 0.125, speedScale: 1.05, accentColor: 0xf4f4f2 });
    this.shutterMarker = this.createOrbitalReticle({ baseR: 0.122, speedScale: -0.95, accentColor: 0xe52b2b });
    // Sized strictly inside the 35pt ISO curved bar width (outer radius ~13.0pt < 17.5pt half-width) with dark contrast core!
    this.isoMarker = this.createOrbitalReticle({ baseR: 0.080, speedScale: 1.15, accentColor: 0xe52b2b, darkBacking: true });

    // Vertical sliding diaphragm indicator inside the Objetivas lens illustration (uuid 3213)
    this.lensDiaBar = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.038),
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

    // 5. Exact Exposure Triangle Vector Outline + Counter-Rotating Orbital Puck (uuid 3491)
    const [tLeft, tTop, tRight, tBot] = EXPOSURE_TRIANGLE_BOUNDS_PT;
    const tMidX = (tLeft + tRight) * 0.5;
    this.triVerticesPt = {
      aperture: [tMidX, tTop + 10],        // Top vertex: Diafragma / Abertura
      shutter:  [tRight - 10, tBot - 8],   // Bottom-right vertex: Obturador
      iso:      [tLeft + 10, tBot - 8]     // Bottom-left vertex: ISO
    };

    const pTop = this.ptToLocal(tMidX, tTop + 2, 0.011);
    const pRight = this.ptToLocal(tRight - 2, tBot - 2, 0.011);
    const pLeft = this.ptToLocal(tLeft + 2, tBot - 2, 0.011);
    const triGeo = new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        pTop.x, pTop.y, pTop.z,
        pRight.x, pRight.y, pRight.z,
        pLeft.x, pLeft.y, pLeft.z
      ], 3)
    );
    this.triVectorBorder = new THREE.LineLoop(
      triGeo,
      new THREE.LineBasicMaterial({ color: 0xf4f4f2, transparent: true, opacity: 0.52 })
    );
    this.group.add(this.triVectorBorder);

    this.triPuck = new THREE.Mesh(
      new THREE.CircleGeometry(0.044, 24),
      new THREE.MeshBasicMaterial({
        color: 0xf4f4f2,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      })
    );
    this.triPuck.rotation.x = -Math.PI * 0.5;
    this.group.add(this.triPuck);

    this.triPuckHalo = this.createOrbitalReticle({ baseR: 0.112, speedScale: 1.1, accentColor: 0xe52b2b });

    // 6. Monochrome Optical Light Emergence Portal Rings anchored at printed E-mount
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
    this.emergenceRing.position.set(this.heroAnchorLocal.x, 0.014, this.heroAnchorLocal.z);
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
    this.emergenceOuterRing.position.set(this.heroAnchorLocal.x, 0.013, this.heroAnchorLocal.z);
    this.emergenceOuterRing.visible = false;
    this.group.add(this.emergenceOuterRing);
  }

  /**
   * Builds a clean, Swiss/HUD counter-rotating multi-arc circular reticle inspired by concentric
   * segmented rings rotating in opposite directions (clean, architectural, low poly).
   */
  createOrbitalReticle({ baseR = 0.115, accentColor = 0xe52b2b, speedScale = 1.0, compact = false, darkBacking = false } = {}) {
    const root = new THREE.Group();
    const layers = [];

    if (darkBacking) {
      // Subtle translucent obsidian disc ensures crisp visibility over BOTH bright-white & pitch-black ISO bar ends
      const discGeo = new THREE.CircleGeometry(baseR * 1.08, 28);
      const discMat = new THREE.MeshBasicMaterial({
        color: 0x09090b,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      });
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.rotation.x = -Math.PI * 0.5;
      root.add(disc);
    }

    const makeArcMesh = (innerR, outerR, startRad, lenRad, colorHex, opacity = 0.92) => {
      const geo = new THREE.RingGeometry(innerR, outerR, 28, 1, startRad, lenRad);
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI * 0.5;
      return mesh;
    };

    // Layer 1 (outer): bold architectural segmented arcs spinning clockwise
    const outerGrp = new THREE.Group();
    outerGrp.add(makeArcMesh(baseR * 0.98, baseR * 1.15, 0.20, 1.48, 0xf4f4f2, 0.94));
    outerGrp.add(makeArcMesh(baseR * 0.98, baseR * 1.15, 2.38, 0.92, 0xf4f4f2, 0.86));
    if (!compact) {
      outerGrp.add(makeArcMesh(baseR * 1.02, baseR * 1.07, 4.05, 1.25, 0xf4f4f2, 0.56));
    }
    root.add(outerGrp);
    layers.push({ group: outerGrp, speed: 0.68 * speedScale });

    // Layer 2 (middle): ultra-crisp hairline arcs spinning counter-clockwise
    const midGrp = new THREE.Group();
    midGrp.add(makeArcMesh(baseR * 0.81, baseR * 0.86, 0.82, 2.15, 0xf4f4f2, 0.78));
    midGrp.add(makeArcMesh(baseR * 0.81, baseR * 0.86, 3.78, 1.42, 0xf4f4f2, 0.60));
    root.add(midGrp);
    layers.push({ group: midGrp, speed: -1.16 * speedScale });

    // Layer 3 (inner): bold accent segmented arc spinning clockwise + delicate inner arc counter-clockwise
    if (!compact) {
      const innerGrp = new THREE.Group();
      innerGrp.add(makeArcMesh(baseR * 0.60, baseR * 0.72, 0.12, 1.62, accentColor, 0.94));
      innerGrp.add(makeArcMesh(baseR * 0.63, baseR * 0.69, 2.82, 1.28, 0xf4f4f2, 0.72));
      root.add(innerGrp);
      layers.push({ group: innerGrp, speed: 1.58 * speedScale });

      const coreGrp = new THREE.Group();
      coreGrp.add(makeArcMesh(baseR * 0.46, baseR * 0.51, 1.35, 1.75, 0xf4f4f2, 0.52));
      root.add(coreGrp);
      layers.push({ group: coreGrp, speed: -2.05 * speedScale });
    }

    this.group.add(root);
    this.orbitalReticles.push({ root, layers });
    return root;
  }

  /**
   * Builds a subtle full-length vector border matching the printed semi-circular ISO groove
   * (Moon min 136° to Sun max 44°) so the entire bar reads as one curved slider track.
   */
  buildIsoTrackOutline() {
    const { angleMinDeg, angleMaxDeg, rInnerPt, rOuterPt, centerPt } = ISO_ARC_SPEC;
    const [cx, cy] = centerPt;
    const segs = 30;
    const outerLoop = [];
    const innerLoop = [];

    for (let i = 0; i <= segs; i++) {
      const deg = angleMinDeg + (angleMaxDeg - angleMinDeg) * (i / segs);
      const rad = (deg * Math.PI) / 180;
      outerLoop.push(this.ptToLocal(cx + Math.cos(rad) * rOuterPt, cy + Math.sin(rad) * rOuterPt, 0.010));
      innerLoop.push(this.ptToLocal(cx + Math.cos(rad) * rInnerPt, cy + Math.sin(rad) * rInnerPt, 0.010));
    }

    const verts = [];
    outerLoop.forEach((p) => verts.push(p.x, p.y, p.z));
    for (let i = innerLoop.length - 1; i >= 0; i--) {
      const p = innerLoop[i];
      verts.push(p.x, p.y, p.z);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    return new THREE.LineLoop(
      geo,
      new THREE.LineBasicMaterial({ color: 0xf4f4f2, transparent: true, opacity: 0.34 })
    );
  }

  /**
   * Updates the semi-circular curved ISO vector progress bar strictly inside Illustrator uuid 110567
   * from left endcap (136.0° / Mín) to current ISO slider position tNorm ∈ [0, 1] (56.5° / Máx).
   */
  updateIsoArcSlider(tNorm) {
    const t = Math.max(0.0, Math.min(1.0, tNorm));
    const { angleMinDeg, angleMaxDeg, rInnerPt, rOuterPt, centerPt } = ISO_ARC_SPEC;
    const [cx, cy] = centerPt;
    const rIn = rInnerPt + 1.0;
    const rOut = rOuterPt - 1.0;

    // Update orbital handle position strictly inset inside both endcaps
    const [thumbX, thumbY] = isoNormToArcPt(t, ISO_ARC_SPEC.rMidPt, { insetEnds: true });
    this.isoMarker.position.copy(this.ptToLocal(thumbX, thumbY, 0.013));

    // Exact bar sweep angle from 136.0° (min) to 56.5° (max)
    const endDeg = angleMinDeg - t * (angleMinDeg - angleMaxDeg);
    const endRad = (endDeg * Math.PI) / 180;
    const nIn = this.ptToLocal(cx + Math.cos(endRad) * rIn, cy + Math.sin(endRad) * rIn, 0.013);
    const nOut = this.ptToLocal(cx + Math.cos(endRad) * rOut, cy + Math.sin(endRad) * rOut, 0.013);
    this.isoNeedle.geometry.dispose();
    const needleGeo = new THREE.BufferGeometry();
    needleGeo.setAttribute('position', new THREE.Float32BufferAttribute([nIn.x, nIn.y, nIn.z, nOut.x, nOut.y, nOut.z], 3));
    this.isoNeedle.geometry = needleGeo;

    // Avoid degenerate zero-width fill at t=0
    const fillSpanT = Math.max(0.012, t);
    const fillEndDeg = angleMinDeg - fillSpanT * (angleMinDeg - angleMaxDeg);
    const segs = Math.max(6, Math.round(fillSpanT * 28));

    const triVerts = [];
    const outerLoop = [];
    const innerLoop = [];

    for (let i = 0; i <= segs; i++) {
      const frac = i / segs;
      const deg = angleMinDeg + (fillEndDeg - angleMinDeg) * frac;
      const rad = (deg * Math.PI) / 180;
      const pIn = this.ptToLocal(cx + Math.cos(rad) * rIn, cy + Math.sin(rad) * rIn, 0.010);
      const pOut = this.ptToLocal(cx + Math.cos(rad) * rOut, cy + Math.sin(rad) * rOut, 0.010);
      outerLoop.push(pOut);
      innerLoop.push(pIn);
    }

    for (let i = 0; i < segs; i++) {
      const i0 = innerLoop[i];
      const o0 = outerLoop[i];
      const o1 = outerLoop[i + 1];
      const i1 = innerLoop[i + 1];
      triVerts.push(
        i0.x, i0.y, i0.z, o0.x, o0.y, o0.z, o1.x, o1.y, o1.z,
        i0.x, i0.y, i0.z, o1.x, o1.y, o1.z, i1.x, i1.y, i1.z
      );
    }

    const lineVerts = [];
    outerLoop.forEach((p) => lineVerts.push(p.x, p.y + 0.001, p.z));
    for (let i = innerLoop.length - 1; i >= 0; i--) {
      const p = innerLoop[i];
      lineVerts.push(p.x, p.y + 0.001, p.z);
    }

    this.isoArcFill.geometry.dispose();
    const fillGeo = new THREE.BufferGeometry();
    fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(triVerts, 3));
    this.isoArcFill.geometry = fillGeo;

    this.isoArcOutline.geometry.dispose();
    const outGeo = new THREE.BufferGeometry();
    outGeo.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3));
    this.isoArcOutline.geometry = outGeo;
  }

  setIsoContinuousNorm(tNorm, isDragging = false) {
    this.isoTargetNorm = Math.max(0, Math.min(1, tNorm));
    this.isoDraggingLive = isDragging;
    if (isDragging) {
      this.isoVisualNorm = this.isoTargetNorm;
      this.updateIsoArcSlider(this.isoVisualNorm);
    }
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
    const pTL = this.ptToLocal(l, t, 0.011);
    const pBR = this.ptToLocal(r, b, 0.011);
    const w = Math.abs(pBR.x - pTL.x);
    const h = Math.abs(pBR.z - pTL.z);
    const cx = (pTL.x + pBR.x) * 0.5;
    const cz = (pTL.z + pBR.z) * 0.5;

    this.sensorRectFill.visible = true;
    this.sensorRectFill.scale.set(w, h, 1);
    this.sensorRectFill.position.set(cx, 0.011, cz);

    const borderPts = [
      pTL.x, 0.012, pTL.z,
      pBR.x, 0.012, pTL.z,
      pBR.x, 0.012, pBR.z,
      pTL.x, 0.012, pBR.z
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

    // 1. Continuous Lens cone + compact orbital reticles on top/bottom labels (flush at yLift=0.012!)
    this.updateLensSectorGeometry(lens);
    this.lensBotDot.position.copy(this.uvToLocal(lens.hotspotUV[0], lens.hotspotUV[1], 0.012));
    this.lensTopDot.position.copy(this.uvToLocal(lens.topUV[0], lens.topUV[1], 0.012));

    // 2. Sensor Format exact vector box
    this.updateSensorRectHighlight(fmt);

    // 3. Curved Arcs around Sony α6700 (flush yLift=0.012 eliminates oblique parallax!)
    this.apertureMarker.position.copy(this.uvToLocal(ap.hotspotUV[0], ap.hotspotUV[1], 0.012));
    this.shutterMarker.position.copy(this.uvToLocal(sh.hotspotUV[0], sh.hotspotUV[1], 0.012));

    // Semi-circular continuous ISO vector bar target (glides smoothly in update(), stays live during drag)
    const isoNorm = state.isoIdx / (ISOS.length - 1);
    if (!this.isoDraggingLive) {
      this.isoTargetNorm = isoNorm;
      if (!this._isoInitDone) {
        this._isoInitDone = true;
        this.isoVisualNorm = isoNorm;
        this.updateIsoArcSlider(isoNorm);
      }
    }

    // Vertical diaphragm bar on Objetivas lens barrel (uuid 3213)
    const apFrac = state.apertureIdx / (APERTURES.length - 1);
    const barYPt = 239.5 + apFrac * (352.3 - 239.5);
    this.lensDiaBar.position.copy(this.ptToLocal(-3201.1, barYPt, 0.013));

    // 4. Exposure Triangle 3D Puck + orbital halo
    const sA = 1 - state.apertureIdx / (APERTURES.length - 1);
    const sS = state.shutterIdx / (SHUTTERS.length - 1);
    const sI = isoNorm;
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

    const puckLocal = this.ptToLocal(pxPt, pyPt, 0.013);
    this.triPuck.position.copy(puckLocal);
    this.triPuckHalo.position.set(puckLocal.x, 0.012, puckLocal.z);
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

    // E. Exact 4 Printed Shutter Runner Icons RIGHT of Sony α6700 (uuid 110562..110511)
    if (xPt >= -2260 && xPt <= -2162 && yPt >= -145 && yPt <= 88) {
      let bestRunner = null;
      let bestDist = Infinity;
      for (let i = 0; i < SHUTTER_RUNNER_ICONS.length; i++) {
        const icon = SHUTTER_RUNNER_ICONS[i];
        const d = Math.hypot(xPt - icon.pt[0], yPt - icon.pt[1]);
        if (d < bestDist) {
          bestDist = d;
          bestRunner = icon;
        }
      }
      if (bestRunner && bestDist <= 34) {
        return {
          type: 'shutter',
          index: bestRunner.defaultIdx,
          altIndex: bestRunner.altIdx
        };
      }
    }

    // F. Continuous Semi-Circular ISO Arc Slider BELOW Sony α6700 (strictly matching 136.0° -> 56.5° + Moon/Sun tap ends)
    const [isoCx, isoCy] = ISO_ARC_SPEC.centerPt;
    const isoR = Math.hypot(xPt - isoCx, yPt - isoCy);
    if (isoR >= ISO_ARC_SPEC.rInnerPt - 20 && isoR <= ISO_ARC_SPEC.rOuterPt + 26) {
      const angDeg = (Math.atan2(yPt - isoCy, xPt - isoCx) * 180) / Math.PI;
      if (angDeg >= ISO_ARC_SPEC.angleMaxDeg - 10 && angDeg <= ISO_ARC_SPEC.angleMinDeg + 10) {
        const tNorm = Math.max(
          0,
          Math.min(1, (ISO_ARC_SPEC.angleMinDeg - angDeg) / (ISO_ARC_SPEC.angleMinDeg - ISO_ARC_SPEC.angleMaxDeg))
        );
        return { type: 'iso', index: Math.round(tNorm * (ISOS.length - 1)), tNorm };
      }
    }

    return null;
  }

  /**
   * Smooth polar drag resolution once the user has grabbed the semi-circular ISO slider,
   * so slight radial finger drift never breaks continuous sliding from Moon (min) to Sun (max).
   */
  resolveIsoArcDrag(uv) {
    const u = uv.x;
    const v = 1.0 - uv.y;
    const xPt = ARTBOARD_BOUNDS.left + u * ARTBOARD_BOUNDS.width;
    const yPt = ARTBOARD_BOUNDS.top + v * ARTBOARD_BOUNDS.height;
    const [isoCx, isoCy] = ISO_ARC_SPEC.centerPt;
    const angDeg = (Math.atan2(yPt - isoCy, xPt - isoCx) * 180) / Math.PI;
    const tNorm = Math.max(
      0,
      Math.min(1, (ISO_ARC_SPEC.angleMinDeg - angDeg) / (ISO_ARC_SPEC.angleMinDeg - ISO_ARC_SPEC.angleMaxDeg))
    );
    return { type: 'iso', index: Math.round(tNorm * (ISOS.length - 1)), tNorm };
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

  update(elapsed, dt = 0.016, reducedMotion = false) {
    // Fluid 60fps glide for the semi-circular ISO progress bar & contained orbital handle
    if (!this.isoDraggingLive && Math.abs(this.isoTargetNorm - this.isoVisualNorm) > 0.0008) {
      const rate = reducedMotion ? 1.0 : Math.min(1.0, dt * 15.0);
      this.isoVisualNorm += (this.isoTargetNorm - this.isoVisualNorm) * rate;
      if (Math.abs(this.isoTargetNorm - this.isoVisualNorm) <= 0.0008) {
        this.isoVisualNorm = this.isoTargetNorm;
      }
      this.updateIsoArcSlider(this.isoVisualNorm);
    }

    if (!reducedMotion && this.orbitalReticles) {
      for (let i = 0; i < this.orbitalReticles.length; i++) {
        const { layers } = this.orbitalReticles[i];
        for (let j = 0; j < layers.length; j++) {
          layers[j].group.rotation.y += layers[j].speed * dt;
        }
      }
    }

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
