/** Trims a service result for the model: at most `maxItems` per array, long strings cut, deep nesting summarised. */
export function slim(value: unknown, maxItems = 20, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value.length > 600 ? `${value.slice(0, 600)}…` : value;
  if (typeof value !== 'object') return value;
  if (depth > 4) return Array.isArray(value) ? `[${value.length} items]` : '{…}';
  if (Array.isArray(value)) {
    const items = value.slice(0, maxItems).map((v) => slim(v, maxItems, depth + 1));
    return value.length > maxItems ? [...items, `…and ${value.length - maxItems} more`] : items;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    // Secrets and noise the model never needs.
    if (/token|secret|password|hash|signature|stripe|apple.*id$/i.test(k)) continue;
    out[k] = slim(v, maxItems, depth + 1);
  }
  return out;
}
