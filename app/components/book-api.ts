export async function bookApi<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'The operation could not be completed.');
  return body as T;
}
export function jsonOptions(method: string, value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}
export function errorMessage(error: unknown) { return error instanceof Error ? error.message : 'Please try again.'; }
export function passagesChanged() { window.dispatchEvent(new Event('commonplace:passages-changed')); }
export function booksChanged() { window.dispatchEvent(new Event('commonplace:books-changed')); }
const CLOTH_COUNT = 6;

function clothIndex(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash % CLOTH_COUNT;
}

export function clothClass(id: string, assigned?: ReadonlyMap<string, string>) {
  return assigned?.get(id) ?? `cloth-${clothIndex(id)}`;
}

/**
 * Give each book a cloth colour that differs from its neighbours. Each book keeps its own hashed colour unless an
 * earlier book (ids sort by creation time) already took it; then it takes the next free one. Colours repeat only
 * once all six are in use.
 */
export function assignCloths(ids: readonly string[]): Map<string, string> {
  const result = new Map<string, string>();
  let used = new Set<number>();
  for (const id of [...ids].sort()) {
    if (used.size === CLOTH_COUNT) used = new Set();
    let index = clothIndex(id);
    while (used.has(index)) index = (index + 1) % CLOTH_COUNT;
    used.add(index);
    result.set(id, `cloth-${index}`);
  }
  return result;
}
