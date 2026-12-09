import type { ConvertedDocument, DocumentConverter } from '../../core/ports';

/** The converter could not read the file; `message` is safe to show an admin. */
export class ConversionError extends Error {}

const TEXT_EXT = /\.(txt|md|markdown|csv|json|html?|xml)$/i;
const TEXT_TYPES = /^(text\/|application\/(json|xml|xhtml\+xml))/;
/** What MarkItDown reads (its README); audio and YouTube are left out on purpose. */
const MARKITDOWN_EXT = /\.(pdf|docx|pptx|xlsx|xls|csv|json|xml|html?|txt|md|markdown|epub|jpe?g|png|gif|webp|bmp|tiff?|zip|msg|ipynb)$/i;

const MAX_BYTES = 50 * 1024 * 1024;

/** Strips tags from HTML well enough to index it (scripts, styles and markup removed, block ends kept as line breaks). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|br)\s*>|<br\s*\/?>/gi, '\n')
    .replace(/<h([1-6])[^>]*>/gi, (_, n) => `\n${'#'.repeat(Number(n))} `)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

/** Text formats only — used when no converter service is configured, so the app still indexes Markdown and text files. */
export class PlainTextConverter implements DocumentConverter {
  readonly name = 'plain-text';
  accepts(fileName: string, contentType: string) {
    return TEXT_EXT.test(fileName) || TEXT_TYPES.test(contentType);
  }
  async convert(file: { bytes: Uint8Array; fileName: string; contentType: string }): Promise<ConvertedDocument> {
    if (!this.accepts(file.fileName, file.contentType)) throw new ConversionError('This file type needs the document converter service (CONVERTER_URL)');
    const text = new TextDecoder('utf-8', { fatal: false }).decode(file.bytes);
    const markdown = /\.html?$/i.test(file.fileName) || /html/.test(file.contentType) ? htmlToText(text) : text;
    return { markdown, title: null };
  }
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * The internal `apps/converter` service (Microsoft MarkItDown). The file goes in the request body (never a URL, so the
 * service fetches nothing itself); scanned pages and images are read by the OCR model through our own gateway.
 */
export class MarkItDownConverter implements DocumentConverter {
  readonly name = 'markitdown';
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchFn: Fetch = fetch,
    private readonly timeoutMs = 5 * 60_000,
  ) {}

  accepts(fileName: string) {
    return MARKITDOWN_EXT.test(fileName);
  }

  async convert(file: { bytes: Uint8Array; fileName: string; contentType: string }): Promise<ConvertedDocument> {
    if (!this.accepts(file.fileName)) throw new ConversionError(`Unsupported file type: ${file.fileName}`);
    if (file.bytes.byteLength > MAX_BYTES) throw new ConversionError('The file is larger than 50 MB');
    const form = new FormData();
    form.append('file', new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.contentType || 'application/octet-stream' }), file.fileName);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl.replace(/\/+$/, '')}/convert`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new ConversionError((e as Error)?.name === 'TimeoutError' ? 'The converter took too long' : 'Could not reach the converter service');
    }
    const body = (await res.json().catch(() => null)) as { markdown?: unknown; title?: unknown; detail?: unknown } | null;
    if (!res.ok) throw new ConversionError(`Converter ${res.status}: ${typeof body?.detail === 'string' ? body.detail : res.statusText}`.slice(0, 300));
    if (typeof body?.markdown !== 'string') throw new ConversionError('The converter returned no text');
    return { markdown: body.markdown, title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null };
  }
}

/** For tests: returns a fixed text per file name, or decodes the bytes. */
export class FakeDocumentConverter implements DocumentConverter {
  readonly name = 'fake';
  calls: string[] = [];
  constructor(private readonly byName: Record<string, string | Error> = {}) {}
  accepts() {
    return true;
  }
  async convert(file: { bytes: Uint8Array; fileName: string }): Promise<ConvertedDocument> {
    this.calls.push(file.fileName);
    const v = this.byName[file.fileName];
    if (v instanceof Error) throw v;
    return { markdown: v ?? new TextDecoder().decode(file.bytes), title: null };
  }
}
