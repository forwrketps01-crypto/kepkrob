/* เก็บครบ (KepKrob) — Main Application Controller
 * Pure vanilla JS, zero external dependencies, works offline over file://
 */
(function () {
  'use strict';

  // เริ่มแอปหลังเข้าสู่ระบบสำเร็จเท่านั้น (js/auth.js) — ข้อมูลของแต่ละบัญชีถูกถอดรหัสตอนเข้าสู่ระบบ
  function startApp() {

  var Store = window.PayListStore;
  var PromptPay = window.PayListPromptPay;
  var QR = window.PayListQR;

  var $ = function (id) { return document.getElementById(id); };

  // App state
  var state = Store.loadState();

  // Ephemeral UI state
  var ui = {
    listSearch: '',
    memberFilter: 'all',
    memberSearch: '',
    memberSort: 'order',
    selectedIds: new Set(),
    activeMemberId: null,
    activeMemberTab: 'pay',
    quickSlipMemberId: null,
    qrContext: { memberId: null, personName: '', listTitle: '' },
    lightbox: { memberId: null, slips: [], index: 0 },
    slipCache: new Map(), // slipId -> dataUrl
    confirmResolver: null
  };

  // ---- Helpers ----

  function getActiveList() {
    if (!state.activeListId) return null;
    for (var i = 0; i < state.lists.length; i++) {
      if (state.lists[i].id === state.activeListId) return state.lists[i];
    }
    return null;
  }

  function findMember(list, memberId) {
    if (!list) return null;
    for (var i = 0; i < list.members.length; i++) {
      if (list.members[i].id === memberId) return list.members[i];
    }
    return null;
  }

  function persist(touchList) {
    if (touchList) {
      var list = getActiveList();
      if (list) list.updatedAt = new Date().toISOString();
    }
    Store.saveState(state);
  }

  function snapshotState() {
    return JSON.parse(JSON.stringify(state));
  }

  function restoreSnapshot(snap, slipRecords) {
    state = snap;
    ui.selectedIds.clear();
    Store.saveState(state);
    if (Array.isArray(slipRecords) && slipRecords.length > 0) {
      Promise.all(slipRecords.map(function (r) {
        ui.slipCache.set(r.id, r.dataUrl);
        return Store.slips.put(r);
      })).then(renderAll);
    } else {
      renderAll();
    }
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopyText(text);
      });
    }
    return Promise.resolve(fallbackCopyText(text));
  }

  function fallbackCopyText(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch (e) {
      document.body.removeChild(ta);
      throw e;
    }
    document.body.removeChild(ta);
  }

  function downloadBlob(content, filename, mime) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2500);
  }

  function safeFilename(str) {
    return String(str || 'export')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 60);
  }

  // ---- Toast Notifications ----

  function showToast(message, opts) {
    opts = opts || {};
    var stack = $('toastStack');
    var el = document.createElement('div');
    el.className = 'toast' + (opts.error ? ' toast-error' : '');

    var span = document.createElement('span');
    span.textContent = message;
    el.appendChild(span);

    var dismissed = false;
    var timer = null;

    function remove() {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timer);
      el.remove();
      if (typeof opts.onExpire === 'function') {
        opts.onExpire();
      }
    }

    if (typeof opts.onUndo === 'function') {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo';
      btn.innerHTML = '<svg class="ic" style="width:13px;height:13px"><use href="#i-undo"/></svg>เลิกทำ';
      btn.addEventListener('click', function () {
        if (dismissed) return;
        dismissed = true;
        clearTimeout(timer);
        el.remove();
        opts.onUndo();
        showToast('ยกเลิกการเปลี่ยนแปลงแล้ว');
      });
      el.appendChild(btn);
    }

    stack.appendChild(el);
    var duration = opts.duration || (opts.onUndo ? 6000 : 2800);
    timer = setTimeout(remove, duration);
  }

  // ---- Modal helpers ----

  function openModal(id) {
    var el = $(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    var focusTarget = el.querySelector('input:not([type="hidden"]):not([disabled]), textarea, select');
    if (focusTarget) {
      setTimeout(function () { focusTarget.focus(); }, 30);
    }
  }

  function closeModal(id) {
    var el = $(id);
    if (!el) return;
    el.hidden = true;
    if (id === 'modalMember') {
      ui.activeMemberId = null;
    }
    var anyOpen = document.querySelector('.modal-backdrop:not([hidden]), .lightbox:not([hidden])');
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function showConfirm(options) {
    options = options || {};
    $('confirmTitle').textContent = options.title || 'ยืนยันการทำรายการ';
    var msgEl = $('confirmMessage');
    msgEl.textContent = options.message || '';

    var oldInput = $('confirmPromptWrap');
    if (oldInput) oldInput.remove();

    var promptInput = null;
    if (options.promptNumber) {
      var wrap = document.createElement('div');
      wrap.id = 'confirmPromptWrap';
      wrap.className = 'field';
      wrap.style.marginTop = '10px';
      wrap.innerHTML =
        '<label for="confirmPromptInput">' + Store.escapeHtml(options.promptLabel || 'ระบุตัวเลข') + '</label>' +
        '<input type="number" id="confirmPromptInput" min="0" step="0.01" inputmode="decimal" value="' +
        Store.escapeHtml(options.defaultValue !== undefined ? options.defaultValue : '') + '">';
      msgEl.after(wrap);
      promptInput = $('confirmPromptInput');
    }

    var okBtn = $('btnConfirmOk');
    okBtn.textContent = options.okText || 'ยืนยัน';
    okBtn.className = 'btn ' + (options.okClass || 'btn-danger');

    openModal('modalConfirm');
    if (promptInput) {
      setTimeout(function () { promptInput.focus(); promptInput.select(); }, 40);
    }

    return new Promise(function (resolve) {
      ui.confirmResolver = function (accepted) {
        ui.confirmResolver = null;
        closeModal('modalConfirm');
        if (!accepted) {
          resolve(options.promptNumber ? null : false);
          return;
        }
        if (options.promptNumber) {
          var v = Number(promptInput.value);
          resolve(Number.isFinite(v) && v >= 0 ? Store.round2(v) : null);
        } else {
          resolve(true);
        }
      };
    });
  }

  // ---- Theme & Sidebar drawer ----

  function applyTheme(theme) {
    var t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    var iconUse = $('themeIcon').querySelector('use');
    if (iconUse) iconUse.setAttribute('href', t === 'dark' ? '#i-sun' : '#i-moon');
  }

  function openMobileSidebar() {
    $('sidebar').classList.add('open');
    $('sidebarBackdrop').hidden = false;
  }

  function closeMobileSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebarBackdrop').hidden = true;
  }

  // ---- Populate static selects ----

  function initSelectOptions() {
    var catSel = $('fListCategory');
    catSel.innerHTML = Store.CATEGORIES.map(function (c) {
      return '<option value="' + c.id + '">' + Store.escapeHtml(c.label) + '</option>';
    }).join('');

    var methodSel = $('fPayMethod');
    methodSel.innerHTML = Store.PAYMENT_METHODS.map(function (m) {
      return '<option value="' + m.id + '">' + Store.escapeHtml(m.label) + '</option>';
    }).join('');
  }

  // ---- Rendering: Sidebar ----

  function renderSidebar() {
    var activeLists = state.lists.filter(function (l) { return !l.archived; });
    var archivedLists = state.lists.filter(function (l) { return l.archived; });

    $('archivedCount').textContent = archivedLists.length;
    $('chkShowArchived').checked = Boolean(state.settings.showArchived);

    var totalRemAll = 0;
    var pendingPeopleAll = 0;
    activeLists.forEach(function (l) {
      var s = Store.computeListStats(l);
      totalRemAll = Store.round2(totalRemAll + s.totalRemaining);
      pendingPeopleAll += s.pendingCount;
    });

    $('globalSummary').innerHTML =
      '<div class="gs-item">' +
        '<span class="gs-label">รายการที่เปิดอยู่</span>' +
        '<span class="gs-val">' + activeLists.length + ' รายการ</span>' +
      '</div>' +
      '<div class="gs-item">' +
        '<span class="gs-label">ค้างรวม (' + pendingPeopleAll + ' คน)</span>' +
        '<span class="gs-val ' + (totalRemAll > 0 ? 'warn' : 'ok') + '">' +
          (totalRemAll > 0 ? Store.formatMoney(totalRemAll) : 'ครบหมด!') +
        '</span>' +
      '</div>';

    var visible = state.settings.showArchived ? state.lists.slice() : activeLists.slice();
    var q = ui.listSearch.trim().toLowerCase();
    if (q) {
      visible = visible.filter(function (l) {
        return l.title.toLowerCase().includes(q) || (l.description || '').toLowerCase().includes(q);
      });
    }

    $('sidebarListCount').textContent = visible.length;
    var nav = $('listsNav');

    if (visible.length === 0) {
      nav.innerHTML = '<div class="nav-empty">' +
        (q ? 'ไม่พบรายการที่ตรงกับคำค้นหา' : 'ยังไม่มีรายการเก็บเงิน') +
      '</div>';
      return;
    }

    nav.innerHTML = visible.map(function (list) {
      var s = Store.computeListStats(list);
      var cat = Store.getCategoryInfo(list.category);
      var isActive = list.id === state.activeListId;
      var cls = 'nav-list-item' +
        (isActive ? ' active' : '') +
        (list.archived ? ' archived' : '') +
        (s.isComplete ? ' done' : '');

      var rightSub = '';
      if (list.archived) {
        rightSub = '<span>เก็บถาวร</span>';
      } else if (s.isComplete) {
        rightSub = '<span class="nav-tag-done">ครบแล้ว</span>';
      } else if (s.isOverdue) {
        rightSub = '<span class="nav-tag-overdue">เลยกำหนด ' + Math.abs(s.dueDelta) + ' วัน</span>';
      } else if (s.totalRemaining > 0) {
        rightSub = '<span class="tabular">ค้าง ' + Store.formatMoney(s.totalRemaining) + '</span>';
      } else {
        rightSub = '<span>รอเพิ่มยอด</span>';
      }

      return (
        '<button type="button" class="' + cls + '" data-list-id="' + Store.escapeHtml(list.id) + '">' +
          '<div class="nav-list-top">' +
            '<div class="nav-list-title-wrap">' +
              '<span class="cat-dot" style="background:' + cat.color + '"></span>' +
              '<span class="nav-list-title">' + Store.escapeHtml(list.title) + '</span>' +
            '</div>' +
            '<span class="nav-list-pct tabular">' + s.pctPaid + '%</span>' +
          '</div>' +
          '<div class="nav-list-bar">' +
            '<div class="nav-list-bar-paid" style="width:' + s.pctFullBar + '%"></div>' +
            '<div class="nav-list-bar-partial" style="width:' + s.pctPartialBar + '%"></div>' +
          '</div>' +
          '<div class="nav-list-sub">' +
            '<span class="tabular">' + s.paidCount + '/' + s.memberCount + ' คน</span>' +
            rightSub +
          '</div>' +
        '</button>'
      );
    }).join('');
  }

  // ---- Rendering: Main Workspace ----

  function renderDemoBanner() {
    var hasDemo = state.lists.some(function (l) { return l.isDemo; });
    $('demoBanner').hidden = !hasDemo || Boolean(state.settings.demoBannerDismissed);
  }

  function getFilteredSortedMembers(list) {
    var q = ui.memberSearch.trim().toLowerCase();
    var filter = ui.memberFilter;
    var items = (list.members || []).map(function (m, idx) {
      return { member: m, t: Store.computeMemberTotals(m), idx: idx };
    });

    items = items.filter(function (entry) {
      var m = entry.member;
      var t = entry.t;
      if (filter === 'paid' && !Store.isPaidStatus(t.status)) return false;
      if (filter === 'partial' && t.status !== 'partial') return false;
      if (filter === 'unpaid' && t.status !== 'unpaid') return false;
      if (filter === 'slip' && t.slipCount === 0) return false;

      if (q) {
        var hay = (m.name + ' ' + (m.note || '') + ' ' + (m.contact || '')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    var sort = ui.memberSort;
    var rank = { unpaid: 0, partial: 1, paid: 2, overpaid: 3 };
    items.sort(function (a, b) {
      if (sort === 'status') {
        if (rank[a.t.status] !== rank[b.t.status]) return rank[a.t.status] - rank[b.t.status];
        return b.t.remaining - a.t.remaining || a.idx - b.idx;
      }
      if (sort === 'remaining_desc') {
        return b.t.remaining - a.t.remaining || a.idx - b.idx;
      }
      if (sort === 'name_asc') {
        return a.member.name.localeCompare(b.member.name, 'th');
      }
      if (sort === 'paid_date_desc') {
        var da = a.t.lastPaidDate || '';
        var db = b.t.lastPaidDate || '';
        if (da !== db) return db.localeCompare(da);
        return a.idx - b.idx;
      }
      return a.idx - b.idx;
    });

    return items;
  }

  function renderWorkspace() {
    renderDemoBanner();
    var list = getActiveList();

    if (!list) {
      $('emptyWorkspace').hidden = false;
      $('activeWorkspace').hidden = true;
      $('mobileTitle').textContent = 'เก็บครบ';
      $('btnMobileQr').disabled = true;
      $('btnMobileSummary').disabled = true;
      return;
    }

    $('emptyWorkspace').hidden = true;
    $('activeWorkspace').hidden = false;
    $('mobileTitle').textContent = list.title;
    $('btnMobileQr').disabled = false;
    $('btnMobileSummary').disabled = false;

    var stats = Store.computeListStats(list);
    var cat = Store.getCategoryInfo(list.category);
    var pp = Store.resolvePromptPay(list, state.settings);

    $('printMeta').innerHTML =
      '<span><strong>เก็บครบ (KepKrob)</strong> — รายงานเช็คลิสต์การชำระเงิน</span>' +
      '<span>พิมพ์เมื่อ: ' + Store.formatThaiDateTime(Store.nowLocalDateTime()) + '</span>';

    var badges = [
      '<span class="pill-badge"><span class="cat-dot" style="background:' + cat.color + '"></span>' + Store.escapeHtml(cat.label) + '</span>'
    ];
    if (list.archived) {
      badges.push('<span class="pill-badge archived">เก็บถาวรแล้ว</span>');
    } else if (stats.isComplete) {
      badges.push('<span class="pill-badge complete">เก็บครบทุกคนแล้ว</span>');
    } else if (stats.isOverdue) {
      badges.push('<span class="pill-badge overdue">เลยกำหนด ' + Math.abs(stats.dueDelta) + ' วัน</span>');
    } else if (stats.dueDelta !== null && stats.dueDelta === 0) {
      badges.push('<span class="pill-badge soon">ครบกำหนดวันนี้</span>');
    } else if (stats.dueDelta !== null && stats.dueDelta > 0 && stats.dueDelta <= 3) {
      badges.push('<span class="pill-badge soon">เหลือ ' + stats.dueDelta + ' วัน</span>');
    }
    $('listBadges').innerHTML = badges.join('');

    $('listTitle').textContent = list.title;
    var descEl = $('listDesc');
    if (list.description) {
      descEl.textContent = list.description;
      descEl.hidden = false;
    } else {
      descEl.hidden = true;
    }

    var metaParts = [];
    if (list.dueDate) {
      metaParts.push(
        '<span class="meta-chip"><svg class="ic"><use href="#i-calendar"/></svg>กำหนดชำระ: ' +
        Store.formatThaiDate(list.dueDate) + '</span>'
      );
    }
    if (list.defaultAmount > 0) {
      metaParts.push(
        '<span class="meta-chip"><svg class="ic"><use href="#i-wallet"/></svg>ยอดมาตรฐาน: ' +
        Store.formatMoney(list.defaultAmount) + '/คน</span>'
      );
    }
    if (pp.id) {
      metaParts.push(
        '<span class="meta-chip clickable" id="metaPpTrigger" title="คลิกเพื่อเปิด QR พร้อมเพย์">' +
        '<svg class="ic"><use href="#i-qr"/></svg>พร้อมเพย์: ' +
        Store.escapeHtml(PromptPay.formatId(pp.id)) +
        (pp.name ? ' (' + Store.escapeHtml(pp.name) + ')' : '') +
        '</span>'
      );
    } else {
      metaParts.push(
        '<span class="meta-chip clickable" id="metaPpSetup">' +
        '<svg class="ic"><use href="#i-qr"/></svg>+ ตั้งค่าเลขพร้อมเพย์</span>'
      );
    }
    $('listMetaRow').innerHTML = metaParts.join('');

    var metaTrigger = $('metaPpTrigger');
    if (metaTrigger) metaTrigger.addEventListener('click', function () { openQrModal(null); });
    var metaSetup = $('metaPpSetup');
    if (metaSetup) metaSetup.addEventListener('click', function () { openEditListModal(list); });

    $('btnArchiveList').title = list.archived ? 'นำออกจากเก็บถาวร' : 'เก็บถาวรรายการนี้';

    $('kpiPaid').textContent = Store.formatMoney(stats.totalPaid);
    $('kpiPaidSub').textContent = stats.pctPaid + '% ของเป้าหมาย' +
      (stats.totalOverpaid > 0 ? ' (เกิน ' + Store.formatMoney(stats.totalOverpaid) + ')' : '');

    var remEl = $('kpiRemaining');
    remEl.textContent = Store.formatMoney(stats.totalRemaining);
    remEl.classList.toggle('has-due', stats.totalRemaining > 0);
    $('kpiRemainingSub').textContent = stats.pendingCount > 0
      ? 'ยังค้างอยู่ ' + stats.pendingCount + ' คน'
      : 'ไม่มียอดค้างชำระ';

    $('kpiCount').textContent = stats.paidCount + ' / ' + stats.memberCount + ' คน';
    $('kpiCountSub').textContent = 'จ่ายบางส่วน ' + stats.partialCount + ' • ยังไม่จ่าย ' + stats.unpaidCount;

    $('kpiTotal').textContent = Store.formatMoney(stats.totalDue);
    $('kpiTotalSub').textContent = 'สลิปแนบแล้ว ' + stats.totalSlips + ' รูป';

    $('progressPaidBar').style.width = stats.pctFullBar + '%';
    $('progressPartialBar').style.width = stats.pctPartialBar + '%';
    $('progressTrack').setAttribute('aria-valuenow', String(stats.pctPaid));
    $('progressPctLabel').textContent = stats.pctPaid + '%';

    $('quickAmount').placeholder = list.defaultAmount > 0
      ? Store.formatMoneyPlain(list.defaultAmount) + ' ฿'
      : 'ยอด (฿)';

    $('cntAll').textContent = stats.memberCount;
    $('cntUnpaid').textContent = stats.unpaidCount;
    $('cntPartial').textContent = stats.partialCount;
    $('cntPaid').textContent = stats.paidCount;
    $('cntSlip').textContent = stats.slipMemberCount;

    document.querySelectorAll('#filterChips .chip').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.filter === ui.memberFilter);
    });

    var validIds = new Set(list.members.map(function (m) { return m.id; }));
    Array.from(ui.selectedIds).forEach(function (id) {
      if (!validIds.has(id)) ui.selectedIds.delete(id);
    });

    renderLedgerRows(list);
  }

  function renderLedgerRows(list) {
    var rows = getFilteredSortedMembers(list);
    var tbody = $('ledgerBody');
    var emptyEl = $('ledgerEmpty');

    var selCount = ui.selectedIds.size;
    $('bulkBar').hidden = selCount === 0;
    $('bulkSelectedCount').textContent = selCount;

    var allVisibleSelected = rows.length > 0 && rows.every(function (r) { return ui.selectedIds.has(r.member.id); });
    var someVisibleSelected = rows.some(function (r) { return ui.selectedIds.has(r.member.id); });
    var chkAll = $('chkSelectAll');
    chkAll.checked = allVisibleSelected;
    chkAll.indeterminate = !allVisibleSelected && someVisibleSelected;

    if (rows.length === 0) {
      tbody.innerHTML = '';
      emptyEl.hidden = false;
      if (list.members.length === 0) {
        emptyEl.innerHTML = 'ยังไม่มีรายชื่อในรายการนี้ — พิมพ์ชื่อในช่องด้านบน หรือกด <strong>"เพิ่มหลายคน"</strong> เพื่อวางจาก LINE ได้เลย';
      } else {
        emptyEl.innerHTML = 'ไม่พบรายชื่อตามตัวกรองที่เลือก <button type="button" class="link-btn" id="btnResetFilters">แสดงทั้งหมด</button>';
        var rf = $('btnResetFilters');
        if (rf) {
          rf.addEventListener('click', function () {
            ui.memberFilter = 'all';
            ui.memberSearch = '';
            $('memberSearchInput').value = '';
            renderWorkspace();
          });
        }
      }
      return;
    }

    emptyEl.hidden = true;
    var slipIdsToHydrate = [];

    tbody.innerHTML = rows.map(function (entry) {
      var m = entry.member;
      var t = entry.t;
      var isSelected = ui.selectedIds.has(m.id);
      var isPaid = Store.isPaidStatus(t.status);
      var isPartial = t.status === 'partial';

      var trCls = (isPaid ? 'row-paid ' : '') + (isSelected ? 'row-selected' : '');

      var toggleCls = 'pay-toggle' + (isPaid ? ' is-paid' : (isPartial ? ' is-partial' : ''));
      var toggleInner = isPaid
        ? '<svg class="ic"><use href="#i-check"/></svg>'
        : (isPartial ? '<span class="partial-dot"></span>' : '<svg class="ic"><use href="#i-check"/></svg>');
      var toggleTitle = isPaid
        ? 'คลิกเพื่อเปลี่ยนเป็นยังไม่จ่าย'
        : (isPartial ? 'คลิกเพื่อบันทึกยอดที่เหลือให้ครบ (' + Store.formatMoney(t.remaining) + ')' : 'คลิกเพื่อติ๊กจ่ายครบวันนี้');

      var metaBits = [];
      if (m.contact) metaBits.push('<span class="person-contact">' + Store.escapeHtml(m.contact) + '</span>');
      if (m.note) metaBits.push('<span>' + Store.escapeHtml(m.note) + '</span>');
      if (t.paymentCount > 1) metaBits.push('<span>(' + t.paymentCount + ' งวด)</span>');

      var paidStack = '';
      if (t.status === 'paid') {
        paidStack = '<span class="paid-main is-paid">' + Store.formatMoney(t.paid) + '</span>';
      } else if (t.status === 'overpaid') {
        paidStack =
          '<span class="paid-main is-paid">' + Store.formatMoney(t.paid) + '</span>' +
          '<span class="paid-sub over">เกิน ' + Store.formatMoney(t.overpaid) + '</span>';
      } else if (t.status === 'partial') {
        paidStack =
          '<span class="paid-main is-partial">' + Store.formatMoney(t.paid) + '</span>' +
          '<span class="paid-sub">ค้าง ' + Store.formatMoney(t.remaining) + '</span>' +
          '<div class="mini-bar"><div class="mini-bar-fill" style="width:' + t.pct + '%"></div></div>';
      } else {
        paidStack =
          '<span class="paid-main is-unpaid">0 ฿</span>' +
          (t.remaining > 0 ? '<span class="paid-sub">ค้าง ' + Store.formatMoney(t.remaining) + '</span>' : '');
      }

      var statusCls = 'status-badge status-' + t.status;
      var dateText = t.lastPaidDate ? Store.formatThaiDate(t.lastPaidDate) : '—';

      var slipHtml = '';
      if (t.slipCount > 0) {
        var firstId = m.slipIds[0];
        var cachedUrl = ui.slipCache.get(firstId);
        if (!cachedUrl) slipIdsToHydrate.push(firstId);
        slipHtml =
          '<button type="button" class="slip-chip has-slip" data-act="view-slip" data-id="' + m.id + '" title="ดูรูปสลิป (' + t.slipCount + ' รูป)">' +
            (cachedUrl
              ? '<img class="slip-thumb-mini" data-slip-thumb="' + firstId + '" src="' + cachedUrl + '" alt="สลิป">'
              : '<img class="slip-thumb-mini" data-slip-thumb="' + firstId + '" alt="สลิป" style="background:var(--border)">') +
            '<span>' + t.slipCount + ' รูป</span>' +
          '</button>';
      } else {
        slipHtml =
          '<button type="button" class="slip-chip" data-act="add-slip" data-id="' + m.id + '" title="แนบรูปสลิปทันที">' +
            '<svg class="ic" style="width:13px;height:13px"><use href="#i-image"/></svg>+ สลิป' +
          '</button>';
      }

      return (
        '<tr class="' + trCls + '" data-member-id="' + m.id + '">' +
          '<td class="col-sel no-print"><input type="checkbox" class="row-sel" data-id="' + m.id + '"' + (isSelected ? ' checked' : '') + ' aria-label="เลือก ' + Store.escapeHtml(m.name) + '"></td>' +
          '<td class="col-check">' +
            '<button type="button" class="' + toggleCls + '" data-act="toggle" data-id="' + m.id + '" title="' + Store.escapeHtml(toggleTitle) + '" aria-label="' + Store.escapeHtml(toggleTitle) + '">' +
              toggleInner +
            '</button>' +
          '</td>' +
          '<td class="col-name">' +
            '<button type="button" class="person-name-btn" data-act="detail" data-id="' + m.id + '">' + Store.escapeHtml(m.name) + '</button>' +
            (metaBits.length ? '<div class="person-meta">' + metaBits.join('') + '</div>' : '') +
          '</td>' +
          '<td class="col-num cell-due">' +
            '<button type="button" class="amt-due-btn" data-act="inline-due" data-id="' + m.id + '" title="คลิกเพื่อแก้ยอดต้องจ่าย">' +
              Store.formatMoney(t.due) +
            '</button>' +
          '</td>' +
          '<td class="col-num cell-paid"><div class="paid-stack">' + paidStack + '</div></td>' +
          '<td class="col-status"><span class="' + statusCls + '">' + Store.statusLabel(t.status) + '</span></td>' +
          '<td class="col-date tabular">' + dateText + '</td>' +
          '<td class="col-slip no-print">' + slipHtml + '</td>' +
          '<td class="col-actions no-print">' +
            '<div class="row-actions">' +
              '<button type="button" class="row-act-btn pay" data-act="detail" data-id="' + m.id + '" title="บันทึกจ่าย / แนบสลิป / แก้ไข">' +
                '<svg class="ic"><use href="#i-wallet"/></svg><span>จ่าย</span>' +
              '</button>' +
              '<button type="button" class="row-act-btn qr" data-act="qr" data-id="' + m.id + '" title="สร้าง QR พร้อมเพย์ตามยอดค้าง">' +
                '<svg class="ic"><use href="#i-qr"/></svg>' +
              '</button>' +
              '<button type="button" class="row-act-btn" data-act="remind" data-id="' + m.id + '" title="คัดลอกข้อความแจ้งยอดรายคน">' +
                '<svg class="ic"><use href="#i-bell"/></svg>' +
              '</button>' +
              '<button type="button" class="row-act-btn del" data-act="delete" data-id="' + m.id + '" title="ลบรายชื่อ">' +
                '<svg class="ic"><use href="#i-trash"/></svg>' +
              '</button>' +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    }).join('');

    if (slipIdsToHydrate.length > 0) {
      Store.slips.getMany(slipIdsToHydrate).then(function (records) {
        records.forEach(function (rec) {
          ui.slipCache.set(rec.id, rec.dataUrl);
          var img = tbody.querySelector('img[data-slip-thumb="' + rec.id + '"]');
          if (img) img.src = rec.dataUrl;
        });
      });
    }
  }

  function renderAll() {
    renderSidebar();
    renderWorkspace();
  }

  // ---- Actions: Lists ----

  function openNewListModal() {
    $('modalListTitle').textContent = 'สร้างรายการ / รอบใหม่';
    $('fListId').value = '';
    $('fListTitle').value = '';
    $('fListCategory').value = 'trip';
    $('fListDefaultAmt').value = '';
    $('fListDueDate').value = '';
    $('fListDesc').value = '';
    $('fListPpId').value = state.settings.defaultPromptPayId || '';
    $('fListPpName').value = state.settings.defaultPromptPayName || '';
    $('fListSaveDefaultPp').checked = !state.settings.defaultPromptPayId;
    updatePromptPayHint('fListPpId', 'fListPpHint');
    openModal('modalList');
  }

  function openEditListModal(list) {
    $('modalListTitle').textContent = 'แก้ไขรายละเอียดรายการ';
    $('fListId').value = list.id;
    $('fListTitle').value = list.title;
    $('fListCategory').value = list.category || 'other';
    $('fListDefaultAmt').value = list.defaultAmount > 0 ? list.defaultAmount : '';
    $('fListDueDate').value = list.dueDate || '';
    $('fListDesc').value = list.description || '';
    $('fListPpId').value = list.promptPayId || '';
    $('fListPpName').value = list.promptPayName || '';
    $('fListSaveDefaultPp').checked = false;
    updatePromptPayHint('fListPpId', 'fListPpHint');
    openModal('modalList');
  }

  function updatePromptPayHint(inputId, hintId) {
    var raw = $(inputId).value.trim();
    var hint = $(hintId);
    if (!raw) {
      hint.textContent = '';
      hint.className = 'hint';
      return;
    }
    var info = PromptPay.detectType(raw);
    if (info.valid) {
      hint.textContent = '✓ ' + info.label + ': ' + PromptPay.formatId(raw);
      hint.className = 'hint ok';
    } else {
      hint.textContent = info.reason;
      hint.className = 'hint err';
    }
  }

  function handleSaveList(e) {
    e.preventDefault();
    var title = $('fListTitle').value.trim();
    if (!title) return;

    var ppRaw = $('fListPpId').value.trim();
    if (ppRaw && !PromptPay.detectType(ppRaw).valid) {
      showToast('รูปแบบเลขพร้อมเพย์ไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง', { error: true });
      $('fListPpId').focus();
      return;
    }
    var ppDigits = ppRaw ? PromptPay.detectType(ppRaw).digits : '';
    var ppName = $('fListPpName').value.trim();
    var defAmt = Math.max(0, Store.round2($('fListDefaultAmt').value || 0));

    if ($('fListSaveDefaultPp').checked && ppDigits) {
      state.settings.defaultPromptPayId = ppDigits;
      state.settings.defaultPromptPayName = ppName;
    }

    var editId = $('fListId').value;
    if (editId) {
      var list = state.lists.find(function (l) { return l.id === editId; });
      if (list) {
        list.title = title;
        list.category = $('fListCategory').value;
        list.defaultAmount = defAmt;
        list.dueDate = $('fListDueDate').value;
        list.description = $('fListDesc').value.trim();
        list.promptPayId = ppDigits;
        list.promptPayName = ppName;
        list.isDemo = false;
        list.updatedAt = new Date().toISOString();
      }
      persist();
      closeModal('modalList');
      renderAll();
      showToast('อัปเดตรายการแล้ว');
    } else {
      var newList = {
        id: Store.uid('lst'),
        title: title,
        description: $('fListDesc').value.trim(),
        category: $('fListCategory').value,
        defaultAmount: defAmt,
        dueDate: $('fListDueDate').value,
        promptPayId: ppDigits,
        promptPayName: ppName,
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        members: []
      };
      state.lists.unshift(newList);
      state.activeListId = newList.id;
      ui.selectedIds.clear();
      ui.memberFilter = 'all';
      ui.memberSearch = '';
      $('memberSearchInput').value = '';
      persist();
      closeModal('modalList');
      closeMobileSidebar();
      renderAll();
      showToast('สร้างรายการ "' + title + '" แล้ว');
      setTimeout(function () { $('quickName').focus(); }, 60);
    }
  }

  function handleArchiveList() {
    var list = getActiveList();
    if (!list) return;
    list.archived = !list.archived;
    if (list.archived && !state.settings.showArchived) {
      var next = state.lists.find(function (l) { return !l.archived; });
      state.activeListId = next ? next.id : null;
    }
    persist();
    renderAll();
    showToast(list.archived ? 'เก็บถาวรรายการแล้ว (ดูได้ที่มุมซ้ายล่าง)' : 'นำรายการออกจากเก็บถาวรแล้ว');
  }

  function handleDeleteList() {
    var list = getActiveList();
    if (!list) return;
    var slipIds = [];
    list.members.forEach(function (m) {
      if (Array.isArray(m.slipIds)) slipIds = slipIds.concat(m.slipIds);
    });

    showConfirm({
      title: 'ลบรายการนี้?',
      message: 'ต้องการลบรายการ "' + list.title + '" (' + list.members.length + ' คน' +
        (slipIds.length ? ', ' + slipIds.length + ' รูปสลิป' : '') + ') ใช่หรือไม่?',
      okText: 'ลบรายการ'
    }).then(function (ok) {
      if (!ok) return;
      var snap = snapshotState();
      Store.slips.getMany(slipIds).then(function (savedSlips) {
        state.lists = state.lists.filter(function (l) { return l.id !== list.id; });
        var visible = state.settings.showArchived
          ? state.lists
          : state.lists.filter(function (l) { return !l.archived; });
        state.activeListId = visible[0] ? visible[0].id : (state.lists[0] ? state.lists[0].id : null);
        ui.selectedIds.clear();
        persist();
        renderAll();
        showToast('ลบรายการ "' + list.title + '" แล้ว', {
          onUndo: function () { restoreSnapshot(snap, savedSlips); },
          onExpire: function () { Store.slips.deleteMany(slipIds); }
        });
      });
    });
  }

  // ---- Actions: Clone Round ----

  function openCloneModal() {
    var list = getActiveList();
    if (!list) return;
    $('cloneSourceName').textContent = list.title;
    $('fCloneTitle').value = list.title + ' (รอบใหม่)';
    $('fCloneDueDate').value = '';
    $('fCloneDefaultAmt').value = list.defaultAmount > 0 ? list.defaultAmount : '';
    $('fCloneFilter').value = 'all';
    $('fCloneAmtMode').value = 'keep';
    $('fCloneCarry').value = 'none';
    $('fCloneResetPay').checked = true;
    $('fCloneKeepNotes').checked = false;
    updateClonePreview();
    openModal('modalClone');
  }

  function updateClonePreview() {
    var list = getActiveList();
    if (!list) return;
    var reset = $('fCloneResetPay').checked;
    $('fCloneCarry').disabled = !reset;

    var preview = Store.cloneListData(list, {
      title: $('fCloneTitle').value || list.title,
      memberFilter: $('fCloneFilter').value,
      amountMode: $('fCloneAmtMode').value,
      carryOver: reset ? $('fCloneCarry').value : 'none',
      resetPayments: reset,
      keepNotes: $('fCloneKeepNotes').checked,
      defaultAmount: $('fCloneDefaultAmt').value || 0
    });
    var s = Store.computeListStats(preview);
    $('clonePreviewInfo').textContent =
      'จะคัดลอกรายชื่อทั้งหมด ' + s.memberCount + ' คน • ยอดรวมเป้าหมาย ' + Store.formatMoney(s.totalDue);
  }

  function handleCloneSubmit(e) {
    e.preventDefault();
    var list = getActiveList();
    if (!list) return;
    var title = $('fCloneTitle').value.trim();
    if (!title) return;

    var cloned = Store.cloneListData(list, {
      title: title,
      dueDate: $('fCloneDueDate').value,
      defaultAmount: $('fCloneDefaultAmt').value || 0,
      memberFilter: $('fCloneFilter').value,
      amountMode: $('fCloneAmtMode').value,
      carryOver: $('fCloneResetPay').checked ? $('fCloneCarry').value : 'none',
      resetPayments: $('fCloneResetPay').checked,
      keepNotes: $('fCloneKeepNotes').checked
    });

    state.lists.unshift(cloned);
    state.activeListId = cloned.id;
    ui.selectedIds.clear();
    ui.memberFilter = 'all';
    persist();
    closeModal('modalClone');
    renderAll();
    showToast('โคลนเป็น "' + cloned.title + '" (' + cloned.members.length + ' คน) แล้ว');
  }

  // ---- Actions: Add / Edit / Toggle / Delete Members ----

  function handleQuickAdd(e) {
    e.preventDefault();
    var list = getActiveList();
    if (!list) return;
    var name = $('quickName').value.trim();
    if (!name) return;
    var rawAmt = $('quickAmount').value.trim();
    var amt = rawAmt !== '' ? Math.max(0, Store.round2(rawAmt)) : Math.max(0, Store.round2(list.defaultAmount));
    var note = $('quickNote').value.trim();

    list.members.push({
      id: Store.uid('mem'),
      name: name,
      contact: '',
      amountDue: amt,
      note: note,
      markedPaid: false,
      markedPaidAt: '',
      payments: [],
      slipIds: [],
      createdAt: new Date().toISOString()
    });
    persist(true);
    $('quickName').value = '';
    $('quickAmount').value = '';
    $('quickNote').value = '';
    $('quickName').focus();
    renderAll();
    showToast('เพิ่ม "' + name + '" แล้ว');
  }

  function toggleMemberPaid(memberId) {
    var list = getActiveList();
    var m = findMember(list, memberId);
    if (!m) return;

    var snap = snapshotState();
    var t = Store.computeMemberTotals(m);
    var nowStr = Store.nowLocalDateTime();
    var msg = '';

    if (Store.isPaidStatus(t.status)) {
      m.payments = [];
      m.markedPaid = false;
      m.markedPaidAt = '';
      msg = 'เปลี่ยน "' + m.name + '" เป็นยังไม่จ่าย';
    } else if (t.status === 'partial') {
      m.payments.push({
        id: Store.uid('pay'),
        amount: t.remaining,
        date: nowStr,
        method: 'promptpay',
        note: 'ชำระส่วนที่เหลือ'
      });
      msg = '"' + m.name + '" จ่ายครบแล้ว (+' + Store.formatMoney(t.remaining) + ')';
    } else {
      if (t.due > 0) {
        m.payments.push({
          id: Store.uid('pay'),
          amount: t.due,
          date: nowStr,
          method: 'promptpay',
          note: ''
        });
      } else {
        m.markedPaid = true;
        m.markedPaidAt = nowStr;
      }
      msg = 'ติ๊กจ่ายครบให้ "' + m.name + '" แล้ว';
    }

    persist(true);
    renderAll();
    showToast(msg, { onUndo: function () { restoreSnapshot(snap); } });
  }

  function startInlineDueEdit(btnEl, memberId) {
    var list = getActiveList();
    var m = findMember(list, memberId);
    if (!m) return;
    var td = btnEl.parentElement;
    if (!td || td.querySelector('input')) return;

    var input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.step = '0.01';
    input.inputMode = 'decimal';
    input.value = m.amountDue;
    input.style.width = '96px';
    input.style.textAlign = 'right';
    input.style.padding = '4px 7px';

    var done = false;
    function commit(save) {
      if (done) return;
      done = true;
      if (save) {
        var val = Number(input.value);
        if (Number.isFinite(val) && val >= 0) {
          m.amountDue = Store.round2(val);
          persist(true);
        }
      }
      renderAll();
    }

    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
    });
    input.addEventListener('blur', function () { commit(true); });

    td.innerHTML = '';
    td.appendChild(input);
    input.focus();
    input.select();
  }

  function deleteMember(memberId) {
    var list = getActiveList();
    var m = findMember(list, memberId);
    if (!m) return;
    var snap = snapshotState();
    var slipIds = (m.slipIds || []).slice();

    Store.slips.getMany(slipIds).then(function (savedSlips) {
      list.members = list.members.filter(function (x) { return x.id !== memberId; });
      ui.selectedIds.delete(memberId);
      persist(true);
      renderAll();
      showToast('ลบ "' + m.name + '" แล้ว', {
        onUndo: function () { restoreSnapshot(snap, savedSlips); },
        onExpire: function () { Store.slips.deleteMany(slipIds); }
      });
    });
  }

  // ---- Bulk selection actions ----

  function bulkMarkPaid() {
    var list = getActiveList();
    if (!list || ui.selectedIds.size === 0) return;
    var snap = snapshotState();
    var nowStr = Store.nowLocalDateTime();
    var changed = 0;

    list.members.forEach(function (m) {
      if (!ui.selectedIds.has(m.id)) return;
      var t = Store.computeMemberTotals(m);
      if (Store.isPaidStatus(t.status)) return;
      if (t.remaining > 0) {
        m.payments.push({
          id: Store.uid('pay'),
          amount: t.remaining,
          date: nowStr,
          method: 'promptpay',
          note: t.status === 'partial' ? 'ชำระส่วนที่เหลือ' : ''
        });
      } else {
        m.markedPaid = true;
        m.markedPaidAt = nowStr;
      }
      changed++;
    });

    ui.selectedIds.clear();
    persist(true);
    renderAll();
    showToast('ติ๊กจ่ายครบแล้ว ' + changed + ' คน', {
      onUndo: function () { restoreSnapshot(snap); }
    });
  }

  function bulkMarkUnpaid() {
    var list = getActiveList();
    if (!list || ui.selectedIds.size === 0) return;
    var snap = snapshotState();
    var count = ui.selectedIds.size;
    list.members.forEach(function (m) {
      if (!ui.selectedIds.has(m.id)) return;
      m.payments = [];
      m.markedPaid = false;
      m.markedPaidAt = '';
    });
    ui.selectedIds.clear();
    persist(true);
    renderAll();
    showToast('รีเซ็ตเป็นยังไม่จ่าย ' + count + ' คน', {
      onUndo: function () { restoreSnapshot(snap); }
    });
  }

  function bulkSetAmount() {
    var list = getActiveList();
    if (!list || ui.selectedIds.size === 0) return;
    showConfirm({
      title: 'ตั้งยอดต้องจ่ายเท่ากัน',
      message: 'กำหนดยอดเงินใหม่ให้ผู้ที่เลือกอยู่ ' + ui.selectedIds.size + ' คน',
      promptNumber: true,
      promptLabel: 'ยอดต้องจ่ายต่อคน (บาท)',
      defaultValue: list.defaultAmount > 0 ? list.defaultAmount : '',
      okText: 'บันทึกยอด',
      okClass: 'btn-primary'
    }).then(function (val) {
      if (val === null) return;
      var snap = snapshotState();
      var count = ui.selectedIds.size;
      list.members.forEach(function (m) {
        if (ui.selectedIds.has(m.id)) m.amountDue = val;
      });
      ui.selectedIds.clear();
      persist(true);
      renderAll();
      showToast('ตั้งยอด ' + Store.formatMoney(val) + ' ให้ ' + count + ' คนแล้ว', {
        onUndo: function () { restoreSnapshot(snap); }
      });
    });
  }

  function bulkDeleteMembers() {
    var list = getActiveList();
    if (!list || ui.selectedIds.size === 0) return;
    var count = ui.selectedIds.size;
    showConfirm({
      title: 'ลบรายชื่อที่เลือก?',
      message: 'ต้องการลบผู้จ่ายที่เลือกทั้งหมด ' + count + ' คนใช่หรือไม่?',
      okText: 'ลบ ' + count + ' คน'
    }).then(function (ok) {
      if (!ok) return;
      var snap = snapshotState();
      var slipIds = [];
      list.members.forEach(function (m) {
        if (ui.selectedIds.has(m.id) && m.slipIds) slipIds = slipIds.concat(m.slipIds);
      });
      Store.slips.getMany(slipIds).then(function (savedSlips) {
        list.members = list.members.filter(function (m) { return !ui.selectedIds.has(m.id); });
        ui.selectedIds.clear();
        persist(true);
        renderAll();
        showToast('ลบแล้ว ' + count + ' คน', {
          onUndo: function () { restoreSnapshot(snap, savedSlips); },
          onExpire: function () { Store.slips.deleteMany(slipIds); }
        });
      });
    });
  }

  // ---- Bulk Add Modal ----

  function openBulkAddModal() {
    var list = getActiveList();
    if (!list) return;
    $('fBulkDefaultAmt').value = list.defaultAmount > 0 ? list.defaultAmount : '';
    $('fBulkText').value = '';
    updateBulkPreview();
    openModal('modalBulkAdd');
  }

  function updateBulkPreview() {
    var defAmt = $('fBulkDefaultAmt').value || 0;
    var parsed = Store.parseBulkLines($('fBulkText').value, defAmt);
    $('bulkPreviewCount').textContent = parsed.length + ' คน';
    $('btnBulkSubmit').disabled = parsed.length === 0;

    var box = $('bulkPreviewList');
    if (parsed.length === 0) {
      box.innerHTML = '<div style="padding:10px;text-align:center;color:var(--text-3)">วางรายชื่อด้านบนเพื่อดูตัวอย่าง</div>';
      return;
    }
    box.innerHTML = parsed.map(function (p, i) {
      return (
        '<div class="bulk-prev-row">' +
          '<div><strong>' + (i + 1) + '. ' + Store.escapeHtml(p.name) + '</strong>' +
            (p.note ? ' <span class="bulk-prev-note">(' + Store.escapeHtml(p.note) + ')</span>' : '') +
          '</div>' +
          '<span class="tabular" style="font-weight:600">' + Store.formatMoney(p.amountDue) + '</span>' +
        '</div>'
      );
    }).join('');
  }

  function handleBulkAddSubmit(e) {
    e.preventDefault();
    var list = getActiveList();
    if (!list) return;
    var parsed = Store.parseBulkLines($('fBulkText').value, $('fBulkDefaultAmt').value || 0);
    if (parsed.length === 0) return;

    parsed.forEach(function (p) {
      list.members.push({
        id: Store.uid('mem'),
        name: p.name,
        contact: '',
        amountDue: p.amountDue,
        note: p.note,
        markedPaid: false,
        markedPaidAt: '',
        payments: [],
        slipIds: [],
        createdAt: new Date().toISOString()
      });
    });
    persist(true);
    closeModal('modalBulkAdd');
    renderAll();
    showToast('เพิ่มรายชื่อใหม่ ' + parsed.length + ' คนเรียบร้อยแล้ว');
  }

  // ---- Split Bill Modal ----

  function getSplitTargetMembers(list, scope) {
    if (!list) return [];
    if (scope === 'selected') {
      return list.members.filter(function (m) { return ui.selectedIds.has(m.id); });
    }
    if (scope === 'unpaid') {
      return list.members.filter(function (m) { return !Store.isPaidStatus(Store.computeMemberTotals(m).status); });
    }
    return list.members.slice();
  }

  function openSplitModal() {
    var list = getActiveList();
    if (!list) return;
    if (list.members.length === 0) {
      showToast('กรุณาเพิ่มรายชื่อก่อนใช้เครื่องมือหารยอด', { error: true });
      return;
    }
    var stats = Store.computeListStats(list);
    $('fSplitTotal').value = stats.totalDue > 0 ? stats.totalDue : '';
    $('fSplitSc').value = '0';
    $('fSplitVat').value = '0';
    $('fSplitVatOnSc').checked = true;
    $('fSplitRound').value = 'ceil1';
    var selOpt = $('fSplitScope').querySelector('option[value="selected"]');
    selOpt.disabled = ui.selectedIds.size === 0;
    selOpt.textContent = 'เฉพาะคนที่ติ๊กเลือก (' + ui.selectedIds.size + ' คน)';
    $('fSplitScope').value = ui.selectedIds.size > 0 ? 'selected' : 'all';
    updateSplitPreview();
    openModal('modalSplit');
  }

  function updateSplitPreview() {
    var list = getActiveList();
    if (!list) return;
    var targets = getSplitTargetMembers(list, $('fSplitScope').value);
    var res = Store.calculateSplit($('fSplitTotal').value || 0, targets.length, {
      serviceChargePct: $('fSplitSc').value || 0,
      vatPct: $('fSplitVat').value || 0,
      vatOnSc: $('fSplitVatOnSc').checked,
      rounding: $('fSplitRound').value
    });

    $('btnSplitApply').disabled = targets.length === 0 || res.grandTotal <= 0;

    var diffText = res.diff > 0
      ? '<span style="color:var(--paid)">เกินบิล +' + Store.formatMoney(res.diff) + ' (จากการปัดขึ้น)</span>'
      : (res.diff < 0 ? '<span style="color:var(--unpaid)">ขาดจากบิล ' + Store.formatMoney(res.diff) + '</span>' : '<span>ตรงยอดบิลพอดี</span>');

    $('splitResultBox').innerHTML =
      '<div class="split-row"><span>ยอดตั้งต้น</span><span class="tabular">' + Store.formatMoney(res.baseTotal) + '</span></div>' +
      (res.scAmount > 0 ? '<div class="split-row"><span>Service Charge (' + $('fSplitSc').value + '%)</span><span class="tabular">+' + Store.formatMoney(res.scAmount) + '</span></div>' : '') +
      (res.vatAmount > 0 ? '<div class="split-row"><span>VAT (' + $('fSplitVat').value + '%)</span><span class="tabular">+' + Store.formatMoney(res.vatAmount) + '</span></div>' : '') +
      '<div class="split-row"><span>ยอดรวมสุทธิ</span><strong class="tabular">' + Store.formatMoney(res.grandTotal) + '</strong></div>' +
      '<div class="split-row"><span>จำนวนคนหาร</span><strong class="tabular">' + res.count + ' คน</strong></div>' +
      '<div class="split-row big"><span>ตกคนละ</span><span class="tabular">' + Store.formatMoney(res.perPerson) + '</span></div>' +
      '<div class="split-row" style="font-size:12px"><span>เก็บได้รวม ' + Store.formatMoney(res.collectedTotal) + '</span>' + diffText + '</div>';
  }

  function handleSplitSubmit(e) {
    e.preventDefault();
    var list = getActiveList();
    if (!list) return;
    var targets = getSplitTargetMembers(list, $('fSplitScope').value);
    var res = Store.calculateSplit($('fSplitTotal').value || 0, targets.length, {
      serviceChargePct: $('fSplitSc').value || 0,
      vatPct: $('fSplitVat').value || 0,
      vatOnSc: $('fSplitVatOnSc').checked,
      rounding: $('fSplitRound').value
    });
    if (targets.length === 0 || res.grandTotal <= 0) return;

    var snap = snapshotState();
    targets.forEach(function (m) { m.amountDue = res.perPerson; });
    if ($('fSplitUpdateDefault').checked) {
      list.defaultAmount = res.perPerson;
    }
    persist(true);
    closeModal('modalSplit');
    renderAll();
    showToast('หารยอดคนละ ' + Store.formatMoney(res.perPerson) + ' ให้ ' + targets.length + ' คนแล้ว', {
      onUndo: function () { restoreSnapshot(snap); }
    });
  }

  // ---- Member Detail / Payment / Slips Modal ----

  function setMemberTab(tab) {
    ui.activeMemberTab = tab;
    document.querySelectorAll('.modal-tab').forEach(function (b) {
      b.classList.toggle('active', b.dataset.mtab === tab);
    });
    document.querySelectorAll('.mtab-panel').forEach(function (p) {
      p.classList.toggle('active', p.id === 'mtab-' + tab);
    });
  }

  function openMemberModal(memberId, initialTab) {
    var list = getActiveList();
    var m = findMember(list, memberId);
    if (!m) return;
    ui.activeMemberId = memberId;
    $('fMemId').value = memberId;
    setMemberTab(initialTab || 'pay');
    renderMemberModalContent();
    openModal('modalMember');
  }

  function renderMemberModalContent() {
    var list = getActiveList();
    var m = findMember(list, ui.activeMemberId);
    if (!m) return;
    var t = Store.computeMemberTotals(m);

    $('modalMemberTitle').textContent = m.name;
    $('modalMemberStatusBadge').innerHTML =
      '<span class="status-badge status-' + t.status + '">' + Store.statusLabel(t.status) + '</span>';

    var thirdLabel = t.overpaid > 0 ? 'จ่ายเกิน (รอทอน)' : 'ค้างชำระ';
    var thirdVal = t.overpaid > 0 ? Store.formatMoney(t.overpaid) : Store.formatMoney(t.remaining);
    var thirdCls = t.overpaid > 0 ? 'over' : (t.remaining > 0 ? 'rem' : 'paid');

    $('memberSummaryStrip').innerHTML =
      '<div class="ms-cell"><div class="ms-label">ยอดต้องจ่าย</div><div class="ms-val">' + Store.formatMoney(t.due) + '</div></div>' +
      '<div class="ms-cell"><div class="ms-label">จ่ายแล้ว (' + t.pct + '%)</div><div class="ms-val paid">' + Store.formatMoney(t.paid) + '</div></div>' +
      '<div class="ms-cell"><div class="ms-label">' + thirdLabel + '</div><div class="ms-val ' + thirdCls + '">' + thirdVal + '</div></div>';

    var chips = [];
    if (t.remaining > 0) {
      chips.push({ label: 'ครบที่เหลือ (' + Store.formatMoneyPlain(t.remaining) + ')', val: t.remaining });
      if (t.remaining >= 20) {
        var half = Store.round2(t.remaining / 2);
        chips.push({ label: '50% (' + Store.formatMoneyPlain(half) + ')', val: half });
      }
    }
    if (t.remaining > 500) chips.push({ label: '500', val: 500 });
    else if (t.remaining > 100) chips.push({ label: '100', val: 100 });

    $('quickAmtChips').innerHTML = chips.map(function (c) {
      return '<button type="button" class="mini-chip" data-pay-chip="' + c.val + '">' + Store.escapeHtml(c.label) + '</button>';
    }).join('');

    $('fPayAmount').value = t.remaining > 0 ? t.remaining : '';
    $('fPayDate').value = Store.nowLocalDateTime();
    $('fPayNote').value = '';

    var histEl = $('paymentHistoryList');
    if (!m.payments || m.payments.length === 0) {
      histEl.innerHTML = '<div class="pay-hist-empty">ยังไม่มีประวัติการชำระเงิน</div>';
    } else {
      var sorted = m.payments.slice().reverse();
      histEl.innerHTML = sorted.map(function (p, idx) {
        var num = m.payments.length - idx;
        return (
          '<div class="pay-hist-item">' +
            '<div>' +
              '<div class="pay-hist-amt">+' + Store.formatMoney(p.amount) + '</div>' +
              '<div class="pay-hist-meta">งวดที่ ' + num + ' • ' +
                Store.escapeHtml(Store.getMethodLabel(p.method)) +
                (p.date ? ' • ' + Store.formatThaiDateTime(p.date) : '') +
                (p.note ? ' • ' + Store.escapeHtml(p.note) : '') +
              '</div>' +
            '</div>' +
            '<button type="button" class="icon-btn" data-del-pay="' + p.id + '" title="ลบรายการจ่ายนี้" aria-label="ลบรายการจ่าย">' +
              '<svg class="ic"><use href="#i-trash"/></svg>' +
            '</button>' +
          '</div>'
        );
      }).join('');
    }

    $('fMemName').value = m.name;
    $('fMemContact').value = m.contact || '';
    $('fMemDue').value = m.amountDue;
    $('fMemNote').value = m.note || '';

    $('tabSlipCount').textContent = (m.slipIds || []).length;
    renderModalSlipGrid(m);
  }

  function renderModalSlipGrid(member) {
    var grid = $('modalSlipGrid');
    var ids = member.slipIds || [];
    if (ids.length === 0) {
      grid.innerHTML = '';
      return;
    }
    Store.slips.getMany(ids).then(function (records) {
      if (ui.activeMemberId !== member.id) return;
      if (records.length === 0) {
        grid.innerHTML = '<div class="pay-hist-empty">ไม่พบไฟล์รูปสลิปในเบราว์เซอร์ (อาจถูกนำเข้าโดยไม่รวมรูป)</div>';
        return;
      }
      grid.innerHTML = records.map(function (rec, idx) {
        ui.slipCache.set(rec.id, rec.dataUrl);
        return (
          '<div class="slip-card">' +
            '<div class="slip-card-img-wrap" data-open-lb="' + idx + '">' +
              '<img src="' + rec.dataUrl + '" alt="สลิป ' + (idx + 1) + '">' +
            '</div>' +
            '<div class="slip-card-foot">' +
              '<span class="slip-card-info" title="' + Store.escapeHtml(rec.name) + '">' +
                Store.formatBytes(rec.size) +
              '</span>' +
              '<button type="button" class="icon-btn" style="width:26px;height:26px" data-del-slip="' + rec.id + '" title="ลบรูปสลิป">' +
                '<svg class="ic" style="width:13px;height:13px"><use href="#i-trash"/></svg>' +
              '</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    });
  }

  function handleAddPayment(e) {
    e.preventDefault();
    var list = getActiveList();
    var m = findMember(list, ui.activeMemberId);
    if (!m) return;
    var amt = Store.round2($('fPayAmount').value);
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast('กรุณาระบุยอดเงินมากกว่า 0', { error: true });
      return;
    }

    m.payments.push({
      id: Store.uid('pay'),
      amount: amt,
      date: $('fPayDate').value || Store.nowLocalDateTime(),
      method: $('fPayMethod').value || 'promptpay',
      note: $('fPayNote').value.trim()
    });
    m.markedPaid = false;
    persist(true);
    renderAll();
    renderMemberModalContent();
    showToast('บันทึกยอดรับ ' + Store.formatMoney(amt) + ' แล้ว');
  }

  function handleSaveMemberInfo(e) {
    e.preventDefault();
    var list = getActiveList();
    var m = findMember(list, ui.activeMemberId);
    if (!m) return;
    var name = $('fMemName').value.trim();
    if (!name) return;
    m.name = name;
    m.contact = $('fMemContact').value.trim();
    m.amountDue = Math.max(0, Store.round2($('fMemDue').value || 0));
    m.note = $('fMemNote').value.trim();
    persist(true);
    renderAll();
    renderMemberModalContent();
    showToast('บันทึกข้อมูล "' + name + '" แล้ว');
  }

  function attachSlipFiles(memberId, fileList) {
    var list = getActiveList();
    var m = findMember(list, memberId);
    if (!m || !fileList || fileList.length === 0) return;

    var files = Array.from(fileList).filter(function (f) {
      return !f.type || f.type.startsWith('image/');
    });
    if (files.length === 0) {
      showToast('รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, WebP)', { error: true });
      return;
    }

    Promise.all(files.map(function (file) {
      return Store.slips.compress(file, 1100, 0.78).then(function (comp) {
        var record = {
          id: Store.uid('slp'),
          listId: list.id,
          memberId: m.id,
          name: comp.name,
          mime: comp.mime,
          size: comp.size,
          width: comp.width,
          height: comp.height,
          createdAt: new Date().toISOString(),
          dataUrl: comp.dataUrl
        };
        return Store.slips.put(record);
      });
    })).then(function (saved) {
      saved.forEach(function (rec) {
        m.slipIds.push(rec.id);
        ui.slipCache.set(rec.id, rec.dataUrl);
      });
      persist(true);
      renderAll();
      if (ui.activeMemberId === m.id) {
        renderMemberModalContent();
      }
      showToast('แนบสลิป ' + saved.length + ' รูปให้ "' + m.name + '" แล้ว');
    }).catch(function (err) {
      showToast(err && err.message ? err.message : 'ไม่สามารถบันทึกรูปสลิปได้', { error: true });
    });
  }

  function deleteSlip(memberId, slipId) {
    var list = getActiveList();
    var m = findMember(list, memberId);
    if (!m) return;
    m.slipIds = (m.slipIds || []).filter(function (id) { return id !== slipId; });
    ui.slipCache.delete(slipId);
    Store.slips.delete(slipId).then(function () {
      persist(true);
      renderAll();
      if (ui.activeMemberId === m.id) renderMemberModalContent();
      showToast('ลบรูปสลิปแล้ว');
    });
  }

  // ---- Lightbox ----

  function openLightbox(memberId, startIdx) {
    var list = getActiveList();
    var m = findMember(list, memberId);
    if (!m || !m.slipIds || m.slipIds.length === 0) return;

    Store.slips.getMany(m.slipIds).then(function (records) {
      if (records.length === 0) {
        showToast('ไม่พบข้อมูลรูปสลิปในเบราว์เซอร์นี้', { error: true });
        return;
      }
      ui.lightbox = {
        memberId: memberId,
        memberName: m.name,
        slips: records,
        index: Math.max(0, Math.min(startIdx || 0, records.length - 1))
      };
      renderLightbox();
      $('slipLightbox').hidden = false;
      document.body.style.overflow = 'hidden';
    });
  }

  function renderLightbox() {
    var lb = ui.lightbox;
    var rec = lb.slips[lb.index];
    if (!rec) return;
    $('lightboxImg').src = rec.dataUrl;
    $('lightboxMeta').textContent =
      lb.memberName + ' — สลิป ' + (lb.index + 1) + '/' + lb.slips.length +
      ' (' + Store.formatBytes(rec.size) + ' • ' + Store.formatThaiDateTime(rec.createdAt) + ')';
    $('btnLbPrev').hidden = lb.slips.length <= 1;
    $('btnLbNext').hidden = lb.slips.length <= 1;
  }

  function closeLightbox() {
    $('slipLightbox').hidden = true;
    $('lightboxImg').src = '';
    var anyOpen = document.querySelector('.modal-backdrop:not([hidden])');
    if (!anyOpen) document.body.style.overflow = '';
  }

  // ---- PromptPay QR Modal ----

  function openQrModal(memberId) {
    var list = getActiveList();
    if (!list) return;
    var pp = Store.resolvePromptPay(list, state.settings);
    var m = memberId ? findMember(list, memberId) : null;
    var t = m ? Store.computeMemberTotals(m) : null;

    ui.qrContext = {
      memberId: m ? m.id : null,
      personName: m ? m.name : '',
      listTitle: list.title
    };

    $('modalQrTitle').textContent = m ? 'QR พร้อมเพย์ — ' + m.name : 'QR พร้อมเพย์ — ' + list.title;
    $('fQrId').value = pp.id || '';
    $('fQrName').value = pp.name || '';

    var initialAmt = '';
    if (m && t) {
      initialAmt = t.remaining > 0 ? t.remaining : (t.due > 0 ? t.due : '');
    } else if (list.defaultAmount > 0) {
      initialAmt = list.defaultAmount;
    }
    $('fQrAmount').value = initialAmt;

    var tag = $('qrPersonTag');
    tag.textContent = m ? 'ผู้ชำระ: ' + m.name : list.title;
    tag.hidden = false;

    renderQrPreview();
    openModal('modalQr');
  }

  function renderQrPreview() {
    var rawId = $('fQrId').value.trim();
    var rawAmt = $('fQrAmount').value.trim();
    var name = $('fQrName').value.trim();
    var canvas = $('qrCanvas');
    var errBox = $('qrErrorBox');
    var dlBtn = $('btnQrDownloadPng');
    var copyIdBtn = $('btnQrCopyId');

    var info = PromptPay.detectType(rawId);
    if (!info.valid) {
      canvas.hidden = true;
      errBox.hidden = false;
      errBox.textContent = rawId ? info.reason : 'กรุณากรอกเลขพร้อมเพย์ด้านล่างเพื่อสร้าง QR Code';
      $('qrAmountDisplay').textContent = '';
      $('qrAccountDisplay').textContent = name;
      $('qrIdDisplay').textContent = '';
      dlBtn.disabled = true;
      copyIdBtn.disabled = true;
      return;
    }

    try {
      var numAmt = rawAmt !== '' ? Number(rawAmt) : 0;
      var payload = PromptPay.buildPayload(rawId, numAmt);
      QR.renderToCanvas(canvas, payload, { size: 240, quietZone: 3 });
      canvas.hidden = false;
      errBox.hidden = true;
      dlBtn.disabled = false;
      copyIdBtn.disabled = false;

      var amtEl = $('qrAmountDisplay');
      if (Number.isFinite(numAmt) && numAmt > 0) {
        amtEl.textContent = Store.formatMoney(numAmt, { alwaysDecimals: true });
        amtEl.className = 'qr-amount-display tabular';
      } else {
        amtEl.textContent = 'ไม่ระบุยอด (สแกนแล้วกรอกเอง)';
        amtEl.className = 'qr-amount-display open';
      }
      $('qrAccountDisplay').textContent = name;
      $('qrIdDisplay').textContent = info.label + ': ' + PromptPay.formatId(rawId);
    } catch (err) {
      canvas.hidden = true;
      errBox.hidden = false;
      errBox.textContent = err.message || 'ไม่สามารถสร้าง QR Code ได้';
      dlBtn.disabled = true;
    }
  }

  function handleDownloadQrPng() {
    var rawId = $('fQrId').value.trim();
    var rawAmt = $('fQrAmount').value.trim();
    var numAmt = rawAmt !== '' ? Number(rawAmt) : 0;
    try {
      var shareCanvas = PromptPay.renderShareCard({
        promptPayId: rawId,
        amount: numAmt > 0 ? numAmt : 0,
        accountName: $('fQrName').value.trim(),
        listTitle: ui.qrContext.listTitle,
        personName: ui.qrContext.personName
      });
      var parts = ['promptpay', safeFilename(ui.qrContext.listTitle)];
      if (ui.qrContext.personName) parts.push(safeFilename(ui.qrContext.personName));
      if (numAmt > 0) parts.push(String(Store.round2(numAmt)));
      var filename = parts.join('_') + '.png';

      if (shareCanvas.toBlob) {
        shareCanvas.toBlob(function (blob) {
          if (blob) {
            downloadBlob(blob, filename, 'image/png');
            showToast('บันทึกรูป QR พร้อมเพย์แล้ว');
          }
        }, 'image/png');
      } else {
        var a = document.createElement('a');
        a.href = shareCanvas.toDataURL('image/png');
        a.download = filename;
        a.click();
        showToast('บันทึกรูป QR พร้อมเพย์แล้ว');
      }
    } catch (err) {
      showToast(err.message || 'ไม่สามารถสร้างรูป QR ได้', { error: true });
    }
  }

  // ---- LINE Summary Modal ----

  function openSummaryModal() {
    var list = getActiveList();
    if (!list) return;
    var p = state.settings.summaryPrefs;
    $('sumShowAmount').checked = p.showAmount !== false;
    $('sumShowTotals').checked = p.showTotals !== false;
    $('sumShowDueDate').checked = p.showDueDate !== false;
    $('sumShowPromptPay').checked = p.showPromptPay !== false;
    $('sumShowDate').checked = Boolean(p.showDate);
    $('sumShowNote').checked = Boolean(p.showNote);

    document.querySelectorAll('#summaryPresetBar .chip').forEach(function (b) {
      b.classList.toggle('active', b.dataset.preset === (p.preset || 'standard'));
    });

    regenerateSummaryText();
    openModal('modalSummary');
  }

  function regenerateSummaryText() {
    var list = getActiveList();
    if (!list) return;
    var p = state.settings.summaryPrefs;
    p.showAmount = $('sumShowAmount').checked;
    p.showTotals = $('sumShowTotals').checked;
    p.showDueDate = $('sumShowDueDate').checked;
    p.showPromptPay = $('sumShowPromptPay').checked;
    p.showDate = $('sumShowDate').checked;
    p.showNote = $('sumShowNote').checked;
    persist();

    var text = Store.buildLineSummary(list, p, state.settings);
    $('summaryPreviewArea').value = text;
    $('summaryCharCount').textContent = text.length.toLocaleString('th-TH') + ' ตัวอักษร';
  }

  // ---- Backup / Export / Restore ----

  function exportCurrentListCsv() {
    var list = getActiveList();
    if (!list) return;
    var csv = Store.buildListCsv(list);
    downloadBlob(csv, 'เช็คลิสต์_' + safeFilename(list.title) + '_' + Store.todayIso() + '.csv', 'text/csv;charset=utf-8;');
    showToast('ส่งออกไฟล์ CSV เรียบร้อยแล้ว');
  }

  function exportAllListsCsv() {
    if (state.lists.length === 0) {
      showToast('ยังไม่มีรายการให้ส่งออก', { error: true });
      return;
    }
    var csv = Store.buildAllListsCsv(state.lists);
    downloadBlob(csv, 'สรุปทุกรายการ_เก็บครบ_' + Store.todayIso() + '.csv', 'text/csv;charset=utf-8;');
    showToast('ส่งออกสรุปทุกรายการ (.csv) แล้ว');
  }

  function openBackupModal() {
    var totalPeople = state.lists.reduce(function (acc, l) { return acc + l.members.length; }, 0);
    $('btnBackupCsvCurrent').disabled = !getActiveList();
    $('btnBackupCsvAll').disabled = state.lists.length === 0;

    $('storageStatsBox').innerHTML =
      '<div class="stat-mini"><span>จำนวนรายการ</span><strong>' + state.lists.length + ' รายการ</strong></div>' +
      '<div class="stat-mini"><span>รายชื่อทั้งหมด</span><strong>' + totalPeople + ' คน</strong></div>' +
      '<div class="stat-mini"><span>รูปสลิปในเครื่อง</span><strong id="statSlipsVal">กำลังคำนวณ...</strong></div>';

    Store.slips.stats().then(function (st) {
      var el = $('statSlipsVal');
      if (el) el.textContent = st.count + ' รูป (' + Store.formatBytes(st.totalBytes) + ')';
    });

    openModal('modalBackup');
  }

  function handleBackupJson() {
    var includeSlips = $('chkIncludeSlips').checked;
    var slipPromise = includeSlips ? Store.slips.getAll() : Promise.resolve([]);
    slipPromise.then(function (slips) {
      var payload = {
        app: 'kepkrob',
        schemaVersion: Store.SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        includeSlips: includeSlips,
        state: state,
        slips: slips
      };
      var json = JSON.stringify(payload, null, 2);
      var suffix = includeSlips && slips.length > 0 ? '_with_slips' : '';
      downloadBlob(json, 'kepkrob_backup_' + Store.todayIso() + suffix + '.json', 'application/json;charset=utf-8;');
      showToast('ดาวน์โหลดไฟล์สำรองเรียบร้อยแล้ว' + (includeSlips ? ' (รวม ' + slips.length + ' สลิป)' : ''));
    });
  }

  function handleRestoreFile(file) {
    if (!file) return;
    var mode = $('fRestoreMode').value;
    var reader = new FileReader();
    reader.onerror = function () { showToast('ไม่สามารถอ่านไฟล์สำรองได้', { error: true }); };
    reader.onload = function () {
      var parsed;
      try {
        parsed = JSON.parse(reader.result);
      } catch (err) {
        showToast('ไฟล์ JSON ไม่ถูกต้อง', { error: true });
        return;
      }

      var incomingState = parsed && parsed.state ? parsed.state : parsed;
      if (!incomingState || !Array.isArray(incomingState.lists)) {
        showToast('ไม่พบข้อมูลรายการที่รองรับในไฟล์นี้', { error: true });
        return;
      }
      var incomingSlips = Array.isArray(parsed.slips) ? parsed.slips : [];
      var includedSlipSet = new Set(incomingSlips.map(function (s) { return s.id; }));

      var cleanIncoming = Store.sanitizeState(incomingState);
      if (parsed.includeSlips === false) {
        cleanIncoming.lists.forEach(function (l) {
          l.members.forEach(function (m) {
            m.slipIds = m.slipIds.filter(function (id) { return includedSlipSet.has(id); });
          });
        });
      }

      var confirmMsg = mode === 'replace'
        ? 'แทนที่ข้อมูลทั้งหมดในเครื่องด้วยไฟล์นี้ (' + cleanIncoming.lists.length + ' รายการ, ' + incomingSlips.length + ' รูปสลิป)?\nข้อมูลเดิมจะถูกลบทิ้งทั้งหมด'
        : 'รวมเพิ่ม ' + cleanIncoming.lists.length + ' รายการ (' + incomingSlips.length + ' รูปสลิป) เข้ากับข้อมูลเดิม?';

      showConfirm({
        title: mode === 'replace' ? 'ยืนยันการแทนที่ข้อมูลทั้งหมด' : 'ยืนยันการนำเข้าข้อมูล',
        message: confirmMsg,
        okText: mode === 'replace' ? 'แทนที่ทั้งหมด' : 'นำเข้าข้อมูล',
        okClass: mode === 'replace' ? 'btn-danger' : 'btn-primary'
      }).then(function (ok) {
        if (!ok) return;
        if (mode === 'replace') {
          Store.slips.clearAll().then(function () {
            ui.slipCache.clear();
            return Promise.all(incomingSlips.map(function (s) {
              if (!s || !s.id || !s.dataUrl) return Promise.resolve();
              ui.slipCache.set(s.id, s.dataUrl);
              return Store.slips.put(s);
            }));
          }).then(function () {
            state = cleanIncoming;
            ui.selectedIds.clear();
            applyTheme(state.settings.theme);
            persist();
            closeModal('modalBackup');
            renderAll();
            showToast('กู้คืนข้อมูลเรียบร้อยแล้ว (' + state.lists.length + ' รายการ)');
          });
        } else {
          var merged = Store.mergeImportedState(state, cleanIncoming, incomingSlips);
          Promise.all(merged.slips.map(function (s) {
            ui.slipCache.set(s.id, s.dataUrl);
            return Store.slips.put(s);
          })).then(function () {
            state = merged.state;
            ui.selectedIds.clear();
            persist();
            closeModal('modalBackup');
            renderAll();
            showToast('นำเข้าเพิ่ม ' + merged.addedCount + ' รายการเรียบร้อยแล้ว');
          });
        }
      });
    };
    reader.readAsText(file);
  }

  function handleFactoryReset() {
    showConfirm({
      title: 'ล้างข้อมูลทั้งหมด?',
      message: 'ทุกรายการ รายชื่อ ประวัติการจ่าย และรูปสลิปทั้งหมดของบัญชีนี้จะถูกลบทันที (บัญชีอื่นในเครื่องไม่ได้รับผลกระทบ) แนะนำให้สำรองเป็นไฟล์ JSON ก่อน',
      okText: 'ล้างทั้งหมด'
    }).then(function (ok) {
      if (!ok) return;
      Store.slips.clearAll().then(function () {
        ui.slipCache.clear();
        ui.selectedIds.clear();
        state = {
          schemaVersion: Store.SCHEMA_VERSION,
          activeListId: null,
          settings: Object.assign(Store.createDefaultSettings(), {
            theme: state.settings.theme,
            demoBannerDismissed: true
          }),
          lists: []
        };
        persist();
        closeModal('modalBackup');
        renderAll();
        showToast('ล้างข้อมูลทั้งหมดเรียบร้อยแล้ว');
      });
    });
  }

  // ---- Global Settings Modal ----

  function openSettingsModal() {
    $('fSetPpId').value = state.settings.defaultPromptPayId || '';
    $('fSetPpName').value = state.settings.defaultPromptPayName || '';
    updatePromptPayHint('fSetPpId', 'fSetPpHint');
    openModal('modalSettings');
  }

  function handleSaveSettings(e) {
    e.preventDefault();
    var raw = $('fSetPpId').value.trim();
    if (raw && !PromptPay.detectType(raw).valid) {
      showToast('รูปแบบเลขพร้อมเพย์ไม่ถูกต้อง', { error: true });
      $('fSetPpId').focus();
      return;
    }
    state.settings.defaultPromptPayId = raw ? PromptPay.detectType(raw).digits : '';
    state.settings.defaultPromptPayName = $('fSetPpName').value.trim();
    persist();
    closeModal('modalSettings');
    renderWorkspace();
    showToast('บันทึกบัญชีพร้อมเพย์หลักแล้ว');
  }

  // ---- Event Wiring ----

  function bindEvents() {
    $('btnThemeToggle').addEventListener('click', function () {
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      applyTheme(state.settings.theme);
      persist();
    });

    $('btnOpenSidebar').addEventListener('click', openMobileSidebar);
    $('btnCloseSidebar').addEventListener('click', closeMobileSidebar);
    $('sidebarBackdrop').addEventListener('click', closeMobileSidebar);
    $('btnMobileQr').addEventListener('click', function () { openQrModal(null); });
    $('btnMobileSummary').addEventListener('click', openSummaryModal);

    $('btnNewList').addEventListener('click', openNewListModal);
    $('btnEmptyCreate').addEventListener('click', openNewListModal);
    $('btnEmptyRestore').addEventListener('click', openBackupModal);
    $('listSearchInput').addEventListener('input', function (e) {
      ui.listSearch = e.target.value;
      renderSidebar();
    });
    $('chkShowArchived').addEventListener('change', function (e) {
      state.settings.showArchived = e.target.checked;
      persist();
      renderSidebar();
    });
    $('listsNav').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-list-id]');
      if (!btn) return;
      state.activeListId = btn.dataset.listId;
      ui.selectedIds.clear();
      ui.memberFilter = 'all';
      ui.memberSearch = '';
      $('memberSearchInput').value = '';
      persist();
      closeMobileSidebar();
      renderAll();
    });
    $('btnOpenBackup').addEventListener('click', openBackupModal);
    $('btnOpenSettings').addEventListener('click', openSettingsModal);

    $('btnDismissDemo').addEventListener('click', function () {
      state.settings.demoBannerDismissed = true;
      persist();
      renderDemoBanner();
    });
    $('btnClearDemo').addEventListener('click', function () {
      var snap = snapshotState();
      state.lists = state.lists.filter(function (l) { return !l.isDemo; });
      state.settings.demoBannerDismissed = true;
      if (!state.lists.some(function (l) { return l.id === state.activeListId; })) {
        state.activeListId = state.lists[0] ? state.lists[0].id : null;
      }
      ui.selectedIds.clear();
      persist();
      renderAll();
      showToast('ล้างข้อมูลตัวอย่างแล้ว', {
        onUndo: function () { restoreSnapshot(snap); }
      });
    });

    $('btnListQr').addEventListener('click', function () { openQrModal(null); });
    $('btnLineSummary').addEventListener('click', openSummaryModal);
    $('btnExportCsv').addEventListener('click', exportCurrentListCsv);
    $('btnCloneList').addEventListener('click', openCloneModal);
    $('btnPrintList').addEventListener('click', function () { window.print(); });
    $('btnEditList').addEventListener('click', function () {
      var list = getActiveList();
      if (list) openEditListModal(list);
    });
    $('btnArchiveList').addEventListener('click', handleArchiveList);
    $('btnDeleteList').addEventListener('click', handleDeleteList);

    $('quickAddForm').addEventListener('submit', handleQuickAdd);
    $('btnBulkAdd').addEventListener('click', openBulkAddModal);
    $('btnSplitBill').addEventListener('click', openSplitModal);

    $('filterChips').addEventListener('click', function (e) {
      var chip = e.target.closest('.chip[data-filter]');
      if (!chip) return;
      ui.memberFilter = chip.dataset.filter;
      renderWorkspace();
    });
    $('memberSearchInput').addEventListener('input', function (e) {
      ui.memberSearch = e.target.value;
      var list = getActiveList();
      if (list) renderLedgerRows(list);
    });
    $('memberSortSelect').addEventListener('change', function (e) {
      ui.memberSort = e.target.value;
      var list = getActiveList();
      if (list) renderLedgerRows(list);
    });

    $('chkSelectAll').addEventListener('change', function (e) {
      var list = getActiveList();
      if (!list) return;
      var rows = getFilteredSortedMembers(list);
      rows.forEach(function (r) {
        if (e.target.checked) ui.selectedIds.add(r.member.id);
        else ui.selectedIds.delete(r.member.id);
      });
      renderLedgerRows(list);
    });
    $('btnBulkClear').addEventListener('click', function () {
      ui.selectedIds.clear();
      var list = getActiveList();
      if (list) renderLedgerRows(list);
    });
    $('btnBulkMarkPaid').addEventListener('click', bulkMarkPaid);
    $('btnBulkMarkUnpaid').addEventListener('click', bulkMarkUnpaid);
    $('btnBulkSetAmount').addEventListener('click', bulkSetAmount);
    $('btnBulkDelete').addEventListener('click', bulkDeleteMembers);

    $('ledgerBody').addEventListener('change', function (e) {
      if (e.target.classList.contains('row-sel')) {
        var id = e.target.dataset.id;
        if (e.target.checked) ui.selectedIds.add(id);
        else ui.selectedIds.delete(id);
        var list = getActiveList();
        if (list) renderLedgerRows(list);
      }
    });
    $('ledgerBody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var act = btn.dataset.act;
      var id = btn.dataset.id;
      var list = getActiveList();
      if (!list) return;

      if (act === 'toggle') toggleMemberPaid(id);
      else if (act === 'detail') openMemberModal(id, 'pay');
      else if (act === 'inline-due') startInlineDueEdit(btn, id);
      else if (act === 'qr') openQrModal(id);
      else if (act === 'delete') deleteMember(id);
      else if (act === 'view-slip') openLightbox(id, 0);
      else if (act === 'add-slip') {
        ui.quickSlipMemberId = id;
        var inp = $('quickSlipInput');
        inp.value = '';
        inp.click();
      } else if (act === 'remind') {
        var m = findMember(list, id);
        if (!m) return;
        var msg = Store.buildSingleReminder(list, m, state.settings);
        copyText(msg).then(function () {
          showToast('คัดลอกข้อความแจ้งยอดคุณ "' + m.name + '" แล้ว');
        });
      }
    });

    $('quickSlipInput').addEventListener('change', function (e) {
      if (ui.quickSlipMemberId && e.target.files && e.target.files.length > 0) {
        attachSlipFiles(ui.quickSlipMemberId, e.target.files);
      }
      ui.quickSlipMemberId = null;
      e.target.value = '';
    });

    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.dataset.close;
        if (id === 'modalConfirm' && ui.confirmResolver) ui.confirmResolver(false);
        else closeModal(id);
      });
    });
    document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target !== backdrop) return;
        if (backdrop.id === 'modalConfirm' && ui.confirmResolver) ui.confirmResolver(false);
        else closeModal(backdrop.id);
      });
    });

    $('btnConfirmCancel').addEventListener('click', function () {
      if (ui.confirmResolver) ui.confirmResolver(false);
    });
    $('btnConfirmOk').addEventListener('click', function () {
      if (ui.confirmResolver) ui.confirmResolver(true);
    });

    $('formList').addEventListener('submit', handleSaveList);
    $('fListPpId').addEventListener('input', function () { updatePromptPayHint('fListPpId', 'fListPpHint'); });

    $('formClone').addEventListener('submit', handleCloneSubmit);
    ['fCloneTitle', 'fCloneDefaultAmt', 'fCloneFilter', 'fCloneAmtMode', 'fCloneCarry', 'fCloneResetPay', 'fCloneKeepNotes']
      .forEach(function (id) {
        $(id).addEventListener('input', updateClonePreview);
        $(id).addEventListener('change', updateClonePreview);
      });

    $('formBulkAdd').addEventListener('submit', handleBulkAddSubmit);
    $('fBulkText').addEventListener('input', updateBulkPreview);
    $('fBulkDefaultAmt').addEventListener('input', updateBulkPreview);

    $('formSplit').addEventListener('submit', handleSplitSubmit);
    ['fSplitTotal', 'fSplitSc', 'fSplitVat', 'fSplitVatOnSc', 'fSplitScope', 'fSplitRound']
      .forEach(function (id) {
        $(id).addEventListener('input', updateSplitPreview);
        $(id).addEventListener('change', updateSplitPreview);
      });
    document.querySelectorAll('[data-set-sc]').forEach(function (b) {
      b.addEventListener('click', function () { $('fSplitSc').value = b.dataset.setSc; updateSplitPreview(); });
    });
    document.querySelectorAll('[data-set-vat]').forEach(function (b) {
      b.addEventListener('click', function () { $('fSplitVat').value = b.dataset.setVat; updateSplitPreview(); });
    });

    document.querySelectorAll('.modal-tab').forEach(function (tabBtn) {
      tabBtn.addEventListener('click', function () { setMemberTab(tabBtn.dataset.mtab); });
    });
    $('quickAmtChips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-pay-chip]');
      if (!chip) return;
      $('fPayAmount').value = chip.dataset.payChip;
      $('fPayAmount').focus();
    });
    $('formAddPayment').addEventListener('submit', handleAddPayment);
    $('paymentHistoryList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-del-pay]');
      if (!btn) return;
      var list = getActiveList();
      var m = findMember(list, ui.activeMemberId);
      if (!m) return;
      var snap = snapshotState();
      var payId = btn.dataset.delPay;
      m.payments = m.payments.filter(function (p) { return p.id !== payId; });
      persist(true);
      renderAll();
      renderMemberModalContent();
      showToast('ลบงวดการชำระเงินแล้ว', {
        onUndo: function () {
          restoreSnapshot(snap);
          if (ui.activeMemberId) renderMemberModalContent();
        }
      });
    });
    $('formMemberInfo').addEventListener('submit', handleSaveMemberInfo);
    $('btnMemOpenQr').addEventListener('click', function () {
      var mid = ui.activeMemberId;
      closeModal('modalMember');
      openQrModal(mid);
    });
    $('btnMemCopyRemind').addEventListener('click', function () {
      var list = getActiveList();
      var m = findMember(list, ui.activeMemberId);
      if (!list || !m) return;
      copyText(Store.buildSingleReminder(list, m, state.settings)).then(function () {
        showToast('คัดลอกข้อความแจ้งยอดแล้ว');
      });
    });

    var dz = $('slipDropZone');
    var mSlipInp = $('modalSlipInput');
    dz.addEventListener('click', function () { mSlipInp.value = ''; mSlipInp.click(); });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); mSlipInp.value = ''; mSlipInp.click(); }
    });
    dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('dragover'); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (ui.activeMemberId && e.dataTransfer && e.dataTransfer.files) {
        attachSlipFiles(ui.activeMemberId, e.dataTransfer.files);
      }
    });
    mSlipInp.addEventListener('change', function (e) {
      if (ui.activeMemberId && e.target.files && e.target.files.length > 0) {
        attachSlipFiles(ui.activeMemberId, e.target.files);
      }
      e.target.value = '';
    });
    $('modalSlipGrid').addEventListener('click', function (e) {
      var delBtn = e.target.closest('[data-del-slip]');
      if (delBtn) {
        var slipId = delBtn.dataset.delSlip;
        showConfirm({
          title: 'ลบรูปสลิปนี้?',
          message: 'ต้องการลบรูปสลิปนี้ออกจากเครื่องใช่หรือไม่?',
          okText: 'ลบรูป'
        }).then(function (ok) {
          if (ok && ui.activeMemberId) deleteSlip(ui.activeMemberId, slipId);
        });
        return;
      }
      var imgWrap = e.target.closest('[data-open-lb]');
      if (imgWrap && ui.activeMemberId) {
        openLightbox(ui.activeMemberId, Number(imgWrap.dataset.openLb));
      }
    });

    document.addEventListener('paste', function (e) {
      if ($('modalMember').hidden || !ui.activeMemberId) return;
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      var imgFiles = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          var f = items[i].getAsFile();
          if (f) imgFiles.push(f);
        }
      }
      if (imgFiles.length > 0) {
        e.preventDefault();
        attachSlipFiles(ui.activeMemberId, imgFiles);
        setMemberTab('slips');
      }
    });

    $('btnLbClose').addEventListener('click', closeLightbox);
    $('slipLightbox').addEventListener('click', function (e) {
      if (e.target.id === 'slipLightbox' || e.target.classList.contains('lightbox-stage')) {
        closeLightbox();
      }
    });
    $('btnLbPrev').addEventListener('click', function () {
      var lb = ui.lightbox;
      lb.index = (lb.index - 1 + lb.slips.length) % lb.slips.length;
      renderLightbox();
    });
    $('btnLbNext').addEventListener('click', function () {
      var lb = ui.lightbox;
      lb.index = (lb.index + 1) % lb.slips.length;
      renderLightbox();
    });
    $('btnLbDownload').addEventListener('click', function () {
      var rec = ui.lightbox.slips[ui.lightbox.index];
      if (!rec) return;
      var a = document.createElement('a');
      a.href = rec.dataUrl;
      a.download = rec.name || ('slip_' + Store.todayIso() + '.jpg');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    });
    $('btnLbDelete').addEventListener('click', function () {
      var lb = ui.lightbox;
      var rec = lb.slips[lb.index];
      if (!rec) return;
      showConfirm({
        title: 'ลบรูปสลิปนี้?',
        message: 'ต้องการลบรูปสลิปนี้ออกจากเครื่องใช่หรือไม่?',
        okText: 'ลบรูป'
      }).then(function (ok) {
        if (!ok) return;
        deleteSlip(lb.memberId, rec.id);
        lb.slips.splice(lb.index, 1);
        if (lb.slips.length === 0) {
          closeLightbox();
        } else {
          lb.index = Math.min(lb.index, lb.slips.length - 1);
          renderLightbox();
        }
      });
    });

    ['fQrId', 'fQrAmount', 'fQrName'].forEach(function (id) {
      $(id).addEventListener('input', renderQrPreview);
    });
    $('btnQrClearAmt').addEventListener('click', function () {
      $('fQrAmount').value = '';
      renderQrPreview();
    });
    $('btnQrSaveToList').addEventListener('click', function () {
      var list = getActiveList();
      if (!list) return;
      var raw = $('fQrId').value.trim();
      var info = PromptPay.detectType(raw);
      if (raw && !info.valid) {
        showToast('รูปแบบเลขพร้อมเพย์ไม่ถูกต้อง', { error: true });
        return;
      }
      list.promptPayId = raw ? info.digits : '';
      list.promptPayName = $('fQrName').value.trim();
      persist(true);
      renderWorkspace();
      showToast('บันทึกเลขพร้อมเพย์ลงรายการปัจจุบันแล้ว');
    });
    $('btnQrCopyId').addEventListener('click', function () {
      var info = PromptPay.detectType($('fQrId').value.trim());
      if (!info.valid) return;
      copyText(info.digits).then(function () {
        showToast('คัดลอกเลขพร้อมเพย์ ' + PromptPay.formatId(info.digits) + ' แล้ว');
      });
    });
    $('btnQrCopyMsg').addEventListener('click', function () {
      var raw = $('fQrId').value.trim();
      var amt = Number($('fQrAmount').value);
      var name = $('fQrName').value.trim();
      var lines = [];
      if (ui.qrContext.personName) {
        lines.push('แจ้งโอนเงินคุณ ' + ui.qrContext.personName + ' — รายการ "' + ui.qrContext.listTitle + '"');
      } else {
        lines.push('ช่องทางโอนเงินรายการ "' + ui.qrContext.listTitle + '"');
      }
      if (Number.isFinite(amt) && amt > 0) {
        lines.push('ยอดโอน: ' + Store.formatMoneyPlain(amt) + ' บาท');
      }
      if (raw) {
        lines.push('พร้อมเพย์: ' + PromptPay.formatId(raw) + (name ? ' (' + name + ')' : ''));
      }
      lines.push('โอนแล้วส่งสลิปยืนยันด้วยนะครับ 🙏');
      copyText(lines.join('\n')).then(function () {
        showToast('คัดลอกข้อความแจ้งโอนแล้ว');
      });
    });
    $('btnQrDownloadPng').addEventListener('click', handleDownloadQrPng);

    $('summaryPresetBar').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-preset]');
      if (!btn) return;
      state.settings.summaryPrefs.preset = btn.dataset.preset;
      document.querySelectorAll('#summaryPresetBar .chip').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      regenerateSummaryText();
    });
    ['sumShowAmount', 'sumShowTotals', 'sumShowDueDate', 'sumShowPromptPay', 'sumShowDate', 'sumShowNote']
      .forEach(function (id) { $(id).addEventListener('change', regenerateSummaryText); });
    $('summaryPreviewArea').addEventListener('input', function (e) {
      $('summaryCharCount').textContent = e.target.value.length.toLocaleString('th-TH') + ' ตัวอักษร';
    });
    $('btnCopySummary').addEventListener('click', function () {
      copyText($('summaryPreviewArea').value).then(function () {
        showToast('คัดลอกสรุปส่ง LINE เรียบร้อยแล้ว');
      });
    });

    $('btnBackupCsvCurrent').addEventListener('click', exportCurrentListCsv);
    $('btnBackupCsvAll').addEventListener('click', exportAllListsCsv);
    $('btnBackupJson').addEventListener('click', handleBackupJson);
    $('btnPickRestoreFile').addEventListener('click', function () {
      var inp = $('restoreFileInput');
      inp.value = '';
      inp.click();
    });
    $('restoreFileInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) {
        handleRestoreFile(e.target.files[0]);
      }
      e.target.value = '';
    });
    $('btnFactoryReset').addEventListener('click', handleFactoryReset);

    $('formSettings').addEventListener('submit', handleSaveSettings);
    $('fSetPpId').addEventListener('input', function () { updatePromptPayHint('fSetPpId', 'fSetPpHint'); });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('modalConfirm').hidden && ui.confirmResolver) {
          ui.confirmResolver(false);
          return;
        }
        if (!$('slipLightbox').hidden) {
          closeLightbox();
          return;
        }
        var openModals = document.querySelectorAll('.modal-backdrop:not([hidden])');
        if (openModals.length > 0) {
          closeModal(openModals[openModals.length - 1].id);
          return;
        }
        if ($('sidebar').classList.contains('open')) {
          closeMobileSidebar();
        }
      } else if (!$('slipLightbox').hidden) {
        if (e.key === 'ArrowLeft' && ui.lightbox.slips.length > 1) {
          ui.lightbox.index = (ui.lightbox.index - 1 + ui.lightbox.slips.length) % ui.lightbox.slips.length;
          renderLightbox();
        } else if (e.key === 'ArrowRight' && ui.lightbox.slips.length > 1) {
          ui.lightbox.index = (ui.lightbox.index + 1) % ui.lightbox.slips.length;
          renderLightbox();
        }
      } else if (!$('modalConfirm').hidden && e.key === 'Enter') {
        if (ui.confirmResolver) {
          e.preventDefault();
          ui.confirmResolver(true);
        }
      }
    });
  }

  // ---- Init ----
  initSelectOptions();
  applyTheme(state.settings.theme);
  bindEvents();
  renderAll();
  } // end startApp

  if (window.KepKrobAuth) window.KepKrobAuth.onUnlock(startApp);
  else startApp();
})();
