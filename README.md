<div align="center">

<img src="docs/icon.png" width="96" alt="CatCut" />

# CatCut

**Локальная студия вертикальных клипов из длинных видео — без облака, подписок и лимитов.**

Нарезка под TikTok · Reels · Shorts, офлайн-субтитры TinyASR, авто-слежение за говорящим,
кроп под любые форматы, готовая описание+хэштеги и публикация на YouTube. macOS и Windows.

[![Release](https://img.shields.io/github/v/release/Tigruly/catcut?color=22d3ee&label=release)](https://github.com/Tigruly/catcut/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Tigruly/catcut/total?color=67e8f9&label=downloads)](https://github.com/Tigruly/catcut/releases)
[![Platform](https://img.shields.io/badge/macOS%2013%2B%20·%20Windows%2010%2B-0ea5e9)](https://github.com/Tigruly/catcut/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-35d07f)](LICENSE)

[⬇️ Скачать](https://github.com/Tigruly/catcut/releases/latest) · [✨ Возможности](#-возможности) · [⚡ Установка](#-установка) · [🛠 Сборка](#-сборка-из-исходников)

</div>

---

## 🚀 Что это

CatCut превращает подкасты, стримы, интервью и YouTube-видео в готовые вертикальные ролики
прямо на вашем Mac. Всё считается локально: поиск моментов, распознавание речи, субтитры,
трекинг лица, монтаж и рендер. Интернет нужен только чтобы скачать исходник по ссылке.

```text
Видео / YouTube URL ─▶ умный поиск моментов ─▶ редактор (формат, субтитры, музыка, баннер) ─▶ GPU-экспорт пачкой
```

<table>
<tr>
<td><img src="docs/screens/projects.jpg" alt="Проекты" /></td>
<td><img src="docs/screens/moments.jpg" alt="Моменты" /></td>
</tr>
<tr>
<td><img src="docs/screens/editor.jpg" alt="Редактор" /></td>
<td><img src="docs/screens/export.jpg" alt="Экспорт" /></td>
</tr>
</table>

<p align="center">
  <img src="docs/screens/tracking.jpg" alt="Композиция: формат, зум кадра и авто-слежение за лицом" />
  <br />
  <sub>Композиция: формат кадра, зум/сдвиг и авто-слежение за лицом с живой траекторией</sub>
</p>

<table>
<tr>
<td><img src="docs/screens/posts.jpg" alt="Посты пачки: у каждого клипа своё описание и теги" /></td>
<td><img src="docs/screens/report.jpg" alt="Отчёт об ошибке с железом и логами" /></td>
</tr>
<tr>
<td align="center"><sub>«Посты пачки»: у каждого клипа свой текст и теги</sub></td>
<td align="center"><sub>Отчёт: CPU/GPU, память, диск и логи — в один клик</sub></td>
</tr>
</table>

### Распознавание речи и камера

Перед первой сборкой выполните `python3 scripts/tinyasr.py` из корня проекта.
Скрипт загружает закреплённые исходники [TinyASR](https://github.com/dkaraush/tinyasr)
и модели в локальные каталоги сборки. Лицензии TinyASR и Silero находятся в `docs/licenses/`.
В «Настройках» можно переключиться на Whisper Small. Сохранённые реплики при этом не меняются.

В «Композиции» откройте «Поправки камеры». Остановите видео и сдвиньте ползунок
в нужной точке клипа. Между точками кадр движется плавно. При включённом слежении
камера за пределами правки возвращается к лицу за 0,6 с. Без слежения камера
удерживает крайние положения. При размытии фона весь исходник остаётся в кадре.

## ✨ Возможности

| Категория | Что умеет CatCut |
| :--- | :--- |
| 🎯 **Поиск моментов** | анализ аудио и речи, пресеты длительности, до 100 моментов, ручная подстройка границ на таймлайне |
| 📐 **Форматы** | `9:16`, `4:5`, `1:1`, `4:3`, `16:9`, `21:9`, `3:4`, `2:3` · режимы **Clean**, **Blur**, **Split 50/50** и **PiP** |
| 🧑 **Трекинг говорящего** | macOS — Apple Vision (лицо и движение губ), Windows — встроенный Windows.Media.FaceAnalysis; кроп держится за лицом и мгновенно перестраивается на склейках |
| 💬 **Субтитры** | офлайн **TinyASR** с таймингами слов, резервный **Whisper** без API-ключей: стили, тайминги, караоке, ручное редактирование |
| 📝 **Посты к роликам** | у **каждого клипа своё** описание и свои теги: хук первой строкой, мысль из его реплик, 3–5 тегов; вкладки TikTok/Reels/Shorts, «Посты пачки» для правки всех сразу, копирование по одному и пачкой |
| 📤 **Публикация** | вход в YouTube через OAuth прямо в приложении (свой Google-клиент), загрузка MP4 с описанием и тегами; для TikTok/Reels — готовый пост + файл |
| 🎵 **Звук и монтаж** | музыка с auto-ducking, нормализация до **−14 LUFS**, скорость `0.8×–1.5×`, обрезка пауз |
| 🖼 **Брендинг** | баннер с прозрачностью, хук-титр, обложки, понятные имена файлов |
| 🗂 **Проекты** | отдельный файл на проект, поиск и переименование, автосохранение, экспорт одного клипа или всей пачки |
| 🎛 **Контроль нагрузки** | лимит CPU `20–100 %`, мониторинг CPU/RAM/GPU/диска в реальном времени, бенчмарк энкодеров |

Экспорт на macOS идёт через **Apple VideoToolbox**, на Windows — через GPU-энкодеры (NVENC/QSV/AMF) с откатом на CPU (`libx264`).

**Горячие клавиши:** `⌘1…⌘7` / `Ctrl+1…7` — разделы (7 — настройки), `⌘E` / `Ctrl+E` — экспорт, `Пробел` — пуск/пауза,
`←/→` — ±1 с (`Alt` — ±0.2 с, `Shift` — ±5 с), `I`/`O` — границы клипа, пинч на таймпаде Mac или `Ctrl + колесо` на Windows — зум таймлайна.

## ⚡ Установка

**macOS 13+ (Apple Silicon и Intel)**
1. Скачайте **`CatCut-x.y.z-macos-universal.dmg`** со страницы [Releases](https://github.com/Tigruly/catcut/releases/latest).
2. Откройте DMG и перетащите **CatCut** в **Applications**.
3. Первый запуск (приложение подписано ad-hoc, без нотаризации Apple):
   - правый клик по CatCut → **«Открыть»** → **«Открыть»** ещё раз; либо
   - один раз в Терминале:
     ```bash
     xattr -dr com.apple.quarantine /Applications/CatCut.app
     ```

**Windows 10/11 x64**
1. Скачайте **`CatCut-x.y.z_x64-setup.exe`** из [Releases](https://github.com/Tigruly/catcut/releases/latest) и запустите.
2. Если SmartScreen предупредит — **«Подробнее» → «Выполнить в любом случае»**.

**Требования:** macOS 13+ / Windows 10+, ~400 МБ на диске.

**Куда пишутся данные**
- проекты: `~/Library/Application Support/app.catcut/projects`
- готовые клипы: `~/Movies/CatCut/<проект>`
- логи: `~/Library/Application Support/app.catcut/logs` (ротация, хранение 3 дня)
- отчёты об ошибках: `~/Library/Application Support/app.catcut/reports`

## ⚡ Производительность

- Повторный анализ того же видео и повторный трекинг лица берутся из кэша на
  диске — второй прогон мгновенный (скан лица 1–4 с → 0 с).
- Экраны грузятся отдельными чанками и монтируются при первом открытии:
  стартовый JS ~395 КБ, в простое интерфейс почти не нагружает CPU.
- Очередь экспорта рисует только видимые миниатюры, а не все 20 сразу.
- Нагрузка на машину: CPU/RAM/GPU/диск в шапке, лимит ресурсов `20–100 %`
  для ffmpeg/Whisper, на Windows короткие сканы лица идут в один процесс.

## 🪟 Как проверяется Windows

Каждый пуш гоняет Windows-сборку в GitHub Actions: `cargo test` и `vitest`,
`--diagnostics` (CPU/GPU, в том числе закрытый пайп), Whisper-субтитры на
синтезированной речи, **GUI-прогон** — приложение само открывает тестовый ролик,
ждёт анализ и экспорт, снимает все экраны, проверяет «Посты пачки», отчёт в
буфере обмена и окно 1100×700, — и тихую установку NSIS с `--selftest` уже
установленного exe. Скриншоты прогона лежат в артефакте `catcut-windows-gui`.

<p align="center">
  <img src="docs/screens/windows.jpg" alt="CatCut на Windows: авто-слежение за лицом через Windows.Media.FaceAnalysis" />
  <br />
  <sub>Windows 1.0.8: авто-слежение за лицом работает (Windows.Media.FaceAnalysis), лицо в кадре 100 %</sub>
</p>

## 🐞 Обратная связь

Если что-то сломалось — **⌘⇧R** (на Windows **Ctrl+Shift+R**) → «Скопировать отчёт» и пришлите его в Telegram
[@tigruly11](https://t.me/tigruly11). В отчёт автоматически попадают версия приложения,
ОС, процессор, видеокарта, память, диск и последние строки логов; кнопка «Скопировать
логи» копирует полный лог, а отчёт целиком сохраняется в `reports/report-*`.

## 📤 Публикация

**YouTube (работает из приложения).** Нужен свой OAuth-клиент Google — это разовая настройка:
1. [console.cloud.google.com](https://console.cloud.google.com) → создайте проект.
2. **APIs & Services → Library** → включите **YouTube Data API v3**.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** →
   тип **TVs and Limited Input devices** → скопируйте `client ID` и `secret`.
4. В CatCut: **Экспорт → Публикация → Подключить YouTube** → вставьте пару → «Получить код» →
   откройте `google.com/device`, введите код, подтвердите.
5. Выберите клип в очереди (он должен быть уже экспортирован), приватность — и
   **«Опубликовать на YouTube»**. Заголовок, описание и теги берутся из поста.

Ключи и refresh-token хранятся локально в `~/Library/Application Support/app.catcut/publish.json`
(права 0600) и не уходят никуда, кроме Google.

**TikTok, Reels, Shorts, VK.** Их API не разрешает сторонним приложениям загружать видео
без одобрения приложения и бизнес-аккаунта, поэтому вместо самообмана: CatCut готовит
MP4 + описание + хэштеги, а вы копируете пост кнопкой и загружаете в приложении площадки.

## 🛠 Сборка из исходников

Нужны **Node.js 20+**, **Rust stable** и Xcode Command Line Tools.

```bash
cd app/web
npm ci
npm run build

cd ../..
npx @tauri-apps/cli@2 build \
  --config app/src-tauri/tauri.conf.json \
  --target universal-apple-darwin \
  --bundles app,dmg
```

Тяжёлые бинарники (`ffmpeg`, `ffprobe`, `yt-dlp`, `whisper`, модели) в репозитории не лежат —
положите их в `app/src-tauri/resources/` перед сборкой. Подробности — в `docs/RELEASE.md`.

## 🧱 Структура

```text
app/web/src        React + Vite интерфейс
app/src-tauri/src  ядро на Rust: анализ, кроп по лицу, субтитры, рендер
docs/              скриншоты и инструкция по публикации
publish.sh         сборка релиза на GitHub Releases
```

