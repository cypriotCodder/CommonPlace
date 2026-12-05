const UNREACHABLE = 'Commonplace could not be reached on this computer. Check that the app is still running, then try again.';
const UNEXPECTED = 'Commonplace sent an unexpected response. Reload the page and try again.';

/** Turn a failed local API response into a message that names the problem and the way forward. */
export function describeApiFailure(status: number, serverMessage: string | undefined): string {
  const message = serverMessage?.trim();
  if (status === 403) return 'This request was blocked because it did not come from the Commonplace window. Reload the page and try again.';
  if (status === 404) return `${message || 'That item no longer exists.'} It may have been deleted; reload the page to refresh the list.`;
  if (status >= 500) return 'Something went wrong while saving or loading. Your other work is safe; try again, and restart Commonplace if it keeps happening.';
  return message || UNEXPECTED;
}

export async function bookApi<T>(url: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store', ...options });
  } catch {
    throw new Error(UNREACHABLE);
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    if (response.ok) throw new Error(UNEXPECTED);
  }
  if (!response.ok) {
    const serverMessage = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : undefined;
    throw new Error(describeApiFailure(response.status, serverMessage));
  }
  return body as T;
}
export function jsonOptions(method: string, value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}
export function errorMessage(error: unknown) { return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.'; }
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
