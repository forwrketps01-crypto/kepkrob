/* PWA + เมนู "อัปเดตโปรแกรม"
 * - ลงทะเบียน Service Worker (ทำงานบน https:// หรือ localhost เท่านั้น)
 * - เช็คเวอร์ชันล่าสุดจาก version.json บนเว็บ แล้วเทียบกับเวอร์ชันที่กำลังใช้ (js/version.js)
 * - เปิดไฟล์ตรง ๆ (file://) แอปยังใช้ได้ตามปกติ แต่เช็คอัปเดตออนไลน์ไม่ได้
 */
(function () {
  'use strict';

  var CURRENT = window.KEPKROB_VERSION || { version: '0.0.0', date: '', notes: [] };
  var isWeb = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  var swSupported = 'serviceWorker' in navigator && isWeb;
  var swReg = null;
  var latestInfo = null;
  var refreshing = false;

  function $(id) { return document.getElementById(id); }

  // ---------- เทียบเวอร์ชัน X.Y.Z ----------
  function cmpVersion(a, b) {
    var pa = String(a || '0').split('.'), pb = String(b || '0').split('.');
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var x = parseInt(pa[i], 10) || 0, y = parseInt(pb[i], 10) || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  function fillNotes(ul, notes) {
    ul.textContent = '';
    (notes || []).forEach(function (n) {
      var li = document.createElement('li');
      li.textContent = String(n);
      ul.appendChild(li);
    });
    ul.hidden = !(notes && notes.length);
  }

  function setStatus(text, tone) {
    var el = $('updStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'upd-status' + (tone ? ' is-' + tone : '');
  }

  function setBadge(on) {
    var b = $('updBadge');
    if (b) b.hidden = !on;
  }

  // ---------- ดึงข้อมูลเวอร์ชันล่าสุดจากเว็บ ----------
  function fetchLatest() {
    return fetch('./version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (info) {
      if (!info || typeof info.version !== 'string') throw new Error('รูปแบบ version.json ไม่ถูกต้อง');
      latestInfo = info;
      return info;
    });
  }

  function renderLatest(info) {
    var box = $('updLatestBox');
    var btn = $('btnUpdApply');
    if (!info) { box.hidden = true; btn.hidden = true; return; }
    var newer = cmpVersion(info.version, CURRENT.version) > 0;
    $('updLatestVer').textContent = 'v' + info.version + (info.date ? ' (' + info.date + ')' : '');
    fillNotes($('updLatestNotes'), info.notes);
    box.hidden = !newer;
    btn.hidden = !newer;
    setBadge(newer);
    if (newer) setStatus('มีเวอร์ชันใหม่ v' + info.version + ' พร้อมอัปเดต', 'new');
    else setStatus('คุณใช้เวอร์ชันล่าสุดแล้ว', 'ok');
  }

  function checkNow() {
    if (!isWeb) {
      setStatus('กำลังเปิดจากไฟล์ในเครื่อง — เช็คอัปเดตออนไลน์ไม่ได้ ให้ใช้ UPDATE.bat เมนู 2 เพื่อดึงเวอร์ชันล่าสุด หรือเปิดผ่านเว็บไซต์', 'warn');
      return Promise.resolve();
    }
    if (!navigator.onLine) {
      setStatus('ไม่ได้เชื่อมต่ออินเทอร์เน็ต — ลองใหม่เมื่อออนไลน์', 'warn');
      return Promise.resolve();
    }
    var btn = $('btnUpdCheck');
    btn.disabled = true;
    setStatus('กำลังตรวจสอบ…');
    return fetchLatest().then(renderLatest).catch(function (err) {
      setStatus('ตรวจสอบไม่สำเร็จ (' + err.message + ')', 'warn');
    }).then(function () { btn.disabled = false; });
  }

  // ---------- ติดตั้งเวอร์ชันใหม่ ----------
  function waitForWaiting(reg, timeoutMs) {
    return new Promise(function (resolve) {
      if (reg.waiting) return resolve(reg.waiting);
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(reg.waiting || null); } }, timeoutMs);
      function watch(w) {
        if (!w) return;
        w.addEventListener('statechange', function () {
          if (w.state === 'installed' && !done) { done = true; clearTimeout(timer); resolve(w); }
          if (w.state === 'redundant' && !done) { done = true; clearTimeout(timer); resolve(null); }
        });
      }
      watch(reg.installing);
      reg.addEventListener('updatefound', function () { watch(reg.installing); });
    });
  }

  function applyUpdate() {
    var btn = $('btnUpdApply');
    btn.disabled = true;
    setStatus('กำลังดาวน์โหลดเวอร์ชันใหม่…');
    if (!swReg || !navigator.serviceWorker.controller) {
      location.reload();
      return;
    }
    swReg.update().catch(function () {}).then(function () {
      return waitForWaiting(swReg, 20000);
    }).then(function (worker) {
      if (worker) {
        setStatus('กำลังเริ่มเวอร์ชันใหม่…');
        worker.postMessage({ type: 'SKIP_WAITING' }); // controllerchange → reload
      } else {
        // ไม่มี SW ตัวใหม่ (เช่น แก้เฉพาะไฟล์ที่ไม่ได้แคช) → โหลดหน้าใหม่ตรง ๆ
        location.reload();
      }
    });
  }

  // ---------- หน้าต่างเมนู ----------
  function openUpdateModal() {
    var m = $('modalUpdate');
    if (!m) return;
    $('updCurVer').textContent = 'v' + CURRENT.version + (CURRENT.date ? ' (' + CURRENT.date + ')' : '');
    fillNotes($('updCurNotes'), CURRENT.notes);
    $('updMode').textContent = isWeb
      ? (navigator.serviceWorker && navigator.serviceWorker.controller ? 'ออนไลน์ · ติดตั้งแบบออฟไลน์ได้แล้ว' : 'ออนไลน์')
      : 'เปิดจากไฟล์ในเครื่อง (file://)';
    renderLatest(latestInfo);
    m.hidden = false;
    document.body.style.overflow = 'hidden';
    checkNow();
  }

  function initMenu() {
    var open = $('btnOpenUpdate');
    if (open) open.addEventListener('click', openUpdateModal);
    var chk = $('btnUpdCheck');
    if (chk) chk.addEventListener('click', checkNow);
    var apply = $('btnUpdApply');
    if (apply) apply.addEventListener('click', applyUpdate);
    var ver = $('appVersionLabel');
    if (ver) ver.textContent = 'v' + CURRENT.version;
  }

  // ---------- แถบแจ้งเตือน (เมื่อ SW ตรวจพบตัวใหม่เอง) ----------
  function showUpdateBar(worker) {
    if ($('pwaUpdateBar')) return;
    var bar = document.createElement('div');
    bar.id = 'pwaUpdateBar';
    bar.className = 'pwa-update-bar no-print';
    bar.setAttribute('role', 'status');

    var text = document.createElement('span');
    text.textContent = 'มีเวอร์ชันใหม่ของ "เก็บครบ"';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pwa-update-btn';
    btn.textContent = 'อัปเดตตอนนี้';
    btn.addEventListener('click', function () {
      btn.disabled = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
    });

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'pwa-update-close';
    close.setAttribute('aria-label', 'ปิด');
    close.textContent = '×';
    close.addEventListener('click', function () { bar.remove(); });

    bar.appendChild(text);
    bar.appendChild(btn);
    bar.appendChild(close);
    document.body.appendChild(bar);
    setBadge(true);
  }

  function initServiceWorker() {
    if (!swSupported) return;

    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (refreshing) return;
      refreshing = true;
      location.reload();
    });

    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(function (reg) {
      swReg = reg;
      if (reg.waiting && navigator.serviceWorker.controller) showUpdateBar(reg.waiting);

      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(nw);
        });
      });

      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') reg.update().catch(function () {});
      });
    }).catch(function (err) {
      console.warn('[KepKrob] ลงทะเบียน Service Worker ไม่สำเร็จ:', err);
    });

    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persisted().then(function (already) {
        if (!already) navigator.storage.persist().catch(function () {});
      }).catch(function () {});
    }
  }

  function boot() {
    initMenu();
    initServiceWorker();
    // เช็คเงียบ ๆ ครั้งเดียวตอนเปิดแอป → ขึ้นจุดแจ้งเตือนที่ปุ่มเมนูถ้ามีเวอร์ชันใหม่
    if (isWeb && navigator.onLine) {
      fetchLatest().then(function (info) {
        setBadge(cmpVersion(info.version, CURRENT.version) > 0);
      }).catch(function () {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
