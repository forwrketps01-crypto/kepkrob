/* Storage, IndexedDB Slip Vault & Domain Utilities for เก็บครบ (KepKrob)
 * Works seamlessly over file:// and http(s):// with zero external dependencies.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PayListStore = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var STORAGE_KEY = 'kepkrob_state_v1';
  var SCHEMA_VERSION = 1;
  var DB_NAME = 'kepkrob_slips_db';
  var DB_VERSION = 1;
  var SLIP_STORE = 'slips';

  var THAI_MONTHS_SHORT = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
  ];

  var CATEGORIES = [
    { id: 'trip', label: 'ค่าทริป / เที่ยว', color: '#0ea5e9' },
    { id: 'food', label: 'หารค่าอาหาร', color: '#f97316' },
    { id: 'room', label: 'ค่าห้อง / ค่าเช่า', color: '#8b5cf6' },
    { id: 'club', label: 'ค่าชมรม / กิจกรรม', color: '#0d7a5f' },
    { id: 'sub', label: 'หารแอป / รายเดือน', color: '#ec4899' },
    { id: 'gift', label: 'ลงขัน / ของขวัญ', color: '#eab308' },
    { id: 'other', label: 'อื่นๆ', color: '#64748b' }
  ];

  var PAYMENT_METHODS = [
    { id: 'promptpay', label: 'พร้อมเพย์' },
    { id: 'bank', label: 'โอนธนาคาร' },
    { id: 'cash', label: 'เงินสด' },
    { id: 'other', label: 'อื่นๆ' }
  ];

  function uid(prefix) {
    var rnd = Math.random().toString(36).slice(2, 8);
    var ts = Date.now().toString(36);
    return (prefix ? prefix + '_' : '') + ts + '_' + rnd;
  }

  function round2(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.round((v + Number.EPSILON) * 100) / 100;
  }

  function formatMoney(n, opts) {
    opts = opts || {};
    var v = round2(n);
    var hasDec = Math.abs(v - Math.round(v)) > 0.001;
    var minFrac = opts.alwaysDecimals ? 2 : (hasDec ? 2 : 0);
    var maxFrac = 2;
    var formatted = v.toLocaleString('th-TH', {
      minimumFractionDigits: minFrac,
      maximumFractionDigits: maxFrac
    });
    return opts.unit === false ? formatted : formatted + ' ฿';
  }

  function formatMoneyPlain(n) {
    var v = round2(n);
    var hasDec = Math.abs(v - Math.round(v)) > 0.001;
    return v.toLocaleString('th-TH', {
      minimumFractionDigits: hasDec ? 2 : 0,
      maximumFractionDigits: 2
    });
  }

  function formatBytes(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function toIsoDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function todayIso() {
    return toIsoDate(new Date());
  }

  function addDaysIso(iso, delta) {
    var parts = String(iso || todayIso()).split('-').map(Number);
    var d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    d.setDate(d.getDate() + delta);
    return toIsoDate(d);
  }

  function nowLocalDateTime() {
    var d = new Date();
    return toIsoDate(d) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function parseDateParts(str) {
    if (!str) return null;
    var s = String(str).trim();
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!m) {
      var d = new Date(s);
      if (isNaN(d.getTime())) return null;
      return {
        y: d.getFullYear(),
        m: d.getMonth() + 1,
        d: d.getDate(),
        hh: d.getHours(),
        mm: d.getMinutes(),
        hasTime: s.indexOf(':') !== -1
      };
    }
    return {
      y: Number(m[1]),
      m: Number(m[2]),
      d: Number(m[3]),
      hh: m[4] !== undefined ? Number(m[4]) : 0,
      mm: m[5] !== undefined ? Number(m[5]) : 0,
      hasTime: m[4] !== undefined
    };
  }

  function formatThaiDate(str) {
    var p = parseDateParts(str);
    if (!p) return '-';
    var beShort = String(p.y + 543).slice(-2);
    return p.d + ' ' + THAI_MONTHS_SHORT[p.m - 1] + ' ' + beShort;
  }

  function formatThaiDateTime(str) {
    var p = parseDateParts(str);
    if (!p) return '-';
    var base = formatThaiDate(str);
    if (!p.hasTime) return base;
    return base + ' ' + pad2(p.hh) + ':' + pad2(p.mm);
  }

  function daysUntil(dateIso, refIso) {
    var p = parseDateParts(dateIso);
    if (!p) return null;
    var r = parseDateParts(refIso || todayIso());
    var target = Date.UTC(p.y, p.m - 1, p.d);
    var ref = Date.UTC(r.y, r.m - 1, r.d);
    return Math.round((target - ref) / 86400000);
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCategoryInfo(catId) {
    for (var i = 0; i < CATEGORIES.length; i++) {
      if (CATEGORIES[i].id === catId) return CATEGORIES[i];
    }
    return CATEGORIES[CATEGORIES.length - 1];
  }

  function getMethodLabel(methodId) {
    for (var i = 0; i < PAYMENT_METHODS.length; i++) {
      if (PAYMENT_METHODS[i].id === methodId) return PAYMENT_METHODS[i].label;
    }
    return methodId || 'โอนเงิน';
  }

  // ---- Domain calculations ----

  function computeMemberTotals(member) {
    var due = Math.max(0, round2(member && member.amountDue));
    var payments = Array.isArray(member && member.payments) ? member.payments : [];
    var paid = 0;
    var lastPaidDate = '';

    for (var i = 0; i < payments.length; i++) {
      var amt = Math.max(0, round2(payments[i].amount));
      paid = round2(paid + amt);
      var dt = String(payments[i].date || '');
      if (dt && (!lastPaidDate || dt > lastPaidDate)) {
        lastPaidDate = dt;
      }
    }

    var diff = round2(due - paid);
    var remaining = diff > 0 ? diff : 0;
    var overpaid = diff < 0 ? Math.abs(diff) : 0;

    var status = 'unpaid';
    if (due === 0) {
      if (paid > 0) status = 'overpaid';
      else if (member && member.markedPaid) status = 'paid';
      else status = 'unpaid';
    } else if (overpaid > 0) {
      status = 'overpaid';
    } else if (remaining === 0 && paid > 0) {
      status = 'paid';
    } else if (paid > 0 && remaining > 0) {
      status = 'partial';
    } else {
      status = 'unpaid';
    }

    var pct = due > 0 ? Math.min(100, Math.round((paid / due) * 100)) : (status === 'paid' ? 100 : 0);
    var slipIds = Array.isArray(member && member.slipIds) ? member.slipIds : [];

    return {
      due: due,
      paid: paid,
      remaining: remaining,
      overpaid: overpaid,
      status: status,
      pct: pct,
      lastPaidDate: lastPaidDate || (member && member.markedPaidAt) || '',
      paymentCount: payments.length,
      slipCount: slipIds.length
    };
  }

  function isPaidStatus(status) {
    return status === 'paid' || status === 'overpaid';
  }

  function statusLabel(status) {
    switch (status) {
      case 'paid': return 'จ่ายครบแล้ว';
      case 'overpaid': return 'จ่ายเกิน';
      case 'partial': return 'จ่ายบางส่วน';
      default: return 'ยังไม่จ่าย';
    }
  }

  function computeListStats(list, refIso) {
    var members = Array.isArray(list && list.members) ? list.members : [];
    var paidCount = 0;
    var overpaidCount = 0;
    var partialCount = 0;
    var unpaidCount = 0;
    var slipMemberCount = 0;
    var totalSlips = 0;
    var totalDue = 0;
    var totalPaid = 0;
    var totalPaidCapped = 0;
    var totalRemaining = 0;
    var totalOverpaid = 0;
    var paidFullAmount = 0;
    var paidPartialAmount = 0;

    for (var i = 0; i < members.length; i++) {
      var t = computeMemberTotals(members[i]);
      totalDue = round2(totalDue + t.due);
      totalPaid = round2(totalPaid + t.paid);
      totalPaidCapped = round2(totalPaidCapped + Math.min(t.paid, t.due));
      totalRemaining = round2(totalRemaining + t.remaining);
      totalOverpaid = round2(totalOverpaid + t.overpaid);
      totalSlips += t.slipCount;
      if (t.slipCount > 0) slipMemberCount++;

      if (t.status === 'paid') {
        paidCount++;
        paidFullAmount = round2(paidFullAmount + t.due);
      } else if (t.status === 'overpaid') {
        paidCount++;
        overpaidCount++;
        paidFullAmount = round2(paidFullAmount + t.due);
      } else if (t.status === 'partial') {
        partialCount++;
        paidPartialAmount = round2(paidPartialAmount + t.paid);
      } else {
        unpaidCount++;
      }
    }

    var pctPaid = totalDue > 0
      ? Math.min(100, Math.round((totalPaidCapped / totalDue) * 100))
      : (members.length > 0 ? Math.round((paidCount / members.length) * 100) : 0);
    var pctFullBar = totalDue > 0 ? Math.min(100, (paidFullAmount / totalDue) * 100) : 0;
    var pctPartialBar = totalDue > 0 ? Math.min(100 - pctFullBar, (paidPartialAmount / totalDue) * 100) : 0;

    var dueDelta = list && list.dueDate ? daysUntil(list.dueDate, refIso) : null;
    var hasOutstanding = members.length > 0 && (unpaidCount > 0 || partialCount > 0);
    var isOverdue = dueDelta !== null && dueDelta < 0 && hasOutstanding;
    var isComplete = members.length > 0 && unpaidCount === 0 && partialCount === 0;

    return {
      memberCount: members.length,
      paidCount: paidCount,
      overpaidCount: overpaidCount,
      partialCount: partialCount,
      unpaidCount: unpaidCount,
      pendingCount: unpaidCount + partialCount,
      slipMemberCount: slipMemberCount,
      totalSlips: totalSlips,
      totalDue: totalDue,
      totalPaid: totalPaid,
      totalPaidCapped: totalPaidCapped,
      totalRemaining: totalRemaining,
      totalOverpaid: totalOverpaid,
      pctPaid: pctPaid,
      pctFullBar: round2(pctFullBar),
      pctPartialBar: round2(pctPartialBar),
      dueDelta: dueDelta,
      isOverdue: isOverdue,
      isComplete: isComplete
    };
  }

  // ---- Bulk paste parser (LINE / Excel friendly) ----

  function parseNumericToken(str) {
    if (!str) return null;
    var cleaned = String(str).replace(/[,฿\s]/g, '').replace(/(บาท|baht|thb)$/i, '').trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
    var num = Number(cleaned);
    return Number.isFinite(num) ? round2(num) : null;
  }

  function parseBulkLines(rawText, defaultAmount) {
    var defAmt = Math.max(0, round2(defaultAmount || 0));
    var lines = String(rawText || '').split(/\r?\n/);
    var results = [];

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;

      // Strip leading numbering/bullets/checkbox emojis commonly copied from LINE
      line = line
        .replace(/^(?:✅|☑️|✔️|⬜|🔲|▪️|▫️|🔹|🔸|📌|👉|•|●|○|▪|▫|\*|\[[ xX✓✔]?\]|-|\u2022)+\s*/u, '')
        .replace(/^(?:\(?\d{1,3}\)?[.)/:]\s+|\d{1,3}\s*-\s+)/, '')
        .trim();

      if (!line) continue;

      var name = '';
      var amount = defAmt;
      var note = '';
      var hasCustomAmount = false;

      // Tab, pipe, or comma separated: "ชื่อ, 350, หมายเหตุ"
      // Preserve thousands-separator commas inside numbers like "1,250.50" or "1,000,000"
      var maskedComma = line.replace(/(\d),(?=\d{3}(?!\d))/g, '$1\u0000');
      var parts = null;
      if (line.indexOf('\t') !== -1) {
        parts = line.split('\t').map(function (p) { return p.trim(); });
      } else if (line.indexOf('|') !== -1) {
        parts = line.split('|').map(function (p) { return p.trim(); });
      } else if (maskedComma.indexOf(',') !== -1) {
        parts = maskedComma.split(',').map(function (p) { return p.replace(/\u0000/g, ',').trim(); });
      }

      if (parts && parts.length >= 2) {
        name = parts[0] || '';
        if (parts[1] !== '') {
          var parsedAmt = parseNumericToken(parts[1]);
          if (parsedAmt !== null) {
            amount = parsedAmt;
            hasCustomAmount = true;
            note = parts.slice(2).filter(Boolean).join(', ');
          } else {
            note = parts.slice(1).filter(Boolean).join(', ');
          }
        }
      } else {
        // Inline delimiter or trailing amount: "สมชาย - 350 บาท", "สมชาย: 350", "สมชาย 350 (ไม่เผ็ด)"
        var trailingNote = '';
        var parenMatch = line.match(/\s*\(([^)]+)\)\s*$/);
        if (parenMatch) {
          trailingNote = parenMatch[1].trim();
          line = line.slice(0, parenMatch.index).trim();
        }

        var amtMatch = line.match(/^(.+?)(?:\s*[-:=]\s*|\s+)(\d[\d,]*(?:\.\d{1,2})?)\s*(?:฿|บาท|baht|thb)?$/i);
        if (amtMatch && amtMatch[1].trim()) {
          var candidateAmt = parseNumericToken(amtMatch[2]);
          if (candidateAmt !== null) {
            name = amtMatch[1].trim();
            amount = candidateAmt;
            hasCustomAmount = true;
          } else {
            name = line;
          }
        } else {
          name = line;
        }
        note = trailingNote;
      }

      name = name.replace(/[-:=]+$/, '').trim();
      if (!name) continue;

      results.push({
        name: name,
        amountDue: amount,
        hasCustomAmount: hasCustomAmount,
        note: note
      });
    }
    return results;
  }

  // ---- Split bill calculator ----

  function calculateSplit(baseTotal, count, opts) {
    opts = opts || {};
    var base = Math.max(0, round2(baseTotal));
    var n = Math.max(0, Math.floor(Number(count) || 0));
    var scPct = Math.max(0, Number(opts.serviceChargePct) || 0);
    var vatPct = Math.max(0, Number(opts.vatPct) || 0);
    var vatOnSc = opts.vatOnSc !== false;
    var rounding = opts.rounding || 'exact'; // exact | ceil1 | ceil5 | ceil10

    var scAmount = round2(base * (scPct / 100));
    var vatBase = vatOnSc ? round2(base + scAmount) : base;
    var vatAmount = round2(vatBase * (vatPct / 100));
    var grandTotal = round2(base + scAmount + vatAmount);

    var perPerson = 0;
    if (n > 0 && grandTotal > 0) {
      var raw = grandTotal / n;
      if (rounding === 'ceil1') perPerson = Math.ceil(raw - 1e-9);
      else if (rounding === 'ceil5') perPerson = Math.ceil((raw - 1e-9) / 5) * 5;
      else if (rounding === 'ceil10') perPerson = Math.ceil((raw - 1e-9) / 10) * 10;
      else perPerson = round2(raw);
    }

    var collectedTotal = round2(perPerson * n);
    var diff = round2(collectedTotal - grandTotal);

    return {
      baseTotal: base,
      scAmount: scAmount,
      vatAmount: vatAmount,
      grandTotal: grandTotal,
      count: n,
      perPerson: perPerson,
      collectedTotal: collectedTotal,
      diff: diff
    };
  }

  // ---- LINE / Chat Summary & Reminder Builders ----

  function resolvePromptPay(list, settings) {
    var id = (list && list.promptPayId) || (settings && settings.defaultPromptPayId) || '';
    var name = (list && list.promptPayName) || (settings && settings.defaultPromptPayName) || '';
    return { id: String(id).trim(), name: String(name).trim() };
  }

  function formatPromptPayDisplay(id) {
    if (root.PayListPromptPay && typeof root.PayListPromptPay.formatId === 'function') {
      return root.PayListPromptPay.formatId(id);
    }
    return id;
  }

  function buildLineSummary(list, opts, settings) {
    opts = opts || {};
    var preset = opts.preset || 'standard'; // standard | formal | unpaid_only
    var showAmount = opts.showAmount !== false;
    var showDate = Boolean(opts.showDate);
    var showNote = Boolean(opts.showNote);
    var showPromptPay = opts.showPromptPay !== false;
    var showDueDate = opts.showDueDate !== false;
    var showTotals = opts.showTotals !== false;
    var useEmoji = preset !== 'formal';

    var stats = computeListStats(list);
    var paidList = [];
    var partialList = [];
    var unpaidList = [];

    (list.members || []).forEach(function (m) {
      var t = computeMemberTotals(m);
      var entry = { member: m, t: t };
      if (t.status === 'paid' || t.status === 'overpaid') paidList.push(entry);
      else if (t.status === 'partial') partialList.push(entry);
      else unpaidList.push(entry);
    });

    var lines = [];
    var headerIcon = useEmoji ? '📋 ' : '';
    lines.push(headerIcon + 'สรุปรายการ: ' + (list.title || 'ไม่มีชื่อรายการ'));

    if (showDueDate && list.dueDate) {
      var duePrefix = useEmoji ? '📅 ' : '';
      lines.push(duePrefix + 'กำหนดชำระ: ' + formatThaiDate(list.dueDate) + (stats.isOverdue ? ' (เลยกำหนด)' : ''));
    }

    if (showTotals) {
      var statPrefix = useEmoji ? '💰 ' : '';
      lines.push(
        statPrefix + 'เก็บแล้ว ' + formatMoneyPlain(stats.totalPaid) + ' / ' + formatMoneyPlain(stats.totalDue) + ' บาท' +
        ' (' + stats.paidCount + '/' + stats.memberCount + ' คน • ' + stats.pctPaid + '%)'
      );
      if (stats.totalRemaining > 0) {
        lines.push((useEmoji ? '⏳ ' : '') + 'ยอดค้างรวม: ' + formatMoneyPlain(stats.totalRemaining) + ' บาท');
      }
    }

    function fmtPersonLine(idx, entry, mode) {
      var m = entry.member;
      var t = entry.t;
      var num = (idx + 1) + '. ';
      var txt = num + m.name;
      if (showAmount) {
        if (mode === 'paid') {
          txt += ' — ' + formatMoneyPlain(t.paid) + ' บ.';
          if (t.overpaid > 0) txt += ' (เกิน ' + formatMoneyPlain(t.overpaid) + ' บ.)';
        } else if (mode === 'partial') {
          txt += ' — จ่ายแล้ว ' + formatMoneyPlain(t.paid) + ' / ' + formatMoneyPlain(t.due) + ' บ. (ค้าง ' + formatMoneyPlain(t.remaining) + ' บ.)';
        } else {
          txt += ' — ' + formatMoneyPlain(t.remaining) + ' บ.';
        }
      }
      if (showDate && t.lastPaidDate && mode !== 'unpaid') {
        txt += ' [' + formatThaiDate(t.lastPaidDate) + ']';
      }
      if (showNote && m.note) {
        txt += ' (' + m.note + ')';
      }
      return txt;
    }

    if (preset !== 'unpaid_only' && paidList.length > 0) {
      lines.push('');
      lines.push((useEmoji ? '✅ ' : '[ชำระครบแล้ว] ') + (useEmoji ? 'จ่ายครบแล้ว (' : '(') + paidList.length + ' คน)');
      paidList.forEach(function (e, idx) { lines.push(fmtPersonLine(idx, e, 'paid')); });
    }

    if (partialList.length > 0) {
      lines.push('');
      lines.push((useEmoji ? '🟡 ' : '[ชำระบางส่วน] ') + (useEmoji ? 'จ่ายบางส่วน / มัดจำ (' : '(') + partialList.length + ' คน)');
      partialList.forEach(function (e, idx) { lines.push(fmtPersonLine(idx, e, 'partial')); });
    }

    if (unpaidList.length > 0) {
      lines.push('');
      lines.push((useEmoji ? '⬜ ' : '[ค้างชำระ] ') + (useEmoji ? 'ยังไม่จ่าย (' : '(') + unpaidList.length + ' คน)');
      unpaidList.forEach(function (e, idx) { lines.push(fmtPersonLine(idx, e, 'unpaid')); });
    }

    if (stats.isComplete) {
      lines.push('');
      lines.push(useEmoji ? '🎉 เก็บเงินครบทุกคนเรียบร้อยแล้ว ขอบคุณครับ!' : 'เก็บเงินครบทุกท่านเรียบร้อยแล้ว ขอบคุณครับ');
    }

    var pp = resolvePromptPay(list, settings);
    if (showPromptPay && pp.id && !stats.isComplete) {
      lines.push('');
      lines.push((useEmoji ? '🏦 ' : '') + 'พร้อมเพย์: ' + formatPromptPayDisplay(pp.id) + (pp.name ? ' (' + pp.name + ')' : ''));
      lines.push(useEmoji ? '📩 โอนแล้วส่งสลิปในแชตนี้ได้เลยนะครับ' : 'หากโอนแล้วรบกวนส่งหลักฐานการโอนด้วยครับ');
    }

    return lines.join('\n');
  }

  function buildSingleReminder(list, member, settings) {
    var t = computeMemberTotals(member);
    var pp = resolvePromptPay(list, settings);
    if (isPaidStatus(t.status)) {
      return 'ขอบคุณคุณ ' + member.name + ' สำหรับรายการ "' + list.title + '" ได้รับยอด ' + formatMoneyPlain(t.paid) + ' บาทเรียบร้อยแล้วครับ ✅';
    }
    var lines = [];
    if (t.status === 'partial') {
      lines.push('สวัสดีครับคุณ ' + member.name + ' 🙏 แจ้งยอดคงเหลือรายการ "' + list.title + '"');
      lines.push('จ่ายแล้ว ' + formatMoneyPlain(t.paid) + ' บาท • ค้างชำระ ' + formatMoneyPlain(t.remaining) + ' บาท');
    } else {
      lines.push('สวัสดีครับคุณ ' + member.name + ' 🙏 ขอแจ้งยอดรายการ "' + list.title + '" จำนวน ' + formatMoneyPlain(t.remaining) + ' บาทครับ');
    }
    if (list.dueDate) {
      lines.push('กำหนดชำระ: ' + formatThaiDate(list.dueDate));
    }
    if (pp.id) {
      lines.push('พร้อมเพย์: ' + formatPromptPayDisplay(pp.id) + (pp.name ? ' (' + pp.name + ')' : ''));
    }
    lines.push('โอนแล้วส่งสลิปให้หน่อยนะครับ ขอบคุณครับ');
    return lines.join('\n');
  }

  // ---- CSV export (UTF-8 BOM for Thai Excel compatibility) ----

  function csvCell(val) {
    if (val === null || val === undefined) return '""';
    var s = String(val);
    // Neutralize Excel formula injection on non-numeric text starting with =, +, @, or -
    if (typeof val === 'string' && /^[=+@]/.test(s)) {
      s = "'" + s;
    } else if (typeof val === 'string' && /^-[^\d.]/.test(s)) {
      s = "'" + s;
    }
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function buildListCsv(list) {
    var header = [
      'ลำดับ', 'ชื่อ', 'ช่องทางติดต่อ', 'ยอดที่ต้องจ่าย (บาท)',
      'จ่ายแล้ว (บาท)', 'ค้างจ่าย (บาท)', 'จ่ายเกิน (บาท)',
      'สถานะ', 'วันที่จ่ายล่าสุด', 'จำนวนครั้งที่จ่าย', 'จำนวนสลิป', 'หมายเหตุ'
    ];
    var rows = [header.map(csvCell).join(',')];

    (list.members || []).forEach(function (m, idx) {
      var t = computeMemberTotals(m);
      rows.push([
        idx + 1,
        m.name || '',
        m.contact || '',
        t.due.toFixed(2),
        t.paid.toFixed(2),
        t.remaining.toFixed(2),
        t.overpaid.toFixed(2),
        statusLabel(t.status),
        t.lastPaidDate ? formatThaiDateTime(t.lastPaidDate) : '',
        t.paymentCount,
        t.slipCount,
        m.note || ''
      ].map(csvCell).join(','));
    });

    var s = computeListStats(list);
    rows.push([
      '', 'รวมทั้งหมด (' + s.memberCount + ' คน)', '',
      s.totalDue.toFixed(2), s.totalPaid.toFixed(2),
      s.totalRemaining.toFixed(2), s.totalOverpaid.toFixed(2),
      'ครบ ' + s.paidCount + '/' + s.memberCount + ' คน (' + s.pctPaid + '%)',
      '', '', s.totalSlips, ''
    ].map(csvCell).join(','));

    return '\uFEFF' + rows.join('\r\n');
  }

  function buildAllListsCsv(lists) {
    var header = [
      'ลำดับ', 'ชื่อรายการ', 'หมวดหมู่', 'กำหนดชำระ',
      'จำนวนคน', 'จ่ายครบแล้ว', 'จ่ายบางส่วน', 'ยังไม่จ่าย',
      'ยอดรวม (บาท)', 'เก็บได้แล้ว (บาท)', 'ค้างชำระ (บาท)', 'ความคืบหน้า (%)', 'สถานะรายการ'
    ];
    var rows = [header.map(csvCell).join(',')];
    (lists || []).forEach(function (list, idx) {
      var s = computeListStats(list);
      rows.push([
        idx + 1,
        list.title || '',
        getCategoryInfo(list.category).label,
        list.dueDate ? formatThaiDate(list.dueDate) : '',
        s.memberCount,
        s.paidCount,
        s.partialCount,
        s.unpaidCount,
        s.totalDue.toFixed(2),
        s.totalPaid.toFixed(2),
        s.totalRemaining.toFixed(2),
        s.pctPaid,
        list.archived ? 'เก็บถาวร' : (s.isComplete ? 'เก็บครบแล้ว' : (s.isOverdue ? 'เลยกำหนด' : 'กำลังเก็บเงิน'))
      ].map(csvCell).join(','));
    });
    return '\uFEFF' + rows.join('\r\n');
  }

  // ---- Clone round helper ----

  function cloneListData(sourceList, opts) {
    opts = opts || {};
    var memberFilter = opts.memberFilter || 'all'; // all | paid | unpaid
    var amountMode = opts.amountMode || 'keep'; // keep | default
    var carryOver = opts.carryOver || 'none'; // none | add_to_due | note_only
    var resetPayments = opts.resetPayments !== false;
    var defaultAmt = opts.defaultAmount !== undefined
      ? Math.max(0, round2(opts.defaultAmount))
      : Math.max(0, round2(sourceList.defaultAmount));

    var newMembers = [];
    (sourceList.members || []).forEach(function (m) {
      var t = computeMemberTotals(m);
      if (memberFilter === 'paid' && !isPaidStatus(t.status)) return;
      if (memberFilter === 'unpaid' && isPaidStatus(t.status)) return;

      var baseDue = amountMode === 'default' ? defaultAmt : t.due;
      var noteParts = [];
      if (opts.keepNotes && m.note) noteParts.push(m.note);

      if (resetPayments && t.remaining > 0) {
        if (carryOver === 'add_to_due') {
          baseDue = round2(baseDue + t.remaining);
          noteParts.push('รวมยอดยกมา ' + formatMoneyPlain(t.remaining) + ' บ.');
        } else if (carryOver === 'note_only') {
          noteParts.push('ค้างรอบก่อน ' + formatMoneyPlain(t.remaining) + ' บ.');
        }
      }

      newMembers.push({
        id: uid('mem'),
        name: m.name,
        contact: m.contact || '',
        amountDue: baseDue,
        note: noteParts.join(' • '),
        markedPaid: resetPayments ? false : Boolean(m.markedPaid),
        markedPaidAt: resetPayments ? '' : (m.markedPaidAt || ''),
        payments: resetPayments ? [] : (m.payments || []).map(function (p) {
          return {
            id: uid('pay'),
            amount: round2(p.amount),
            date: p.date || '',
            method: p.method || 'promptpay',
            note: p.note || ''
          };
        }),
        slipIds: [],
        createdAt: new Date().toISOString()
      });
    });

    return {
      id: uid('lst'),
      title: String(opts.title || (sourceList.title + ' (รอบใหม่)')).trim(),
      description: sourceList.description || '',
      category: sourceList.category || 'other',
      defaultAmount: defaultAmt,
      dueDate: opts.dueDate !== undefined ? opts.dueDate : '',
      promptPayId: sourceList.promptPayId || '',
      promptPayName: sourceList.promptPayName || '',
      archived: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      members: newMembers
    };
  }

  // ---- State sanitization & merge ----

  function createDefaultSettings() {
    return {
      theme: 'light',
      defaultPromptPayId: '',
      defaultPromptPayName: '',
      showArchived: false,
      demoBannerDismissed: false,
      summaryPrefs: {
        preset: 'standard',
        showAmount: true,
        showDate: false,
        showNote: false,
        showPromptPay: true,
        showDueDate: true,
        showTotals: true
      }
    };
  }

  function sanitizeMember(m) {
    if (!m || typeof m !== 'object') return null;
    var payments = Array.isArray(m.payments) ? m.payments.map(function (p) {
      return {
        id: String((p && p.id) || uid('pay')),
        amount: Math.max(0, round2(p && p.amount)),
        date: String((p && p.date) || ''),
        method: String((p && p.method) || 'promptpay'),
        note: String((p && p.note) || '')
      };
    }).filter(function (p) { return p.amount > 0; }) : [];

    return {
      id: String(m.id || uid('mem')),
      name: String(m.name || 'ไม่ระบุชื่อ').trim() || 'ไม่ระบุชื่อ',
      contact: String(m.contact || '').trim(),
      amountDue: Math.max(0, round2(m.amountDue)),
      note: String(m.note || '').trim(),
      markedPaid: Boolean(m.markedPaid),
      markedPaidAt: String(m.markedPaidAt || ''),
      payments: payments,
      slipIds: Array.isArray(m.slipIds) ? m.slipIds.map(String) : [],
      createdAt: String(m.createdAt || new Date().toISOString())
    };
  }

  function sanitizeList(l) {
    if (!l || typeof l !== 'object') return null;
    var members = Array.isArray(l.members) ? l.members.map(sanitizeMember).filter(Boolean) : [];
    return {
      id: String(l.id || uid('lst')),
      title: String(l.title || 'รายการไม่มีชื่อ').trim() || 'รายการไม่มีชื่อ',
      description: String(l.description || '').trim(),
      category: String(l.category || 'other'),
      defaultAmount: Math.max(0, round2(l.defaultAmount)),
      dueDate: String(l.dueDate || ''),
      promptPayId: String(l.promptPayId || '').trim(),
      promptPayName: String(l.promptPayName || '').trim(),
      archived: Boolean(l.archived),
      isDemo: Boolean(l.isDemo),
      createdAt: String(l.createdAt || new Date().toISOString()),
      updatedAt: String(l.updatedAt || new Date().toISOString()),
      members: members
    };
  }

  function sanitizeState(raw) {
    var defaults = createDefaultSettings();
    var incomingSettings = (raw && raw.settings) || {};
    var settings = Object.assign({}, defaults, incomingSettings, {
      summaryPrefs: Object.assign({}, defaults.summaryPrefs, incomingSettings.summaryPrefs || {})
    });
    var lists = Array.isArray(raw && raw.lists) ? raw.lists.map(sanitizeList).filter(Boolean) : [];
    var activeListId = raw && raw.activeListId && lists.some(function (l) { return l.id === raw.activeListId; })
      ? raw.activeListId
      : (lists[0] ? lists[0].id : null);

    return {
      schemaVersion: SCHEMA_VERSION,
      activeListId: activeListId,
      settings: settings,
      lists: lists
    };
  }

  function mergeImportedState(currentState, incomingRaw, incomingSlips) {
    var cleanIncoming = sanitizeState(incomingRaw);
    var existingListIds = new Set(currentState.lists.map(function (l) { return l.id; }));
    var slipIdMap = {};

    var remappedLists = cleanIncoming.lists.map(function (list) {
      var cloned = JSON.parse(JSON.stringify(list));
      if (existingListIds.has(cloned.id)) {
        cloned.id = uid('lst');
        cloned.title = cloned.title + ' (นำเข้า)';
      }
      existingListIds.add(cloned.id);
      cloned.members = cloned.members.map(function (m) {
        var newMemId = uid('mem');
        m.id = newMemId;
        m.payments = m.payments.map(function (p) {
          p.id = uid('pay');
          return p;
        });
        m.slipIds = m.slipIds.map(function (oldSid) {
          var newSid = uid('slp');
          slipIdMap[oldSid] = { id: newSid, listId: cloned.id, memberId: newMemId };
          return newSid;
        });
        return m;
      });
      return cloned;
    });

    var remappedSlips = [];
    if (Array.isArray(incomingSlips)) {
      incomingSlips.forEach(function (s) {
        if (!s || !s.id || !s.dataUrl) return;
        var target = slipIdMap[s.id];
        if (target) {
          remappedSlips.push(Object.assign({}, s, {
            id: target.id,
            listId: target.listId,
            memberId: target.memberId
          }));
        }
      });
    }

    var mergedLists = remappedLists.concat(currentState.lists);
    return {
      state: {
        schemaVersion: SCHEMA_VERSION,
        activeListId: remappedLists[0] ? remappedLists[0].id : currentState.activeListId,
        settings: currentState.settings,
        lists: mergedLists
      },
      slips: remappedSlips,
      addedCount: remappedLists.length
    };
  }

  // ---- Sample data for first-time visit ----

  function createDemoState() {
    var today = todayIso();
    var demoList1 = {
      id: 'demo_trip_khaoyai',
      title: 'ทริปเขาใหญ่ (ค่าบ้านพัก)',
      description: 'หารค่าพูลวิลล่า 2 คืน รวมค่าน้ำแข็งและเตาบาร์บีคิว',
      category: 'trip',
      defaultAmount: 1200,
      dueDate: addDaysIso(today, 5),
      promptPayId: '0812345678',
      promptPayName: 'นายตัวอย่าง เก็บครบ',
      archived: false,
      isDemo: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      members: [
        {
          id: 'demo_m1', name: 'ต้น (Ton)', contact: '@ton_k', amountDue: 1200, note: 'ขับรถไปคันที่ 1',
          markedPaid: false, markedPaidAt: '',
          payments: [{ id: 'demo_p1', amount: 1200, date: addDaysIso(today, -2) + 'T14:20', method: 'promptpay', note: 'โอนครบ' }],
          slipIds: [], createdAt: new Date().toISOString()
        },
        {
          id: 'demo_m2', name: 'มิ้นท์ (Mint)', contact: '', amountDue: 1200, note: '',
          markedPaid: false, markedPaidAt: '',
          payments: [{ id: 'demo_p2', amount: 1200, date: addDaysIso(today, -1) + 'T09:15', method: 'promptpay', note: '' }],
          slipIds: [], createdAt: new Date().toISOString()
        },
        {
          id: 'demo_m3', name: 'บีม (Beam)', contact: '089-xxx-4411', amountDue: 1200, note: 'มัดจำแล้ว ที่เหลือจ่ายวันศุกร์',
          markedPaid: false, markedPaidAt: '',
          payments: [{ id: 'demo_p3', amount: 600, date: today + 'T10:05', method: 'promptpay', note: 'มัดจำงวดแรก 50%' }],
          slipIds: [], createdAt: new Date().toISOString()
        },
        {
          id: 'demo_m4', name: 'กอล์ฟ (Golf)', contact: '', amountDue: 1500, note: 'พักห้องเดี่ยว (+300)',
          markedPaid: false, markedPaidAt: '',
          payments: [{ id: 'demo_p4', amount: 500, date: addDaysIso(today, -1) + 'T19:40', method: 'bank', note: 'มัดจำจองห้อง' }],
          slipIds: [], createdAt: new Date().toISOString()
        },
        {
          id: 'demo_m5', name: 'ฟ้า (Fah)', contact: '', amountDue: 1200, note: '',
          markedPaid: false, markedPaidAt: '',
          payments: [], slipIds: [], createdAt: new Date().toISOString()
        },
        {
          id: 'demo_m6', name: 'ปอนด์ (Pond)', contact: '', amountDue: 1200, note: 'รอคอนเฟิร์มตามไปคืนเสาร์',
          markedPaid: false, markedPaidAt: '',
          payments: [], slipIds: [], createdAt: new Date().toISOString()
        }
      ]
    };

    var demoList2 = {
      id: 'demo_food_mookata',
      title: 'หารค่าหมูกระทะ ออฟฟิศ',
      description: 'โต๊ะ 12 รวมเครื่องดื่มแล้ว',
      category: 'food',
      defaultAmount: 320,
      dueDate: addDaysIso(today, -1),
      promptPayId: '0812345678',
      promptPayName: 'นายตัวอย่าง เก็บครบ',
      archived: false,
      isDemo: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      members: [
        {
          id: 'demo_f1', name: 'แพรว', contact: '', amountDue: 320, note: '',
          markedPaid: false, markedPaidAt: '',
          payments: [{ id: 'demo_fp1', amount: 320, date: addDaysIso(today, -1) + 'T21:10', method: 'promptpay', note: '' }],
          slipIds: [], createdAt: new Date().toISOString()
        },
        {
          id: 'demo_f2', name: 'เต้ย', contact: '', amountDue: 390, note: 'สั่งกุ้งเพิ่ม 70 บ.',
          markedPaid: false, markedPaidAt: '',
          payments: [{ id: 'demo_fp2', amount: 390, date: addDaysIso(today, -1) + 'T21:18', method: 'cash', note: 'จ่ายเงินสด' }],
          slipIds: [], createdAt: new Date().toISOString()
        },
        {
          id: 'demo_f3', name: 'เจมส์', contact: '', amountDue: 320, note: '',
          markedPaid: false, markedPaidAt: '',
          payments: [], slipIds: [], createdAt: new Date().toISOString()
        }
      ]
    };

    return {
      schemaVersion: SCHEMA_VERSION,
      activeListId: demoList1.id,
      settings: createDefaultSettings(),
      lists: [demoList1, demoList2]
    };
  }

  // ---- Persistence ----
  // เมื่อมี KepKrobVault (js/vault.js): ข้อมูลของผู้ใช้ที่เข้าสู่ระบบถูกเข้ารหัสแยกต่อบัญชี
  // ห้ามเขียนข้อมูลแบบไม่เข้ารหัสระหว่างที่ยังไม่ได้เข้าสู่ระบบ
  // STORAGE_KEY ('kepkrob_state_v1') = ข้อมูลเดิมก่อนมีระบบบัญชี (legacy) ใช้เพื่อย้ายเข้าบัญชีเท่านั้น

  function vaultModule() { return root.KepKrobVault || null; }
  function activeVault() {
    var v = vaultModule();
    return v && v.isUnlocked() ? v : null;
  }
  function currentOwner() {
    var v = activeVault();
    return v ? v.currentUser().id : null;
  }

  function loadState() {
    var v = activeVault();
    if (v) {
      var json = v.getStateJson();
      if (!json) {
        var fresh = createDemoState();
        saveState(fresh);
        return fresh;
      }
      try { return sanitizeState(JSON.parse(json)); } catch (err) { return createDemoState(); }
    }
    if (vaultModule()) return createDemoState(); // ยังไม่เข้าสู่ระบบ → ไม่อ่าน/เขียนอะไร
    try {
      var raw = root.localStorage && root.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        var demo = createDemoState();
        saveState(demo);
        return demo;
      }
      return sanitizeState(JSON.parse(raw));
    } catch (err) {
      return createDemoState();
    }
  }

  function saveState(state) {
    try {
      var v = activeVault();
      if (v) return v.saveStateJson(JSON.stringify(state));
      if (vaultModule()) return false;
      if (root.localStorage) {
        root.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        return true;
      }
    } catch (err) {
      console.error('saveState failed:', err);
    }
    return false;
  }

  // ข้อมูลเดิมที่ยังไม่เข้ารหัส (ก่อนมีระบบบัญชี)
  var legacy = {
    hasState: function () {
      try { return !!(root.localStorage && root.localStorage.getItem(STORAGE_KEY)); } catch (e) { return false; }
    },
    readState: function () {
      try {
        var raw = root.localStorage.getItem(STORAGE_KEY);
        return raw ? sanitizeState(JSON.parse(raw)) : null;
      } catch (e) { return null; }
    },
    clearState: function () {
      try { root.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    }
  };

  // ---- IndexedDB Slip Vault (with in-memory fallback) ----
  // ระเบียนที่เข้ารหัส: { id: '<owner>:<slipId>', sid: slipId, owner, listId, memberId, size, enc: {v, iv, ct} }
  //   คีย์รวมรหัสบัญชี → สลิปของต่างบัญชีไม่มีทางชน/เขียนทับกัน
  // ระเบียนเดิม (legacy): { id, listId, memberId, dataUrl, ... } ไม่มี owner/enc

  var memorySlips = new Map(); // plaintext ของผู้ใช้ปัจจุบันเท่านั้น (หายเมื่อออกจากระบบ/โหลดหน้าใหม่)
  var dbPromise = null;
  var idbUnavailable = false;

  function openSlipDb() {
    if (idbUnavailable || typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (e) {
          var db = e.target.result;
          if (!db.objectStoreNames.contains(SLIP_STORE)) {
            var store = db.createObjectStore(SLIP_STORE, { keyPath: 'id' });
            store.createIndex('memberId', 'memberId', { unique: false });
            store.createIndex('listId', 'listId', { unique: false });
          }
        };
        req.onsuccess = function (e) { resolve(e.target.result); };
        req.onerror = function () {
          idbUnavailable = true;
          resolve(null);
        };
      } catch (err) {
        idbUnavailable = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

  function idbPut(stored) {
    return openSlipDb().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(SLIP_STORE, 'readwrite');
        tx.objectStore(SLIP_STORE).put(stored);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function idbGetAllRaw() {
    return openSlipDb().then(function (db) {
      if (!db) return [];
      return new Promise(function (resolve) {
        var tx = db.transaction(SLIP_STORE, 'readonly');
        var req = tx.objectStore(SLIP_STORE).getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { resolve([]); };
      });
    });
  }

  function idbDeleteWhere(predicate) {
    return openSlipDb().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        var tx = db.transaction(SLIP_STORE, 'readwrite');
        var req = tx.objectStore(SLIP_STORE).openCursor();
        req.onsuccess = function () {
          var cur = req.result;
          if (!cur) return;
          if (predicate(cur.value)) cur.delete();
          cur.continue();
        };
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    });
  }

  function isLegacyRecord(r) { return r && !r.enc && !r.owner; }
  function slipIdOf(r) { return r.sid || r.id; }
  function storeKey(owner, id) { return owner ? owner + ':' + id : id; }

  // ระเบียนใน IndexedDB → ข้อมูลสลิปที่แอปใช้ (null ถ้าไม่ใช่ของผู้ใช้ปัจจุบัน)
  function toPlain(stored) {
    if (!stored) return Promise.resolve(null);
    var v = activeVault();
    if (!v) {
      if (vaultModule()) return Promise.resolve(null);
      return Promise.resolve(isLegacyRecord(stored) ? stored : null);
    }
    if (!stored.enc || stored.owner !== currentOwner()) return Promise.resolve(null);
    var sid = slipIdOf(stored);
    return v.openRecord('slip', sid, stored.enc).then(function (plain) {
      plain.id = sid;
      memorySlips.set(sid, plain);
      return plain;
    }, function () { return null; });
  }

  function slipPut(record) {
    var v = activeVault();
    if (!v && vaultModule()) return Promise.reject(new Error('ยังไม่ได้เข้าสู่ระบบ'));
    memorySlips.set(record.id, record);
    if (!v) return idbPut(record).then(function () { return record; });
    return v.sealRecord('slip', record.id, record).then(function (box) {
      return idbPut({
        id: storeKey(currentOwner(), record.id),
        sid: record.id,
        owner: currentOwner(),
        listId: record.listId,
        memberId: record.memberId,
        size: Number(record.size) || (record.dataUrl ? Math.round(record.dataUrl.length * 0.75) : 0),
        enc: box
      });
    }).then(function () { return record; });
  }

  function slipGet(id) {
    if (memorySlips.has(id)) {
      return Promise.resolve(memorySlips.get(id));
    }
    return openSlipDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        var tx = db.transaction(SLIP_STORE, 'readonly');
        var req = tx.objectStore(SLIP_STORE).get(storeKey(currentOwner(), id));
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    }).then(toPlain);
  }

  function slipGetMany(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return Promise.resolve([]);
    return Promise.all(ids.map(slipGet)).then(function (arr) {
      return arr.filter(Boolean);
    });
  }

  function slipDelete(id) {
    memorySlips.delete(id);
    var owner = currentOwner();
    return idbDeleteWhere(function (r) { return slipIdOf(r) === id && (owner ? r.owner === owner : isLegacyRecord(r)); });
  }

  function slipDeleteMany(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return Promise.resolve();
    ids.forEach(function (id) { memorySlips.delete(id); });
    var set = new Set(ids);
    var owner = currentOwner();
    return idbDeleteWhere(function (r) { return set.has(slipIdOf(r)) && (owner ? r.owner === owner : isLegacyRecord(r)); });
  }

  function slipGetAll() {
    if (idbUnavailable) return Promise.resolve(Array.from(memorySlips.values()));
    return idbGetAllRaw().then(function (list) {
      return Promise.all(list.map(toPlain));
    }).then(function (arr) {
      return arr.filter(Boolean);
    });
  }

  // ลบสลิปของผู้ใช้ปัจจุบันเท่านั้น (ไม่แตะของบัญชีอื่น)
  function slipClearAll() {
    memorySlips.clear();
    var owner = currentOwner();
    if (!owner && vaultModule()) return Promise.resolve();
    return idbDeleteWhere(function (r) { return owner ? r.owner === owner : isLegacyRecord(r); });
  }

  // ลบสลิปทั้งหมดของบัญชีที่ระบุ (ใช้ตอนลบบัญชี)
  function slipPurgeOwner(ownerId) {
    if (!ownerId) return Promise.resolve();
    return idbDeleteWhere(function (r) { return r.owner === ownerId; });
  }

  // สลิปเดิมที่ยังไม่เข้ารหัส (ก่อนมีระบบบัญชี)
  function slipLegacyAll() {
    return idbGetAllRaw().then(function (list) { return list.filter(isLegacyRecord); });
  }

  function slipPurgeLegacy() {
    return idbDeleteWhere(isLegacyRecord);
  }

  function slipStats() {
    return slipGetAll().then(function (all) {
      var totalBytes = 0;
      all.forEach(function (r) {
        totalBytes += Number(r.size) || (r.dataUrl ? Math.round(r.dataUrl.length * 0.75) : 0);
      });
      return {
        count: all.length,
        totalBytes: totalBytes,
        storageMode: idbUnavailable ? 'memory' : 'indexeddb'
      };
    });
  }

  // Compress slip images on canvas so users can store hundreds without bloat
  function compressSlipImage(file, maxDim, quality) {
    maxDim = maxDim || 1100;
    quality = quality || 0.78;
    return new Promise(function (resolve, reject) {
      if (!file || (file.type && !file.type.startsWith('image/'))) {
        reject(new Error('กรุณาเลือกไฟล์รูปภาพ (JPG, PNG, WebP)'));
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้')); };
      reader.onload = function () {
        var originalDataUrl = reader.result;
        var img = new Image();
        img.onerror = function () { reject(new Error('ไฟล์รูปภาพไม่ถูกต้อง')); };
        img.onload = function () {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, maxDim / Math.max(w, h));
          var outW = Math.max(1, Math.round(w * scale));
          var outH = Math.max(1, Math.round(h * scale));

          var canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, outW, outH);
          ctx.drawImage(img, 0, 0, outW, outH);

          var compressed = canvas.toDataURL('image/jpeg', quality);
          // Use smaller between original (if already tiny) and compressed
          var finalUrl = (scale === 1 && originalDataUrl.length < compressed.length)
            ? originalDataUrl
            : compressed;
          var mime = finalUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
          var approxBytes = Math.round((finalUrl.length - finalUrl.indexOf(',') - 1) * 0.75);

          resolve({
            dataUrl: finalUrl,
            mime: mime,
            width: outW,
            height: outH,
            size: approxBytes,
            name: file.name || ('slip_' + todayIso() + '.jpg')
          });
        };
        img.src = originalDataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    CATEGORIES: CATEGORIES,
    PAYMENT_METHODS: PAYMENT_METHODS,
    uid: uid,
    round2: round2,
    formatMoney: formatMoney,
    formatMoneyPlain: formatMoneyPlain,
    formatBytes: formatBytes,
    todayIso: todayIso,
    addDaysIso: addDaysIso,
    nowLocalDateTime: nowLocalDateTime,
    formatThaiDate: formatThaiDate,
    formatThaiDateTime: formatThaiDateTime,
    daysUntil: daysUntil,
    escapeHtml: escapeHtml,
    getCategoryInfo: getCategoryInfo,
    getMethodLabel: getMethodLabel,
    computeMemberTotals: computeMemberTotals,
    isPaidStatus: isPaidStatus,
    statusLabel: statusLabel,
    computeListStats: computeListStats,
    parseBulkLines: parseBulkLines,
    calculateSplit: calculateSplit,
    resolvePromptPay: resolvePromptPay,
    buildLineSummary: buildLineSummary,
    buildSingleReminder: buildSingleReminder,
    buildListCsv: buildListCsv,
    buildAllListsCsv: buildAllListsCsv,
    cloneListData: cloneListData,
    createDefaultSettings: createDefaultSettings,
    sanitizeState: sanitizeState,
    mergeImportedState: mergeImportedState,
    createDemoState: createDemoState,
    loadState: loadState,
    saveState: saveState,
    legacy: legacy,
    slips: {
      put: slipPut,
      get: slipGet,
      getMany: slipGetMany,
      delete: slipDelete,
      deleteMany: slipDeleteMany,
      getAll: slipGetAll,
      clearAll: slipClearAll,
      purgeOwner: slipPurgeOwner,
      legacyAll: slipLegacyAll,
      purgeLegacy: slipPurgeLegacy,
      stats: slipStats,
      compress: compressSlipImage
    }
  };
});
