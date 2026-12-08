# คำสั่งสำหรับ AI ที่แก้โปรแกรม "เก็บครบ"

**ก่อนแก้ไขอะไรก็ตาม ต้องอ่านไฟล์เหล่านี้ทั้งไฟล์:**
1. `program-rules.json` — กฎที่ต้องทำตาม (R0–R9) ถูกตรวจจริงโดย git hook + GitHub Actions
2. `ai-update-guide.json` — ขั้นตอนและคำสั่ง: `before_update` → `while_editing` → `publish` → `verify_after_publish`
3. `edit-from-anywhere.json` — ถ้าแก้จากเครื่อง/คน/AI/แหล่งอื่น: ตั้งค่าครั้งแรก, จองงานใน Issues, ส่งต่องานค้าง, แก้ผ่านเว็บหรือ cloud agent

สรุปกฎสำคัญ:
- **R0** หลัง clone: `git config core.hooksPath .githooks`
- **R1 ต้องอ่าน Repo ก่อนแก้เสมอ**: `git fetch origin --tags` → เครื่องต้องไม่เก่ากว่า `origin/main` (ถ้าเก่า: `git pull --rebase --autostash origin main`) → เทียบ `js/version.js` กับ `origin/main` → อ่าน `CHANGELOG.md` และไฟล์ที่จะแก้
- **R2** ห้าม `git push --force`, ห้ามแก้ conflict เองโดยไม่ถามผู้ใช้
- **R3 แก้โปรแกรมทุกครั้งต้องออกเวอร์ชันใหม่**: เพิ่มเลขใน `js/version.js` + หัวข้อใน `CHANGELOG.md` + `git tag -a vX.Y.Z` → `git push origin HEAD:main --follow-tags` → workflow สร้าง GitHub Release ให้ทุกคนรู้
- **R4** ห้ามเปลี่ยน key ข้อมูลผู้ใช้ใน `js/storage.js`
- ห้ามใช้ `--no-verify`

ส่งงานไปที่: https://github.com/forwrketps01-crypto/kepkrob (branch `main`)
