import * as THREE from 'three';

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

    // Clean matte-black outer barrel retaining rim
    float ringMask = smoothstep(0.90, 0.94, r);

    // Classic 007 / mechanical spiral iris rotation as aperture opens & closes
    float twist = (1.0 - uOpenR) * 0.85;
    float ct = cos(twist);
    float st = sin(twist);
    vec2 pr = vec2(ct * p.x - st * p.y, st * p.x + ct * p.y);

    // 7 crisp, truly interlacing 007 overlapping spiral blades (one-sided from each polygon vertex!)
    float minPosD = 999.0;
    float maxD = -999.0;
    float bestBlade = 0.0;
    float vertexX = -uOpenR * 0.48157; // -uOpenR * tan(PI / 7)

    for (int i = 0; i < 7; i++) {
      float a = float(i) * 0.8975979; // 2 * PI / 7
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
      vec3 innerGlass = vec3(0.02, 0.025, 0.038);
      float glint = smoothstep(0.32, 0.0, length(p - vec2(-0.22, 0.24))) * 0.08;
      vec3 openCol = innerGlass + vec3(0.18, 0.26, 0.36) * glint;
      gl_FragColor = vec4(mix(openCol, vec3(0.06, 0.07, 0.09), ringMask), 1.0);
      return;
    }

    // Flat-shaded dark gunmetal blades matching Sony A6700 chassis
    float stepShade = mod(bestBlade, 2.0) < 0.5 ? 1.0 : 0.86;
    vec3 bladeFlat = vec3(0.11, 0.125, 0.155) * stepShade;

    float seam = 1.0 - smoothstep(0.0, 0.020, minPosD);
    float crease = smoothstep(0.02, 0.16, minPosD);

    vec3 bladeCol = mix(bladeFlat * 0.72, bladeFlat * 1.12, crease);
    bladeCol = mix(bladeCol, vec3(0.32, 0.36, 0.43), seam * 0.85);

    vec3 finalCol = mix(bladeCol, vec3(0.06, 0.07, 0.09), ringMask);
    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

function makePixelTexture(width, height, drawFn) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  return tex;
}

export class SonyA6700LowPoly {
  constructor(viewfinderTexture) {
    this.root = new THREE.Group();
    this.viewfinderTexture = viewfinderTexture;

    // Animation states
    this.targetBarrelLen = 0.88;
    this.currentBarrelLen = 0.88;
    this.targetBarrelRadius = 0.45;
    this.currentBarrelRadius = 0.45;
    this.targetIrisOpen = 0.78;
    this.currentIrisOpen = 0.78;
    this.twistKick = 0.0;
    this.currentStyle = 'macro-tele';
    this.lcdFoldedToBack = false;
    this.lcdFlipProgress = 0.0; // 0 = vari-angle open to side, 1 = folded flat on rear

    this.buildMaterials();
    this.buildBody();
    this.buildArticulatedLCD();
    this.buildDynamicLensAssembly();
  }

  buildMaterials() {
    // High-craft PS2 dithered magnesium body front texture with SONY + Alpha cinnabar badge
    const frontTex = makePixelTexture(256, 128, (ctx, w, h) => {
      ctx.fillStyle = '#191b21';
      ctx.fillRect(0, 0, w, h);

      // Anodized top magnesium deck band
      ctx.fillStyle = '#242832';
      ctx.fillRect(0, 0, w, 24);
      ctx.fillStyle = '#111318';
      ctx.fillRect(0, 24, w, 2);

      // Subtle low-poly dither texture across lower body
      for (let y = 28; y < h; y += 2) {
        for (let x = 0; x < w; x += 2) {
          if ((x + y) % 4 === 0) {
            ctx.fillStyle = '#1f222a';
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }

      // Left shoulder SONY wordmark
      ctx.fillStyle = '#f1f5f9';
      ctx.font = 'bold 17px monospace';
      ctx.fillText('SONY', 58, 19);

      // Subtle stereo mic perforation dots near top center-left
      ctx.fillStyle = '#0d0f13';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(128 + i * 4, 8, 2, 2);
      }

      // Sony Alpha cinnabar-orange α symbol + 6700 chassis plate on right corner
      ctx.fillStyle = '#f97316';
      ctx.font = 'bold 24px serif';
      ctx.fillText('α', 214, 24);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 11px monospace';
      ctx.fillText('6700', 205, 39);

      // Bottom tripod socket hint + recessed groove
      ctx.fillStyle = '#101216';
      ctx.fillRect(0, h - 5, w, 5);
    });

    const gripTex = makePixelTexture(32, 32, (ctx, w, h) => {
      ctx.fillStyle = '#121418';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#1e2229';
      for (let y = 0; y < h; y += 2) {
        for (let x = (y % 4 === 0 ? 0 : 1); x < w; x += 2) {
          ctx.fillRect(x, y, 1, 1);
        }
      }
    });
    gripTex.wrapS = THREE.RepeatWrapping;
    gripTex.wrapT = THREE.RepeatWrapping;
    gripTex.repeat.set(4, 4);

    const ribbedRingTex = makePixelTexture(64, 16, (ctx, w, h) => {
      for (let x = 0; x < w; x += 2) {
        ctx.fillStyle = x % 4 === 0 ? '#14161c' : '#2f343f';
        ctx.fillRect(x, 0, 2, h);
      }
    });
    ribbedRingTex.wrapS = THREE.RepeatWrapping;
    ribbedRingTex.repeat.set(5, 1);

    const modeDialTex = makePixelTexture(64, 64, (ctx, w, h) => {
      ctx.fillStyle = '#15181e';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(32, 32, 28, 0, Math.PI * 2);
      ctx.stroke();

      // White index notch and M S A P markings
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 9px monospace';
      ctx.fillText('M', 29, 14);
      ctx.fillText('S', 47, 29);
      ctx.fillText('A', 42, 49);
      ctx.fillText('P', 18, 49);
      ctx.fillStyle = '#4ade80';
      ctx.fillText('•', 12, 27);
    });

    this.mats = {
      bodyFront: new THREE.MeshStandardMaterial({
        map: frontTex,
        roughness: 0.60,
        metalness: 0.28,
        flatShading: true
      }),
      bodyChassis: new THREE.MeshStandardMaterial({
        color: 0x1a1c22,
        roughness: 0.58,
        metalness: 0.32,
        flatShading: true
      }),
      topDeck: new THREE.MeshStandardMaterial({
        color: 0x222630,
        roughness: 0.50,
        metalness: 0.40,
        flatShading: true
      }),
      gripRubber: new THREE.MeshStandardMaterial({
        map: gripTex,
        roughness: 0.86,
        metalness: 0.08,
        flatShading: true
      }),
      silverMount: new THREE.MeshStandardMaterial({
        color: 0xd9dde6,
        roughness: 0.28,
        metalness: 0.85,
        flatShading: true
      }),
      goldContact: new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        roughness: 0.25,
        metalness: 0.90,
        flatShading: true
      }),
      orangeRing: new THREE.MeshStandardMaterial({
        color: 0xea580c,
        roughness: 0.36,
        metalness: 0.62,
        flatShading: true
      }),
      afLamp: new THREE.MeshStandardMaterial({
        color: 0xfde68a,
        emissive: 0xd97706,
        emissiveIntensity: 0.35,
        roughness: 0.2,
        metalness: 0.1
      }),
      cmosSensor: new THREE.MeshStandardMaterial({
        color: 0x14b8a6,
        emissive: 0x4c1d95,
        emissiveIntensity: 0.62,
        roughness: 0.14,
        metalness: 0.94
      }),
      lensBlack: new THREE.MeshStandardMaterial({
        color: 0x17191f,
        roughness: 0.45,
        metalness: 0.42,
        side: THREE.DoubleSide,
        flatShading: true
      }),
      lensGMasterWhite: new THREE.MeshStandardMaterial({
        color: 0xe8e5dd,
        roughness: 0.40,
        metalness: 0.22,
        side: THREE.DoubleSide,
        flatShading: true
      }),
      focusRing: new THREE.MeshStandardMaterial({
        map: ribbedRingTex,
        roughness: 0.68,
        metalness: 0.24,
        flatShading: true
      }),
      modeDialTop: new THREE.MeshStandardMaterial({
        map: modeDialTex,
        roughness: 0.42,
        metalness: 0.45
      }),
      irisShader: new THREE.ShaderMaterial({
        vertexShader: IRIS_VERT,
        fragmentShader: IRIS_FRAG,
        uniforms: {
          uOpenR: { value: 0.62 }
        },
        side: THREE.DoubleSide
      }),
      frontGlass: new THREE.MeshStandardMaterial({
        color: 0xdbeafe,
        emissive: 0x0f172a,
        emissiveIntensity: 0.06,
        transparent: true,
        opacity: 0.08,
        roughness: 0.04,
        metalness: 0.85,
        depthWrite: false
      }),
      redRec: new THREE.MeshStandardMaterial({
        color: 0xef4444,
        roughness: 0.35,
        flatShading: true
      }),
      liveScreen: new THREE.MeshBasicMaterial({
        map: this.viewfinderTexture,
        toneMapped: false
      })
    };
  }

  buildBody() {
    const bodyGroup = new THREE.Group();

    // 1. Main rangefinder flat-top chassis
    const chassisMats = [
      this.mats.bodyChassis, // +X
      this.mats.bodyChassis, // -X
      this.mats.topDeck,     // +Y
      this.mats.bodyChassis, // -Y
      this.mats.bodyFront,   // +Z (Front facing lens!)
      this.mats.bodyChassis  // -Z (Rear)
    ];
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.92, 1.06, 0.56), chassisMats);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    bodyGroup.add(chassis);

    // Subtle anodized magnesium top deck chamfer step
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.055, 0.52), this.mats.topDeck);
    topCap.position.set(0, 0.545, 0);
    bodyGroup.add(topCap);

    // 2. Sculpted A6700 right-hand ergonomic grip (-X in camera front view) + leatherette thumb bump
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 1.05, 10), this.mats.gripRubber);
    grip.position.set(-0.80, -0.01, 0.25);
    grip.scale.set(1.06, 1.0, 1.38);
    grip.castShadow = true;
    bodyGroup.add(grip);

    const thumbRest = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.09), this.mats.gripRubber);
    thumbRest.position.set(-0.76, 0.30, -0.295);
    bodyGroup.add(thumbRest);

    // Angled shutter collar + ON/OFF silver ring + shutter release button + C1 button
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.20, 0.14, 10), this.mats.topDeck);
    collar.position.set(-0.78, 0.56, 0.28);
    collar.rotation.x = 0.28;
    bodyGroup.add(collar);

    const powerLever = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.125, 0.03, 10), this.mats.bodyChassis);
    powerLever.position.set(-0.78, 0.615, 0.295);
    powerLever.rotation.x = 0.28;
    bodyGroup.add(powerLever);

    const shutterBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.085, 0.055, 10), this.mats.silverMount);
    shutterBtn.position.set(-0.78, 0.645, 0.305);
    shutterBtn.rotation.x = 0.28;
    bodyGroup.add(shutterBtn);

    const frontDial = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.055, 12), this.mats.focusRing);
    frontDial.position.set(-0.79, 0.37, 0.47);
    bodyGroup.add(frontDial);

    // AF Assist Illuminator Lamp & Lens Release Button on front chassis
    const afLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 8), this.mats.afLamp);
    afLamp.rotation.x = Math.PI * 0.5;
    afLamp.position.set(-0.54, 0.28, 0.282);
    bodyGroup.add(afLamp);

    const lensReleaseBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.055, 0.045, 10), this.mats.bodyChassis);
    lensReleaseBtn.rotation.x = Math.PI * 0.5;
    lensReleaseBtn.position.set(-0.33, -0.19, 0.288);
    bodyGroup.add(lensReleaseBtn);

    const lensReleaseCap = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.052, 8), this.mats.silverMount);
    lensReleaseCap.rotation.x = Math.PI * 0.5;
    lensReleaseCap.position.set(-0.33, -0.19, 0.292);
    bodyGroup.add(lensReleaseCap);

    // Dual brushed-metal strap eyelets on side walls
    [-0.985, 0.985].forEach((sideX) => {
      const eyelet = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.04, 8), this.mats.silverMount);
      eyelet.rotation.z = Math.PI * 0.5;
      eyelet.position.set(sideX, 0.32, -0.02);
      bodyGroup.add(eyelet);
    });

    // 3. Top plate controls: Stacked Twin PASM/Stills-Movie-S&Q dial, Rear command dial, REC dot, Multi-Interface Hot Shoe
    const subModeDial = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.21, 0.045, 12), this.mats.topDeck);
    subModeDial.position.set(-0.36, 0.58, -0.02);
    bodyGroup.add(subModeDial);

    const pasmMats = [this.mats.focusRing, this.mats.modeDialTop, this.mats.bodyChassis];
    const pasmDial = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.175, 0.095, 12), pasmMats);
    pasmDial.position.set(-0.36, 0.635, -0.02);
    bodyGroup.add(pasmDial);

    const rearTopDial = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.08, 12), this.mats.focusRing);
    rearTopDial.position.set(-0.67, 0.60, -0.15);
    bodyGroup.add(rearTopDial);

    const recBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.045, 10), this.mats.redRec);
    recBtn.position.set(-0.54, 0.585, 0.15);
    bodyGroup.add(recBtn);

    // Sculpted Multi-Interface Hot Shoe (base plate + left/right steel retention rails)
    const shoeBase = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.025, 0.28), this.mats.bodyChassis);
    shoeBase.position.set(0.14, 0.585, -0.02);
    bodyGroup.add(shoeBase);

    [-0.145, 0.145].forEach((railX) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.048, 0.28), this.mats.silverMount);
      rail.position.set(0.14 + railX, 0.60, -0.02);
      bodyGroup.add(rail);
    });
    const shoeBackLip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.048, 0.032), this.mats.silverMount);
    shoeBackLip.position.set(0.14, 0.60, -0.15);
    bodyGroup.add(shoeBackLip);

    // 4. Tactile Rear Controls (Control wheel & left-grip MENU/AF-ON/C3 buttons, clear of folded LCD)
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.175, 0.04, 12), this.mats.focusRing);
    wheel.rotation.x = Math.PI * 0.5;
    wheel.position.set(-0.62, -0.12, -0.295);
    bodyGroup.add(wheel);

    const wheelCenter = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.048, 10), this.mats.bodyChassis);
    wheelCenter.rotation.x = Math.PI * 0.5;
    wheelCenter.position.set(-0.62, -0.12, -0.298);
    bodyGroup.add(wheelCenter);

    [
      [-0.55, 0.20, -0.29],
      [-0.72, 0.16, -0.29],
      [-0.58, -0.38, -0.29]
    ].forEach(([bx, by, bz]) => {
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.035, 8), this.mats.topDeck);
      btn.rotation.x = Math.PI * 0.5;
      btn.position.set(bx, by, bz);
      bodyGroup.add(btn);
    });

    // 6. Front E-mount Cinnabar Trim + Brushed Silver Bayonet + Gold Pins + Iridescent APS-C CMOS Sensor
    this.mountCenter = new THREE.Vector3(0.18, -0.02, 0.28);

    const cinnabarRing = new THREE.Mesh(new THREE.CylinderGeometry(0.495, 0.505, 0.055, 16), this.mats.orangeRing);
    cinnabarRing.rotation.x = Math.PI * 0.5;
    cinnabarRing.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.028));
    bodyGroup.add(cinnabarRing);

    const silverBayonet = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.068, 16), this.mats.silverMount);
    silverBayonet.rotation.x = Math.PI * 0.5;
    silverBayonet.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.065));
    bodyGroup.add(silverBayonet);

    const darkThroat = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.08, 16), this.mats.gripRubber);
    darkThroat.rotation.x = Math.PI * 0.5;
    darkThroat.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.072));
    bodyGroup.add(darkThroat);

    // 8 tiny gold electronic E-mount contacts along the bottom inner arc
    for (let i = 0; i < 8; i++) {
      const ang = THREE.MathUtils.lerp(-Math.PI * 0.72, -Math.PI * 0.28, i / 7);
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.022), this.mats.goldContact);
      pin.position.set(
        this.mountCenter.x + Math.cos(ang) * 0.34,
        this.mountCenter.y + Math.sin(ang) * 0.34,
        this.mountCenter.z + 0.11
      );
      bodyGroup.add(pin);
    }

    // APS-C 23.5 x 15.6 mm iridescent sensor inside E-mount!
    const sensorMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.32), this.mats.cmosSensor);
    sensorMesh.position.copy(this.mountCenter).add(new THREE.Vector3(0, 0, 0.118));
    bodyGroup.add(sensorMesh);

    this.root.add(bodyGroup);
  }

  buildArticulatedLCD() {
    // Side hinge positioned at the left edge of the camera back (+X = +0.96, Z = -0.325)
    // Leaves clean clearance outside rear body (-0.28) without any duplicate EVF blocking the fold
    this.lcdHinge = new THREE.Group();
    this.lcdHinge.position.set(0.96, -0.08, -0.325);

    const hingeJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 8), this.mats.bodyChassis);
    this.lcdHinge.add(hingeJoint);

    this.lcdPanel = new THREE.Group();
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.94, 0.06), this.mats.bodyChassis);
    bezel.position.set(0.70, 0, 0);
    bezel.castShadow = true;
    this.lcdPanel.add(bezel);

    // Front-facing live LCD screen (generous 0.008 clearance from bezel to prevent Z-fighting)
    const frontScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.26, 0.84), this.mats.liveScreen);
    frontScreen.position.set(0.70, 0, 0.038);
    this.lcdPanel.add(frontScreen);

    // Rear-facing live LCD screen
    const backScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.26, 0.84), this.mats.liveScreen);
    backScreen.position.set(0.70, 0, -0.038);
    backScreen.rotation.y = Math.PI;
    this.lcdPanel.add(backScreen);

    this.lcdHinge.add(this.lcdPanel);
    this.root.add(this.lcdHinge);
  }

  buildDynamicLensAssembly() {
    this.lensGroup = new THREE.Group();
    this.lensGroup.position.set(0.18, -0.02, 0.38);

    // 1. Rear black mount collar + white mount alignment dot
    this.rearCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.435, 0.455, 0.15, 16), this.mats.lensBlack);
    this.rearCollar.rotation.x = Math.PI * 0.5;
    this.rearCollar.position.z = 0.075;
    this.rearCollar.castShadow = true;
    this.lensGroup.add(this.rearCollar);

    const mountIndexDot = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.025), this.mats.silverMount);
    mountIndexDot.position.set(0, 0.445, 0.06);
    this.lensGroup.add(mountIndexDot);

    // 2. Main scalable HOLLOW optical barrel (openEnded=true so you look straight inside at the 7-blade iris!)
    this.mainBarrel = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.94, 1, 16, 1, true), this.mats.lensBlack);
    this.mainBarrel.rotation.x = Math.PI * 0.5;
    this.mainBarrel.castShadow = true;
    this.lensGroup.add(this.mainBarrel);

    // 3. Ribbed manual focus ring (openEnded=true)
    this.focusRingMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.03, 1.03, 0.24, 16, 1, true), this.mats.focusRing);
    this.focusRingMesh.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.focusRingMesh);

    // 4. Stepped rear aperture ring (openEnded=true) + silver index band
    this.apertureRingMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.985, 0.985, 0.12, 16, 1, true),
      this.mats.focusRing
    );
    this.apertureRingMesh.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.apertureRingMesh);

    // 5. Lateral AF/MF switch housing on barrel side
    this.afSwitchBlock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.16), this.mats.topDeck);
    this.lensGroup.add(this.afSwitchBlock);

    // 6. G-Master orange accent ring (openEnded=true)
    this.gmRing = new THREE.Mesh(new THREE.CylinderGeometry(1.018, 1.018, 0.042, 16, 1, true), this.mats.orangeRing);
    this.gmRing.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.gmRing);

    // 7. Front filter rim / bevelled lens hood
    this.frontHood = new THREE.Mesh(
      new THREE.CylinderGeometry(1.10, 1.0, 0.24, 16, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x13151a,
        roughness: 0.52,
        metalness: 0.34,
        side: THREE.DoubleSide,
        flatShading: true
      })
    );
    this.frontHood.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.frontHood);

    // 8. Overlapping 7-blade Curved Spiral Mechanical Diaphragm Iris (sealed inside barrel!)
    this.irisMesh = new THREE.Mesh(
      new THREE.CircleGeometry(0.95, 36),
      this.mats.irisShader
    );
    this.lensGroup.add(this.irisMesh);

    // 9. Front optical glass element (bulbous dome for 8mm fisheye, subtle meniscus for rectilinear)
    this.frontGlassMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42),
      this.mats.frontGlass
    );
    this.frontGlassMesh.rotation.x = Math.PI * 0.5;
    this.lensGroup.add(this.frontGlassMesh);

    this.root.add(this.lensGroup);
  }

  setLens(lensSpec) {
    this.targetBarrelLen = lensSpec.barrelLen;
    this.targetBarrelRadius = lensSpec.barrelRadius;
    this.currentStyle = lensSpec.barrelStyle;
    this.twistKick = 0.32; // Bayonet lock rotation kick animation!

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

  toggleLcdFold() {
    this.lcdFoldedToBack = !this.lcdFoldedToBack;
    return this.lcdFoldedToBack;
  }

  getLcdWorldCenter(outVec = new THREE.Vector3()) {
    this.lcdPanel.updateWorldMatrix(true, false);
    outVec.set(0.70, 0, 0);
    return this.lcdPanel.localToWorld(outVec);
  }

  /**
   * Returns the LCD screen center in sonyCamera.root's own local coordinate space,
   * accounting for the current vari-angle hinge rotation!
   */
  getLcdLocalCenter(outVec = new THREE.Vector3()) {
    const angle = this.lcdHinge.rotation.y;
    outVec.set(
      0.96 + 0.70 * Math.cos(angle),
      -0.08,
      -0.325 - 0.70 * Math.sin(angle)
    );
    return outVec;
  }

  update(dt) {
    const k = Math.min(1, dt * 11.0);
    this.currentBarrelLen += (this.targetBarrelLen - this.currentBarrelLen) * k;
    this.currentBarrelRadius += (this.targetBarrelRadius - this.currentBarrelRadius) * k;
    this.currentIrisOpen += (this.targetIrisOpen - this.currentIrisOpen) * k;
    this.twistKick += (0 - this.twistKick) * Math.min(1, dt * 9.0);

    const r = this.currentBarrelRadius;
    const len = this.currentBarrelLen;

    this.lensGroup.rotation.z = this.twistKick;

    this.mainBarrel.scale.set(r, len, r);
    this.mainBarrel.position.z = 0.13 + len * 0.5;

    this.apertureRingMesh.scale.set(r, 1, r);
    this.apertureRingMesh.position.z = 0.13 + Math.min(0.18, len * 0.25);

    this.focusRingMesh.scale.set(r, 1, r);
    this.focusRingMesh.position.z = 0.13 + len * 0.62;

    this.afSwitchBlock.position.set(r * 0.99, 0.04, 0.13 + len * 0.36);

    this.gmRing.scale.set(r, 1, r);
    this.gmRing.position.z = 0.13 + len * 0.38;

    this.frontHood.scale.set(r, 1, r);
    this.frontHood.position.z = 0.13 + len + 0.10;

    // Position sealed curved-blade mechanical iris cleanly inside the front opening of the barrel
    this.irisMesh.position.z = 0.13 + len - 0.07;
    this.irisMesh.scale.set(r, r, 1);
    this.mats.irisShader.uniforms.uOpenR.value = 0.04 + this.currentIrisOpen * 0.76;

    // Front glass dome
    const isFisheye = this.currentStyle === 'fisheye';
    const domeZScale = isFisheye ? r * 0.52 : r * 0.14;
    this.frontGlassMesh.scale.set(r * 0.88, domeZScale, r * 0.88);
    this.frontGlassMesh.position.z = 0.13 + len - 0.015;

    // Articulated LCD Vari-Angle smooth fold/unfold
    const targetFold = this.lcdFoldedToBack ? 1.0 : 0.0;
    this.lcdFlipProgress += (targetFold - this.lcdFlipProgress) * Math.min(1, dt * 8.5);
    this.lcdHinge.rotation.y = THREE.MathUtils.lerp(-0.24, Math.PI, this.lcdFlipProgress);
  }
}
