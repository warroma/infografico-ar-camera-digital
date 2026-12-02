/**
 * Interactive 2D Exposure Triangle Joystick (SVG + Pointer Capture for mobile thumb ergonomics)
 * Top Vertex: Diafragma (f/1.4 wide light)
 * Bottom-Right Vertex: Obturador (1/2s slow light)
 * Bottom-Left Vertex: ISO (25600 high gain)
 */
export class ExposureTriangleJoystick {
  constructor(svgEl, onChangeWeights) {
    this.svg = svgEl;
    this.onChangeWeights = onChangeWeights;

    // SVG viewBox is 0 0 160 142
    this.vA = { x: 80, y: 18 };   // Top: Diafragma
    this.vS = { x: 142, y: 122 }; // Bottom-Right: Obturador
    this.vI = { x: 18, y: 122 };  // Bottom-Left: ISO

    this.puckGroup = svgEl.querySelector('#tri-puck-group');
    this.puckCircle = svgEl.querySelector('#tri-puck-circle');
    this.lineA = svgEl.querySelector('#tri-line-a');
    this.lineS = svgEl.querySelector('#tri-line-s');
    this.lineI = svgEl.querySelector('#tri-line-i');

    this.dragging = false;
    this.bindEvents();
  }

  bindEvents() {
    const handlePointer = (e) => {
      const rect = this.svg.getBoundingClientRect();
      const sx = ((e.clientX - rect.left) / rect.width) * 160;
      const sy = ((e.clientY - rect.top) / rect.height) * 142;

      const { wA, wS, wI } = this.pointToBarycentric(sx, sy);
      this.onChangeWeights({ wA, wS, wI });
    };

    this.svg.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.dragging = true;
      this.svg.setPointerCapture(e.pointerId);
      handlePointer(e);
    });

    this.svg.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      handlePointer(e);
    });

    const endDrag = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.svg.hasPointerCapture(e.pointerId)) {
        this.svg.releasePointerCapture(e.pointerId);
      }
    };

    this.svg.addEventListener('pointerup', endDrag);
    this.svg.addEventListener('pointercancel', endDrag);
  }

  pointToBarycentric(x, y) {
    const { vA, vS, vI } = this;
    const det = (vS.y - vI.y) * (vA.x - vI.x) + (vI.x - vS.x) * (vA.y - vI.y);
    let wA = ((vS.y - vI.y) * (x - vI.x) + (vI.x - vS.x) * (y - vI.y)) / det;
    let wS = ((vI.y - vA.y) * (x - vI.x) + (vA.x - vI.x) * (y - vI.y)) / det;
    let wI = 1.0 - wA - wS;

    // Project cleanly inside triangle simplex
    wA = Math.max(0.02, wA);
    wS = Math.max(0.02, wS);
    wI = Math.max(0.02, wI);
    const sum = wA + wS + wI;
    return { wA: wA / sum, wS: wS / sum, wI: wI / sum };
  }

  syncFromState(apertureNorm, shutterNorm, isoNorm, evStops, autoEV) {
    const sum = apertureNorm + shutterNorm + isoNorm;
    const wA = sum > 0.001 ? apertureNorm / sum : 1 / 3;
    const wS = sum > 0.001 ? shutterNorm / sum : 1 / 3;
    const wI = sum > 0.001 ? isoNorm / sum : 1 / 3;

    const px = wA * this.vA.x + wS * this.vS.x + wI * this.vI.x;
    const py = wA * this.vA.y + wS * this.vS.y + wI * this.vI.y;

    this.puckGroup.setAttribute('transform', `translate(${px.toFixed(1)}, ${py.toFixed(1)})`);

    this.lineA.setAttribute('x2', px.toFixed(1));
    this.lineA.setAttribute('y2', py.toFixed(1));
    this.lineS.setAttribute('x2', px.toFixed(1));
    this.lineS.setAttribute('y2', py.toFixed(1));
    this.lineI.setAttribute('x2', px.toFixed(1));
    this.lineI.setAttribute('y2', py.toFixed(1));

    let col = '#4ade80'; // balanced exposure
    if (!autoEV) {
      if (evStops < -1.4) col = '#38bdf8';      // underexposed (dark)
      else if (evStops > 1.4) col = '#fb7185';  // overexposed (bright)
    }
    this.puckCircle.setAttribute('fill', col);
  }
}
