# เมนูอัปเดตโปรแกรม "เก็บครบ" สำหรับผู้ร่วมพัฒนา
# เปิดผ่าน UPDATE.bat (ดับเบิลคลิก) — ไม่ต้องพิมพ์คำสั่ง git เอง
#
# 1) ตรวจสอบเวอร์ชัน  : เทียบเวอร์ชันในเครื่องกับใน GitHub ว่ามีใครแก้อะไรไปบ้าง
# 2) ดึงเวอร์ชันล่าสุด  : โหลดโค้ดล่าสุดจาก GitHub ลงโฟลเดอร์นี้
# 3) ส่งการแก้ไขขึ้น Git: เพิ่มเลขเวอร์ชัน + บันทึกสิ่งที่แก้ + push → เว็บอัปเดตเอง

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$RepoRoot    = Split-Path -Parent $PSScriptRoot
$VersionFile = Join-Path $RepoRoot 'js\version.js'
$Changelog   = Join-Path $RepoRoot 'CHANGELOG.md'
$Branch      = 'main'
$Utf8NoBom   = New-Object System.Text.UTF8Encoding $false

Set-Location $RepoRoot

# ---------------- ตัวช่วย ----------------
function Write-Title([string]$t) { Write-Host ''; Write-Host "=== $t ===" -ForegroundColor Cyan }
function Write-Ok([string]$t)    { Write-Host "  [OK] $t" -ForegroundColor Green }
function Write-Warn2([string]$t) { Write-Host "  [!] $t" -ForegroundColor Yellow }
function Write-Err2([string]$t)  { Write-Host "  [X] $t" -ForegroundColor Red }

# รัน git แล้วคืนผลลัพธ์เป็นข้อความ (ไม่หยุดสคริปต์เมื่อ git แจ้ง error)
function Invoke-Git {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$GitArgs)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = & git -c core.quotepath=false -c i18n.logOutputEncoding=utf-8 @GitArgs 2>&1 | ForEach-Object { "$_" }
        $script:GitExit = $LASTEXITCODE
    } finally { $ErrorActionPreference = $prev }
    return ($out -join "`n")
}

function Test-Prerequisites {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        Write-Err2 'ไม่พบโปรแกรม Git — ติดตั้งจาก https://git-scm.com/download/win แล้วเปิดเมนูนี้ใหม่'
        return $false
    }
    Invoke-Git rev-parse --is-inside-work-tree | Out-Null
    if ($script:GitExit -ne 0) {
        Write-Err2 'โฟลเดอร์นี้ยังไม่ได้เชื่อมกับ GitHub'
        Write-Host  '      ให้ดาวน์โหลดโปรแกรมด้วยคำสั่ง git clone ตามคู่มือ CONTRIBUTING.md'
        return $false
    }
    # R0: เปิดระบบตรวจกฎ (program-rules.json) ในเครื่องนี้
    Invoke-Git config core.hooksPath .githooks | Out-Null
    $name  = Invoke-Git config user.name
    $email = Invoke-Git config user.email
    if (-not $name -or -not $email) {
        Write-Warn2 'ยังไม่ได้ตั้งชื่อผู้แก้ไขสำหรับ Git (ตั้งครั้งเดียว)'
        if (-not $name)  { $n = Read-Host '  ชื่อของคุณ (ภาษาอังกฤษ)'; Invoke-Git config user.name  $n | Out-Null }
        if (-not $email) { $e = Read-Host '  อีเมลที่ใช้กับ GitHub';  Invoke-Git config user.email $e | Out-Null }
    }
    return $true
}

function Get-VersionFromText([string]$text) {
    if ($text -match "version:\s*'([0-9]+\.[0-9]+\.[0-9]+)'") { return $Matches[1] }
    return $null
}

function Get-LocalVersion {
    if (-not (Test-Path $VersionFile)) { return $null }
    return Get-VersionFromText ([System.IO.File]::ReadAllText($VersionFile, [System.Text.Encoding]::UTF8))
}

function Get-RemoteVersion {
    $txt = Invoke-Git show "origin/${Branch}:js/version.js"
    if ($script:GitExit -ne 0) { return $null }
    return Get-VersionFromText $txt
}

function Update-Remote {
    Write-Host '  กำลังเชื่อมต่อ GitHub...' -ForegroundColor DarkGray
    $out = Invoke-Git fetch origin --tags --prune
    if ($script:GitExit -ne 0) {
        Write-Err2 'เชื่อมต่อ GitHub ไม่ได้ (เช็คอินเทอร์เน็ต หรือสิทธิ์เข้าถึง repo)'
        Write-Host "      $out" -ForegroundColor DarkGray
        return $false
    }
    return $true
}

function Get-SyncState {
    $counts = Invoke-Git rev-list --left-right --count "HEAD...origin/$Branch"
    $ahead = 0; $behind = 0
    if ($script:GitExit -eq 0 -and $counts -match '(\d+)\s+(\d+)') { $ahead = [int]$Matches[1]; $behind = [int]$Matches[2] }
    $dirty = Invoke-Git status --porcelain
    return [pscustomobject]@{ Ahead = $ahead; Behind = $behind; Dirty = $dirty }
}

function Show-Changes([string]$porcelain) {
    foreach ($line in ($porcelain -split "`n")) {
        if (-not $line.Trim()) { continue }
        $code = $line.Substring(0, 2).Trim(); $file = $line.Substring(3)
        $label = switch -Regex ($code) { '\?' { 'ไฟล์ใหม่' } 'D' { 'ลบ' } 'A' { 'เพิ่ม' } 'R' { 'เปลี่ยนชื่อ' } default { 'แก้ไข' } }
        Write-Host ("    - {0,-10} {1}" -f $label, $file)
    }
}

# ---------------- 1) ตรวจสอบเวอร์ชัน ----------------
function Show-Status {
    Write-Title 'ตรวจสอบเวอร์ชัน'
    if (-not (Update-Remote)) { return }
    $local  = Get-LocalVersion
    $remote = Get-RemoteVersion
    $st     = Get-SyncState

    Write-Host ("  เวอร์ชันในเครื่อง : v{0}" -f $local)
    Write-Host ("  เวอร์ชันใน GitHub : v{0}" -f $remote)
    Write-Host ''

    if ($st.Behind -gt 0) {
        Write-Warn2 "ใน GitHub มีการแก้ไขใหม่ $($st.Behind) ครั้ง ที่เครื่องนี้ยังไม่มี → ใช้เมนู 2 ดึงมาก่อนแก้"
        $log = Invoke-Git log --date=format:'%Y-%m-%d %H:%M' --pretty=format:'    %ad  %an  %s' "HEAD..origin/$Branch" -n 15
        Write-Host $log
    } else {
        Write-Ok 'โค้ดในเครื่องเป็นล่าสุดแล้ว'
    }
    if ($st.Ahead -gt 0) { Write-Warn2 "มีการบันทึก $($st.Ahead) ครั้งในเครื่องที่ยังไม่ได้ส่งขึ้น GitHub → ใช้เมนู 3" }
    if ($st.Dirty) {
        Write-Warn2 'มีไฟล์ที่แก้ไว้ในเครื่อง ยังไม่ได้ส่งขึ้น Git:'
        Show-Changes $st.Dirty
    } elseif ($st.Ahead -eq 0) {
        Write-Ok 'ไม่มีไฟล์ค้างแก้ในเครื่อง'
    }
}

# ---------------- 2) ดึงเวอร์ชันล่าสุด ----------------
function Invoke-Pull {
    Write-Title 'ดึงเวอร์ชันล่าสุดจาก GitHub'
    if (-not (Update-Remote)) { return $false }
    $st = Get-SyncState
    if ($st.Behind -eq 0) { Write-Ok "เป็นเวอร์ชันล่าสุดแล้ว (v$(Get-LocalVersion))"; return $true }

    if ($st.Dirty) {
        Write-Warn2 'มีไฟล์ที่คุณแก้ค้างไว้ — ระบบจะพักไว้ชั่วคราว ดึงของใหม่ แล้วใส่การแก้ของคุณกลับคืน'
    }
    $before = Get-LocalVersion
    $out = Invoke-Git pull --rebase --autostash origin $Branch
    if ($script:GitExit -ne 0) {
        Write-Err2 'ดึงไม่สำเร็จ — มีคนแก้ไฟล์เดียวกับคุณในจุดเดียวกัน (conflict)'
        Write-Host "      $out" -ForegroundColor DarkGray
        Invoke-Git rebase --abort | Out-Null
        Write-Warn2 'ยกเลิกการดึงแล้ว ไฟล์ของคุณยังอยู่ครบ — ติดต่อผู้ดูแลโปรแกรมเพื่อช่วยรวมโค้ด'
        return $false
    }
    Write-Ok ("อัปเดตแล้ว: v{0} → v{1}" -f $before, (Get-LocalVersion))
    return $true
}

# ---------------- 3) ส่งการแก้ไขขึ้น Git ----------------
function Get-NextVersion([string]$v, [string]$kind) {
    $p = $v.Split('.') | ForEach-Object { [int]$_ }
    switch ($kind) {
        'major' { return "$($p[0] + 1).0.0" }
        'minor' { return "$($p[0]).$($p[1] + 1).0" }
        default { return "$($p[0]).$($p[1]).$($p[2] + 1)" }
    }
}

function ConvertTo-JsString([string]$s) {
    return "'" + ($s -replace '\\', '\\' -replace "'", "\'" -replace "`r|`n", ' ') + "'"
}

function Write-VersionFile([string]$version, [string[]]$notes) {
    $date = Get-Date -Format 'yyyy-MM-dd'
    $noteLines = ($notes | ForEach-Object { '    ' + (ConvertTo-JsString $_) }) -join ",`n"
    $content = @"
/* เวอร์ชันของโปรแกรม "เก็บครบ"
 * ไฟล์นี้ถูกเขียนใหม่อัตโนมัติโดย UPDATE.bat (เมนู 3: ส่งการแก้ไขขึ้น Git)
 * ถ้าแก้เอง: เปลี่ยน version ทุกครั้งที่ส่งขึ้น Git (รูปแบบ X.Y.Z)
 */
window.KEPKROB_VERSION = {
  version: '$version',
  date: '$date',
  notes: [
$noteLines
  ]
};
"@
    [System.IO.File]::WriteAllText($VersionFile, ($content -replace "`r`n", "`n"), $Utf8NoBom)

    $author = Invoke-Git config user.name
    $entry  = "## v$version — $date ($author)`n" + (($notes | ForEach-Object { "- $_" }) -join "`n") + "`n`n"
    $old = ''
    if (Test-Path $Changelog) { $old = [System.IO.File]::ReadAllText($Changelog, [System.Text.Encoding]::UTF8) }
    $head = "# ประวัติการแก้ไข เก็บครบ`n`n"
    $body = $old -replace '^# [^\n]*\n+', ''
    [System.IO.File]::WriteAllText($Changelog, $head + $entry + $body, $Utf8NoBom)
}

function Invoke-Publish {
    Write-Title 'ส่งการแก้ไขขึ้น Git'
    if (-not (Update-Remote)) { return }
    $st = Get-SyncState
    if (-not $st.Dirty -and $st.Ahead -eq 0) { Write-Ok 'ไม่มีอะไรเปลี่ยน — ยังไม่ได้แก้ไฟล์ใด ๆ'; return }

    # ต้องมีของล่าสุดก่อน ไม่งั้น push จะถูกปฏิเสธ
    if ($st.Behind -gt 0) {
        Write-Warn2 'มีคนส่งการแก้ไขขึ้นไปก่อนหน้า — ดึงของล่าสุดมารวมก่อน'
        if (-not (Invoke-Pull)) { return }
        $st = Get-SyncState
    }

    if ($st.Dirty) {
        Write-Host '  ไฟล์ที่จะส่ง:'
        Show-Changes $st.Dirty
    }

    $cur = Get-LocalVersion
    Write-Host ''
    Write-Host "  เวอร์ชันปัจจุบัน v$cur — การแก้ครั้งนี้เป็นแบบไหน?"
    Write-Host ("    1) แก้บั๊ก / ปรับเล็กน้อย   → v{0}" -f (Get-NextVersion $cur 'patch'))
    Write-Host ("    2) เพิ่มความสามารถใหม่     → v{0}" -f (Get-NextVersion $cur 'minor'))
    Write-Host ("    3) เปลี่ยนแปลงใหญ่          → v{0}" -f (Get-NextVersion $cur 'major'))
    Write-Host  '    0) ยกเลิก'
    $c = Read-Host '  เลือก (Enter = 1)'
    switch ($c) { '0' { Write-Warn2 'ยกเลิกแล้ว'; return } '2' { $kind = 'minor' } '3' { $kind = 'major' } default { $kind = 'patch' } }
    $new = Get-NextVersion $cur $kind

    Write-Host ''
    Write-Host '  สรุปสิ่งที่แก้ (พิมพ์ทีละบรรทัด กด Enter บรรทัดว่างเมื่อเสร็จ):'
    $notes = @()
    while ($true) {
        $line = Read-Host '   -'
        if (-not $line.Trim()) { break }
        $notes += $line.Trim()
    }
    if ($notes.Count -eq 0) { Write-Warn2 'ต้องเขียนสรุปอย่างน้อย 1 บรรทัด — ยกเลิกแล้ว'; return }

    Write-Host ''
    $ok = Read-Host "  ยืนยันส่ง v$new ขึ้น GitHub? (y/N)"
    if ($ok -notmatch '^(y|Y|yes)$') { Write-Warn2 'ยกเลิกแล้ว ไฟล์ที่แก้ยังอยู่ในเครื่องครบ'; return }

    Write-VersionFile $new $notes

    $msgFile = [System.IO.Path]::GetTempFileName()
    $msg = "v${new}: $($notes[0])`n`n" + (($notes | ForEach-Object { "- $_" }) -join "`n") + "`n"
    [System.IO.File]::WriteAllText($msgFile, $msg, $Utf8NoBom)

    Invoke-Git add -A | Out-Null
    $out = Invoke-Git commit -F $msgFile
    Remove-Item $msgFile -Force -Confirm:$false -ErrorAction SilentlyContinue
    if ($script:GitExit -ne 0) { Write-Err2 'บันทึก (commit) ไม่สำเร็จ'; Write-Host "      $out"; return }
    Invoke-Git tag -a "v$new" -m "v$new" | Out-Null

    $out = Invoke-Git push origin "HEAD:$Branch" --follow-tags
    if ($script:GitExit -ne 0) {
        Write-Err2 'ส่งขึ้น GitHub ไม่สำเร็จ'
        Write-Host "      $out" -ForegroundColor DarkGray
        if ($out -match '403|denied|permission') { Write-Warn2 'บัญชีของคุณยังไม่มีสิทธิ์แก้ repo นี้ — ขอให้ผู้ดูแลเชิญเป็น Collaborator' }
        else { Write-Warn2 'การแก้ถูกบันทึกในเครื่องแล้ว ลองเมนู 3 ใหม่อีกครั้งเมื่อพร้อม' }
        return
    }
    Write-Ok "ส่ง v$new ขึ้น GitHub แล้ว — เว็บจะอัปเดตเองภายใน 1–2 นาที"
    $url = Get-SiteUrl
    if ($url) { Write-Host "      เว็บไซต์: $url" }
}

# ---------------- 4) ทดสอบในเครื่อง ----------------
function Start-LocalTest {
    Write-Title 'เปิดทดสอบในเครื่อง'
    $py = Get-Command python -ErrorAction SilentlyContinue
    if (-not $py) { $py = Get-Command py -ErrorAction SilentlyContinue }
    if (-not $py) { Write-Err2 'ไม่พบ Python — เปิดไฟล์ index.html ด้วยการดับเบิลคลิกแทนได้'; return }
    $port = 8080
    Start-Process -FilePath $py.Source -ArgumentList @('-m', 'http.server', "$port", '--bind', '127.0.0.1') -WorkingDirectory $RepoRoot
    Start-Sleep -Seconds 1
    Start-Process "http://localhost:$port/"
    Write-Ok "เปิด http://localhost:$port/ แล้ว (ปิดหน้าต่างดำที่เด้งขึ้นมาเมื่อทดสอบเสร็จ)"
}

# ---------------- 5) ประวัติ / 6) เว็บไซต์ ----------------
function Show-History {
    Write-Title 'ประวัติการแก้ไขล่าสุด'
    $log = Invoke-Git log --date=format:'%Y-%m-%d' --pretty=format:'  %ad  %<(14,trunc)%an  %s' -n 20
    Write-Host $log
}

function Get-SiteUrl {
    $remote = Invoke-Git remote get-url origin
    if ($remote -match 'github\.com[:/]([^/]+)/([^/.]+)') {
        return "https://$($Matches[1].ToLower()).github.io/$($Matches[2])/"
    }
    return $null
}

function Open-Site {
    $url = Get-SiteUrl
    $remote = Invoke-Git remote get-url origin
    if ($remote -match 'github\.com[:/]([^/]+)/([^/.]+)') { $repo = "https://github.com/$($Matches[1])/$($Matches[2])" }
    if ($url)  { Start-Process $url;  Write-Ok "เว็บไซต์: $url" }
    if ($repo) { Start-Process $repo; Write-Ok "หน้า repo: $repo" }
}

# ---------------- เมนูหลัก ----------------
if (-not (Test-Prerequisites)) { Read-Host 'กด Enter เพื่อปิด'; exit 1 }

while ($true) {
    $v = Get-LocalVersion
    Write-Host ''
    Write-Host '==========================================' -ForegroundColor DarkCyan
    Write-Host "   เมนูอัปเดตโปรแกรม เก็บครบ  (v$v)" -ForegroundColor White
    Write-Host '==========================================' -ForegroundColor DarkCyan
    Write-Host '  1) ตรวจสอบเวอร์ชัน (มีใครแก้อะไรใน GitHub ไหม)'
    Write-Host '  2) ดึงเวอร์ชันล่าสุดมาที่โฟลเดอร์นี้'
    Write-Host '  3) ส่งการแก้ไขขึ้น Git (เพิ่มเลขเวอร์ชันให้อัตโนมัติ)'
    Write-Host '  4) เปิดทดสอบในเครื่อง'
    Write-Host '  5) ดูประวัติการแก้ไข'
    Write-Host '  6) เปิดเว็บไซต์ / หน้า GitHub'
    Write-Host '  0) ออก'
    $choice = Read-Host 'เลือกเมนู'
    try {
        switch ($choice) {
            '1' { Show-Status }
            '2' { Invoke-Pull | Out-Null }
            '3' { Invoke-Publish }
            '4' { Start-LocalTest }
            '5' { Show-History }
            '6' { Open-Site }
            '0' { exit 0 }
            default { Write-Warn2 'กรุณาเลือก 0–6' }
        }
    } catch {
        Write-Err2 "เกิดข้อผิดพลาด: $($_.Exception.Message)"
    }
}
