/* Pure-JS ISO/IEC 18004 QR Code Encoder (Byte Mode, ECC Level M, Versions 1-10)
 * Works 100% offline including file:// without external dependencies.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PayListQR = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // Version 1..10 specifications for ECC Level M
  // totalCodewords = g1Count*(g1Data+ecPerBlock) + g2Count*(g2Data+ecPerBlock)
  var VERSION_M = [
    null,
    { v: 1, total: 26, ec: 10, g1c: 1, g1d: 16, g2c: 0, g2d: 0, align: [] },
    { v: 2, total: 44, ec: 16, g1c: 1, g1d: 28, g2c: 0, g2d: 0, align: [6, 18] },
    { v: 3, total: 70, ec: 26, g1c: 1, g1d: 44, g2c: 0, g2d: 0, align: [6, 22] },
    { v: 4, total: 100, ec: 18, g1c: 2, g1d: 32, g2c: 0, g2d: 0, align: [6, 26] },
    { v: 5, total: 134, ec: 24, g1c: 2, g1d: 43, g2c: 0, g2d: 0, align: [6, 30] },
    { v: 6, total: 172, ec: 16, g1c: 4, g1d: 27, g2c: 0, g2d: 0, align: [6, 34] },
    { v: 7, total: 196, ec: 18, g1c: 4, g1d: 31, g2c: 0, g2d: 0, align: [6, 22, 38] },
    { v: 8, total: 242, ec: 22, g1c: 2, g1d: 38, g2c: 2, g2d: 39, align: [6, 24, 42] },
    { v: 9, total: 292, ec: 22, g1c: 3, g1d: 36, g2c: 2, g2d: 37, align: [6, 26, 46] },
    { v: 10, total: 346, ec: 26, g1c: 4, g1d: 43, g2c: 1, g2d: 44, align: [6, 28, 50] }
  ];

  // Format info indicator for ECC Level M is 0b00
  var ECC_M_FORMAT_BITS = 0;

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    var utf8 = unescape(encodeURIComponent(str));
    var out = new Array(utf8.length);
    for (var i = 0; i < utf8.length; i++) {
      out[i] = utf8.charCodeAt(i);
    }
    return out;
  }

  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function rsGenerator(degree) {
    var result = new Uint8Array(degree);
    result[degree - 1] = 1;
    var root = 1;
    for (var i = 0; i < degree; i++) {
      for (var j = 0; j < degree; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < degree) {
          result[j] ^= result[j + 1];
        }
      }
      root = gfMul(root, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    var result = new Uint8Array(divisor.length);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ result[0];
      for (var j = 0; j < result.length - 1; j++) {
        result[j] = result[j + 1];
      }
      result[result.length - 1] = 0;
      for (var k = 0; k < divisor.length; k++) {
        result[k] ^= gfMul(divisor[k], factor);
      }
    }
    return result;
  }

  function appendBits(bitArr, val, len) {
    for (var i = len - 1; i >= 0; i--) {
      bitArr.push((val >>> i) & 1);
    }
  }

  function selectVersion(byteLen) {
    for (var v = 1; v < VERSION_M.length; v++) {
      var spec = VERSION_M[v];
      var dataCodewords = spec.g1c * spec.g1d + spec.g2c * spec.g2d;
      var ccBits = v <= 9 ? 8 : 16;
      var neededBits = 4 + ccBits + byteLen * 8;
      if (neededBits <= dataCodewords * 8) {
        return spec;
      }
    }
    throw new Error('ข้อมูลยาวเกินกว่าขนาด QR Code ที่รองรับ (สูงสุด Version 10 ECC M)');
  }

  function encodeDataAndEcc(bytes, spec) {
    var dataCodewords = spec.g1c * spec.g1d + spec.g2c * spec.g2d;
    var capacityBits = dataCodewords * 8;
    var ccBits = spec.v <= 9 ? 8 : 16;
    var bits = [];

    // Byte mode indicator: 0100
    appendBits(bits, 0x4, 4);
    appendBits(bits, bytes.length, ccBits);
    for (var i = 0; i < bytes.length; i++) {
      appendBits(bits, bytes[i], 8);
    }

    // Terminator (up to 4 zero bits)
    var termLen = Math.min(4, capacityBits - bits.length);
    appendBits(bits, 0, termLen);

    // Pad to byte boundary
    while (bits.length % 8 !== 0) {
      bits.push(0);
    }

    // Pad codewords 0xEC, 0x11 alternating
    var padByte = 0xec;
    while (bits.length < capacityBits) {
      appendBits(bits, padByte, 8);
      padByte = padByte === 0xec ? 0x11 : 0xec;
    }

    // Pack bits into bytes
    var rawData = new Uint8Array(dataCodewords);
    for (var b = 0; b < dataCodewords; b++) {
      var val = 0;
      for (var k = 0; k < 8; k++) {
        val = (val << 1) | bits[b * 8 + k];
      }
      rawData[b] = val;
    }

    // Split into RS blocks & compute EC codewords
    var div = rsGenerator(spec.ec);
    var blocks = [];
    var offset = 0;
    for (var g1 = 0; g1 < spec.g1c; g1++) {
      var d1 = rawData.subarray(offset, offset + spec.g1d);
      offset += spec.g1d;
      blocks.push({ data: d1, ecc: rsRemainder(d1, div) });
    }
    for (var g2 = 0; g2 < spec.g2c; g2++) {
      var d2 = rawData.subarray(offset, offset + spec.g2d);
      offset += spec.g2d;
      blocks.push({ data: d2, ecc: rsRemainder(d2, div) });
    }

    // Interleave data codewords, then EC codewords
    var maxDataLen = Math.max(spec.g1d, spec.g2d);
    var out = [];
    for (var di = 0; di < maxDataLen; di++) {
      for (var bi = 0; bi < blocks.length; bi++) {
        if (di < blocks[bi].data.length) {
          out.push(blocks[bi].data[di]);
        }
      }
    }
    for (var ei = 0; ei < spec.ec; ei++) {
      for (var bj = 0; bj < blocks.length; bj++) {
        out.push(blocks[bj].ecc[ei]);
      }
    }
    return out;
  }

  function createMatrix(size) {
    var rows = new Array(size);
    for (var r = 0; r < size; r++) {
      rows[r] = new Uint8Array(size);
    }
    return rows;
  }

  function placeFunctionPatterns(modules, isFunc, spec) {
    var size = 17 + 4 * spec.v;

    function setFn(r, c, dark) {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      modules[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    }

    // Timing patterns
    for (var i = 0; i < size; i++) {
      setFn(6, i, i % 2 === 0);
      setFn(i, 6, i % 2 === 0);
    }

    // Finder patterns + white separator ring
    function drawFinder(cr, cc) {
      for (var dr = -4; dr <= 4; dr++) {
        for (var dc = -4; dc <= 4; dc++) {
          var dist = Math.max(Math.abs(dr), Math.abs(dc));
          var dark = dist !== 2 && dist !== 4;
          setFn(cr + dr, cc + dc, dark);
        }
      }
    }
    drawFinder(3, 3);
    drawFinder(3, size - 4);
    drawFinder(size - 4, 3);

    // Alignment patterns
    var pos = spec.align;
    for (var ai = 0; ai < pos.length; ai++) {
      for (var aj = 0; aj < pos.length; aj++) {
        var isTL = ai === 0 && aj === 0;
        var isTR = ai === 0 && aj === pos.length - 1;
        var isBL = ai === pos.length - 1 && aj === 0;
        if (isTL || isTR || isBL) continue;
        var ar = pos[ai];
        var ac = pos[aj];
        for (var dr2 = -2; dr2 <= 2; dr2++) {
          for (var dc2 = -2; dc2 <= 2; dc2++) {
            setFn(ar + dr2, ac + dc2, Math.max(Math.abs(dr2), Math.abs(dc2)) !== 1);
          }
        }
      }
    }

    // Reserve format information areas + dark module (filled after mask selection)
    drawFormatBits(modules, isFunc, size, 0);

    // Version information (versions 7+)
    if (spec.v >= 7) {
      var rem = spec.v;
      for (var vi = 0; vi < 12; vi++) {
        rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      }
      var vBits = (spec.v << 12) | rem;
      for (var bitIdx = 0; bitIdx < 18; bitIdx++) {
        var darkBit = ((vBits >>> bitIdx) & 1) !== 0;
        var a = size - 11 + (bitIdx % 3);
        var b = Math.floor(bitIdx / 3);
        setFn(b, a, darkBit);
        setFn(a, b, darkBit);
      }
    }
  }

  function computeFormatBits(mask) {
    var data = (ECC_M_FORMAT_BITS << 3) | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function drawFormatBits(modules, isFunc, size, mask) {
    var bits = computeFormatBits(mask);
    function setFn(r, c, dark) {
      modules[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    }

    // First copy around top-left finder
    for (var i = 0; i <= 5; i++) {
      setFn(i, 8, ((bits >>> i) & 1) !== 0);
    }
    setFn(7, 8, ((bits >>> 6) & 1) !== 0);
    setFn(8, 8, ((bits >>> 7) & 1) !== 0);
    setFn(8, 7, ((bits >>> 8) & 1) !== 0);
    for (var j = 9; j < 15; j++) {
      setFn(8, 14 - j, ((bits >>> j) & 1) !== 0);
    }

    // Second copy around top-right and bottom-left finders
    for (var k = 0; k < 8; k++) {
      setFn(8, size - 1 - k, ((bits >>> k) & 1) !== 0);
    }
    for (var m = 8; m < 15; m++) {
      setFn(size - 15 + m, 8, ((bits >>> m) & 1) !== 0);
    }

    // Fixed dark module
    setFn(size - 8, 8, true);
  }

  function placeCodewords(modules, isFunc, size, codewords) {
    var bitIndex = 0;
    var totalBits = codewords.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // Skip vertical timing pattern column
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var c = right - j;
          var upward = ((right + 1) & 2) === 0;
          var r = upward ? size - 1 - vert : vert;
          if (!isFunc[r][c]) {
            var bit = 0;
            if (bitIndex < totalBits) {
              bit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
            }
            modules[r][c] = bit;
            bitIndex++;
          }
        }
      }
    }
  }

  function maskCondition(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return (r * c) % 2 + (r * c) % 3 === 0;
      case 6: return ((r * c) % 2 + (r * c) % 3) % 2 === 0;
      case 7: return ((r + c) % 2 + (r * c) % 3) % 2 === 0;
      default: return false;
    }
  }

  function applyMask(modules, isFunc, size, mask) {
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCondition(mask, r, c)) {
          modules[r][c] ^= 1;
        }
      }
    }
  }

  function computePenalty(modules, size) {
    var penalty = 0;
    var r, c;

    // Rule 1: Adjacent modules in row/column with same color
    for (r = 0; r < size; r++) {
      var runColor = modules[r][0];
      var runLen = 1;
      for (c = 1; c < size; c++) {
        if (modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = modules[r][c];
          runLen = 1;
        }
      }
    }
    for (c = 0; c < size; c++) {
      var runColorC = modules[0][c];
      var runLenC = 1;
      for (r = 1; r < size; r++) {
        if (modules[r][c] === runColorC) {
          runLenC++;
          if (runLenC === 5) penalty += 3;
          else if (runLenC > 5) penalty += 1;
        } else {
          runColorC = modules[r][c];
          runLenC = 1;
        }
      }
    }

    // Rule 2: 2x2 blocks of same color
    for (r = 0; r < size - 1; r++) {
      for (c = 0; c < size - 1; c++) {
        var v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side
    function countFinderLike(line) {
      var hits = 0;
      for (var i = 0; i <= line.length - 11; i++) {
        var p1 =
          line[i] === 1 && line[i + 1] === 0 && line[i + 2] === 1 && line[i + 3] === 1 &&
          line[i + 4] === 1 && line[i + 5] === 0 && line[i + 6] === 1 && line[i + 7] === 0 &&
          line[i + 8] === 0 && line[i + 9] === 0 && line[i + 10] === 0;
        var p2 =
          line[i] === 0 && line[i + 1] === 0 && line[i + 2] === 0 && line[i + 3] === 0 &&
          line[i + 4] === 1 && line[i + 5] === 0 && line[i + 6] === 1 && line[i + 7] === 1 &&
          line[i + 8] === 1 && line[i + 9] === 0 && line[i + 10] === 1;
        if (p1 || p2) hits++;
      }
      return hits;
    }
    var colBuf = new Uint8Array(size);
    for (r = 0; r < size; r++) {
      penalty += countFinderLike(modules[r]) * 40;
    }
    for (c = 0; c < size; c++) {
      for (r = 0; r < size; r++) colBuf[r] = modules[r][c];
      penalty += countFinderLike(colBuf) * 40;
    }

    // Rule 4: Balance of dark and light modules
    var dark = 0;
    for (r = 0; r < size; r++) {
      for (c = 0; c < size; c++) {
        dark += modules[r][c];
      }
    }
    var total = size * size;
    var k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    penalty += Math.max(0, k) * 10;

    return penalty;
  }

  function encode(text) {
    var bytes = toUtf8Bytes(String(text || ''));
    var spec = selectVersion(bytes.length);
    var size = 17 + 4 * spec.v;
    var codewords = encodeDataAndEcc(bytes, spec);

    var modules = createMatrix(size);
    var isFunc = createMatrix(size);
    placeFunctionPatterns(modules, isFunc, spec);
    placeCodewords(modules, isFunc, size, codewords);

    var bestMask = 0;
    var bestPenalty = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      applyMask(modules, isFunc, size, mask);
      drawFormatBits(modules, isFunc, size, mask);
      var pen = computePenalty(modules, size);
      if (pen < bestPenalty) {
        bestPenalty = pen;
        bestMask = mask;
      }
      applyMask(modules, isFunc, size, mask); // XOR revert
    }

    applyMask(modules, isFunc, size, bestMask);
    drawFormatBits(modules, isFunc, size, bestMask);

    return {
      version: spec.v,
      size: size,
      mask: bestMask,
      eccLevel: 'M',
      modules: modules
    };
  }

  function renderToCanvas(canvas, text, opts) {
    opts = opts || {};
    var qr = typeof text === 'object' && text.modules ? text : encode(text);
    var quiet = typeof opts.quietZone === 'number' ? opts.quietZone : 4;
    var targetPx = opts.size || 260;
    var fg = opts.fg || '#0f172a';
    var bg = opts.bg || '#ffffff';

    var count = qr.size + quiet * 2;
    var scale = Math.max(2, Math.floor(targetPx / count));
    var actual = count * scale;

    canvas.width = actual;
    canvas.height = actual;

    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, actual, actual);

    ctx.fillStyle = fg;
    for (var r = 0; r < qr.size; r++) {
      var row = qr.modules[r];
      for (var c = 0; c < qr.size; c++) {
        if (row[c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
    return qr;
  }

  return {
    encode: encode,
    renderToCanvas: renderToCanvas,
    _VERSION_M: VERSION_M,
    _computeFormatBits: computeFormatBits,
    _rsGenerator: rsGenerator,
    _rsRemainder: rsRemainder,
    _maskCondition: maskCondition
  };
});
