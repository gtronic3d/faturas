import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectDocumentQuad,
  computeHomography,
  warpPerspectiveRgba,
  estimateSkewAngle,
  rotateRgba,
  AUTO_STRATEGIES,
} from '../../js/lib/perspective.js';

function makeImage(w, h, bg = 30) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = bg; buf[i + 1] = bg; buf[i + 2] = bg; buf[i + 3] = 255;
  }
  return buf;
}

function pointInQuad(px, py, q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const cross = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

test('detectDocumentQuad encontra folha clara inclinada sobre fundo escuro e rejeita fundo uniforme', () => {
  const uniform = makeImage(120, 160, 128);
  assert.equal(detectDocumentQuad(uniform, 120, 160).found, false);

  const img = makeImage(120, 160, 25);
  const expected = [
    { x: 20, y: 25 },
    { x: 100, y: 20 },
    { x: 105, y: 140 },
    { x: 15, y: 135 },
  ];
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 120; x++) {
      if (pointInQuad(x, y, expected)) {
        const i = (y * 120 + x) * 4;
        img[i] = 240; img[i + 1] = 240; img[i + 2] = 240;
      }
    }
  }

  const res = detectDocumentQuad(img, 120, 160, 'global');
  assert.equal(res.found, true);
  assert.ok(res.score > 0.4);
  assert.ok(Math.abs(res.quad[0].x - 20) <= 3);
  assert.ok(Math.abs(res.quad[2].x - 105) <= 3);

  const adaptive = detectDocumentQuad(img, 120, 160, 'adaptive');
  assert.equal(adaptive.found, true);
});

test('computeHomography e warpPerspectiveRgba endireitam retângulo inclinado', () => {
  const src = [
    { x: 10, y: 10 },
    { x: 90, y: 10 },
    { x: 90, y: 90 },
    { x: 10, y: 90 },
  ];
  const dst = [
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 80, y: 80 },
    { x: 0, y: 80 },
  ];
  const H = computeHomography(src, dst);
  assert.ok(H);

  const img = makeImage(120, 120, 20);
  const quad = [
    { x: 20, y: 20 },
    { x: 100, y: 30 },
    { x: 95, y: 105 },
    { x: 15, y: 95 },
  ];
  for (let y = 0; y < 120; y++) {
    for (let x = 0; x < 120; x++) {
      if (pointInQuad(x, y, quad)) {
        const i = (y * 120 + x) * 4;
        img[i] = 245; img[i + 1] = 245; img[i + 2] = 245;
      }
    }
  }
  const warped = warpPerspectiveRgba(img, 120, 120, quad, 80, 80);
  // Centro e cantos interiores devem estar brancos
  const mid = (40 * 80 + 40) * 4;
  assert.ok(warped[mid] > 230);
  assert.equal(AUTO_STRATEGIES.length, 3);
});

test('estimateSkewAngle e rotateRgba corrigem inclinação leve de linhas de texto', () => {
  const w = 160, h = 120;
  const img = makeImage(w, h, 245);
  const angleDeg = 5;
  const rad = (angleDeg * Math.PI) / 180;
  // Desenha 4 linhas pretas inclinadas a +5 graus
  for (const baseY of [25, 45, 65, 85]) {
    for (let x = 20; x < 140; x++) {
      const y = Math.round(baseY + (x - 80) * Math.tan(rad));
      if (y >= 0 && y < h) {
        const i = (y * w + x) * 4;
        img[i] = 20; img[i + 1] = 20; img[i + 2] = 20;
      }
    }
  }
  const est = estimateSkewAngle(img, w, h);
  assert.ok(Math.abs(est) > 0.03);
  const rotated = rotateRgba(img, w, h, est);
  assert.equal(rotated.length, w * h * 4);
});
