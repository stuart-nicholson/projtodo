// Self-contained, 100% local offline ISO/IEC 18004 QR Code SVG Generator
// Byte mode, Error Correction Level L, Versions 1..14 (up to 458 UTF-8 bytes)
// Zero external API calls — your SYNC_TOKEN never leaves your device!

const ALIGN_COORDS = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
  11: [6, 30, 54],
  12: [6, 32, 58],
  13: [6, 34, 62],
  14: [6, 26, 46, 66]
};

// [totalDataCodewords, ecPerBlock, numBlocks] for Level L (ISO/IEC 18004 Table 9)
const VERSION_SPECS = {
  1: [19, 7, 1],
  2: [34, 10, 1],
  3: [55, 15, 1],
  4: [80, 20, 1],
  5: [108, 26, 1],
  6: [136, 18, 2],
  7: [156, 20, 2],
  8: [194, 24, 2],
  9: [232, 30, 2],
  10: [274, 18, 4],
  11: [324, 20, 4],
  12: [370, 24, 4],
  13: [428, 26, 4],
  14: [461, 30, 4]
};

// GF(256) tables (primitive polynomial 0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1];
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return Array.from(rem);
}

function selectVersion(byteLen) {
  for (let v = 1; v <= 14; v++) {
    const [dataCw] = VERSION_SPECS[v];
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    const maxBytes = Math.floor((dataCw * 8 - headerBits) / 8);
    if (byteLen <= maxBytes) return v;
  }
  throw new Error(`Payload too large for QR code (${byteLen} bytes, max 458)`);
}

function buildCodewords(bytes, version) {
  const [dataCw, ecPerBlock, numBlocks] = VERSION_SPECS[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Byte mode indicator (0100) + length indicator
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const capBits = dataCw * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }

  // Pad codewords 0xEC, 0x11
  let padIdx = 0;
  while (dataBytes.length < dataCw) {
    dataBytes.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx++;
  }

  // Split into RS blocks (Group 1 short blocks, Group 2 long blocks)
  const numLong = dataCw % numBlocks;
  const numShort = numBlocks - numLong;
  const shortLen = Math.floor(dataCw / numBlocks);

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let b = 0; b < numBlocks; b++) {
    const len = b < numShort ? shortLen : shortLen + 1;
    const block = dataBytes.slice(offset, offset + len);
    offset += len;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEcc(block, ecPerBlock));
  }

  // Interleave data codewords, then EC codewords
  const out = [];
  const maxBlockLen = shortLen + (numLong > 0 ? 1 : 0);
  for (let i = 0; i < maxBlockLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i < dataBlocks[b].length) out.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) {
      out.push(ecBlocks[b][i]);
    }
  }
  return out;
}

function bchFormatInfo(maskPattern) {
  // ECC Level L = 01
  const data = (0b01 << 3) | maskPattern;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionInfo(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function maskCond(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function buildBaseMatrix(version) {
  const n = 17 + 4 * version;
  const mat = Array.from({ length: n }, () => new Uint8Array(n));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    mat[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inCore));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const coords = ALIGN_COORDS[version];
  for (const r of coords) {
    for (const c of coords) {
      if ((r < 9 && c < 9) || (r < 9 && c > n - 10) || (r > n - 10 && c < 9)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist === 2 || dist === 0);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = n - 8; i < n; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(4 * version + 9, 8, true); // Dark module

  // Version info (V7+)
  if (version >= 7) {
    const vBits = bchVersionInfo(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >>> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = n - 11 + (i % 3);
      setFunc(r, c, dark);
      setFunc(c, r, dark);
    }
  }

  return { n, mat, isFunc };
}

function drawFormatInfo(mat, n, maskPattern) {
  const fmt = bchFormatInfo(maskPattern);
  // Bit 14 (MSB) -> Bit 0 (LSB)
  const bit = (idx) => (fmt >>> idx) & 1;

  // Top-left around finder
  const tlCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = tlCoords[i];
    mat[r][c] = bit(14 - i);
  }

  // Split across bottom-left and top-right
  for (let i = 0; i < 7; i++) {
    mat[n - 1 - i][8] = bit(14 - i);
  }
  for (let i = 0; i < 8; i++) {
    mat[8][n - 8 + i] = bit(7 - i);
  }
}

function penaltyScore(mat, n) {
  let score = 0;
  // Rule 1: runs of 5+ same-color modules
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (mat[r][c] === mat[r][c - 1]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (mat[r][c] === mat[r - 1][c]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 uniform blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 4: dark ratio balance
  let dark = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) dark += mat[r][c];
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  const version = selectVersion(bytes.length);
  const codewords = buildCodewords(bytes, version);
  const { n, mat: base, isFunc } = buildBaseMatrix(version);

  // Place data bits in zigzag order
  const unmasked = base.map((row) => new Uint8Array(row));
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let goingUp = true;

  for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5; // skip vertical timing column
    for (let step = 0; step < n; step++) {
      const r = goingUp ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (isFunc[r][c]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          const cw = codewords[bitIdx >>> 3];
          dark = (cw >>> (7 - (bitIdx & 7))) & 1;
        }
        unmasked[r][c] = dark;
        bitIdx++;
      }
    }
    goingUp = !goingUp;
  }

  // Pick optimal mask pattern (0..7)
  let bestMat = null;
  let bestPenalty = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = unmasked.map((row) => new Uint8Array(row));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFunc[r][c] && maskCond(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    drawFormatInfo(candidate, n, mask);
    const pen = penaltyScore(candidate, n);
    if (pen < bestPenalty) {
      bestPenalty = pen;
      bestMat = candidate;
    }
  }

  return { version, size: n, matrix: bestMat };
}

export function renderQrSvg(text, { quiet = 4, pixelSize = 260 } = {}) {
  const { version, size, matrix } = encodeQrMatrix(text);
  const total = size + quiet * 2;
  const parts = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  return {
    version,
    size,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges" role="img" aria-label="Phone Pairing QR Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${parts.join('')}" fill="#000000"/></svg>`
  };
}
