# CatCut 1.0.4 — macOS universal + Windows x64

## Файлы
- `CatCut-1.0.4-macos-universal.dmg` — macOS: открыть, перетащить в Applications.
- `CatCut-1.0.4-macos-universal.zip` — macOS архивом.
- `CatCut_1.0.4_x64-setup.exe` — Windows 10/11 x64: запустить, SmartScreen → «Выполнить в любом случае».
- `SHA256SUMS.txt` — контрольные суммы.

## Отчёт об ошибке в Telegram
1. Создайте бота у @BotFather и скопируйте токен.
2. В приложении: **⌘⇧R → Telegram → вставьте токен → «Подключить»**.
3. Получатель (@tigruly11) один раз пишет боту `/start`, после чего нажмите
   **«Отправить отчёт»** — уйдут описание, `logs.txt` и `report.txt`.

Проверка: `shasum -a 256 -c SHA256SUMS.txt`

## Для тех, кто скачает
Первый запуск (приложение подписано ad-hoc, без нотаризации Apple):
- правый клик по CatCut → «Открыть» → «Открыть» ещё раз;
- или один раз в Терминале: `xattr -dr com.apple.quarantine /Applications/CatCut.app`

Требования: macOS 13+, ~400 МБ. Всё локально: ffmpeg, whisper, yt-dlp внутри.

## Как выложить в общий доступ

### Вариант 1 — GitHub Releases (бесплатно, до 2 ГБ на файл)
```bash
# 1) создайте пустой репозиторий, например catcut
git init && git add . && git commit -m "CatCut 1.0.2"
git remote add origin https://github.com/<логин>/catcut.git
git push -u origin main

# 2) релиз и файлы (нужен gh: brew install gh && gh auth login)
gh release create v1.0.2 \
  "$HOME/Desktop/CatCut-release/CatCut-1.0.2-macos-universal.dmg" \
  "$HOME/Desktop/CatCut-release/CatCut-1.0.2-macos-universal.zip" \
  "$HOME/Desktop/CatCut-release/SHA256SUMS.txt" \
  --title "CatCut 1.0.2" --notes-file "$HOME/Desktop/CatCut-release/RELEASE.md"
```
Без `gh` — через веб: GitHub → репозиторий → Releases → Draft a new release → прикрепить DMG/ZIP.

### Вариант 2 — любое облако
Google Drive / Dropbox / Яндекс Диск → загрузить DMG → «Поделиться» ссылкой.
Telegram: отправить DMG в «Избранное», затем переслать.

## Если захотите настоящую подпись Apple
macOS подписан ad-hoc, Windows — без подписи: отсюда предупреждения Gatekeeper/SmartScreen.
Чтобы убрать это предупреждение, нужен Apple Developer ID ($99/год) и нотаризация:
```bash
# после покупки сертификата
export APPLE_SIGNING_IDENTITY="Developer ID Application: Имя (TEAMID)"
APPLE_ID="you@example.com" APPLE_PASSWORD="app-specific-password" APPLE_TEAM_ID="TEAMID" \
  npx @tauri-apps/cli@2 build --config app/src-tauri/tauri.conf.json \
    --target universal-apple-darwin --bundles app,dmg
```
