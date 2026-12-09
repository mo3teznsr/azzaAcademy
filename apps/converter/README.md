# Azza converter

Internal service that turns uploaded files (PDF, Word, PowerPoint, Excel, images, HTML, EPUB…) into Markdown for the
AI knowledge base, using [Microsoft MarkItDown](https://github.com/microsoft/markitdown) and its `markitdown-ocr` plugin.

- **Private network only.** It accepts the file in the request body and never fetches URLs.
- **No provider keys.** OCR calls go to the API's `/internal/llm/v1` endpoint, which forwards them through `AiGateway`
  with the model assigned to the **OCR** task in Admin › AI (budget, backup model and usage log included).

## Run

```bash
docker build -t azza-converter apps/converter
docker run --rm -p 8080:8080 -e CONVERTER_TOKEN=change-me -e API_INTERNAL_URL=http://host.docker.internal:4000 azza-converter
```

Then set on the API: `CONVERTER_URL=http://localhost:8080` and the same `CONVERTER_TOKEN`.

Without Docker: `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && CONVERTER_TOKEN=change-me .venv/bin/uvicorn app:app --port 8080`.
