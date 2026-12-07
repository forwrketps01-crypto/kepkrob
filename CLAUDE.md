# คำสั่งสำหรับ AI ที่แก้โปรแกรม "เก็บครบ"

ก่อนแก้ไขหรือส่งขึ้น Git ทุกครั้ง: อ่าน `ai-update-guide.json` ทั้งไฟล์ แล้วทำตามลำดับ
`before_update` → `while_editing` → `publish` → `verify_after_publish`

- ส่งงานไปที่: https://github.com/forwrketps01-crypto/kepkrob (branch `main`) — push แล้วเว็บอัปเดตเองและทุกคนได้รับแจ้งผ่าน GitHub Release
- ห้ามเริ่มแก้ก่อน `git fetch` และเทียบเวอร์ชัน `js/version.js` ในเครื่องกับ `origin/main`
- ห้ามเปลี่ยน key ข้อมูลผู้ใช้ใน `js/storage.js` และห้าม `git push --force`
