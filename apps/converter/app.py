"""
Azza document converter: turns uploaded files into Markdown with Microsoft MarkItDown.

Internal service only (never expose it publicly). The API sends the file in the request body; this service never
fetches URLs. Scanned pages and images are read by a vision model through the `markitdown-ocr` plugin, whose
OpenAI-compatible client points back at the API's internal endpoint, so the admin's OCR model, budget and usage log
apply and this service holds no provider keys.

Env:
  CONVERTER_TOKEN     shared secret; requests must send `Authorization: Bearer <token>` (required)
  API_INTERNAL_URL    e.g. http://api:4000 — enables OCR through /internal/llm/v1 (optional)
  MAX_BYTES           upload limit, default 50 MB
"""

import hmac
import io
import os
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from markitdown import MarkItDown, StreamInfo

TOKEN = os.environ.get("CONVERTER_TOKEN", "")
API_INTERNAL_URL = os.environ.get("API_INTERNAL_URL", "").rstrip("/")
MAX_BYTES = int(os.environ.get("MAX_BYTES", str(50 * 1024 * 1024)))

if not TOKEN:
    raise RuntimeError("CONVERTER_TOKEN is required")


def _build() -> MarkItDown:
    if not API_INTERNAL_URL:
        return MarkItDown(enable_plugins=False)
    from openai import OpenAI

    # `model` is a label: the API answers with the model assigned to the OCR task in Admin › AI.
    client = OpenAI(base_url=f"{API_INTERNAL_URL}/internal/llm/v1", api_key=TOKEN, max_retries=1, timeout=120)
    return MarkItDown(enable_plugins=True, llm_client=client, llm_model="azza-ocr")


md = _build()
app = FastAPI(title="Azza converter", docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
def health():
    return {"ok": True, "ocr": bool(API_INTERNAL_URL)}


@app.post("/convert")
async def convert(file: UploadFile = File(...), authorization: str = Header(default="")):
    if not hmac.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(status_code=401, detail="Unauthorized")
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="File too large")
    name = Path(file.filename or "upload").name
    ext = Path(name).suffix.lower() or None
    try:
        result = md.convert_stream(io.BytesIO(data), stream_info=StreamInfo(extension=ext, filename=name, mimetype=file.content_type))
    except Exception as e:  # MarkItDown raises various converter errors; report the type, not internals.
        raise HTTPException(status_code=422, detail=f"Could not convert {name}: {type(e).__name__}") from None
    return {"markdown": result.markdown or "", "title": getattr(result, "title", None)}
