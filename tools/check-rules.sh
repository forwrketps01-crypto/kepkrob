#!/bin/sh
# ตรวจกฎจาก program-rules.json (R1 อ่าน Repo ก่อน, R2 ห้ามทับงาน, R3 ออกเวอร์ชันเมื่อแก้โปรแกรม)
# ใช้ร่วมกันโดย:
#   .githooks/pre-commit  → sh tools/check-rules.sh pre-commit
#   .githooks/pre-push    → sh tools/check-rules.sh pre-push <remote> <url>   (อ่าน stdin จาก git)
#   GitHub Actions        → sh tools/check-rules.sh ci <base-sha> <head-sha>
# ต้องการแค่ git + sh + sed + grep + sort (มากับ Git for Windows แล้ว)

set -u
ROOT=$(git rev-parse --show-toplevel) || exit 1
cd "$ROOT" || exit 1

RULES=program-rules.json
BRANCH=main
REMOTE=origin
ZERO=0000000000000000000000000000000000000000

fail() {
  printf '\n[X] %s\n' "$1" >&2
  shift
  for line in "$@"; do printf '    %s\n' "$line" >&2; done
  printf '\n    ดูกฎทั้งหมดที่ program-rules.json\n\n' >&2
  exit 1
}
ok() { printf '[OK] %s\n' "$1"; }

program_regex() {
  sed -n 's/^[[:space:]]*"program_files_regex":[[:space:]]*"\(.*\)",\{0,1\}[[:space:]]*$/\1/p' "$RULES" | sed 's/\\\\/\\/g' | head -n 1
}

version_at() {
  git show "$1:js/version.js" 2>/dev/null | sed -n "s/.*version:[[:space:]]*'\([0-9]*\.[0-9]*\.[0-9]*\)'.*/\1/p" | head -n 1
}

# จริงเมื่อ $1 > $2
version_gt() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]
}

has_commit() { [ -n "$1" ] && [ "$1" != "$ZERO" ] && git cat-file -e "$1^{commit}" 2>/dev/null; }

fetch_repo() {
  git fetch -q "$REMOTE" --tags 2>/dev/null || fail "R1: เชื่อมต่อ GitHub ไม่ได้ — ต้องอ่าน Repo ล่าสุดก่อนจึงจะบันทึก/ส่งงานได้" \
    "ตรวจอินเทอร์เน็ตหรือสิทธิ์เข้าถึง repo แล้วลองใหม่"
}

# R1: เครื่องต้องไม่เก่ากว่า origin/main
check_up_to_date() {
  has_commit "$REMOTE/$BRANCH" || return 0
  behind=$(git rev-list --count "$1..$REMOTE/$BRANCH")
  if [ "$behind" -gt 0 ]; then
    fail "R1: โค้ดในเครื่องเก่ากว่า GitHub อยู่ $behind commit — ต้องอ่าน/ดึง Repo ล่าสุดก่อน" \
      "รัน: git pull --rebase --autostash $REMOTE $BRANCH   (หรือ UPDATE.bat เมนู 2)" \
      "แล้วอ่าน CHANGELOG.md ว่าคนอื่นแก้อะไรไป จากนั้นค่อยบันทึกใหม่"
  fi
  ok "R1: โค้ดในเครื่องเป็นล่าสุดเทียบกับ GitHub"
}

# R3: แก้ไฟล์โปรแกรม → ต้องเพิ่มเวอร์ชัน + CHANGELOG (+ tag ถ้า $3 = tag)
check_release() {
  base=$1; head=$2; need_tag=$3
  regex=$(program_regex)
  [ -n "$regex" ] || fail "อ่าน program_files_regex จาก $RULES ไม่ได้"
  changed=$(git diff --name-only "$base" "$head" | grep -E "$regex" || true)
  if [ -z "$changed" ]; then
    ok "R3: ไม่ได้แก้ไฟล์โปรแกรม (เฉพาะเอกสาร/เครื่องมือ) — ไม่ต้องออกเวอร์ชัน"
    return 0
  fi
  old=$(version_at "$base")
  new=$(version_at "$head")
  [ -n "$new" ] || fail "R3: อ่านเลขเวอร์ชันใน js/version.js ไม่ได้ (ต้องเป็น version: 'X.Y.Z')"
  if [ -n "$old" ] && ! version_gt "$new" "$old"; then
    files=$(printf '%s' "$changed" | tr '\n' ' ')
    fail "R3: แก้ไฟล์โปรแกรมแต่ยังไม่ได้ออกเวอร์ชันใหม่ (ในเครื่อง v$new, ใน GitHub v$old)" \
      "ไฟล์ที่แก้: $files" \
      "1) เพิ่มเลขใน js/version.js ให้มากกว่า v$old และแก้ date + notes" \
      "2) เพิ่มหัวข้อ '## vX.Y.Z — ...' บนสุดของ CHANGELOG.md" \
      "3) git tag -a vX.Y.Z -m vX.Y.Z   (หรือใช้ UPDATE.bat เมนู 3 ทำให้ทั้งหมด)"
  fi
  if ! git show "$head:CHANGELOG.md" 2>/dev/null | grep -q "^## v$new "; then
    fail "R3: CHANGELOG.md ยังไม่มีหัวข้อของ v$new" "เพิ่มบรรทัด '## v$new — YYYY-MM-DD (ชื่อผู้แก้)' พร้อมรายการที่แก้ ไว้บนสุด"
  fi
  if [ "$need_tag" = tag ]; then
    git rev-parse -q --verify "refs/tags/v$new" >/dev/null || fail "R3: ยังไม่มี tag v$new" \
      "รัน: git tag -a v$new -m v$new   แล้ว push ด้วย: git push $REMOTE HEAD:$BRANCH --follow-tags"
    git merge-base --is-ancestor "v$new^{commit}" "$head" 2>/dev/null || fail "R3: tag v$new ไม่ได้ชี้ไปที่งานที่กำลังส่ง" \
      "ลบ tag ในเครื่องแล้วสร้างใหม่ที่ commit ล่าสุด: git tag -d v$new && git tag -a v$new -m v$new"
  fi
  if [ "$need_tag" = tag ]; then
    ok "R3: ออกเวอร์ชัน v${old:-?} → v$new พร้อม CHANGELOG และ tag"
  else
    ok "R3: ออกเวอร์ชัน v${old:-?} → v$new พร้อม CHANGELOG"
  fi
}

mode=${1:-}
case "$mode" in
  pre-commit)
    [ -f "$RULES" ] || exit 0
    git rev-parse -q --verify HEAD >/dev/null || exit 0
    fetch_repo
    check_up_to_date HEAD
    ;;

  pre-push)
    [ -f "$RULES" ] || exit 0
    [ -n "${2:-}" ] && REMOTE=$2
    fetched=no
    while read -r local_ref local_sha remote_ref remote_sha; do
      [ "$remote_ref" = "refs/heads/$BRANCH" ] || continue
      [ "$local_sha" = "$ZERO" ] && fail "R2: ห้ามลบ branch $BRANCH"
      [ "$fetched" = yes ] || { fetch_repo; fetched=yes; }
      if has_commit "$REMOTE/$BRANCH"; then
        git merge-base --is-ancestor "$REMOTE/$BRANCH" "$local_sha" || fail \
          "R1/R2: GitHub มีงานใหม่ที่เครื่องนี้ยังไม่มี — ส่งตอนนี้จะทับงานคนอื่น" \
          "รัน: git pull --rebase --autostash $REMOTE $BRANCH แล้ว push ใหม่ (ห้ามใช้ --force)"
        check_release "$REMOTE/$BRANCH" "$local_sha" tag
      fi
    done
    ;;

  ci)
    base=${2:-}; head=${3:-HEAD}
    if ! has_commit "$base"; then
      ok "ไม่มี commit ก่อนหน้าให้เทียบ — ข้ามการตรวจเวอร์ชัน"
      exit 0
    fi
    git merge-base --is-ancestor "$base" "$head" || fail "R2: ประวัติ main ถูกเขียนทับ (force push) — ห้ามทำ"
    check_release "$base" "$head" notag
    ;;

  *)
    echo "usage: sh tools/check-rules.sh pre-commit | pre-push <remote> <url> | ci <base> <head>" >&2
    exit 2
    ;;
esac
exit 0
