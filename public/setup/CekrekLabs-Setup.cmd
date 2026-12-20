@echo off
rem CekrekLabs booth setup for Windows 10/11. Double-click once per laptop.
rem The PowerShell below the marker installs the camera USB driver, allows the
rem CekrekLabs website to use the cameras in Chrome, prepares the photo printer
rem and puts a CekrekLabs icon on the desktop. Safe to run again.
setlocal
set "CEKREK_SELF=%~f0"
set "CEKREK_MODE=user"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:CEKREK_SELF); & ([scriptblock]::Create($s.Substring($s.IndexOf('#PS'+'BEGIN'))))"
echo.
pause
exit /b

#PSBEGIN
$ErrorActionPreference = 'Stop'
$Site = 'https://cekreklabs.lab-ilkom.my.id'
$DataDir = Join-Path $env:ProgramData 'CekrekLabs'
$ResultFile = Join-Path $DataDir 'setup-result.txt'
$CatalogName = 'cekreklabs-camera.cat'

# WinUSB lets Chrome talk to the cameras. winusb.sys itself ships with Windows.
$Inf = @'
[Version]
Signature="$Windows NT$"
Class=USBDevice
ClassGuid={88BAE032-5A81-49f0-BC3D-A4FF138216D6}
Provider=%Provider%
CatalogFile=cekreklabs-camera.cat
DriverVer=12/01/2026,1.0.0.0
PnpLockdown=1

[Manufacturer]
%Provider%=Cameras,NTamd64,NTarm64

[Cameras.NTamd64]
%Canon%=Camera_Install,USB\VID_04A9&PID_32A0
%Sony%=Camera_Install,USB\VID_054C&PID_094E

[Cameras.NTarm64]
%Canon%=Camera_Install,USB\VID_04A9&PID_32A0
%Sony%=Camera_Install,USB\VID_054C&PID_094E

[Camera_Install]
Include=winusb.inf
Needs=WINUSB.NT

[Camera_Install.Services]
Include=winusb.inf
Needs=WINUSB.NT.Services

[Camera_Install.HW]
AddReg=Camera_AddReg

[Camera_AddReg]
HKR,,DeviceInterfaceGUIDs,0x10000,"{6B1F3C52-9D0E-4C0B-8A55-3E1B7C2F4D90}"

[Strings]
Provider="CekrekLabs"
Canon="Canon EOS M10 (CekrekLabs)"
Sony="Sony a6000 PC Remote (CekrekLabs)"
'@

function Install-CameraDriver {
  $installed = Select-String -Path "$env:windir\INF\oem*.inf" -SimpleMatch $CatalogName -List -ErrorAction SilentlyContinue
  if ($installed) {
    & pnputil.exe /scan-devices | Out-Null
    return
  }
  $work = Join-Path $DataDir ('driver-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  $infPath = Join-Path $work 'cekreklabs-camera.inf'
  $catPath = Join-Path $work $CatalogName
  [IO.File]::WriteAllText($infPath, $Inf, [Text.Encoding]::ASCII)

  # The catalog is built outside the folder it describes, so it does not list itself.
  $catTemp = "$work.cat"
  New-FileCatalog -Path $work -CatalogFilePath $catTemp -CatalogVersion 2.0 | Out-Null
  Move-Item $catTemp $catPath

  # Windows only accepts signed drivers. The key is made on this laptop, signs this one
  # file and is then destroyed, so nobody can sign anything else with it.
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=CekrekLabs camera driver' `
    -CertStoreLocation Cert:\LocalMachine\My -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddYears(10)
  try {
    $public = New-Object Security.Cryptography.X509Certificates.X509Certificate2 (, $cert.RawData)
    foreach ($name in 'Root', 'TrustedPublisher') {
      $store = New-Object Security.Cryptography.X509Certificates.X509Store $name, 'LocalMachine'
      $store.Open('ReadWrite')
      $store.Add($public)
      $store.Close()
    }
    $signature = Set-AuthenticodeSignature -FilePath $catPath -Certificate $cert -HashAlgorithm SHA256
    if ($signature.Status -ne 'Valid') { throw "tanda tangan driver: $($signature.StatusMessage)" }
  } finally {
    Remove-Item "Cert:\LocalMachine\My\$($cert.Thumbprint)" -DeleteKey
  }

  $output = & pnputil.exe /add-driver $infPath /install
  # 259: added, but no camera is connected yet. 3010: added, restart needed.
  if ($LASTEXITCODE -notin 0, 259, 3010) {
    throw "pnputil $LASTEXITCODE`: $($output -join ' ')"
  }
  Remove-Item $work -Recurse -Force
}

function Set-ChromePermissions {
  $key = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
  if (-not (Test-Path $key)) { New-Item $key -Force | Out-Null }
  $usb = '[{"devices":[{"vendor_id":1193,"product_id":12960},{"vendor_id":1356,"product_id":2382}],"urls":["' + $Site + '"]}]'
  $current = (Get-ItemProperty $key).WebUsbAllowDevicesForUrls
  if ($current -and $current -ne $usb) { throw 'laptop ini sudah punya aturan USB Chrome sendiri' }
  New-ItemProperty $key -Name WebUsbAllowDevicesForUrls -Value $usb -PropertyType String -Force | Out-Null

  $video = "$key\VideoCaptureAllowedUrls"
  if (-not (Test-Path $video)) { New-Item $video | Out-Null }
  $item = Get-Item $video
  $names = @($item.GetValueNames())
  if (@($names | ForEach-Object { $item.GetValue($_) }) -notcontains $Site) {
    $next = 1
    while ($names -contains "$next") { $next++ }
    New-ItemProperty $video -Name "$next" -Value $Site -PropertyType String | Out-Null
  }
}

function Find-Chrome {
  foreach ($root in 'HKCU:', 'HKLM:') {
    $path = (Get-ItemProperty "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" -ErrorAction SilentlyContinue).'(default)'
    if ($path -and (Test-Path $path)) { return $path }
  }
  throw 'Google Chrome belum terpasang. Pasang dulu dari https://www.google.com/chrome lalu jalankan file ini lagi'
}

function New-BoothShortcut {
  $chrome = Find-Chrome
  # A profile of its own: Chrome ignores these options when another window is already open.
  $userData = Join-Path $env:LOCALAPPDATA 'CekrekLabs\Chrome'
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'CekrekLabs.lnk'))
  $link.TargetPath = $chrome
  $link.Arguments = "--kiosk-printing --use-system-default-printer --no-first-run --no-default-browser-check --user-data-dir=`"$userData`" $Site/?printer=laptop"
  $link.WorkingDirectory = Split-Path $chrome
  $link.Description = 'Photobooth CekrekLabs'
  $link.Save()
}

function Test-Is4x6($size) {
  # WPF sizes are 1/96 inch. Borderless variants can be a little larger.
  $size.Width -and $size.Height -and
    [Math]::Abs($size.Width - 384) -le 12 -and [Math]::Abs($size.Height - 576) -le 12
}

function Set-PhotoPrinter {
  $printer = Get-CimInstance Win32_Printer | Where-Object { $_.Name -like '*Smart Tank*' } |
    Sort-Object WorkOffline | Select-Object -First 1
  if (-not $printer) { throw 'HP Smart Tank belum ada di Windows. Sambungkan printernya lalu jalankan file ini lagi' }

  # Otherwise Windows makes the last used printer the default one.
  Set-ItemProperty 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Windows' LegacyDefaultPrinterMode 1 -Type DWord
  (New-Object -ComObject WScript.Network).SetDefaultPrinter($printer.Name)

  Add-Type -AssemblyName System.Printing, ReachFramework
  $queue = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($printer.Name)
  $can = $queue.GetPrintCapabilities()
  $sizes = @($can.PageMediaSizeCapability | Where-Object { Test-Is4x6 $_ } |
    Sort-Object { [Math]::Abs($_.Width - 384) + [Math]::Abs($_.Height - 576) })
  if (-not $sizes) {
    throw "$($printer.Name) belum punya ukuran 4x6. Pasang software printer dari https://support.hp.com lalu jalankan file ini lagi"
  }
  $want = New-Object System.Printing.PrintTicket
  # A 4x6 size the operator already chose may be the driver's borderless one, so keep it.
  if (-not (Test-Is4x6 $queue.UserPrintTicket.PageMediaSize)) { $want.PageMediaSize = $sizes[0] }
  $want.PageOrientation = 'Portrait'
  if ($can.PageBorderlessCapability -contains 'Borderless') { $want.PageBorderless = 'Borderless' }
  $type = 'PhotographicGlossy', 'Photographic', 'PhotographicHighGloss' |
    Where-Object { $can.PageMediaTypeCapability -contains $_ } | Select-Object -First 1
  if ($type) { $want.PageMediaType = $type }
  $quality = 'Photographic', 'High' |
    Where-Object { $can.OutputQualityCapability -contains $_ } | Select-Object -First 1
  if ($quality) { $want.OutputQuality = $quality }

  $queue.UserPrintTicket = $queue.MergeAndValidatePrintTicket($queue.UserPrintTicket, $want).ValidatedPrintTicket
  $queue.Commit()
  $queue.Refresh()
  $now = $queue.UserPrintTicket
  $borderless = if ($now.PageBorderless -eq 'Borderless') { 'tanpa tepi' } else { 'CEK SENDIRI: Borderless belum aktif' }
  if (-not (Test-Is4x6 $now.PageMediaSize)) { throw "$($printer.Name): kertas 4x6 harus dipilih sendiri di Printing preferences" }
  "$($printer.Name), kertas 4x6, $borderless, kualitas $($now.OutputQuality), jenis kertas $($now.PageMediaType)"
}

function Invoke-Step($name, [scriptblock]$action) {
  try {
    $detail = & $action
    if ($detail) { "[OK]    $name - $detail" } else { "[OK]    $name" }
  } catch {
    "[GAGAL] $name - $($_.Exception.Message)"
  }
}

if ($env:CEKREK_MODE -eq 'admin') {
  if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory $DataDir | Out-Null }
  $lines = @(
    Invoke-Step 'Driver kamera Canon M10 dan Sony a6000' { Install-CameraDriver }
    Invoke-Step 'Izin kamera di Chrome' { Set-ChromePermissions }
  )
  [IO.File]::WriteAllLines($ResultFile, [string[]]$lines)
  return
}

Write-Host 'Menyiapkan laptop untuk CekrekLabs. Klik Yes kalau Windows meminta izin.'
Write-Host ''
$report = @()
try {
  Remove-Item $ResultFile -Force -ErrorAction SilentlyContinue
  $self = $env:CEKREK_SELF.Replace("'", "''")
  $command = "`$env:CEKREK_MODE='admin'; `$s=[IO.File]::ReadAllText('$self'); & ([scriptblock]::Create(`$s.Substring(`$s.IndexOf('#PS'+'BEGIN'))))"
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden `
    -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded
  $report += Get-Content $ResultFile
} catch {
  $report += "[GAGAL] Driver dan izin Chrome - $($_.Exception.Message)"
}
$report += Invoke-Step 'Ikon CekrekLabs di desktop' { New-BoothShortcut }
$report += Invoke-Step 'Printer foto' { Set-PhotoPrinter }

foreach ($line in $report) {
  $color = if ($line.StartsWith('[OK]')) { 'Green' } else { 'Red' }
  Write-Host $line -ForegroundColor $color
}
Write-Host ''
if ($report -match '^\[GAGAL\]') {
  Write-Host 'Ada yang belum selesai. Foto layar ini dan kirim ke admin CekrekLabs.'
} else {
  Write-Host 'Selesai. Cabut dan colok lagi kamera, lalu buka ikon CekrekLabs di desktop.'
}
