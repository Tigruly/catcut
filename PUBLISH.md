# Публикация CatCut на GitHub

Нужна только авторизация (ключей на маке нет). Два способа — выберите любой.

## Способ A — gh CLI (проще)
```bash
brew install gh
gh auth login          # GitHub.com → HTTPS → Login with a web browser
```
Дальше просто скажите агенту «готово» — он запустит `publish.sh`.

## Способ B — личный токен (без установки gh)
1. Откройте https://github.com/settings/tokens → **Generate new token (classic)**
   → отметьте только галочку **repo** → Generate → скопируйте `ghp_…`
2. В Терминале один раз:
```bash
mkdir -p ~/.config && printf '%s' 'ghp_ВАШ_ТОКЕН' > ~/.config/catcut-token && chmod 600 ~/.config/catcut-token
```
Токен в чат вставлять не нужно — скрипт читает файл.

## Что сделает publish.sh
- создаст публичный репозиторий `catcut` (если его ещё нет);
- зальёт исходники в `main`;
- создаст релиз `v1.0.2` и прикрепит `CatCut-1.0.2-macos-universal.dmg`,
  `.zip`, `SHA256SUMS.txt`, `RELEASE.md`;
- напечатает ссылку на релиз.
