/* Thai PromptPay EMVCo Merchant-Presented QR Payload Builder
 * Follows Bank of Thailand / EMVCo QRCPS-MPM specification (AID A000000677010111)
 * Supports Mobile (10 digits / +66), National/Tax ID (13 digits), e-Wallet (15 digits)
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PayListPromptPay = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var AID_PROMPTPAY = 'A000000677010111';

  function sanitizeDigits(raw) {
    return String(raw || '').replace(/\D+/g, '');
  }

  function detectType(raw) {
    var d = sanitizeDigits(raw);
    if (!d) return { valid: false, type: null, digits: '', reason: 'กรุณากรอกเลขพร้อมเพย์' };

    // Handle 66xxxxxxxxx (11 digits) or 0066xxxxxxxxx (13 digits starting with 0066)
    if (d.length === 11 && d.slice(0, 2) === '66') {
      d = '0' + d.slice(2);
    } else if (d.length === 13 && d.slice(0, 4) === '0066') {
      d = '0' + d.slice(4);
    }

    if (d.length === 10 && d[0] === '0') {
      return {
        valid: true,
        type: 'mobile',
        subtag: '01',
        label: 'เบอร์โทรศัพท์',
        digits: d,
        emvValue: '0066' + d.slice(1)
      };
    }
    if (d.length === 13) {
      return {
        valid: true,
        type: 'natid',
        subtag: '02',
        label: 'บัตรประชาชน / เลขผู้เสียภาษี',
        digits: d,
        emvValue: d
      };
    }
    if (d.length === 15) {
      return {
        valid: true,
        type: 'ewallet',
        subtag: '03',
        label: 'e-Wallet ID',
        digits: d,
        emvValue: d
      };
    }

    return {
      valid: false,
      type: null,
      digits: d,
      reason: 'ต้องเป็นเบอร์มือถือ 10 หลัก, บัตรประชาชน 13 หลัก หรือ e-Wallet 15 หลัก'
    };
  }

  function formatId(raw) {
    var info = detectType(raw);
    if (!info.valid) return String(raw || '').trim();
    var d = info.digits;
    if (info.type === 'mobile') {
      return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    }
    if (info.type === 'natid') {
      return d.slice(0, 1) + '-' + d.slice(1, 5) + '-' + d.slice(5, 10) + '-' + d.slice(10, 12) + '-' + d.slice(12);
    }
    if (info.type === 'ewallet') {
      return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7, 11) + '-' + d.slice(11);
    }
    return d;
  }

  function tlv(tag, value) {
    var v = String(value);
    var len = v.length < 10 ? '0' + v.length : String(v.length);
    return tag + len + v;
  }

  // CRC-16/CCITT-FALSE (polynomial 0x1021, init 0xFFFF, no xorout, MSB-first)
  function crc16CcittFalse(str) {
    var crc = 0xffff;
    for (var i = 0; i < str.length; i++) {
      crc ^= (str.charCodeAt(i) & 0xff) << 8;
      for (var b = 0; b < 8; b++) {
        if ((crc & 0x8000) !== 0) {
          crc = ((crc << 1) ^ 0x1021) & 0xffff;
        } else {
          crc = (crc << 1) & 0xffff;
        }
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function buildPayload(rawId, amount) {
    var info = detectType(rawId);
    if (!info.valid) {
      throw new Error(info.reason);
    }

    var numAmount = amount === null || amount === undefined || amount === '' ? 0 : Number(amount);
    var hasAmount = Number.isFinite(numAmount) && numAmount > 0;
    if (hasAmount && numAmount > 999999999.99) {
      throw new Error('ยอดเงินสูงเกินขีดจำกัดพร้อมเพย์');
    }

    var merchantInfo = tlv('00', AID_PROMPTPAY) + tlv(info.subtag, info.emvValue);

    var parts = [
      tlv('00', '01'), // Payload Format Indicator
      tlv('01', hasAmount ? '12' : '11'), // 12 = dynamic (with amount), 11 = static
      tlv('29', merchantInfo), // PromptPay Merchant Account Info
      tlv('53', '764') // Currency: THB (ISO 4217)
    ];

    if (hasAmount) {
      parts.push(tlv('54', numAmount.toFixed(2)));
    }

    parts.push(tlv('58', 'TH')); // Country Code

    var withoutCrc = parts.join('') + '6304';
    var crc = crc16CcittFalse(withoutCrc);
    return withoutCrc + crc;
  }

  // Renders a high-DPI shareable Thai PromptPay PNG card canvas (for sending to LINE)
  function renderShareCard(options) {
    var QR = root.PayListQR;
    if (!QR) throw new Error('PayListQR module not loaded');

    var payload = buildPayload(options.promptPayId, options.amount);
    var qr = QR.encode(payload);

    var width = 760;
    var hasPerson = Boolean(options.personName);
    var hasNote = Boolean(options.listTitle);
    var height = 980 + (hasPerson ? 48 : 0) + (hasNote ? 32 : 0);

    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    var ctx = canvas.getContext('2d');

    // Outer subtle background
    ctx.fillStyle = '#f2f5f7';
    ctx.fillRect(0, 0, width, height);

    // Main white rounded card
    var pad = 36;
    var cardX = pad;
    var cardY = pad;
    var cardW = width - pad * 2;
    var cardH = height - pad * 2;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28, '#ffffff', '#dbe3ea', 2);

    // Top PromptPay Navy header band
    ctx.save();
    clipRoundedRect(ctx, cardX, cardY, cardW, 132, 28, true);
    var grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + 132);
    grad.addColorStop(0, '#0f2d59');
    grad.addColorStop(1, '#15427d');
    ctx.fillStyle = grad;
    ctx.fillRect(cardX, cardY, cardW, 132);
    ctx.restore();

    // Cyan accent stripe under header
    ctx.fillStyle = '#00a3e0';
    ctx.fillRect(cardX, cardY + 132, cardW, 8);

    // Header text
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 38px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
    ctx.fillText('THAI QR PAYMENT', width / 2, cardY + 68);
    ctx.fillStyle = '#cbe9f8';
    ctx.font = '500 22px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
    ctx.fillText('พร้อมเพย์  •  PromptPay', width / 2, cardY + 106);

    // PromptPay pill badge
    var curY = cardY + 178;
    drawRoundedRect(ctx, width / 2 - 124, curY - 22, 248, 44, 22, '#eef6fb', '#b8dcf0', 1.5);
    ctx.fillStyle = '#0f2d59';
    ctx.font = '700 21px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
    ctx.fillText('สแกนจ่ายได้ทุกธนาคาร', width / 2, curY + 8);

    // QR Code block
    curY += 46;
    var qrBox = 440;
    var qrX = (width - qrBox) / 2;
    drawRoundedRect(ctx, qrX - 18, curY - 12, qrBox + 36, qrBox + 36, 20, '#ffffff', '#e2e8f0', 2);

    var quiet = 3;
    var count = qr.size + quiet * 2;
    var cell = Math.floor(qrBox / count);
    var actualQr = cell * count;
    var drawX = Math.floor((width - actualQr) / 2);
    var drawY = curY + 6 + Math.floor((qrBox - actualQr) / 2);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(drawX, drawY, actualQr, actualQr);
    ctx.fillStyle = '#0f172a';
    for (var r = 0; r < qr.size; r++) {
      for (var c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          ctx.fillRect(drawX + (c + quiet) * cell, drawY + (r + quiet) * cell, cell, cell);
        }
      }
    }

    // Center subtle brand badge (safe within ECC Level M <= 15% damage; tiny ~7% area)
    // Kept clean without covering modules so 100% of bank apps scan instantaneously!

    curY += qrBox + 62;

    // Amount display
    var numAmt = Number(options.amount);
    if (Number.isFinite(numAmt) && numAmt > 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '500 22px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
      ctx.fillText('ยอดโอนที่กำหนด', width / 2, curY);
      curY += 54;
      ctx.fillStyle = '#0d7a5f';
      ctx.font = '700 52px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
      var amtStr = numAmt.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      ctx.fillText(amtStr + ' บาท', width / 2, curY);
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = '600 28px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
      ctx.fillText('ระบุยอดโอนด้วยตนเอง', width / 2, curY + 26);
      curY += 42;
    }

    // Divider line
    curY += 34;
    ctx.strokeStyle = '#e5e9ef';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cardX + 56, curY);
    ctx.lineTo(cardX + cardW - 56, curY);
    ctx.stroke();

    // Account details
    curY += 44;
    if (options.accountName) {
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 28px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
      ctx.fillText(truncateText(ctx, options.accountName, cardW - 96), width / 2, curY);
      curY += 38;
    }
    var typeInfo = detectType(options.promptPayId);
    ctx.fillStyle = '#334155';
    ctx.font = '600 25px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
    ctx.fillText((typeInfo.label || 'พร้อมเพย์') + ': ' + formatId(options.promptPayId), width / 2, curY);

    if (hasNote) {
      curY += 40;
      ctx.fillStyle = '#64748b';
      ctx.font = '500 22px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
      ctx.fillText(truncateText(ctx, 'รายการ: ' + options.listTitle, cardW - 96), width / 2, curY);
    }

    if (hasPerson) {
      curY += 44;
      var label = 'ผู้ชำระ: ' + options.personName;
      var textW = Math.min(cardW - 110, ctx.measureText(label).width + 54);
      drawRoundedRect(ctx, width / 2 - textW / 2, curY - 28, textW, 42, 21, '#e8f7f2', '#9ee0ca', 1.5);
      ctx.fillStyle = '#0d7a5f';
      ctx.font = '600 22px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
      ctx.fillText(truncateText(ctx, label, textW - 24), width / 2, curY);
    }

    // Footer
    ctx.fillStyle = '#94a3b8';
    ctx.font = '400 18px "IBM Plex Sans Thai", "Leelawadee UI", "Segoe UI", sans-serif';
    ctx.fillText('สร้างโดย เก็บครบ (KepKrob) — โอนแล้วส่งสลิปยืนยันได้เลยครับ', width / 2, cardY + cardH - 28);

    return canvas;
  }

  function truncateText(ctx, text, maxWidth) {
    var str = String(text || '');
    if (ctx.measureText(str).width <= maxWidth) return str;
    while (str.length > 1 && ctx.measureText(str + '…').width > maxWidth) {
      str = str.slice(0, -1);
    }
    return str + '…';
  }

  function drawRoundedRect(ctx, x, y, w, h, r, fill, stroke, lineWidth) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth || 1;
      ctx.stroke();
    }
  }

  function clipRoundedRect(ctx, x, y, w, h, r, topOnly) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    if (topOnly) {
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
    } else {
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
    }
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.clip();
  }

  return {
    sanitizeDigits: sanitizeDigits,
    detectType: detectType,
    formatId: formatId,
    crc16CcittFalse: crc16CcittFalse,
    buildPayload: buildPayload,
    renderShareCard: renderShareCard
  };
});
