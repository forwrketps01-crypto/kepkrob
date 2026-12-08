/* Vault — บัญชีผู้ใช้หลายคนในเครื่องเดียว + เข้ารหัสข้อมูล (WebCrypto ล้วน ไม่มี dependency)
 *
 * แนวทาง (envelope encryption):
 *   รหัสผ่าน --PBKDF2-SHA256 (600,000 รอบ, salt สุ่ม 16 ไบต์)--> KEK (AES-GCM 256, ใช้ห่อกุญแจเท่านั้น)
 *   DEK (AES-GCM 256 สุ่มต่อผู้ใช้) ถูกห่อด้วย KEK เก็บใน registry → เปลี่ยนรหัสผ่านไม่ต้องเข้ารหัสข้อมูลใหม่
 *   ข้อมูลรายการ / รูปสลิป เข้ารหัสด้วย DEK (IV สุ่ม 12 ไบต์ทุกครั้ง + AAD ผูกกับผู้ใช้และชนิดข้อมูล)
 * ไม่เก็บรหัสผ่านหรือ hash ของรหัสผ่านไว้ที่ใด — ตรวจรหัสผ่านโดยการแกะ DEK (GCM ตรวจความถูกต้องให้)
 * ลืมรหัสผ่าน = กู้ข้อมูลไม่ได้ (ตั้งใจ) ต้องใช้ไฟล์สำรอง
 *
 * บทบาท: บัญชีแรกของเครื่อง = admin · admin เป็นผู้สร้าง/ลบบัญชีอื่น (ทำใน js/auth.js)
 * ข้อจำกัด: ไม่มีเซิร์ฟเวอร์ — สิทธิ์ admin ตรวจในเบราว์เซอร์ กันผู้ใช้ทั่วไปได้ แต่คนที่เปิด DevTools ข้ามได้
 *           (แต่ถึงข้ามได้ก็ถอดรหัสข้อมูลของบัญชีอื่นไม่ได้)
 */
(function (root) {
  'use strict';

  var REGISTRY_KEY = 'kepkrob_accounts_v1';
  var VAULT_PREFIX = 'kepkrob_vault_v1_';
  var PBKDF2_ITERATIONS = 600000;
  var MIN_PASSWORD = 8;
  var MAX_NAME = 30;

  var subtle = root.crypto && root.crypto.subtle;
  var enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  var dec = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

  var session = null; // { userId, name, role, key: CryptoKey(DEK, non-extractable), stateJson: string|null }

  // ---------- helpers ----------
  function b64(buf) {
    var bytes = new Uint8Array(buf), s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }
  function unb64(str) {
    var s = atob(str), bytes = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
  }
  function randomBytes(n) {
    var a = new Uint8Array(n);
    root.crypto.getRandomValues(a);
    return a;
  }
  function randomId() {
    var a = randomBytes(9), s = '';
    for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
    return 'u_' + s;
  }
  function aad(kind, userId, extra) {
    return enc.encode('kepkrob/' + kind + '/v1/' + userId + (extra ? '/' + extra : ''));
  }
  function normName(name) {
    return String(name || '').trim().replace(/\s+/g, ' ');
  }

  function isSupported() {
    return !!(subtle && enc && dec && root.localStorage && root.crypto.getRandomValues);
  }

  // ---------- registry (รายชื่อบัญชี — ไม่มีข้อมูลลับ) ----------
  function readRegistry() {
    try {
      var raw = root.localStorage.getItem(REGISTRY_KEY);
      var reg = raw ? JSON.parse(raw) : null;
      if (reg && Array.isArray(reg.users)) return reg;
    } catch (e) { /* ignore */ }
    return { version: 1, users: [] };
  }
  function writeRegistry(reg) {
    root.localStorage.setItem(REGISTRY_KEY, JSON.stringify(reg));
  }
  function findUser(reg, userId) {
    for (var i = 0; i < reg.users.length; i++) if (reg.users[i].id === userId) return reg.users[i];
    return null;
  }
  function findUserByName(reg, name) {
    var lower = normName(name).toLowerCase();
    for (var i = 0; i < reg.users.length; i++) if (reg.users[i].name.toLowerCase() === lower) return reg.users[i];
    return null;
  }

  // บัญชีจาก v2.0.0 ยังไม่มี role → บัญชีที่สร้างก่อนสุดเป็น admin ที่เหลือเป็น user
  function ensureRoles() {
    var reg = readRegistry();
    if (!reg.users.length) return;
    var changed = false;
    var hasAdmin = reg.users.some(function (u) { return u.role === 'admin'; });
    if (!hasAdmin) {
      var oldest = reg.users.slice().sort(function (a, b) {
        return String(a.createdAt).localeCompare(String(b.createdAt));
      })[0];
      oldest.role = 'admin';
      changed = true;
    }
    reg.users.forEach(function (u) {
      if (u.role !== 'admin' && u.role !== 'user') { u.role = 'user'; changed = true; }
    });
    if (changed) writeRegistry(reg);
  }

  function listUsers() {
    return readRegistry().users.map(function (u) {
      return { id: u.id, name: u.name, role: u.role || 'user', createdAt: u.createdAt };
    });
  }
  function hasUsers() { return readRegistry().users.length > 0; }
  function adminCount() {
    return readRegistry().users.filter(function (u) { return u.role === 'admin'; }).length;
  }

  function validateNewAccount(name, password) {
    name = normName(name);
    if (!name) return 'กรุณาใส่ชื่อผู้ใช้';
    if (name.length > MAX_NAME) return 'ชื่อผู้ใช้ยาวได้ไม่เกิน ' + MAX_NAME + ' ตัวอักษร';
    var lower = name.toLowerCase();
    var dup = readRegistry().users.some(function (u) { return u.name.toLowerCase() === lower; });
    if (dup) return 'มีชื่อผู้ใช้นี้ในเครื่องแล้ว';
    return validatePassword(password);
  }
  function validatePassword(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
      return 'รหัสผ่านต้องมีอย่างน้อย ' + MIN_PASSWORD + ' ตัวอักษร';
    }
    return null;
  }

  // ---------- crypto ----------
  function deriveKek(password, saltBytes, iterations) {
    return subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: iterations },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['wrapKey', 'unwrapKey']
      );
    });
  }

  function wrapDek(dek, kek, userId) {
    var iv = randomBytes(12);
    return subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv: iv, additionalData: aad('dek', userId) })
      .then(function (wrapped) { return { iv: b64(iv), data: b64(wrapped) }; });
  }

  function unwrapDek(user, kek, extractable) {
    return subtle.unwrapKey(
      'raw', unb64(user.wrap.data), kek,
      { name: 'AES-GCM', iv: unb64(user.wrap.iv), additionalData: aad('dek', user.id) },
      { name: 'AES-GCM', length: 256 },
      !!extractable,
      ['encrypt', 'decrypt']
    );
  }

  function encryptText(key, text, additional) {
    var iv = randomBytes(12);
    return subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: additional }, key, enc.encode(text))
      .then(function (ct) { return { v: 1, iv: b64(iv), ct: b64(ct) }; });
  }
  function decryptText(key, box, additional) {
    return subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: additional }, key, unb64(box.ct))
      .then(function (pt) { return dec.decode(pt); });
  }

  // อ่านสิทธิ์ล่าสุดจาก registry ทุกครั้ง (กันกรณีอีกแท็บยกเลิก admin / ลบบัญชีนี้ไปแล้ว)
  function liveSession() {
    if (!session) return null;
    var u = findUser(readRegistry(), session.userId);
    if (!u) { session = null; return null; }
    session.role = u.role || 'user';
    return session;
  }

  // ---------- บัญชี ----------
  // opts.asSession (ค่าเริ่มต้น true) = เข้าสู่ระบบเป็นบัญชีนี้ทันที · false = admin สร้างให้คนอื่น
  // บัญชีแรกของเครื่องเป็น admin เสมอ · บัญชีต่อไปต้องสร้างโดย admin ที่เข้าสู่ระบบอยู่
  function createUser(name, password, opts) {
    opts = opts || {};
    var asSession = opts.asSession !== false;
    var first = !hasUsers();
    var live = liveSession();
    if (!first && !(live && live.role === 'admin')) {
      return Promise.reject(new Error('เฉพาะผู้ดูแล (admin) เท่านั้นที่สร้างบัญชีได้'));
    }
    var role = first ? 'admin' : (opts.role === 'admin' ? 'admin' : 'user');
    if (!isSupported()) return Promise.reject(new Error('เบราว์เซอร์นี้ไม่รองรับการเข้ารหัส'));
    var err = validateNewAccount(name, password);
    if (err) return Promise.reject(new Error(err));
    name = normName(name);
    var userId = randomId();
    var salt = randomBytes(16);
    var dek;
    return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']).then(function (k) {
      dek = k;
      return deriveKek(password, salt, PBKDF2_ITERATIONS);
    }).then(function (kek) {
      return wrapDek(dek, kek, userId);
    }).then(function (wrap) {
      var reg = readRegistry();
      var user = {
        id: userId,
        name: name,
        role: role,
        createdBy: session ? session.userId : null,
        createdAt: new Date().toISOString(),
        kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: b64(salt) },
        wrap: wrap
      };
      reg.users.push(user);
      writeRegistry(reg);
      if (!asSession) return { id: userId, name: name, role: role };
      // เซสชันใช้กุญแจแบบ export ไม่ได้ (สำเนาที่ export ได้ใช้แค่ตอนห่อ แล้วทิ้ง)
      return subtle.exportKey('raw', dek).then(function (raw) {
        return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      }).then(function (key) {
        session = { userId: userId, name: name, role: role, key: key, stateJson: null };
        return { id: userId, name: name, role: role };
      });
    });
  }

  // เข้าสู่ระบบด้วยชื่อผู้ใช้ — คืน true = เข้าได้, false = ชื่อหรือรหัสผ่านไม่ถูกต้อง (ไม่บอกว่าผิดอันไหน)
  function unlockByName(name, password) {
    if (!isSupported()) return Promise.reject(new Error('เบราว์เซอร์นี้ไม่รองรับการเข้ารหัส'));
    var user = findUserByName(readRegistry(), name);
    if (!user) {
      // ใช้เวลาเท่ากับกรณีมีชื่อจริง เพื่อไม่ให้เดาได้ว่ามีชื่อผู้ใช้นี้หรือไม่
      return deriveKek(String(password || ''), randomBytes(16), PBKDF2_ITERATIONS).then(function () { return false; });
    }
    return unlock(user.id, password);
  }

  // ตรวจรหัสผ่านโดยไม่เปลี่ยนเซสชัน
  function verifyPassword(userId, password) {
    var user = findUser(readRegistry(), userId);
    if (!user) return Promise.resolve(false);
    return deriveKek(String(password || ''), unb64(user.kdf.salt), user.kdf.iterations).then(function (kek) {
      return unwrapDek(user, kek, false);
    }).then(function () { return true; }, function () { return false; });
  }

  // คืน true = เข้าได้, false = รหัสผ่านผิด
  function unlock(userId, password) {
    if (!isSupported()) return Promise.reject(new Error('เบราว์เซอร์นี้ไม่รองรับการเข้ารหัส'));
    var user = findUser(readRegistry(), userId);
    if (!user) return Promise.reject(new Error('ไม่พบบัญชีนี้'));
    var key;
    return deriveKek(String(password || ''), unb64(user.kdf.salt), user.kdf.iterations).then(function (kek) {
      return unwrapDek(user, kek, false);
    }).then(function (k) {
      key = k;
      var raw = root.localStorage.getItem(VAULT_PREFIX + userId);
      if (!raw) return null;
      return decryptText(key, JSON.parse(raw), aad('state', userId));
    }).then(function (stateJson) {
      session = { userId: userId, name: user.name, role: user.role || 'user', key: key, stateJson: stateJson };
      return true;
    }, function (e) {
      if (key) throw new Error('ข้อมูลของบัญชีนี้เสียหาย ถอดรหัสไม่ได้');
      if (e && e.name === 'OperationError') return false; // รหัสผ่านผิด
      throw e;
    });
  }

  function changePassword(oldPassword, newPassword) {
    if (!session) return Promise.reject(new Error('ยังไม่ได้เข้าสู่ระบบ'));
    var perr = validatePassword(newPassword);
    if (perr) return Promise.reject(new Error(perr));
    var reg = readRegistry();
    var user = findUser(reg, session.userId);
    var salt = randomBytes(16);
    var dek;
    return deriveKek(String(oldPassword || ''), unb64(user.kdf.salt), user.kdf.iterations).then(function (kek) {
      return unwrapDek(user, kek, true);
    }).then(function (k) {
      dek = k;
      return deriveKek(newPassword, salt, PBKDF2_ITERATIONS);
    }, function () {
      throw new Error('รหัสผ่านเดิมไม่ถูกต้อง');
    }).then(function (kek) {
      return wrapDek(dek, kek, user.id);
    }).then(function (wrap) {
      var reg2 = readRegistry();
      var u = findUser(reg2, user.id);
      u.kdf = { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: b64(salt) };
      u.wrap = wrap;
      writeRegistry(reg2);
      return true;
    });
  }

  // ลบบัญชี + ข้อมูลรายการ (ข้อมูลสลิปลบโดย Store.slips.purgeOwner)
  // ตรวจสิทธิ์ก่อนลบ (เรียกก่อนลบสลิปได้) — คืน registry หรือ null ถ้าไม่มีบัญชีนี้ · ไม่มีสิทธิ์ = throw
  function checkCanRemove(userId) {
    var live = liveSession();
    if (!live || (live.role !== 'admin' && live.userId !== userId)) {
      throw new Error('ไม่มีสิทธิ์ลบบัญชีนี้');
    }
    var reg = readRegistry();
    var target = findUser(reg, userId);
    if (!target) return null;
    var rest = reg.users.filter(function (u) { return u.id !== userId; });
    if (target.role === 'admin' && rest.length && !rest.some(function (u) { return u.role === 'admin'; })) {
      throw new Error('ต้องมีผู้ดูแล (admin) อย่างน้อย 1 คน — ตั้งคนอื่นเป็น admin ก่อน');
    }
    return reg;
  }

  // ลบได้เฉพาะ: เจ้าของบัญชี (auth.js ให้ใส่รหัสผ่านยืนยันก่อน) หรือ admin · ห้ามทำให้ไม่เหลือ admin ขณะยังมีบัญชีอื่น
  function removeUser(userId) {
    var reg = checkCanRemove(userId);
    if (!reg) return;
    reg.users = reg.users.filter(function (u) { return u.id !== userId; });
    writeRegistry(reg);
    root.localStorage.removeItem(VAULT_PREFIX + userId);
    if (session && session.userId === userId) session = null;
  }

  // admin ตั้ง/ยกเลิกสิทธิ์ admin ของบัญชีอื่น (ต้องเหลือ admin อย่างน้อย 1 คน)
  function setRole(userId, role) {
    var live = liveSession();
    if (!live || live.role !== 'admin') throw new Error('เฉพาะผู้ดูแล (admin) เท่านั้น');
    if (role !== 'admin' && role !== 'user') throw new Error('สิทธิ์ไม่ถูกต้อง');
    var reg = readRegistry();
    var u = findUser(reg, userId);
    if (!u) throw new Error('ไม่พบบัญชีนี้');
    if (role === 'user' && u.role === 'admin' &&
        reg.users.filter(function (x) { return x.role === 'admin'; }).length <= 1) {
      throw new Error('ต้องมีผู้ดูแล (admin) อย่างน้อย 1 คน');
    }
    u.role = role;
    writeRegistry(reg);
    if (session.userId === userId) session.role = role;
  }

  // ---------- ข้อมูลของผู้ใช้ที่เข้าสู่ระบบ ----------
  var pendingJson = null;
  var writeScheduled = false;
  var writeChain = Promise.resolve();

  function saveStateJson(json) {
    if (!session) return false;
    session.stateJson = json;
    pendingJson = json;
    if (!writeScheduled) {
      writeScheduled = true;
      var s = session;
      writeChain = writeChain.then(function () {
        writeScheduled = false;
        var j = pendingJson;
        return encryptText(s.key, j, aad('state', s.userId)).then(function (box) {
          if (!findUser(readRegistry(), s.userId)) return; // บัญชีถูกลบระหว่างรอเขียน → ไม่เขียนทับคืน
          root.localStorage.setItem(VAULT_PREFIX + s.userId, JSON.stringify(box));
        });
      }).catch(function (e) { console.error('[KepKrob] บันทึกข้อมูลเข้ารหัสไม่สำเร็จ:', e); });
    }
    return true;
  }

  function flush() { return writeChain; }

  function sealRecord(kind, extra, obj) {
    if (!session) return Promise.reject(new Error('ยังไม่ได้เข้าสู่ระบบ'));
    return encryptText(session.key, JSON.stringify(obj), aad(kind, session.userId, extra));
  }
  function openRecord(kind, extra, box) {
    if (!session) return Promise.reject(new Error('ยังไม่ได้เข้าสู่ระบบ'));
    return decryptText(session.key, box, aad(kind, session.userId, extra)).then(JSON.parse);
  }

  root.KepKrobVault = {
    MIN_PASSWORD: MIN_PASSWORD,
    MAX_NAME: MAX_NAME,
    isSupported: isSupported,
    listUsers: listUsers,
    validateNewAccount: validateNewAccount,
    validatePassword: validatePassword,
    createUser: createUser,
    unlock: unlock,
    changePassword: changePassword,
    removeUser: removeUser,
    setRole: setRole,
    ensureRoles: ensureRoles,
    hasUsers: hasUsers,
    adminCount: adminCount,
    unlockByName: unlockByName,
    verifyPassword: verifyPassword,
    isUnlocked: function () { return !!session; },
    isAdmin: function () { var l = liveSession(); return !!(l && l.role === 'admin'); },
    checkCanRemove: function (userId) { checkCanRemove(userId); },
    currentUser: function () { return session ? { id: session.userId, name: session.name, role: session.role } : null; },
    getStateJson: function () { return session ? session.stateJson : null; },
    saveStateJson: saveStateJson,
    flush: flush,
    sealRecord: sealRecord,
    openRecord: openRecord
  };
})(typeof window !== 'undefined' ? window : globalThis);
