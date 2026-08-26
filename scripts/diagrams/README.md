# Репозиторный рендер draw.io

Все `.drawio`-источники и целевые изображения перечислены в
[render manifest](drawio-render-manifest.json). Renderer закреплен на
[официальном draw.io Desktop 31.3.2](https://github.com/jgraph/drawio-desktop/releases/tag/v31.3.2)
и проверяется по SHA-256 из GitHub Release.

## Установите renderer и обновите изображения

```bash
npm run diagrams:check
npm run diagrams:install
npm run diagrams:render
npm run diagrams:render -- --output-root .cache/drawio-render-check
```

- `diagrams:check` проверяет, что каждый source, страница и output внесены в
  manifest; сеть и установленный renderer не нужны;
- `diagrams:install` скачивает AppImage в `.cache/drawio/`, проверяет SHA-256 и
  распаковывает его там же, без `/tmp`;
- `diagrams:render` атомарно обновляет восемь версионируемых изображений;
- `--output-root` рендерит копии в отдельный каталог для безопасного сравнения.

Автоматическая установка поддерживает Linux x64, который используется в CI и
командной среде проекта. На другой платформе укажите официальный draw.io Desktop
CLI через `DRAWIO_BIN=/path/to/drawio`.
