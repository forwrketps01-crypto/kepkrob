/* Service Worker — เก็บครบ (KepKrob)
 * ทำให้แอปเปิดได้แบบออฟไลน์ และติดตั้งเป็นแอป (PWA) ได้
 *
 * ★ ทุกครั้งที่แก้ไฟล์ในแอปแล้วอัปขึ้นเว็บ ให้เปลี่ยนเลข CACHE_VERSION
 *   (เช่น v1 → v2) ผู้ใช้จะได้รับเวอร์ชันใหม่อัตโนมัติ
 *   ถ้าใช้ GitHub Actions ที่ให้มา ระบบจะเปลี่ยนเลขให้เองทุกครั้งที่ deploy
 */
'use strict';

var CACHE_VERSION = 'v1';
var APP_CACHE = 'kepkrob-app-' + CACHE_VERSION;
var FONT_CACHE = 'kepkrob-fonts-v1';

// ไฟล์หลักของแอป (path สัมพัทธ์ ใช้ได้ทั้งโดเมนหลักและโฟลเดอร์ย่อยของ GitHub Pages)
var APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './js/qrcode.js',
  './js/promptpay.js',
  './js/vault.js',
  './js/storage.js',
  './js/auth.js',
  './js/app.js',
  './js/version.js',
  './js/pwa.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

var FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(APP_CACHE).then(function (cache) {
      // cache: 'reload' = ข้าม HTTP cache ของเบราว์เซอร์ เพื่อให้ได้ไฟล์ล่าสุดจริง
      return cache.addAll(APP_SHELL.map(function (url) {
        return new Request(url, { cache: 'reload' });
      }));
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        var ours = key.indexOf('kepkrob-') === 0;
        if (ours && key !== APP_CACHE && key !== FONT_CACHE) return caches.delete(key);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

// หน้าเว็บส่งข้อความมาเมื่อผู้ใช้กด "อัปเดตตอนนี้"
self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);

  // ฟอนต์ Google: ใช้ของในแคชก่อน แล้วอัปเดตเบื้องหลัง
  if (FONT_HOSTS.indexOf(url.hostname) !== -1) {
    event.respondWith(staleWhileRevalidate(req, FONT_CACHE));
    return;
  }

  // ไม่ยุ่งกับคำขอไปโดเมนอื่น
  if (url.origin !== self.location.origin) return;

  // version.json ใช้เช็คอัปเดต → ต้องมาจากเน็ตเสมอ ห้ามใช้แคช
  if (/\/version\.json$/.test(url.pathname)) return;

  // การเปิดหน้า: ลองเน็ตก่อน (ได้เวอร์ชันใหม่) ถ้าออฟไลน์ใช้ index.html ในแคช
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(APP_CACHE).then(function (c) { c.put('./index.html', copy); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html', { ignoreSearch: true });
      })
    );
    return;
  }

  // ไฟล์อื่นในแอป: ใช้แคชก่อน (เร็ว + ออฟไลน์ได้)
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(APP_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    })
  );
});

function staleWhileRevalidate(req, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    });
  });
}
