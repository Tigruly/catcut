# Сборка и выпуск CatCut

Пользователям достаточно [скачать готовую версию](https://github.com/Tigruly/catcut/releases/latest). Для сборки нужны Node.js 20+, Python 3.9+, Rust stable и системные зависимости Tauri 2. На macOS установите Xcode Command Line Tools.

## Подготовка

Выполните из корня проекта.

```bash
python3 scripts/tinyasr.py
cd app/web
npm ci
npm test
npm run lint
npm run build
cd ../..
```

Скрипт загружает закреплённые исходники и модели [TinyASR](https://github.com/dkaraush/tinyasr). Контрольные суммы записаны в [манифесте](scripts/tinyasr-files.json), лицензии находятся в [docs/licenses](docs/licenses).

## macOS

Перед сборкой положите в `app/src-tauri/resources/` исполняемые файлы `ffmpeg`, `ffprobe`, `vision_scan`, `yt-dlp`, `whisper/whisper-cli` и модель `models/ggml-small-q5_1.bin`. Эти файлы не входят в Git. Можно использовать ресурсы из проверенной сборки CatCut 1.1.0, из папки `Contents/Resources` приложения. Сохраните права на исполнение.

При сборке Universal обе архитектуры должны быть у каждого инструмента. Параметр Tauri для Universal сам собирает исполняемый файл CatCut, но копирует утилиты как есть.

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cd app/src-tauri
for tool in ffmpeg ffprobe yt-dlp vision_scan whisper/whisper-cli
do
  lipo -archs "resources/$tool"
done
cargo test
npx @tauri-apps/cli@2 build --ci --target universal-apple-darwin --bundles app,dmg
cd ../..
```

Готовые файлы лежат в `app/src-tauri/target/universal-apple-darwin/release/bundle/`. Для проверки используйте ролик с речью.

```bash
APP=app/src-tauri/target/universal-apple-darwin/release/bundle/macos/CatCut.app
codesign --verify --deep --strict "$APP"
"$APP/Contents/MacOS/catcut" --selftest "$VIDEO" --subs --lang auto --outdir "$OUT"
ditto -c -k --keepParent "$APP" "$OUT/CatCut-1.1.0-macos-universal.zip"
```

Задайте `VIDEO` и `OUT` как абсолютные пути к файлу и каталогу. Проверьте DMG через `hdiutil verify`, ZIP через `unzip -tq`. По умолчанию подпись ad hoc, без нотариального заверения Apple.

## Windows

[GitHub Actions](.github/workflows/ci.yml) готовит ресурсы, собирает приложение и NSIS, запускает тесты интерфейса и ядра. Автоматический прогон проверяет экспорт, субтитры на записи с речью, работу камеры и установленное приложение. В артефакте `catcut-windows-x64` находятся EXE и журналы. Скриншоты хранятся отдельно в `catcut-windows-gui`.

## GitHub Releases

1. Сверьте версии в Cargo, Tauri и npm. Убедитесь, что у сборок один и тот же код приложения. Проверьте статус нужного коммита в Actions.
2. Соберите в одной папке дистрибутивы DMG, ZIP и EXE. Выполните в ней `shasum -a 256 *.dmg *.zip *.exe > SHA256SUMS.txt`, затем `shasum -a 256 -c SHA256SUMS.txt`.
3. Обновите [описание релиза](docs/RELEASE.md), ссылки и снимки интерфейса в [README](README.md). Создайте черновик релиза на GitHub с нужным тегом и коммитом.
4. Загрузите три дистрибутива и файл сумм. После сверки версий, размеров и SHA-256 опубликуйте релиз и проверьте ссылки со страницы проекта.

Старый `publish.sh` предназначен для первоначального выпуска 1.0.2. В нём зафиксированы имена файлов той версии.
