// OpenCV.js version of the MMQ page calculator.
// It follows the desktop pipeline: HSV mask, 8-bit Lab means, small-scale
// muscle segmentation with nearest upsampling, then blue-channel block
// threshold and connected-component filtering on the working image.
(function () {
  'use strict';

  const MAX_SIDE = 2400;
  const state = { canvas: null, origW: 0, origH: 0, w: 0, h: 0, k: 1, name: '' };
  const calcRecords = [];
  let calcSeq = 0;

  function $(id) { return document.getElementById(id); }

  function showError(msg) {
    const el = $('calcError');
    if (!el) return;
    el.textContent = msg || '';
    el.style.display = msg ? '' : 'none';
  }

  function cvReady() {
    return typeof cv !== 'undefined' && cv && cv.Mat;
  }

  function customRound(v) {
    const scaled = Math.round(v * 10);
    const whole = Math.floor(scaled / 10);
    const dec = scaled - whole * 10;
    if (dec < 3) return whole;
    if (dec < 7) return whole + 0.5;
    return whole + 1;
  }

  function colourScore(model, L, a, b, deltaB) {
    let cs;
    if (model === 'Domestic') cs = -0.156 * L + 0.101 * a + 9.368;
    else if (model === 'PCS') cs = -0.075 * L + 0.100 * a - 0.228 * b + 7.751;
    else cs = -0.086 * L + 0.165 * a - 0.273 * b + 7.868;
    cs = Math.max(1, Math.min(6, cs + deltaB));
    return customRound(cs);
  }

  function scalarMat(rows, cols, type, a, b, c) {
    return new cv.Mat(rows, cols, type, new cv.Scalar(a || 0, b || 0, c || 0, 0));
  }

  function largestMask(bin) {
    const labels = new cv.Mat();
    const stats = new cv.Mat();
    const centroids = new cv.Mat();
    const n = cv.connectedComponentsWithStats(bin, labels, stats, centroids, 4, cv.CV_32S);
    let best = 0, bestArea = 0;
    for (let i = 1; i < n; i++) {
      const area = stats.data32S[i * 5 + cv.CC_STAT_AREA];
      if (area > bestArea) { bestArea = area; best = i; }
    }
    const out = new cv.Mat.zeros(bin.rows, bin.cols, cv.CV_8UC1);
    if (best > 0) {
      const ld = labels.data32S, od = out.data;
      for (let i = 0; i < ld.length; i++) if (ld[i] === best) od[i] = 255;
    }
    labels.delete(); stats.delete(); centroids.delete();
    return out;
  }

  function removeBorderMat(mat, bw) {
    const w = mat.cols, h = mat.rows, d = mat.data;
    for (let y = 0; y < h; y++) {
      let first = -1, last = -1;
      for (let x = 0; x < w; x++) if (d[y * w + x]) { if (first < 0) first = x; last = x; }
      if (first >= 0 && last > first) {
        for (let x = first; x < Math.min(first + bw, last + 1); x++) d[y * w + x] = 0;
        for (let x = Math.max(last - bw + 1, first); x <= last; x++) d[y * w + x] = 0;
      }
    }
    for (let x = 0; x < w; x++) {
      let first = -1, last = -1;
      for (let y = 0; y < h; y++) if (d[y * w + x]) { if (first < 0) first = y; last = y; }
      if (first >= 0 && last > first) {
        for (let y = first; y < Math.min(first + bw, last + 1); y++) d[y * w + x] = 0;
        for (let y = Math.max(last - bw + 1, first); y <= last; y++) d[y * w + x] = 0;
      }
    }
  }

  function marbling(rgb, gray, origW, origH, k) {
    const w = rgb.cols, h = rgb.rows;
    const s = Math.max(origW, origH) < 1000 ? 0.5 : (Math.max(origW, origH) > 4000 ? 0.08 : 0.2);
    const sw = Math.max(1, Math.round(origW * s));
    const sh = Math.max(1, Math.round(origH * s));

    const smallRgb = new cv.Mat();
    const smallGray = new cv.Mat();
    cv.resize(rgb, smallRgb, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
    cv.resize(gray, smallGray, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);

    const bw = new cv.Mat();
    cv.threshold(smallGray, bw, 59, 255, cv.THRESH_BINARY);
    const A = largestMask(bw);
    const invA = new cv.Mat();
    cv.bitwise_not(A, invA);
    const B = largestMask(invA);
    const C = new cv.Mat();
    cv.bitwise_not(B, C);

    const smallLab = new cv.Mat();
    cv.cvtColor(smallRgb, smallLab, cv.COLOR_RGB2Lab);
    const labVec = new cv.MatVector();
    cv.split(smallLab, labVec);
    const Ls = labVec.get(0), as = labVec.get(1), bs = labVec.get(2);

    const gtL = new cv.Mat(), ltA10 = new cv.Mat(), ltB10 = new cv.Mat();
    const ltA5 = new cv.Mat(), ltB5 = new cv.Mat();
    cv.compare(Ls, scalarMat(sh, sw, cv.CV_8UC1, 153), gtL, cv.CMP_GT);
    cv.compare(as, scalarMat(sh, sw, cv.CV_8UC1, 138), ltA10, cv.CMP_LT);
    cv.compare(bs, scalarMat(sh, sw, cv.CV_8UC1, 138), ltB10, cv.CMP_LT);
    cv.compare(as, scalarMat(sh, sw, cv.CV_8UC1, 133), ltA5, cv.CMP_LT);
    cv.compare(bs, scalarMat(sh, sw, cv.CV_8UC1, 133), ltB5, cv.CMP_LT);

    const c1 = new cv.Mat(), c2 = new cv.Mat(), c3 = new cv.Mat();
    const c4 = new cv.Mat(), c5 = new cv.Mat(), cond = new cv.Mat();
    cv.bitwise_and(gtL, ltA10, c1);
    cv.bitwise_and(c1, ltB10, c2);
    cv.bitwise_and(ltA5, ltB5, c3);
    cv.bitwise_or(c2, c3, c4);

    const nz = new cv.Mat();
    cv.threshold(smallGray, nz, 0, 255, cv.THRESH_BINARY);
    cv.bitwise_and(c4, nz, c5);
    cv.bitwise_and(c5, C, cond);

    const imageMsmall = cv.Mat.zeros(sh, sw, cv.CV_8UC3);
    smallRgb.copyTo(imageMsmall, C);
    const imageL = imageMsmall.clone();
    imageL.setTo(new cv.Scalar(0, 0, 0), cond);

    const grayL = new cv.Mat();
    cv.cvtColor(imageL, grayL, cv.COLOR_RGB2GRAY);
    const h1 = new cv.Mat();
    cv.threshold(grayL, h1, 0, 255, cv.THRESH_BINARY);

    const k3 = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
    const h2 = new cv.Mat();
    cv.erode(h1, h2, k3);
    const h3 = largestMask(h2);
    const invH3 = new cv.Mat();
    cv.bitwise_not(h3, invH3);
    const j = largestMask(invH3);
    const j1 = new cv.Mat();
    cv.bitwise_not(j, j1);

    const border = Math.max(1, Math.round(60 * s));
    removeBorderMat(j1, border);

    const Cfull = new cv.Mat(), j2full = new cv.Mat();
    cv.resize(C, Cfull, new cv.Size(w, h), 0, 0, cv.INTER_NEAREST);
    cv.resize(j1, j2full, new cv.Size(w, h), 0, 0, cv.INTER_NEAREST);

    const meat = new cv.Mat();
    cv.bitwise_and(Cfull, j2full, meat);

    const imageM = cv.Mat.zeros(h, w, cv.CV_8UC3);
    rgb.copyTo(imageM, Cfull);
    const imageX = cv.Mat.zeros(h, w, cv.CV_8UC3);
    imageM.copyTo(imageX, j2full);

    const tmpr = new cv.Mat();
    cv.cvtColor(imageX, tmpr, cv.COLOR_RGB2GRAY);
    const targetArea = cv.countNonZero(tmpr);

    const vec = new cv.MatVector();
    cv.split(imageX, vec);
    const blue = vec.get(2);
    const bd = blue.data;
    let minB = 255, maxB = 0;
    for (let i = 0; i < bd.length; i++) {
      const v = bd[i];
      if (v > 0) { if (v < minB) minB = v; if (v > maxB) maxB = v; }
    }
    const denom = Math.max(1, maxB - minB + 1);
    const norm = new Float64Array(w * h);
    for (let i = 0; i < bd.length; i++) {
      if (bd[i] > 0) norm[i] = Math.max(0, Math.min(1, (bd[i] - minB + 1) / denom));
    }

    const counts = new Map();
    let iMode = 0, maxCount = 0;
    for (let i = 0; i < norm.length; i++) {
      const v = norm[i];
      if (v <= 0) continue;
      const key = Math.round(v * 1000) / 1000;
      const c = (counts.get(key) || 0) + 1;
      counts.set(key, c);
      if (c > maxCount) { maxCount = c; iMode = key; }
    }

    const block = Math.max(40, Math.round(350 * k));
    const noise = Math.max(8, Math.round(150 * k * k));
    const rows = [];
    for (let y = 0; y < h; y += block) rows.push(Math.min(block, h - y));
    const cols = [];
    for (let x = 0; x < w; x += block) cols.push(Math.min(block, w - x));

    const sample = new Uint8Array(w * h);
    let y0 = 0;
    for (let ri = 0; ri < rows.length; ri++) {
      const rh = rows[ri];
      let x0 = 0;
      for (let ci = 0; ci < cols.length; ci++) {
        const cw = cols[ci];
        let level = 1, bmax = 0, bmode = 0, bcount = 0;
        const bc = new Map();
        for (let y = y0; y < y0 + rh; y++) {
          const base = y * w;
          for (let x = x0; x < x0 + cw; x++) {
            const v = norm[base + x];
            if (v <= 0) continue;
            if (v > bmax) bmax = v;
            const key = Math.round(v * 1000) / 1000;
            const c = (bc.get(key) || 0) + 1;
            bc.set(key, c);
            if (c > bcount) { bcount = c; bmode = key; }
          }
        }
        if (bmode > 0) {
          const rec = iMode > 0 ? iMode / (bmode * 7) : 0;
          level = Math.min(1, bmode + bmax * rec);
        }
        for (let y = y0; y < y0 + rh; y++) {
          const base = y * w;
          for (let x = x0; x < x0 + cw; x++) {
            if (norm[base + x] > level) sample[base + x] = 1;
          }
        }
        x0 += cw;
      }
      y0 += rh;
    }

    const seen = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    const fat = new Uint8Array(w * h);
    let fatArea = 0;
    for (let start = 0; start < w * h; start++) {
      if (!sample[start] || seen[start]) continue;
      let head = 0, tail = 0;
      queue[tail++] = start;
      seen[start] = 1;
      const pixels = [];
      while (head < tail) {
        const idx = queue[head++];
        pixels.push(idx);
        const x = idx % w, y = (idx / w) | 0;
        if (x > 0 && sample[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; queue[tail++] = idx - 1; }
        if (x < w - 1 && sample[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; queue[tail++] = idx + 1; }
        if (y > 0 && sample[idx - w] && !seen[idx - w]) { seen[idx - w] = 1; queue[tail++] = idx - w; }
        if (y < h - 1 && sample[idx + w] && !seen[idx + w]) { seen[idx + w] = 1; queue[tail++] = idx + w; }
      }
      if (pixels.length >= noise) {
        for (const i of pixels) fat[i] = 1;
        fatArea += pixels.length;
      }
    }

    if (targetArea === 0) {
      [smallRgb, smallGray, bw, A, invA, B, C, smallLab, labVec, gtL, ltA10, ltB10, ltA5, ltB5, c1, c2, c3, c4, c5, cond, nz, imageMsmall, imageL, grayL, h1, k3, h2, h3, invH3, j, j1, Cfull, j2full, meat, imageM, imageX, tmpr, vec].forEach(m => { try { m.delete(); } catch (e) {} });
      return null;
    }
    const ratio = fatArea / targetArea;
    const raw = 34.724 * ratio + 0.89762;
    let score;
    if (raw >= 7.5) score = 10;
    else if (raw > 6) score = 6;
    else score = customRound(raw);
    const imf = Math.round((45.596 * ratio + 1.16423) * 100) / 100;

    [smallRgb, smallGray, bw, A, invA, B, C, smallLab, labVec, gtL, ltA10, ltB10, ltA5, ltB5, c1, c2, c3, c4, c5, cond, nz, imageMsmall, imageL, grayL, h1, k3, h2, h3, invH3, j, j1, Cfull, j2full, meat, imageM, imageX, tmpr, vec].forEach(m => { try { m.delete(); } catch (e) {} });

    return { score, imf, fat };
  }

  function colourRaw(model, L, a, b) {
    if (model === 'Domestic') return -0.156 * L + 0.101 * a + 9.368;
    if (model === 'PCS') return -0.075 * L + 0.100 * a - 0.228 * b + 7.751;
    return -0.086 * L + 0.165 * a - 0.273 * b + 7.868;
  }

  function setStatus(text) {
    const el = $('measureStatus');
    if (!el) return;
    el.textContent = text || '';
    el.style.display = text ? '' : 'none';
  }

  function fileToCanvas(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () {
        const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' })
          .drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve({ canvas: canvas, origW: img.width, origH: img.height });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Image could not be loaded: ' + file.name));
      };
      img.src = url;
    });
  }

  function analyseColour(canvas, model) {
    if (!cvReady()) throw new Error('OpenCV.js is still loading.');

    const src = cv.imread(canvas);
    const rgb = new cv.Mat();
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    const hsv = new cv.Mat();
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);

    const lo1 = new cv.Mat(hsv.rows, hsv.cols, hsv.type(), new cv.Scalar(0, 40, 50, 0));
    const hi1 = new cv.Mat(hsv.rows, hsv.cols, hsv.type(), new cv.Scalar(20, 255, 255, 0));
    const lo2 = new cv.Mat(hsv.rows, hsv.cols, hsv.type(), new cv.Scalar(160, 40, 50, 0));
    const hi2 = new cv.Mat(hsv.rows, hsv.cols, hsv.type(), new cv.Scalar(180, 255, 255, 0));
    const m1 = new cv.Mat(), m2 = new cv.Mat(), mask = new cv.Mat();
    cv.inRange(hsv, lo1, hi1, m1);
    cv.inRange(hsv, lo2, hi2, m2);
    cv.bitwise_or(m1, m2, mask);

    const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(11, 11));
    cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, kernel);
    cv.morphologyEx(mask, mask, cv.MORPH_OPEN, kernel);
    cv.dilate(mask, mask, kernel, new cv.Point(-1, -1), 2);

    const lab = new cv.Mat();
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    const labVec = new cv.MatVector();
    cv.split(lab, labVec);
    const L8 = labVec.get(0).data, a8 = labVec.get(1).data, b8 = labVec.get(2).data;
    const md = mask.data;
    let sumL = 0, sumA = 0, sumB = 0, count = 0;
    for (let i = 0; i < md.length; i++) {
      if (!md[i]) continue;
      sumL += L8[i]; sumA += a8[i]; sumB += b8[i]; count++;
    }

    [src, rgb, hsv, lo1, hi1, lo2, hi2, m1, m2, mask, kernel, lab, labVec].forEach(m => {
      try { m.delete(); } catch (e) {}
    });

    if (count === 0) throw new Error('No meat pixels were found.');
    return {
      L: Math.round((sumL / count / 2.55) * 100) / 100,
      a: Math.round((sumA / count - 128) * 100) / 100,
      b: Math.round((sumB / count - 128) * 100) / 100
    };
  }

  function calibrationKey(model, time) {
    return 'mmq_calib_' + model + '_' + time;
  }

  function getCalibration(model, time) {
    const v = parseFloat(localStorage.getItem(calibrationKey(model, time)));
    return Number.isFinite(v) ? v : 0;
  }

  function setCalibration(model, time, value) {
    localStorage.setItem(calibrationKey(model, time), String(value));
  }

  function durationLabel(time) {
    return time === '45' ? '45 min' : '24 h';
  }

  function updateCalibrationStatus() {
    const el = $('calibStatus');
    if (!el) return;
    const model = $('calcModel').value;
    const time = $('sampleTime').value;
    const key = calibrationKey(model, time);
    const stored = localStorage.getItem(key);
    el.textContent = stored === null
      ? 'Not calibrated for ' + model + ' / ' + durationLabel(time)
      : 'δb = ' + parseFloat(stored).toFixed(2) + ' for ' + model + ' / ' + durationLabel(time);
  }

  function makeProcessedDataUrl(canvas, fat) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const out = new ImageData(new Uint8ClampedArray(src.data), canvas.width, canvas.height);
    if (fat) {
      for (let i = 0; i < fat.length; i++) {
        if (!fat[i]) continue;
        out.data[i * 4] = 0;
        out.data[i * 4 + 1] = 255;
        out.data[i * 4 + 2] = 0;
        out.data[i * 4 + 3] = 255;
      }
    }
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    c.getContext('2d').putImageData(out, 0, 0);
    return c.toDataURL('image/jpeg', 0.9);
  }

  async function analyseFile(file, model, time) {
    const img = await fileToCanvas(file);
    const c = analyseColour(img.canvas, model);
    const delta = getCalibration(model, time);
    const cs = colourScore(model, c.L, c.a, c.b, delta);

    let marble = null, imf = null, fat = null;
    if (time === '24' && model === 'NPPC') {
      const src = cv.imread(img.canvas);
      const rgb = new cv.Mat();
      cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
      const gray = new cv.Mat();
      cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
      const mb = marbling(rgb, gray, img.origW, img.origH, img.canvas.width / img.origW);
      if (mb) { marble = mb.score; imf = mb.imf; fat = mb.fat; }
      src.delete(); rgb.delete(); gray.delete();
    }

    const originalSrc = img.canvas.toDataURL('image/jpeg', 0.9);
    const processedSrc = fat ? makeProcessedDataUrl(img.canvas, fat) : originalSrc;

    return {
      L: c.L, a: c.a, b: c.b, cs: cs,
      marble: marble, imf: imf,
      originalSrc: originalSrc, processedSrc: processedSrc
    };
  }

  const records = [];
  let recordSeq = 0;
  let measurePreviewUrls = [];
  let calibPreviewUrls = [];
  let selectedFiles = [];
  let calibSelection = [];

  function esc(v) {
    return String(v).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function getMetadata() {
    return [
      ($('metaSlaughter') || {}).value || '',
      ($('metaOp1') || {}).value || '',
      ($('metaOp2') || {}).value || '',
      ($('metaOp3') || {}).value || '',
      ($('metaScannerBrand') || {}).value || '',
      ($('metaScannerModel') || {}).value || '',
      ($('metaFarm') || {}).value || '',
      ($('metaBreed') || {}).value || '',
      ($('metaGender') || {}).value || '',
      ($('metaWeight') || {}).value || ''
    ].map(v => String(v).trim());
  }

  function refreshMetadata() {
    renderResultTable();
  }

  function averageDisplay(values) {
    const nums = values
      .filter(v => v !== null && v !== undefined && Number.isFinite(Number(v)))
      .map(Number);
    if (!nums.length) return '-';
    return (nums.reduce((sum, v) => sum + v, 0) / nums.length).toFixed(2);
  }

  function renderResultTable() {
    const table = $('resultTable');
    if (!table) return;
    while (table.rows.length > 1) table.deleteRow(1);

    const meta = getMetadata();
    const groups = new Map();
    records.forEach(r => {
      const key = r.id + '|' + r.time + '|' + r.model;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    });

    groups.forEach(group => {
      group.forEach(r => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><input class="row-id" type="text" value="${esc(r.id)}" /></td>
          <td>${esc(r.fileName)}</td>
          ${meta.map(v => '<td>' + esc(v) + '</td>').join('')}
          <td>${r.L.toFixed(2)}</td>
          <td>${r.a.toFixed(2)}</td>
          <td>${r.b.toFixed(2)}</td>
          <td>${r.cs.toFixed(2)}</td>
          <td>${r.marble === null ? '-' : r.marble.toFixed(2)}</td>
          <td>${r.imf === null ? '-' : r.imf.toFixed(2)}</td>
          <td>${r.time === '45' ? '45 min' : '24 h'}</td>
          <td>${r.measuredAt}</td>
          <td>${r.model}</td>`;
        const idInput = tr.querySelector('.row-id');
        idInput.addEventListener('change', () => {
          r.id = idInput.value;
          renderResultTable();
        });
        table.appendChild(tr);
      });

      const tr = document.createElement('tr');
      tr.className = 'average-row';
      tr.innerHTML = `
        <td>${esc(group[0].id)}</td>
        <td>Average</td>
        ${meta.map(v => '<td>' + esc(v) + '</td>').join('')}
        <td>${averageDisplay(group.map(r => r.L))}</td>
        <td>${averageDisplay(group.map(r => r.a))}</td>
        <td>${averageDisplay(group.map(r => r.b))}</td>
        <td>${averageDisplay(group.map(r => r.cs))}</td>
        <td>${averageDisplay(group.map(r => r.marble))}</td>
        <td>${averageDisplay(group.map(r => r.imf))}</td>
        <td>${group[0].time === '45' ? '45 min' : '24 h'}</td>
        <td></td>
        <td>${group[0].model}</td>`;
      table.appendChild(tr);
    });
  }

  function formatDateTime(d) {
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function addRow(result, id, fileName, time, model) {
    recordSeq++;
    const record = {
      seq: recordSeq,
      id: id,
      fileName: fileName,
      time: time,
      measuredAt: formatDateTime(new Date()),
      model: model,
      L: result.L, a: result.a, b: result.b,
      cs: result.cs, marble: result.marble, imf: result.imf,
      originalSrc: result.originalSrc,
      processedSrc: result.processedSrc
    };
    records.push(record);
    addHistoryCard(record, id, time === '45' ? '45 min' : '24 h', model);
    renderResultTable();
  }

  function addHistoryCard(record, id, sampleText, model) {
    const box = $('measureHistory');
    if (!box) return;
    const item = document.createElement('div');
    item.className = 'history-item';
    item.innerHTML = '<div class="history-card-title">Result ' + record.seq +
      ' · ID ' + esc(id) + ' · ' + sampleText + ' · ' + model + '</div>' +
      '<div class="history-images-row">' +
      '<div class="history-image-box"><img class="history-thumb" src="' + record.originalSrc +
      '" alt="Original"><div class="history-image-label">Original</div></div>' +
      '<div class="history-image-box"><img class="history-marked-thumb" src="' + record.processedSrc +
      '" alt="Processed"><div class="history-image-label">Processed</div></div>' +
      '</div>';
    box.insertBefore(item, box.firstChild);
  }

  async function runMeasurement() {
    const files = selectedFiles.length ? selectedFiles : Array.from($('measureFiles').files || []);
    if (!files.length) { setStatus('Choose one or more images first.'); return; }
    if (!cvReady()) { setStatus('OpenCV.js is still loading. Try again in a moment.'); return; }

    const time = $('sampleTime').value;
    const model = $('calcModel').value;
    const baseId = $('measureId').value.trim() || '1';
    const btn = $('measureBtn');
    btn.disabled = true;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setStatus('Processing ' + (i + 1) + ' / ' + files.length + ': ' + file.name);
      try {
        const result = await analyseFile(file, model, time);
        addRow(result, baseId, file.name, time, model);
      } catch (err) {
        setStatus('Failed on ' + file.name + ': ' + (err && err.message ? err.message : err));
        btn.disabled = false;
        return;
      }
    }

    setStatus('Done: ' + files.length + ' image(s).');
    btn.disabled = false;
  }

  function exportCsv() {
    if (!records.length) { alert('No results yet.'); return; }
    const header = 'ID,Image No.,Slaughter Company,Operator 1,Operator 2,Operator 3,Scanner Brand,Scanner Model,Farm Company,Breed,Gender,Weight (kg),L,a,b,Colour Score,Marbling Score,IMF (%),Sample Duration,Measurement Time,Scoring Model';
    const cell = v => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
    const meta = getMetadata();
    const groups = new Map();
    records.forEach(r => {
      const id = r.id;
      const key = id + '|' + r.time + '|' + r.model;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    });

    const average = values => {
      const nums = values
        .filter(v => v !== null && v !== undefined && Number.isFinite(Number(v)))
        .map(Number);
      if (!nums.length) return '';
      return (nums.reduce((sum, v) => sum + v, 0) / nums.length).toFixed(2);
    };

    const lines = [header];
    groups.forEach(group => {
      group.forEach(r => {
        lines.push([
          r.id,
          r.fileName,
          ...meta,
          r.L.toFixed(2), r.a.toFixed(2), r.b.toFixed(2), r.cs.toFixed(2),
          r.marble === null ? '' : r.marble.toFixed(2),
          r.imf === null ? '' : r.imf.toFixed(2),
          r.time === '45' ? '45 min' : '24 h',
          r.measuredAt,
          r.model
        ].map(cell).join(','));
      });

      lines.push([
        group[0].id,
        'Average',
        ...meta,
        average(group.map(r => r.L)),
        average(group.map(r => r.a)),
        average(group.map(r => r.b)),
        average(group.map(r => r.cs)),
        average(group.map(r => r.marble)),
        average(group.map(r => r.imf)),
        group[0].time === '45' ? '45 min' : '24 h',
        '',
        group[0].model
      ].map(cell).join(','));
    });

    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'MMQ_results.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function clearResults() {
    if (!records.length) return;
    if (!confirm('Clear all results?')) return;
    records.length = 0;
    recordSeq = 0;
    renderResultTable();
    $('measureHistory').innerHTML = '';
    setStatus('');
  }

  function setMeasureFiles(files) {
    const input = $('measureFiles');
    selectedFiles = Array.from(files);
    calibSelection = [];
    const dt = new DataTransfer();
    selectedFiles.forEach(f => dt.items.add(f));
    input.files = dt.files;
    $('measureBtn').disabled = !(selectedFiles.length && cvReady());
    if (selectedFiles.length) {
      setStatus(selectedFiles.length + ' image(s) selected.');
    }
    renderMeasurePreview(selectedFiles);
    renderCalibChooser();
    renderCalibScores();
    refreshSampleSelection();
  }

  async function runCalibration() {
    const files = calibSelection.map(i => selectedFiles[i]).filter(Boolean);
    if (files.length !== 3) {
      alert('Click exactly three images in the preview for calibration. Currently selected: ' + files.length);
      return;
    }

    const scoreInputs = Array.from(document.querySelectorAll('.calib-score'));
    const scores = scoreInputs.map(el => parseFloat(el.value));
    if (scores.length !== files.length || scores.some(v => !Number.isFinite(v))) {
      alert('Enter a manual score for every selected image.');
      return;
    }
    if (!cvReady()) { alert('OpenCV.js is still loading.'); return; }

    const model = $('calcModel').value;
    const time = $('sampleTime').value;
    const rows = [];
    for (let i = 0; i < files.length; i++) {
      const img = await fileToCanvas(files[i]);
      const c = analyseColour(img.canvas, model);
      const raw = colourRaw(model, c.L, c.a, c.b);
      rows.push({ file: files[i].name, raw: raw, manual: scores[i], residual: scores[i] - raw });
    }
    const delta = rows.reduce((sum, r) => sum + r.residual, 0) / files.length;
    setCalibration(model, time, delta);
    updateCalibrationStatus();

    const box = $('calibResult');
    box.style.display = '';
    box.textContent = 'Images: ' + files.length + ' | ' + rows.map((r, i) =>
      'Image ' + (i + 1) + ': raw ' + r.raw.toFixed(3) +
      ', manual ' + r.manual.toFixed(2) +
      ', residual ' + r.residual.toFixed(3)
    ).join(' | ') + '  =>  δb = ' + delta.toFixed(3) +
      ' for ' + model + ' / ' + durationLabel(time);
  }

  function toggleCalibSelection(index) {
    const pos = calibSelection.indexOf(index);
    if (pos >= 0) {
      calibSelection.splice(pos, 1);
    } else {
      if (calibSelection.length >= 3) {
        setStatus('Only three images can be selected for calibration.');
        return;
      }
      calibSelection.push(index);
    }
    renderCalibChooser();
    renderCalibScores();
  }

  function renderMeasurePreview(files) {
    const box = $('measurePreview');
    if (!box) return;
    box.innerHTML = '';
    Array.from(files).forEach(file => {
      const url = URL.createObjectURL(file);
      measurePreviewUrls.push(url);
      const item = document.createElement('div');
      item.className = 'preview-item';
      item.innerHTML = '<img src="' + url + '" alt="" />' +
        '<div class="preview-name">' + esc(file.name) + '</div>';
      box.appendChild(item);
    });
  }

  function renderCalibChooser() {
    const box = $('calibChooser');
    if (!box) return;
    box.innerHTML = '';

    if (!selectedFiles.length) {
      box.innerHTML = '<p class="note">Import images with the input above first.</p>';
      return;
    }

    selectedFiles.forEach((file, index) => {
      const url = URL.createObjectURL(file);
      calibPreviewUrls.push(url);
      const item = document.createElement('div');
      item.className = 'preview-item calib-chooser-item';
      const order = calibSelection.indexOf(index);
      if (order >= 0) item.classList.add('calib-selected');
      item.innerHTML = '<img src="' + url + '" alt="" />' +
        '<div class="preview-name">' + esc(file.name) + '</div>' +
        (order >= 0 ? '<div class="calib-badge">' + (order + 1) + '</div>' : '');
      item.addEventListener('click', () => toggleCalibSelection(index));
      box.appendChild(item);
    });
  }

  function renderCalibScores() {
    const box = $('calibScoreList');
    if (!box) return;
    box.innerHTML = '';

    const files = calibSelection.map(i => selectedFiles[i]).filter(Boolean);
    if (!files.length) {
      box.innerHTML = '<p class="note">Click three images in the preview above to select them for calibration.</p>';
      return;
    }

    files.forEach((file, i) => {
      const url = URL.createObjectURL(file);
      calibPreviewUrls.push(url);
      const row = document.createElement('div');
      row.className = 'calib-row';
      row.innerHTML = '<img class="calib-thumb" src="' + url + '" alt="" />' +
        '<div class="calib-name">Image ' + (i + 1) + '<br>' + esc(file.name) + '</div>' +
        '<label class="calib-score-label">Manual score ' +
        '<input type="number" class="calib-score" step="0.1" /></label>';
      box.appendChild(row);
    });

    if (files.length < 3) {
      const p = document.createElement('p');
      p.className = 'note';
      p.textContent = 'Selected ' + files.length + ' of 3. Click ' +
        (3 - files.length) + ' more image(s) in the preview above.';
      box.appendChild(p);
    }
  }

  function refreshSampleSelection() {
    document.querySelectorAll('.sample-item').forEach(item => {
      const key = item.getAttribute('data-key');
      const selected = selectedFiles.some(f => f.__sampleKey === key);
      item.classList.toggle('sample-selected', selected);
    });
  }

  function syncSelection() {
    calibSelection = [];
    const input = $('measureFiles');
    const dt = new DataTransfer();
    selectedFiles.forEach(f => dt.items.add(f));
    input.files = dt.files;
    $('measureBtn').disabled = !(selectedFiles.length && cvReady());
    renderMeasurePreview(selectedFiles);
    renderCalibChooser();
    renderCalibScores();
    refreshSampleSelection();
    if (selectedFiles.length) setStatus(selectedFiles.length + ' image(s) selected.');
  }

  function loadSampleData() {
    return new Promise((resolve, reject) => {
      if (window.MMQ_SAMPLES) { resolve(); return; }
      const existing = document.querySelector('script[data-sample-images]');
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('sample data failed')));
        return;
      }
      const script = document.createElement('script');
      script.src = 'js/sample-images.js?v=20261204-1';
      script.setAttribute('data-sample-images', '1');
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('sample data failed'));
      document.body.appendChild(script);
    });
  }

  function dataUrlToFile(dataUrl, name) {
    const parts = dataUrl.split(',');
    const mime = parts[0].match(/data:(.*?);base64/)[1];
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], name, { type: mime });
  }

  async function toggleSample(folder, index, ext) {
    const key = folder + '-' + index;
    const existing = selectedFiles.findIndex(f => f.__sampleKey === key);
    if (existing >= 0) {
      selectedFiles.splice(existing, 1);
      syncSelection();
      return;
    }

    try {
      await loadSampleData();
      const dataUrl = (window.MMQ_SAMPLES[folder] || [])[index - 1];
      if (!dataUrl) throw new Error('sample data missing');
      const file = dataUrlToFile(dataUrl, folder + '_test_' + index + '.' + ext);
      file.__sampleKey = key;
      selectedFiles.push(file);
      syncSelection();
    } catch (err) {
      setStatus('Sample image could not be loaded: ' + err.message);
    }
  }

  function initSamples() {
    const groups = [
      ['samples45', '45min', 'jpg', '45 min'],
      ['samples24', '24h', 'jpeg', '24 h']
    ];
    groups.forEach(([boxId, folder, ext, label]) => {
      const box = $(boxId);
      if (!box) return;
      for (let i = 1; i <= 6; i++) {
        const item = document.createElement('div');
        item.className = 'preview-item sample-item';
        item.setAttribute('data-key', folder + '-' + i);
        item.innerHTML = '<img src="images/' + folder + '/thumb_' + i + '.jpg' +
          '" alt="" loading="lazy" decoding="async" width="150" height="150" />' +
          '<div class="preview-name">' + label + ' sample ' + i + '</div>';
        item.addEventListener('click', () => toggleSample(folder, i, ext));
        box.appendChild(item);
      }
    });
    refreshSampleSelection();
  }

  function init() {
    const measureInput = $('measureFiles');
    const measureDrop = $('measureDrop');
    const measureBtn = $('measureBtn');
    if (!measureInput || !measureDrop || !measureBtn) return;

    measureDrop.addEventListener('click', () => measureInput.click());
    measureInput.addEventListener('change', () => {
      selectedFiles = Array.from(measureInput.files || []);
      calibSelection = [];
      measureBtn.disabled = !(selectedFiles.length && cvReady());
      if (selectedFiles.length) setStatus(selectedFiles.length + ' image(s) selected.');
      renderMeasurePreview(selectedFiles);
      renderCalibChooser();
      renderCalibScores();
      refreshSampleSelection();
    });
    measureDrop.addEventListener('dragover', e => { e.preventDefault(); measureDrop.classList.add('dragover'); });
    measureDrop.addEventListener('dragleave', () => measureDrop.classList.remove('dragover'));
    measureDrop.addEventListener('drop', e => {
      e.preventDefault();
      measureDrop.classList.remove('dragover');
      if (e.dataTransfer.files.length) setMeasureFiles(e.dataTransfer.files);
    });

    measureBtn.addEventListener('click', () => {
      runMeasurement().catch(err => setStatus('Measurement failed: ' + err.message));
    });
    $('exportCsv').addEventListener('click', exportCsv);
    $('clearResults').addEventListener('click', clearResults);
    $('calcModel').addEventListener('change', updateCalibrationStatus);
    $('sampleTime').addEventListener('change', updateCalibrationStatus);

    ['metaSlaughter', 'metaOp1', 'metaOp2', 'metaOp3', 'metaScannerBrand',
     'metaScannerModel', 'metaFarm', 'metaBreed', 'metaGender', 'metaWeight']
      .forEach(id => {
        const el = $(id);
        if (!el) return;
        el.addEventListener('change', refreshMetadata);
      });

    $('openCalib').addEventListener('click', () => {
      const panel = $('calibPanel');
      panel.style.display = panel.style.display === 'none' ? '' : 'none';
      if (panel.style.display !== 'none') { renderCalibChooser(); renderCalibScores(); }
    });

    $('resetCalib').addEventListener('click', () => {
      const model = $('calcModel').value;
      const time = $('sampleTime').value;
      localStorage.removeItem(calibrationKey(model, time));
      const box = $('calibResult');
      if (box) { box.style.display = 'none'; box.textContent = ''; }
      updateCalibrationStatus();
    });
    $('calibBtn').addEventListener('click', () => {
      runCalibration().catch(err => alert('Calibration failed: ' + err.message));
    });

    initSamples();
    updateCalibrationStatus();
    if (!cvReady()) {
      setStatus('Loading OpenCV.js...');
      const timer = setInterval(() => {
        if (cvReady()) {
          clearInterval(timer);
          setStatus('');
          measureBtn.disabled = !measureInput.files.length;
        }
      }, 200);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();