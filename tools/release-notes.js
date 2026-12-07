// สร้างข้อความ GitHub Release จาก version.json (ใช้ใน .github/workflows/deploy-pages.yml)
// การใช้: node tools/release-notes.js <version.json> <site-url>
'use strict';
var fs = require('fs');
var v = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
var site = process.argv[3] || '';
var lines = [];
lines.push('**วันที่:** ' + (v.date || '-'));
lines.push('');
(v.notes || []).forEach(function (n) { lines.push('- ' + n); });
lines.push('');
if (site) lines.push('**เปิดโปรแกรม:** ' + site);
lines.push('');
lines.push('ผู้ใช้กดปุ่ม "อัปเดตโปรแกรม" ในแอปเพื่อรับเวอร์ชันนี้ · ประวัติทั้งหมดดูที่ CHANGELOG.md');
process.stdout.write(lines.join('\n') + '\n');
