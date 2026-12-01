// Deteção de documento, homografia 3x3 (correção de perspetiva) e deskew em JS puro.
// Sem dependências externas; testável em Node sobre buffers RGBA.

export const AUTO_STRATEGIES = [
  { id: 'global-quad', label: 'Tentativa 1: contorno global e perspetiva' },
  { id: 'adaptive-quad', label: 'Tentativa 2: iluminação adaptativa e perspetiva' },
  { id: 'deskew-crop', label: 'Tentativa 3: alinhamento de texto e recorte' },
];

export function toGrayscale(rgba, width, height) {
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000 | 0;
  }
  return gray;
}

function otsuThreshold(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, maxVar = -1, thrSum = 0, thrCount = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > maxVar + 1e-6) { maxVar = v; thrSum = t; thrCount = 1; }
    else if (Math.abs(v - maxVar) <= 1e-6) { thrSum += t; thrCount++; }
  }
  return thrCount ? Math.round(thrSum / thrCount) : 128;
}

function buildMask(gray, width, height, mode) {
  const mask = new Uint8Array(width * height);
  const thr = otsuThreshold(gray);
  if (mode !== 'adaptive') {
    for (let i = 0; i < gray.length; i++) mask[i] = gray[i] >= thr ? 1 : 0;
    return mask;
  }
  const floorThr = Math.max(40, thr * 0.72);
  // Integral image para limiarização adaptativa local (janela ~1/10 do lado menor)
  const r = Math.max(8, Math.floor(Math.min(width, height) / 10));
  const integ = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += gray[y * width + x];
      integ[(y + 1) * (width + 1) + (x + 1)] = integ[y * (width + 1) + (x + 1)] + rowSum;
    }
  }
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(width - 1, x + r);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = integ[(y1 + 1) * (width + 1) + (x1 + 1)]
        - integ[y0 * (width + 1) + (x1 + 1)]
        - integ[(y1 + 1) * (width + 1) + x0]
        + integ[y0 * (width + 1) + x0];
      const localThr = Math.max(floorThr, (sum / area) - 8);
      mask[y * width + x] = gray[y * width + x] >= localThr ? 1 : 0;
    }
  }
  return mask;
}

function largestComponent(mask, width, height) {
  const visited = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  let bestPixels = null;
  let bestCount = 0;
  const dirs = [-1, 1, -width, width];

  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || visited[i]) continue;
    let sp = 0;
    stack[sp++] = i;
    visited[i] = 1;
    const comp = [];
    while (sp > 0) {
      const idx = stack[--sp];
      comp.push(idx);
      const x = idx % width;
      const y = (idx - x) / width;
      for (let d = 0; d < 4; d++) {
        if (d === 0 && x === 0) continue;
        if (d === 1 && x === width - 1) continue;
        if (d === 2 && y === 0) continue;
        if (d === 3 && y === height - 1) continue;
        const ni = idx + dirs[d];
        if (mask[ni] && !visited[ni]) {
          visited[ni] = 1;
          stack[sp++] = ni;
        }
      }
    }
    if (comp.length > bestCount) {
      bestCount = comp.length;
      bestPixels = comp;
    }
  }
  return bestPixels;
}

function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    a += q[i].x * q[j].y - q[j].x * q[i].y;
  }
  return Math.abs(a) / 2;
}

/**
 * Deteta os 4 cantos [TL, TR, BR, BL] de uma folha clara em buffer RGBA.
 * Devolve { found, quad, score, reason }.
 */
export function detectDocumentQuad(rgba, width, height, mode = 'global') {
  if (!rgba || width < 16 || height < 16) {
    return { found: false, quad: null, score: 0, reason: 'Imagem demasiado pequena' };
  }
  const gray = toGrayscale(rgba, width, height);
  let minG = 255, maxG = 0;
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] < minG) minG = gray[i];
    if (gray[i] > maxG) maxG = gray[i];
  }
  if (maxG - minG < 25) {
    return { found: false, quad: null, score: 0, reason: 'Contraste insuficiente' };
  }

  const mask = buildMask(gray, width, height, mode);
  const comp = largestComponent(mask, width, height);
  const total = width * height;
  if (!comp || comp.length < total * 0.12 || comp.length > total * 0.96) {
    return { found: false, quad: null, score: 0, reason: 'Folha não detetada no enquadramento' };
  }

  // Cantos extremos: min(x+y)=TL, max(x-y)=TR, max(x+y)=BR, min(x-y)=BL
  let tl = null, tr = null, br = null, bl = null;
  let minSum = Infinity, maxSum = -Infinity, minDiff = Infinity, maxDiff = -Infinity;
  for (let i = 0; i < comp.length; i++) {
    const idx = comp[i];
    const x = idx % width;
    const y = (idx - x) / width;
    const s = x + y;
    const d = x - y;
    if (s < minSum) { minSum = s; tl = { x, y }; }
    if (s > maxSum) { maxSum = s; br = { x, y }; }
    if (d > maxDiff) { maxDiff = d; tr = { x, y }; }
    if (d < minDiff) { minDiff = d; bl = { x, y }; }
  }

  const quad = [tl, tr, br, bl];
  const area = quadArea(quad);
  const ratio = area / total;
  if (ratio < 0.14 || ratio > 0.98) {
    return { found: false, quad: null, score: ratio, reason: 'Área da folha fora do intervalo' };
  }

  const fillRatio = comp.length / area;
  if (fillRatio < 0.55) {
    return { found: false, quad: null, score: fillRatio, reason: 'Contorno irregular' };
  }

  const score = Math.min(1, fillRatio * Math.min(1, ratio / 0.35));
  return { found: true, quad, score, reason: 'Folha detetada' };
}

/** Resolve sistema linear A*x = b (eliminação de Gauss com pivotagem parcial). */
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map(r => r[n]);
}

/** Calcula matriz homográfica 3x3 H tal que (x', y', 1)^T ~ H * (x, y, 1)^T. */
export function computeHomography(srcPts, dstPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = srcPts[i];
    const { x: u, y: v } = dstPts[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solveLinear(A, b);
  if (!h) return null;
  return [...h, 1];
}

export function targetSizeFromQuad(quad) {
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const wTop = dist(quad[0], quad[1]);
  const wBot = dist(quad[3], quad[2]);
  const hLeft = dist(quad[0], quad[3]);
  const hRight = dist(quad[1], quad[2]);
  return {
    width: Math.max(16, Math.round(Math.max(wTop, wBot))),
    height: Math.max(16, Math.round(Math.max(hLeft, hRight))),
  };
}

/** Aplica transformação de perspetiva (quad -> retângulo outW x outH) com interpolação bilinear. */
export function warpPerspectiveRgba(srcRgba, srcW, srcH, quad, outW, outH) {
  const dstPts = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];
  // Homografia inversa (destino -> origem) para amostragem sem buracos
  const H = computeHomography(dstPts, quad);
  if (!H) throw new Error('Cantos colineares: não foi possível calcular perspetiva.');

  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;
      const dstIdx = (y * outW + x) * 4;
      if (sx < 0 || sy < 0 || sx >= srcW - 1 || sy >= srcH - 1) {
        out[dstIdx] = 255; out[dstIdx + 1] = 255; out[dstIdx + 2] = 255; out[dstIdx + 3] = 255;
        continue;
      }
      const x0 = sx | 0, y0 = sy | 0;
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        const top = srcRgba[i00 + c] * (1 - fx) + srcRgba[i10 + c] * fx;
        const bot = srcRgba[i01 + c] * (1 - fx) + srcRgba[i11 + c] * fx;
        out[dstIdx + c] = Math.round(top * (1 - fy) + bot * fy);
      }
      out[dstIdx + 3] = 255;
    }
  }
  return out;
}

/** Estima o ângulo dominante de inclinação das linhas (-12° a +12°) por variância de projeção. */
export function estimateSkewAngle(rgba, width, height) {
  const gray = toGrayscale(rgba, width, height);
  const thr = otsuThreshold(gray);
  const cx = width / 2, cy = height / 2;
  let bestAngle = 0;
  let bestScore = -1;

  for (let deg = -12; deg <= 12; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const sin = Math.sin(rad), cos = Math.cos(rad);
    const bins = new Int32Array(height);
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        if (gray[y * width + x] < thr) {
          const ry = Math.round((x - cx) * sin + (y - cy) * cos + cy);
          if (ry >= 0 && ry < height) bins[ry]++;
        }
      }
    }
    let score = 0;
    for (let i = 0; i < bins.length; i++) score += bins[i] * bins[i];
    if (score > bestScore) { bestScore = score; bestAngle = -rad; }
  }
  return bestAngle;
}

/** Roda buffer RGBA pelo ângulo dado (radianos) mantendo dimensões e preenchendo fundo a branco. */
export function rotateRgba(srcRgba, width, height, angleRad) {
  const out = new Uint8ClampedArray(width * height * 4);
  const cx = width / 2, cy = height / 2;
  const cos = Math.cos(-angleRad), sin = Math.sin(-angleRad);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx, dy = y - cy;
      const sx = dx * cos - dy * sin + cx;
      const sy = dx * sin + dy * cos + cy;
      const dstIdx = (y * width + x) * 4;
      if (sx < 0 || sy < 0 || sx >= width - 1 || sy >= height - 1) {
        out[dstIdx] = 255; out[dstIdx + 1] = 255; out[dstIdx + 2] = 255; out[dstIdx + 3] = 255;
        continue;
      }
      const x0 = sx | 0, y0 = sy | 0;
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * width + x0) * 4;
      const i10 = i00 + 4, i01 = i00 + width * 4, i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        const top = srcRgba[i00 + c] * (1 - fx) + srcRgba[i10 + c] * fx;
        const bot = srcRgba[i01 + c] * (1 - fx) + srcRgba[i11 + c] * fx;
        out[dstIdx + c] = Math.round(top * (1 - fy) + bot * fy);
      }
      out[dstIdx + 3] = 255;
    }
  }
  return out;
}
