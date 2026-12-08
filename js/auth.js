/* หน้าเข้าสู่ระบบ — หลายผู้ใช้ในเครื่องเดียว (ข้อมูลแต่ละบัญชีเข้ารหัสแยกกัน ดู js/vault.js)
 * แอปหลัก (js/app.js) เริ่มทำงานหลังเข้าสู่ระบบสำเร็จเท่านั้น ผ่าน KepKrobAuth.onUnlock()
 */
(function () {
  'use strict';

  var Vault = window.KepKrobVault;
  var Store = window.PayListStore;
  var LAST_USER_KEY = 'kepkrob_last_user';
  var IDLE_LOCK_MS = 30 * 60 * 1000; // ไม่มีการใช้งาน 30 นาที → ล็อกอัตโนมัติ

  var unlocked = false;
  var callbacks = [];
  var selectedUserId = null;
  var failCount = 0;
  var lockUntil = 0;
  var idleTimer = null;

  function $(id) { return document.getElementById(id); }

  window.KepKrobAuth = {
    onUnlock: function (fn) { if (unlocked) fn(); else callbacks.push(fn); },
    logout: logout,
    currentUser: function () { return Vault.currentUser(); }
  };

  // ---------- views ----------
  var VIEWS = ['authLoginForm', 'authCreateForm', 'authDeleteForm', 'authMigrateView', 'authUnsupported'];
  function show(view) {
    VIEWS.forEach(function (v) { var el = $(v); if (el) el.hidden = v !== view; });
    clearErrors();
    var el = $(view);
    var first = el && el.querySelector('input:not([type="hidden"]):not([hidden]), button.btn-primary');
    if (first) setTimeout(function () { first.focus(); }, 30);
  }
  function clearErrors() {
    ['authLoginErr', 'authCreateErr', 'authDeleteErr'].forEach(function (id) { var e = $(id); if (e) e.textContent = ''; });
  }
  function setBusy(form, busy, text) {
    var btn = form.querySelector('button[type="submit"]');
    if (btn) {
      if (busy) { btn.dataset.label = btn.textContent; btn.textContent = text || 'กำลังตรวจสอบ…'; }
      else if (btn.dataset.label) { btn.textContent = btn.dataset.label; }
      btn.disabled = !!busy;
    }
    form.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function renderUserList() {
    var users = Vault.listUsers();
    var box = $('authUserList');
    box.textContent = '';
    if (!users.some(function (u) { return u.id === selectedUserId; })) {
      var last = null;
      try { last = localStorage.getItem(LAST_USER_KEY); } catch (e) { /* ignore */ }
      selectedUserId = users.some(function (u) { return u.id === last; }) ? last : (users[0] && users[0].id);
    }
    users.forEach(function (u) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'auth-user' + (u.id === selectedUserId ? ' is-selected' : '');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', u.id === selectedUserId ? 'true' : 'false');
      var av = document.createElement('span');
      av.className = 'auth-avatar';
      av.textContent = u.name.charAt(0).toUpperCase();
      var nm = document.createElement('span');
      nm.className = 'auth-user-name';
      nm.textContent = u.name;
      b.appendChild(av);
      b.appendChild(nm);
      b.addEventListener('click', function () {
        selectedUserId = u.id;
        renderUserList();
        $('authLoginPw').value = '';
        $('authLoginPw').focus();
      });
      box.appendChild(b);
    });
    var sel = users.filter(function (u) { return u.id === selectedUserId; })[0];
    $('authLoginName').value = sel ? sel.name : '';
  }

  function showLogin() {
    renderUserList();
    show('authLoginForm');
  }

  function showCreate() {
    var first = Vault.listUsers().length === 0;
    $('authCreateTitle').textContent = first ? 'สร้างบัญชีแรกของเครื่องนี้' : 'สร้างบัญชีใหม่';
    var intro = first
      ? (Store.legacy.hasState()
        ? 'ข้อมูลที่ใช้อยู่ในเครื่องนี้จะถูกย้ายเข้าบัญชีนี้และเข้ารหัสด้วยรหัสผ่านของคุณ'
        : 'แต่ละคนมีบัญชีของตัวเอง ข้อมูลแยกกันและเข้ารหัสด้วยรหัสผ่านของแต่ละคน')
      : 'บัญชีใหม่จะเริ่มด้วยข้อมูลตัวอย่าง ข้อมูลแยกจากบัญชีอื่นในเครื่องนี้';
    $('authCreateIntro').textContent = intro;
    $('btnAuthCreateBack').hidden = first;
    $('authCreateForm').reset();
    show('authCreateForm');
  }

  function showDelete() {
    var u = Vault.listUsers().filter(function (x) { return x.id === selectedUserId; })[0];
    if (!u) return;
    $('authDelName').textContent = u.name;
    $('authDeleteForm').reset();
    show('authDeleteForm');
  }

  // ---------- actions ----------
  function onLogin(e) {
    e.preventDefault();
    var form = $('authLoginForm');
    var pw = $('authLoginPw').value;
    if (!selectedUserId) return;
    var wait = Math.ceil((lockUntil - Date.now()) / 1000);
    if (wait > 0) { $('authLoginErr').textContent = 'ลองใหม่ได้ใน ' + wait + ' วินาที'; return; }
    if (!pw) { $('authLoginErr').textContent = 'กรุณาใส่รหัสผ่าน'; return; }
    setBusy(form, true);
    Vault.unlock(selectedUserId, pw).then(function (ok) {
      setBusy(form, false);
      if (!ok) {
        failCount++;
        // ผิดครั้งแรกลองใหม่ได้ทันที ครั้งต่อไปรอ 1, 2, 4 … สูงสุด 30 วินาที
        var delay = failCount < 2 ? 0 : Math.min(30, Math.pow(2, failCount - 2));
        lockUntil = Date.now() + delay * 1000;
        $('authLoginPw').value = '';
        $('authLoginErr').textContent = 'รหัสผ่านไม่ถูกต้อง' + (delay ? ' — ลองใหม่ได้ใน ' + delay + ' วินาที' : '');
        $('authLoginPw').focus();
        return;
      }
      failCount = 0;
      afterUnlock(false);
    }).catch(function (err) {
      setBusy(form, false);
      $('authLoginErr').textContent = err.message || 'เข้าสู่ระบบไม่สำเร็จ';
    });
  }

  function onCreate(e) {
    e.preventDefault();
    var form = $('authCreateForm');
    var name = $('authNewName').value;
    var pw = $('authNewPw').value;
    var pw2 = $('authNewPw2').value;
    var err = Vault.validateNewAccount(name, pw);
    if (!err && pw !== pw2) err = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
    if (err) { $('authCreateErr').textContent = err; return; }
    var first = Vault.listUsers().length === 0;
    var migrate = first && Store.legacy.hasState();
    setBusy(form, true, 'กำลังสร้างบัญชี…');
    Vault.createUser(name, pw).then(function () {
      return migrate ? migrateLegacy(true) : null;
    }).then(function () {
      setBusy(form, false);
      afterUnlock(migrate);
    }).catch(function (er) {
      setBusy(form, false);
      $('authCreateErr').textContent = er.message || 'สร้างบัญชีไม่สำเร็จ';
    });
  }

  function onDelete(e) {
    e.preventDefault();
    var form = $('authDeleteForm');
    var u = Vault.listUsers().filter(function (x) { return x.id === selectedUserId; })[0];
    if (!u) return;
    if ($('authDelConfirm').value.trim() !== u.name) {
      $('authDeleteErr').textContent = 'พิมพ์ชื่อผู้ใช้ให้ตรงทุกตัวอักษรเพื่อยืนยัน';
      return;
    }
    setBusy(form, true, 'กำลังลบ…');
    Store.slips.purgeOwner(u.id).then(function () {
      Vault.removeUser(u.id);
      setBusy(form, false);
      selectedUserId = null;
      if (Vault.listUsers().length === 0) showCreate(); else showLogin();
    });
  }

  // ย้ายข้อมูลเดิม (ไม่เข้ารหัส) เข้าบัญชีที่เปิดอยู่ แล้วลบของเดิมทิ้ง
  function migrateLegacy(intoNewAccount) {
    var legacyState = Store.legacy.readState();
    return Store.slips.legacyAll().then(function (legacySlips) {
      var slipsToPut;
      if (intoNewAccount) {
        if (legacyState) Store.saveState(legacyState);
        slipsToPut = legacySlips;
      } else {
        var merged = Store.mergeImportedState(Store.loadState(), legacyState || { lists: [] }, legacySlips);
        Store.saveState(merged.state);
        slipsToPut = merged.slips;
      }
      return Promise.all(slipsToPut.map(function (s) { return Store.slips.put(s); }));
    }).then(function () {
      return Vault.flush();
    }).then(function () {
      // เขียนแบบเข้ารหัสเสร็จแล้วจึงลบของเดิม
      return Store.slips.purgeLegacy();
    }).then(function () {
      Store.legacy.clearState();
    });
  }

  function afterUnlock(alreadyMigrated) {
    if (!alreadyMigrated && Store.legacy.hasState()) {
      show('authMigrateView');
      return;
    }
    finish();
  }

  function finish() {
    unlocked = true;
    var u = Vault.currentUser();
    try { localStorage.setItem(LAST_USER_KEY, u.id); } catch (e) { /* ignore */ }
    $('authLoginPw').value = '';
    document.body.classList.remove('auth-locked');
    $('authScreen').hidden = true;
    var nameEl = $('accountName');
    if (nameEl) nameEl.textContent = u.name;
    var cbs = callbacks.slice();
    callbacks = [];
    cbs.forEach(function (fn) {
      try { fn(); } catch (err) { console.error('[KepKrob] เริ่มแอปไม่สำเร็จ:', err); }
    });
    startIdleLock();
  }

  function logout() {
    Vault.flush().then(function () { location.reload(); });
  }

  function startIdleLock() {
    function reset() {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(logout, IDLE_LOCK_MS);
    }
    ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(function (ev) {
      document.addEventListener(ev, reset, { passive: true });
    });
    reset();
  }

  // ---------- เปลี่ยนรหัสผ่าน ----------
  function openChangePw() {
    var m = $('modalAccount');
    $('formChangePw').reset();
    $('chpwMsg').textContent = '';
    $('chpwMsg').className = 'auth-error';
    m.hidden = false;
    document.body.style.overflow = 'hidden';
    setTimeout(function () { $('chpwOld').focus(); }, 30);
  }

  function onChangePw(e) {
    e.preventDefault();
    var form = $('formChangePw');
    var msg = $('chpwMsg');
    var oldPw = $('chpwOld').value, nw = $('chpwNew').value, nw2 = $('chpwNew2').value;
    var err = Vault.validatePassword(nw);
    if (!err && nw !== nw2) err = 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน';
    if (err) { msg.textContent = err; return; }
    setBusy(form, true, 'กำลังเปลี่ยน…');
    Vault.changePassword(oldPw, nw).then(function () {
      setBusy(form, false);
      form.reset();
      msg.className = 'auth-ok';
      msg.textContent = 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว';
      setTimeout(function () {
        $('modalAccount').hidden = true;
        document.body.style.overflow = '';
      }, 1200);
    }).catch(function (er) {
      setBusy(form, false);
      msg.className = 'auth-error';
      msg.textContent = er.message || 'เปลี่ยนรหัสผ่านไม่สำเร็จ';
    });
  }

  // ---------- boot ----------
  function bind() {
    $('authLoginForm').addEventListener('submit', onLogin);
    $('authCreateForm').addEventListener('submit', onCreate);
    $('authDeleteForm').addEventListener('submit', onDelete);
    $('btnAuthToCreate').addEventListener('click', showCreate);
    $('btnAuthToDelete').addEventListener('click', showDelete);
    $('btnAuthCreateBack').addEventListener('click', showLogin);
    $('btnAuthDeleteBack').addEventListener('click', showLogin);
    $('btnMigrateYes').addEventListener('click', function () {
      var b = $('btnMigrateYes');
      b.disabled = true;
      b.textContent = 'กำลังย้ายข้อมูล…';
      migrateLegacy(false).then(finish, function (er) {
        b.disabled = false;
        b.textContent = 'ย้ายเข้าบัญชีนี้';
        console.error(er);
      });
    });
    $('btnMigrateLater').addEventListener('click', finish);
    $('btnLogout').addEventListener('click', logout);
    $('btnChangePw').addEventListener('click', openChangePw);
    $('formChangePw').addEventListener('submit', onChangePw);
  }

  function boot() {
    // หลังออกจากระบบ (โหลดหน้าใหม่) ไม่ให้เบราว์เซอร์คืนตำแหน่งเลื่อนจอของหน้าแอปมาใช้กับหน้าเข้าสู่ระบบ
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    window.scrollTo(0, 0);
    bind();
    if (!Vault || !Vault.isSupported()) { show('authUnsupported'); return; }
    if (Vault.listUsers().length === 0) showCreate(); else showLogin();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
