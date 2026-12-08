/* หน้าเข้าสู่ระบบ — หลายผู้ใช้ในเครื่องเดียว (ข้อมูลแต่ละบัญชีเข้ารหัสแยกกัน ดู js/vault.js)
 * - บัญชีแรกของเครื่อง = ผู้ดูแล (admin) · บัญชีต่อไป admin เป็นคนสร้างให้ (หน้าเข้าสู่ระบบไม่มีปุ่มสร้างบัญชี)
 * - หน้าเข้าสู่ระบบไม่แสดงรายชื่อผู้ใช้: พิมพ์ชื่อ + รหัสผ่าน ผิดแล้วแจ้งรวม ๆ ว่า "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"
 * - ลบบัญชีได้เฉพาะเจ้าของ (ใส่รหัสผ่านยืนยัน) หรือ admin
 * แอปหลัก (js/app.js) เริ่มทำงานหลังเข้าสู่ระบบสำเร็จเท่านั้น ผ่าน KepKrobAuth.onUnlock()
 */
(function () {
  'use strict';

  var Vault = window.KepKrobVault;
  var Store = window.PayListStore;
  var IDLE_LOCK_MS = 30 * 60 * 1000; // ไม่มีการใช้งาน 30 นาที → ล็อกอัตโนมัติ
  var GENERIC_LOGIN_ERROR = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';

  var unlocked = false;
  var callbacks = [];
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
  var VIEWS = ['authLoginForm', 'authCreateForm', 'authMigrateView', 'authUnsupported'];
  function show(view) {
    VIEWS.forEach(function (v) { var el = $(v); if (el) el.hidden = v !== view; });
    ['authLoginErr', 'authCreateErr'].forEach(function (id) { var e = $(id); if (e) e.textContent = ''; });
    var el = $(view);
    var first = el && el.querySelector('input:not([type="hidden"]):not([hidden]), button.btn-primary');
    if (first) setTimeout(function () { first.focus(); }, 30);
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
  function setMsg(el, text, ok) {
    el.className = ok ? 'auth-ok' : 'auth-error';
    el.textContent = text || '';
  }

  function showLogin() {
    $('authLoginForm').reset();
    show('authLoginForm');
  }

  function showFirstRun() {
    $('authCreateIntro').textContent = Store.legacy.hasState()
      ? 'บัญชีแรกของเครื่องนี้จะเป็นผู้ดูแล (admin) ซึ่งเป็นคนเดียวที่เพิ่ม/ลบผู้ใช้ได้ — ข้อมูลที่ใช้อยู่ในเครื่องนี้จะถูกย้ายเข้าบัญชีนี้และเข้ารหัสด้วยรหัสผ่านของคุณ'
      : 'บัญชีแรกของเครื่องนี้จะเป็นผู้ดูแล (admin) ซึ่งเป็นคนเดียวที่เพิ่ม/ลบผู้ใช้ได้ ผู้ใช้คนอื่นจะเข้าสู่ระบบด้วยบัญชีที่ admin สร้างให้';
    $('authCreateForm').reset();
    show('authCreateForm');
  }

  // ---------- เข้าสู่ระบบ ----------
  function onLogin(e) {
    e.preventDefault();
    var form = $('authLoginForm');
    var err = $('authLoginErr');
    var name = $('authLoginName').value;
    var pw = $('authLoginPw').value;
    var wait = Math.ceil((lockUntil - Date.now()) / 1000);
    if (wait > 0) { err.textContent = 'ลองใหม่ได้ใน ' + wait + ' วินาที'; return; }
    if (!name.trim() || !pw) { err.textContent = 'กรุณาใส่ชื่อผู้ใช้และรหัสผ่าน'; return; }
    setBusy(form, true);
    Vault.unlockByName(name, pw).then(function (ok) {
      setBusy(form, false);
      if (!ok) {
        failCount++;
        // ผิดครั้งแรกลองใหม่ได้ทันที ครั้งต่อไปรอ 1, 2, 4 … สูงสุด 30 วินาที
        var delay = failCount < 2 ? 0 : Math.min(30, Math.pow(2, failCount - 2));
        lockUntil = Date.now() + delay * 1000;
        $('authLoginPw').value = '';
        err.textContent = GENERIC_LOGIN_ERROR + (delay ? ' — ลองใหม่ได้ใน ' + delay + ' วินาที' : '');
        $('authLoginPw').focus();
        return;
      }
      failCount = 0;
      afterUnlock(false);
    }).catch(function (er) {
      setBusy(form, false);
      err.textContent = er.message || 'เข้าสู่ระบบไม่สำเร็จ';
    });
  }

  // ---------- ตั้งค่าครั้งแรก (สร้าง admin) ----------
  function onCreateFirst(e) {
    e.preventDefault();
    var form = $('authCreateForm');
    if (Vault.hasUsers()) { showLogin(); return; } // มีบัญชีแล้ว (เช่นเปิดอีกแท็บ) → ไปหน้าเข้าสู่ระบบ
    var name = $('authNewName').value;
    var pw = $('authNewPw').value;
    var pw2 = $('authNewPw2').value;
    var err = Vault.validateNewAccount(name, pw);
    if (!err && pw !== pw2) err = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
    if (err) { $('authCreateErr').textContent = err; return; }
    var migrate = Store.legacy.hasState();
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
    // ข้อมูลเดิมก่อนมีระบบบัญชี ให้ admin เป็นคนตัดสินใจย้าย
    if (!alreadyMigrated && Vault.isAdmin() && Store.legacy.hasState()) {
      show('authMigrateView');
      return;
    }
    finish();
  }

  function finish() {
    unlocked = true;
    var u = Vault.currentUser();
    $('authLoginForm').reset();
    document.body.classList.remove('auth-locked');
    $('authScreen').hidden = true;
    renderAccountBar();
    var cbs = callbacks.slice();
    callbacks = [];
    cbs.forEach(function (fn) {
      try { fn(); } catch (err) { console.error('[KepKrob] เริ่มแอปไม่สำเร็จ:', err); }
    });
    startIdleLock();
    return u;
  }

  function renderAccountBar() {
    var u = Vault.currentUser();
    if (!u) return;
    var nameEl = $('accountName');
    if (nameEl) nameEl.textContent = u.name;
    var admin = u.role === 'admin';
    if ($('accountRole')) $('accountRole').hidden = !admin;
    if ($('btnManageUsers')) $('btnManageUsers').hidden = !admin;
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

  function openModal(id, focusId) {
    $(id).hidden = false;
    document.body.style.overflow = 'hidden';
    if (focusId) setTimeout(function () { var f = $(focusId); if (f) f.focus(); }, 30);
  }
  function closeModal(id) {
    $(id).hidden = true;
    if (!document.querySelector('.modal-backdrop:not([hidden])')) document.body.style.overflow = '';
  }

  // ---------- บัญชีของฉัน: เปลี่ยนรหัสผ่าน ----------
  function openAccount() {
    $('formChangePw').reset();
    $('formDeleteSelf').reset();
    setMsg($('chpwMsg'), '');
    setMsg($('delSelfMsg'), '');
    openModal('modalAccount', 'chpwOld');
  }

  function onChangePw(e) {
    e.preventDefault();
    var form = $('formChangePw');
    var msg = $('chpwMsg');
    var oldPw = $('chpwOld').value, nw = $('chpwNew').value, nw2 = $('chpwNew2').value;
    var err = Vault.validatePassword(nw);
    if (!err && nw !== nw2) err = 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน';
    if (err) { setMsg(msg, err); return; }
    setBusy(form, true, 'กำลังเปลี่ยน…');
    Vault.changePassword(oldPw, nw).then(function () {
      setBusy(form, false);
      form.reset();
      setMsg(msg, 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว', true);
      setTimeout(function () { closeModal('modalAccount'); }, 1200);
    }).catch(function (er) {
      setBusy(form, false);
      setMsg(msg, er.message || 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
    });
  }

  // ---------- บัญชีของฉัน: ลบบัญชีตัวเอง (ต้องใส่รหัสผ่าน) ----------
  function onDeleteSelf(e) {
    e.preventDefault();
    var form = $('formDeleteSelf');
    var msg = $('delSelfMsg');
    var u = Vault.currentUser();
    var pw = $('delSelfPw').value;
    if (!u) return;
    if (!pw) { setMsg(msg, 'กรุณาใส่รหัสผ่าน'); return; }
    if (u.role === 'admin' && Vault.adminCount() <= 1 && Vault.listUsers().length > 1) {
      setMsg(msg, 'คุณเป็นผู้ดูแล (admin) คนสุดท้าย — ตั้งผู้ใช้อื่นเป็น admin ที่ "จัดการผู้ใช้" ก่อน');
      return;
    }
    setBusy(form, true, 'กำลังลบ…');
    Vault.verifyPassword(u.id, pw).then(function (ok) {
      if (!ok) throw new Error('รหัสผ่านไม่ถูกต้อง');
      Vault.checkCanRemove(u.id); // ตรวจสิทธิ์ก่อนลบสลิป
      return Vault.flush();
    }).then(function () {
      return Store.slips.purgeOwner(u.id);
    }).then(function () {
      Vault.removeUser(u.id);
      location.reload();
    }).catch(function (er) {
      setBusy(form, false);
      $('delSelfPw').value = '';
      setMsg(msg, er.message || 'ลบบัญชีไม่สำเร็จ');
    });
  }

  // ---------- จัดการผู้ใช้ (admin) ----------
  function openUsers() {
    if (!Vault.isAdmin()) { if (!Vault.currentUser()) location.reload(); else renderAccountBar(); return; }
    $('formAddUser').reset();
    setMsg($('addUserMsg'), '');
    setMsg($('usersMsg'), '');
    renderUsers();
    openModal('modalUsers', 'addUserName');
  }

  function renderUsers() {
    var me = Vault.currentUser();
    var list = $('usersList');
    list.textContent = '';
    Vault.listUsers().forEach(function (u) {
      var li = document.createElement('li');
      li.className = 'users-item';

      var row = document.createElement('div');
      row.className = 'users-row';
      var nm = document.createElement('span');
      nm.className = 'users-name';
      nm.textContent = u.name;
      if (me && u.id === me.id) {
        var you = document.createElement('span');
        you.className = 'users-you';
        you.textContent = ' (คุณ)';
        nm.appendChild(you);
      }
      row.appendChild(nm);
      if (u.role === 'admin') {
        var badge = document.createElement('span');
        badge.className = 'role-badge';
        badge.textContent = 'admin';
        row.appendChild(badge);
      }
      li.appendChild(row);

      if (!me || u.id !== me.id) {
        var roleBtn = document.createElement('button');
        roleBtn.type = 'button';
        roleBtn.className = 'btn btn-ghost btn-sm';
        roleBtn.textContent = u.role === 'admin' ? 'ยกเลิก admin' : 'ตั้งเป็น admin';
        roleBtn.addEventListener('click', function () {
          try {
            Vault.setRole(u.id, u.role === 'admin' ? 'user' : 'admin');
            setMsg($('usersMsg'), 'เปลี่ยนสิทธิ์ของ ' + u.name + ' แล้ว', true);
          } catch (er) { setMsg($('usersMsg'), er.message); }
          renderUsers();
        });
        row.appendChild(roleBtn);

        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-ghost btn-sm users-del';
        delBtn.textContent = 'ลบ';
        row.appendChild(delBtn);

        var confirmBox = document.createElement('div');
        confirmBox.className = 'users-confirm';
        confirmBox.hidden = true;
        var input = document.createElement('input');
        input.type = 'text';
        input.autocomplete = 'off';
        input.placeholder = 'พิมพ์ "' + u.name + '" เพื่อยืนยัน';
        input.setAttribute('aria-label', 'พิมพ์ชื่อผู้ใช้ ' + u.name + ' เพื่อยืนยันการลบ');
        var yes = document.createElement('button');
        yes.type = 'button';
        yes.className = 'btn btn-danger btn-sm';
        yes.textContent = 'ลบถาวร';
        var no = document.createElement('button');
        no.type = 'button';
        no.className = 'btn btn-ghost btn-sm';
        no.textContent = 'ยกเลิก';
        var note = document.createElement('p');
        note.className = 'auth-intro';
        note.textContent = 'ลบบัญชีและข้อมูลทั้งหมดของ ' + u.name + ' ในเครื่องนี้ถาวร กู้คืนไม่ได้';
        confirmBox.appendChild(note);
        confirmBox.appendChild(input);
        confirmBox.appendChild(yes);
        confirmBox.appendChild(no);
        li.appendChild(confirmBox);

        delBtn.addEventListener('click', function () {
          confirmBox.hidden = false;
          input.value = '';
          input.focus();
        });
        no.addEventListener('click', function () { confirmBox.hidden = true; delBtn.focus(); });
        yes.addEventListener('click', function () {
          if (input.value.trim() !== u.name) {
            setMsg($('usersMsg'), 'พิมพ์ชื่อผู้ใช้ให้ตรงทุกตัวอักษรเพื่อยืนยัน');
            input.focus();
            return;
          }
          try { Vault.checkCanRemove(u.id); } catch (er) { setMsg($('usersMsg'), er.message); renderUsers(); return; }
          yes.disabled = true;
          Store.slips.purgeOwner(u.id).then(function () {
            Vault.removeUser(u.id);
            setMsg($('usersMsg'), 'ลบบัญชี ' + u.name + ' แล้ว', true);
            renderUsers();
          }).catch(function (er) {
            yes.disabled = false;
            setMsg($('usersMsg'), er.message || 'ลบบัญชีไม่สำเร็จ');
          });
        });
      }
      list.appendChild(li);
    });
  }

  function onAddUser(e) {
    e.preventDefault();
    var form = $('formAddUser');
    var msg = $('addUserMsg');
    var name = $('addUserName').value;
    var pw = $('addUserPw').value;
    var pw2 = $('addUserPw2').value;
    var err = Vault.validateNewAccount(name, pw);
    if (!err && pw !== pw2) err = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
    if (err) { setMsg(msg, err); return; }
    setBusy(form, true, 'กำลังเพิ่มผู้ใช้…');
    Vault.createUser(name, pw, { asSession: false, role: $('addUserAdmin').checked ? 'admin' : 'user' }).then(function (u) {
      setBusy(form, false);
      form.reset();
      setMsg(msg, 'เพิ่มผู้ใช้ ' + u.name + ' แล้ว — แจ้งรหัสผ่านเริ่มต้นให้เจ้าของบัญชี', true);
      renderUsers();
      $('addUserName').focus();
    }).catch(function (er) {
      setBusy(form, false);
      setMsg(msg, er.message || 'เพิ่มผู้ใช้ไม่สำเร็จ');
    });
  }

  // ---------- boot ----------
  function bind() {
    $('authLoginForm').addEventListener('submit', onLogin);
    $('authCreateForm').addEventListener('submit', onCreateFirst);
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
    $('btnChangePw').addEventListener('click', openAccount);
    $('formChangePw').addEventListener('submit', onChangePw);
    $('formDeleteSelf').addEventListener('submit', onDeleteSelf);
    $('btnManageUsers').addEventListener('click', openUsers);
    $('formAddUser').addEventListener('submit', onAddUser);
  }

  function boot() {
    // หลังออกจากระบบ (โหลดหน้าใหม่) ไม่ให้เบราว์เซอร์คืนตำแหน่งเลื่อนจอของหน้าแอปมาใช้กับหน้าเข้าสู่ระบบ
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    window.scrollTo(0, 0);
    // v2.0.0 จำชื่อผู้ใช้ล่าสุดไว้ — เลิกใช้แล้ว (ไม่เปิดเผยชื่อผู้ใช้บนหน้าเข้าสู่ระบบ)
    try { localStorage.removeItem('kepkrob_last_user'); } catch (e) { /* ignore */ }
    bind();
    if (!Vault || !Vault.isSupported()) { show('authUnsupported'); return; }
    Vault.ensureRoles();
    if (Vault.hasUsers()) showLogin(); else showFirstRun();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
