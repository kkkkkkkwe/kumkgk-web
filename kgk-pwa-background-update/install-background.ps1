$ErrorActionPreference = 'Stop'
$ProjectRoot = $PSScriptRoot
$SrcDir = Join-Path $ProjectRoot 'src'
$AppPath = Join-Path $SrcDir 'App.tsx'
$HookPath = Join-Path $SrcDir 'useCustomBackground.ts'

Write-Host ''
Write-Host 'Установка функции смены фона для PWA' -ForegroundColor Cyan
Write-Host '--------------------------------------'

if (-not (Test-Path $AppPath)) {
    Write-Host 'ОШИБКА: рядом с этим установщиком не найдена папка src с файлом App.tsx.' -ForegroundColor Red
    Write-Host 'Распакуйте содержимое ZIP в корень проекта kumkgk-web и запустите УСТАНОВИТЬ.bat еще раз.' -ForegroundColor Yellow
    exit 1
}

$BaseUrl = 'https://raw.githubusercontent.com/kkkkkkkwe/kumkgk-web/main'
$TempDir = Join-Path $env:TEMP ('kgk-pwa-bg-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $TempDir | Out-Null
$NewApp = Join-Path $TempDir 'App.tsx'
$NewHook = Join-Path $TempDir 'useCustomBackground.ts'

try {
    Write-Host 'Скачиваю подготовленный файл интерфейса...' -ForegroundColor Gray
    Invoke-WebRequest -Uri "$BaseUrl/App.tsx" -OutFile $NewApp -UseBasicParsing
    Write-Host 'Скачиваю модуль сохранения выбранного фото...' -ForegroundColor Gray
    Invoke-WebRequest -Uri "$BaseUrl/useCustomBackground.ts" -OutFile $NewHook -UseBasicParsing

    $AppContent = [System.IO.File]::ReadAllText($NewApp, [System.Text.Encoding]::UTF8)
    $HookContent = [System.IO.File]::ReadAllText($NewHook, [System.Text.Encoding]::UTF8)
    if ($AppContent -notmatch "useCustomBackground" -or $AppContent -notmatch 'Custom Background Photo Modal' -or $AppContent -notmatch 'Фон приложения') {
        throw 'Проверка App.tsx не пройдена: в скачанном файле не найдена функция смены фона.'
    }
    if ($HookContent -notmatch 'handleSelectBgFile' -or $HookContent -notmatch 'clearBackground') {
        throw 'Проверка useCustomBackground.ts не пройдена.'
    }

    $BackupDir = Join-Path $env:TEMP ('kgk-pwa-bg-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    New-Item -ItemType Directory -Path $BackupDir | Out-Null
    Copy-Item $AppPath (Join-Path $BackupDir 'App.tsx') -Force
    if (Test-Path $HookPath) {
        Copy-Item $HookPath (Join-Path $BackupDir 'useCustomBackground.ts') -Force
    }

    Copy-Item $NewApp $AppPath -Force
    Copy-Item $NewHook $HookPath -Force

    Write-Host ''
    Write-Host 'ГОТОВО: файлы PWA обновлены.' -ForegroundColor Green
    Write-Host "Обновлено: src\App.tsx и src\useCustomBackground.ts" -ForegroundColor Green
    Write-Host "Резервная копия исходного App.tsx: $BackupDir" -ForegroundColor Gray
    Write-Host ''
    Write-Host 'Следующий шаг: откройте GitHub в браузере, зайдите в папку src и загрузите туда оба обновленных файла, заменив старые.' -ForegroundColor Yellow
}
catch {
    Write-Host ''
    Write-Host ('ОШИБКА: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'Исходный файл App.tsx не был заменен, пока проверка новых файлов не завершилась успешно.' -ForegroundColor Yellow
    exit 1
}
finally {
    if (Test-Path $TempDir) { Remove-Item $TempDir -Recurse -Force -ErrorAction SilentlyContinue }
}
