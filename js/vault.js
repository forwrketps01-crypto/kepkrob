/* Vault — บัญชีผู้ใช้หลายคนในเครื่องเดียว + เข้ารหัสข้อมูล (WebCrypto ล้วน ไม่มี dependency)
 *
 * แนวทาง (envelope encryption):
 *   รหัสผ่าน --PBKDF2-SHA256 (600,000 รอบ, salt สุ่ม 16 ไบต์)--> KEK (AES-GCM 256, ใช้ห่อกุญแจเท่านั้น)
 *   DEK (AES-GCM 256 สุ่มต่อผู้ใช้) ถูกห่อด้วย KEK เก็บใน registry → เปลี่ยนรหัสผ่านไม่ต้องเข้ารหัสข้อมูลใหม่
 *   ข้อมูลรายการ / รูปสลิป เข้ารหัสด้วย DEK (IV สุ่ม 12 ไบต์ทุกครั้ง + AAD ผูกกับผู้ใช้และชนิดข้อมูล)
 * ไม่เก็บรหัสผ่านหรือ hash ของรหัสผ่านไว้ที่ใด — ตรวจรหัสผ่านโดยการแกะ DEK (GCM ตรวจความถูกต้องให้)
 * ลืมรหัสผ่าน = กู้ข้อมูลไม่ได้ (ตั้งใจ) ต้องใช้ไฟล์สำรอง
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

  var session = null; // { userId, name, key: CryptoKey(DEK, non-extractable), stateJson: string|null }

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

  function listUsers() {
    return readRegistry().users.map(function (u) {
      return { id: u.id, name: u.name, createdAt: u.createdAt };
    });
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

  // ---------- บัญชี ----------
  function createUser(name, password) {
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
        createdAt: new Date().toISOString(),
        kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: b64(salt) },
        wrap: wrap
      };
      reg.users.push(user);
      writeRegistry(reg);
      // เซสชันใช้กุญแจแบบ export ไม่ได้ (สำเนาที่ export ได้ใช้แค่ตอนห่อ แล้วทิ้ง)
      return subtle.exportKey('raw', dek).then(function (raw) {
        return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      }).then(function (key) {
        session = { userId: userId, name: name, key: key, stateJson: null };
        return { id: userId, name: name };
      });
    });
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
      session = { userId: userId, name: user.name, key: key, stateJson: stateJson };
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
  function removeUser(userId) {
    var reg = readRegistry();
    reg.users = reg.users.filter(function (u) { return u.id !== userId; });
    writeRegistry(reg);
    root.localStorage.removeItem(VAULT_PREFIX + userId);
    if (session && session.userId === userId) session = null;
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
    isUnlocked: function () { return !!session; },
    currentUser: function () { return session ? { id: session.userId, name: session.name } : null; },
    getStateJson: function () { return session ? session.stateJson : null; },
    saveStateJson: saveStateJson,
    flush: flush,
    sealRecord: sealRecord,
    openRecord: openRecord
  };
})(typeof window !== 'undefined' ? window : globalThis);
