# GUI-прогон CatCut на Windows-раннере: запускает приложение, проходит экраны,
# снимает скриншоты и складывает логи в gui-out. Возвращает 0 всегда —
# решение PASS/FAIL читает следующий шаг из gui-out/status.txt.
$ErrorActionPreference = "Stop"
$root = (Get-Location).Path
$exe = Join-Path $root "app\src-tauri\target\release\catcut.exe"
$out = Join-Path $root "gui-out"
New-Item -ItemType Directory -Force $out | Out-Null
$statusFile = Join-Path $out "status.txt"
$problems = @()
$shots = @()

function Set-DesktopResolution {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Display {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields; public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType;
    public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll")] public static extern int ChangeDisplaySettings(ref DEVMODE devMode, int flags);
}
"@
    foreach ($size in @(@(1920, 1080), @(1600, 900))) {
        $dm = New-Object Display+DEVMODE
        $dm.dmSize = [System.Runtime.InteropServices.Marshal]::SizeOf($dm)
        $dm.dmPelsWidth = $size[0]
        $dm.dmPelsHeight = $size[1]
        $dm.dmFields = 0x80000 -bor 0x100000
        [void][Display]::ChangeDisplaySettings([ref]$dm, 0)
        Start-Sleep -Milliseconds 600
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        if ($b.Width -ge 1600) { return }
    }
}

function Save-Shot([string]$name) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $path = Join-Path $out "$name.png"
    $bmp.Save($path)
    $g.Dispose()
    $bmp.Dispose()
    $script:shots += $path
}

function Test-BlackShot([string]$path) {
    Add-Type -AssemblyName System.Drawing
    try {
        $bmp = [System.Drawing.Bitmap]::FromFile($path)
        $total = 0.0
        $count = 0
        for ($x = 0; $x -lt $bmp.Width; $x += 40) {
            for ($y = 0; $y -lt $bmp.Height; $y += 40) {
                $c = $bmp.GetPixel($x, $y)
                $total += ($c.R + $c.G + $c.B) / 3.0
                $count += 1
            }
        }
        $bmp.Dispose()
        if ($count -eq 0) { return $true }
        return (($total / $count) -lt 8)
    } catch {
        return $true
    }
}

function Send-Hotkey([string]$keys) {
    $ws = New-Object -ComObject WScript.Shell
    [void]$ws.AppActivate($script:proc.Id)
    Start-Sleep -Milliseconds 700
    [System.Windows.Forms.SendKeys]::SendWait($keys)
    Start-Sleep -Seconds 2
}

$proc = $null
try {
    Set-DesktopResolution
    $video = Join-Path $env:TEMP "smoke.mp4"
    if (-not (Test-Path $video)) {
        throw "нет тестового видео $video (его готовит предыдущий шаг)"
    }
    if (-not (Test-Path $exe)) {
        throw "нет exe $exe"
    }

    Remove-Item (Join-Path $env:TEMP "catcut-qa") -Recurse -Force -ErrorAction SilentlyContinue
    $env:CATCUT_QA = "1"
    $env:CATCUT_BOOT = "source=$video&autorun=analyze&qa=1"
    $env:CATCUT_START = "view=source"

    $proc = Start-Process -FilePath $exe -PassThru
    $deadline = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        $proc.Refresh()
        if ($proc.HasExited) { break }
        if ($proc.MainWindowHandle -ne 0) { break }
    }
    if ($proc.HasExited) {
        throw "CatCut завершился сразу после старта (код $($proc.ExitCode))"
    }
    if ($proc.MainWindowHandle -eq 0) {
        $problems += "окно CatCut не появилось за 45 с"
    }
    Start-Sleep -Seconds 8
    Save-Shot "01-source"

    $analysis = Join-Path $env:TEMP "catcut-qa\analysis.json"
    $deadline = (Get-Date).AddSeconds(180)
    while (-not (Test-Path $analysis) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        $proc.Refresh()
        if ($proc.HasExited) { break }
    }
    if ($proc.HasExited) {
        throw "CatCut упал во время анализа (код $($proc.ExitCode))"
    }
    if (-not (Test-Path $analysis)) {
        $problems += "анализ не дошёл до qa-дампа за 180 с"
    } else {
        $body = Get-Content $analysis -Raw
        try {
            $json = $body | ConvertFrom-Json
            if (-not $json.analysis.moments -or $json.analysis.moments.Count -eq 0) {
                $problems += "анализ вернул 0 моментов"
            }
        } catch {
            $problems += "analysis.json не парсится: $($_.Exception.Message)"
        }
    }

    Send-Hotkey "^3"
    Save-Shot "02-moments"
    Send-Hotkey "^5"
    Save-Shot "03-composition"
    Send-Hotkey "^6"
    Save-Shot "04-export"
    Send-Hotkey "^4"
    Save-Shot "05-editor"
    Send-Hotkey "^1"
    Save-Shot "06-projects"
    Send-Hotkey "^2"
    Save-Shot "07-source"

    # Экспорт через UI: Ctrl+E, ждём готовый mp4.
    $outDir = Join-Path $env:USERPROFILE "Movies\CatCut"
    $before = @()
    if (Test-Path $outDir) {
        $before = Get-ChildItem $outDir -Recurse -Filter *.mp4 -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
    }
    Send-Hotkey "^e"
    $deadline = (Get-Date).AddSeconds(180)
    $newMp4 = $null
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 3
        $proc.Refresh()
        if ($proc.HasExited) { break }
        $now = @()
        if (Test-Path $outDir) {
            $now = Get-ChildItem $outDir -Recurse -Filter *.mp4 -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
        }
        $newMp4 = $now | Where-Object { $before -notcontains $_ } | Select-Object -First 1
        if ($newMp4) { break }
    }
    if (-not $newMp4) {
        $problems += "экспорт через UI не дал mp4 за 180 с"
    }
    Start-Sleep -Seconds 2
    Save-Shot "08-after-export"

    if ($proc.HasExited) {
        $problems += "CatCut завершился во время прогона (код $($proc.ExitCode))"
    }
} catch {
    $problems += "исключение: $($_.Exception.Message)"
} finally {
    if ($proc -and -not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
    # Логи и qa-дампы — в артефакт даже при падении.
    $log = Join-Path $env:APPDATA "app.catcut\logs\catcut.log"
    if (Test-Path $log) {
        Copy-Item $log (Join-Path $out "catcut.log") -Force
    }
    $qaDir = Join-Path $env:TEMP "catcut-qa"
    if (Test-Path $qaDir) {
        Copy-Item (Join-Path $qaDir "*.json") $out -Force -ErrorAction SilentlyContinue
    }
    foreach ($shot in $shots) {
        if (Test-BlackShot $shot) {
            $problems += "скриншот $([System.IO.Path]::GetFileName($shot)) почти чёрный"
        }
    }
    if ($problems.Count -eq 0) {
        "PASS" | Set-Content $statusFile -Encoding utf8
    } else {
        ("FAIL`n" + ($problems -join "`n")) | Set-Content $statusFile -Encoding utf8
    }
    Write-Host "==== GUI status ===="
    Get-Content $statusFile
    Get-ChildItem $out | Select-Object Name, Length | Format-Table
}
exit 0
