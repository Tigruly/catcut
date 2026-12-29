# GUI-прогон CatCut на Windows-раннере.
# Запускает приложение, ждёт анализ и экспорт, проходит экраны горячими
# клавишами, открывает «Посты пачки» и отчёт, проверяет буфер обмена.
# Всегда возвращает 0: PASS/FAIL читает следующий шаг из gui-out/status.txt.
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
        for ($x = 0; $x -lt $bmp.Width; $x += 48) {
            for ($y = 0; $y -lt $bmp.Height; $y += 48) {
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

function Send-Keys([int]$procId, [string]$keys) {
    $ws = New-Object -ComObject WScript.Shell
    [void]$ws.AppActivate($procId)
    Start-Sleep -Milliseconds 700
    [System.Windows.Forms.SendKeys]::SendWait($keys)
    Start-Sleep -Seconds 2
}

function Start-CatCut([hashtable]$extraEnv) {
    foreach ($key in $extraEnv.Keys) {
        Set-Item -Path "Env:$key" -Value $extraEnv[$key]
    }
    $p = Start-Process -FilePath $exe -PassThru
    $deadline = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        $p.Refresh()
        if ($p.HasExited) { break }
        if ($p.MainWindowHandle -ne 0) { break }
    }
    return $p
}

function Stop-CatCut($p) {
    if ($p -and -not $p.HasExited) {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
}

function Find-NewMp4([string[]]$before) {
    $dirs = @(
        (Join-Path $env:USERPROFILE "Videos\CatCut"),
        (Join-Path $env:USERPROFILE "Movies\CatCut"),
        (Join-Path $env:TEMP "CatCut")
    )
    $found = @()
    foreach ($dir in $dirs) {
        if (Test-Path $dir) {
            $found += Get-ChildItem $dir -Recurse -Filter *.mp4 -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
        }
    }
    return ($found | Where-Object { $before -notcontains $_ } | Select-Object -First 1)
}

function List-Mp4 {
    $dirs = @(
        (Join-Path $env:USERPROFILE "Videos\CatCut"),
        (Join-Path $env:USERPROFILE "Movies\CatCut"),
        (Join-Path $env:TEMP "CatCut")
    )
    $found = @()
    foreach ($dir in $dirs) {
        if (Test-Path $dir) {
            $found += Get-ChildItem $dir -Recurse -Filter *.mp4 -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
        }
    }
    return $found
}

$p = $null
$qaDir = Join-Path $env:TEMP "catcut-qa"
try {
    Set-DesktopResolution
    # GUI включает субтитры по умолчанию. В smoke.mp4 только тон без речи.
    $video = Join-Path $env:TEMP "speech.mp4"
    if (-not (Test-Path $video)) { throw "нет тестового видео $video" }
    if (-not (Test-Path $exe)) { throw "нет exe $exe" }

    Remove-Item $qaDir -Recurse -Force -ErrorAction SilentlyContinue
    $beforeMp4 = @(List-Mp4)
    $p = Start-CatCut @{
        CATCUT_QA = "1"
        CATCUT_BOOT = "source=$video&autorun=analyze&qa=1&export=1"
        CATCUT_START = "view=export"
    }
    if ($p.HasExited) { throw "CatCut завершился сразу после старта (код $($p.ExitCode))" }
    if ($p.MainWindowHandle -eq 0) { $problems += "окно CatCut не появилось за 45 с" }
    Start-Sleep -Seconds 6
    Save-Shot "01-start"

    $analysis = Join-Path $qaDir "analysis.json"
    $deadline = (Get-Date).AddSeconds(180)
    while (-not (Test-Path $analysis) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        $p.Refresh()
        if ($p.HasExited) { break }
    }
    if ($p.HasExited) { throw "CatCut упал во время анализа (код $($p.ExitCode))" }
    $platformFile = Join-Path $qaDir "platform.json"
    if (Test-Path $platformFile) {
        try {
            $plat = (Get-Content $platformFile -Raw) | ConvertFrom-Json
            "platform: $($plat.platform) · mod=$($plat.mod)" | Add-Content (Join-Path $out "notes.txt")
            if ($plat.mod -ne "Ctrl") { $problems += "на Windows подсказки показывают $($plat.mod), а не Ctrl" }
        } catch {
            $problems += "platform.json не парсится"
        }
    } else {
        $problems += "нет platform.json: не проверить подсказки Ctrl"
    }
    if (-not (Test-Path $analysis)) {
        $problems += "анализ не дошёл до qa-дампа за 180 с"
    } else {
        try {
            $json = (Get-Content $analysis -Raw) | ConvertFrom-Json
            if (-not $json.analysis.moments -or $json.analysis.moments.Count -eq 0) {
                $problems += "анализ вернул 0 моментов"
            }
        } catch {
            $problems += "analysis.json не парсится: $($_.Exception.Message)"
        }
    }

    $export = Join-Path $qaDir "export.json"
    $deadline = (Get-Date).AddSeconds(240)
    while (-not (Test-Path $export) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 3
        $p.Refresh()
        if ($p.HasExited) { break }
    }
    if ($p.HasExited) { throw "CatCut упал во время экспорта (код $($p.ExitCode))" }
    if (-not (Test-Path $export)) {
        $problems += "экспорт не дошёл до qa-дампа за 240 с"
    } else {
        $result = Get-Content $export -Raw | ConvertFrom-Json
        if ($result.error) { $problems += "ошибка экспорта: $($result.error)" }
    }
    $newMp4 = Find-NewMp4 $beforeMp4
    if (-not $newMp4) {
        $problems += "после экспорта не появился mp4"
    } else {
        "exported: $newMp4" | Add-Content (Join-Path $out "notes.txt")
    }
    Start-Sleep -Seconds 2
    Save-Shot "02-export-done"

    Send-Keys $p.Id "^3"
    Save-Shot "03-moments"
    Send-Keys $p.Id "^5"
    Save-Shot "04-composition"
    Send-Keys $p.Id "^4"
    Save-Shot "05-editor"
    Send-Keys $p.Id "^1"
    Save-Shot "06-projects"
    Send-Keys $p.Id "^7"
    Save-Shot "07-settings"

    Stop-CatCut $p

    # Трекинг лица: на Windows должен работать встроенный детектор
    # (Windows.Media.FaceAnalysis), а не молчащий тумблер.
    $faceVideo = Join-Path $env:TEMP "face.mp4"
    if (Test-Path $faceVideo) {
        Remove-Item (Join-Path $qaDir "face.json") -Force -ErrorAction SilentlyContinue
        $p = Start-CatCut @{
            CATCUT_QA = "1"
            CATCUT_BOOT = "source=$faceVideo&qa=1&face=1"
            CATCUT_START = "view=composition&tab=crop"
        }
        if ($p.HasExited) {
            $problems += "CatCut не открыл ролик с лицом"
        } else {
            $faceJson = Join-Path $qaDir "face.json"
            $deadline = (Get-Date).AddSeconds(240)
            while (-not (Test-Path $faceJson) -and (Get-Date) -lt $deadline) {
                Start-Sleep -Seconds 3
                $p.Refresh()
                if ($p.HasExited) { break }
            }
            if (-not (Test-Path $faceJson)) {
                $problems += "детектор лиц не дал qa-дамп за 240 с"
            } else {
                try {
                    $face = (Get-Content $faceJson -Raw) | ConvertFrom-Json
                    "face: available=$($face.available) coverage=$($face.faceCoveragePct) points=$($face.points.Count)" | Add-Content (Join-Path $out "notes.txt")
                    if (-not $face.available) {
                        $problems += "детектор лиц недоступен на Windows"
                    } elseif ($face.faceCoveragePct -le 0 -or $face.points.Count -lt 2) {
                        $problems += "детектор лиц не нашёл лицо на тестовом ролике"
                    }
                } catch {
                    $problems += "face.json не парсится: $($_.Exception.Message)"
                }
            }
            Start-Sleep -Seconds 2
            Save-Shot "12-face-tracking"
            Stop-CatCut $p
        }
    } else {
        $problems += "нет face.mp4 для проверки трекинга"
    }

    # Проект автосохранился — берём самый свежий, чтобы открыть посты и отчёт.
    $projects = Join-Path $env:APPDATA "app.catcut\projects"
    $projectId = $null
    if (Test-Path $projects) {
        $latest = Get-ChildItem $projects -Filter *.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($latest) { $projectId = $latest.BaseName }
    }

    if ($projectId) {
        $p = Start-CatCut @{
            CATCUT_BOOT = "project=$projectId"
            CATCUT_START = "view=export&posts=1"
        }
        if ($p.HasExited) {
            $problems += "CatCut не открыл проект $projectId (код $($p.ExitCode))"
        } else {
            Start-Sleep -Seconds 5
            Save-Shot "08-posts"
            Stop-CatCut $p

            Set-Clipboard -Value ""
            $p = Start-CatCut @{
                CATCUT_BOOT = "project=$projectId"
                CATCUT_START = "view=export&modal=report"
            }
            if ($p.HasExited) {
                $problems += "CatCut не открыл отчёт по проекту $projectId"
            } else {
                Start-Sleep -Seconds 4
                Save-Shot "09-report"
                # textarea в фокусе — Tab на «Скопировать отчёт», Enter.
                Send-Keys $p.Id "{TAB}"
                Send-Keys $p.Id "{ENTER}"
                Start-Sleep -Seconds 3
                $clip = Get-Clipboard -Raw
                if (-not $clip -or $clip -notmatch "CatCut \d+\.\d+\.\d+" -or $clip -notmatch "── Система ──" -or $clip -notmatch "GPU:") {
                    $problems += "клипборд отчёта пуст или без CPU/GPU: $($clip.Length) символов"
                } else {
                    "report clipboard: $($clip.Length) chars" | Add-Content (Join-Path $out "notes.txt")
                    $clip | Set-Content (Join-Path $out "report-clipboard.txt") -Encoding utf8
                }
                # Ещё Tab → «Скопировать логи», Enter.
                Send-Keys $p.Id "{TAB}"
                Send-Keys $p.Id "{ENTER}"
                Start-Sleep -Seconds 3
                $logs = Get-Clipboard -Raw
                if (-not $logs -or $logs -notmatch "\[info\]") {
                    $problems += "клипборд логов пуст или без строк [info]"
                } else {
                    "logs clipboard: $($logs.Length) chars" | Add-Content (Join-Path $out "notes.txt")
                }
                Stop-CatCut $p

                # Маленькое окно (как на 1366x768 ноутбуке): интерфейс не должен
                # разваливаться, а окно — вылезать за экран.
                $p = Start-CatCut @{
                    CATCUT_BOOT = "project=$projectId"
                    CATCUT_START = "view=composition"
                    CATCUT_WINDOW = "1100x700"
                }
                if ($p.HasExited) {
                    $problems += "CatCut не открылся в окне 1100x700"
                } else {
                    Start-Sleep -Seconds 5
                    Save-Shot "10-small-window"
                    Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class WinRect {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
}
"@
                    $rect = New-Object RECT
                    if ([WinRect]::GetWindowRect($p.MainWindowHandle, [ref]$rect)) {
                        "window rect: $($rect.Left),$($rect.Top)-$($rect.Right),$($rect.Bottom)" | Add-Content (Join-Path $out "notes.txt")
                        $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
                        if ($rect.Left -lt 0 -or $rect.Top -lt 0 -or $rect.Right -gt $screen.Width -or $rect.Bottom -gt $screen.Height) {
                            $problems += "окно вылезает за экран: $($rect.Left),$($rect.Top)-$($rect.Right),$($rect.Bottom) при экране $($screen.Width)x$($screen.Height)"
                        }
                    }
                    Stop-CatCut $p

                    # Экран «Кадр»: на Windows должно быть честное «слежение
                    # недоступно» вместо молчащего тумблера.
                    $p = Start-CatCut @{
                        CATCUT_BOOT = "project=$projectId"
                        CATCUT_START = "view=composition&tab=crop"
                    }
                    if (-not $p.HasExited) {
                        Start-Sleep -Seconds 5
                        Save-Shot "11-crop"
                        Stop-CatCut $p
                    }
                }
            }
        }
    } else {
        $problems += "не нашёл автосохранённый проект для проверки постов и отчёта"
    }
} catch {
    $problems += "исключение: $($_.Exception.Message)"
} finally {
    Stop-CatCut $p
    $log = Join-Path $env:APPDATA "app.catcut\logs\catcut.log"
    if (Test-Path $log) { Copy-Item $log (Join-Path $out "catcut.log") -Force }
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
