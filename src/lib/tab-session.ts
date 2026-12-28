export const TAB_TOKEN_STORAGE_KEY = 'bhawani_tab_token';
export const TAB_TOKEN_HEADER = 'x-bhawani-tab';

export function getStoredTabToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(TAB_TOKEN_STORAGE_KEY);
    return raw && raw.length >= 16 ? raw : null;
  } catch {
    return null;
  }
}

export function setStoredTabToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(TAB_TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearStoredTabToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(TAB_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export async function downloadAuthenticatedFile(
  url: string,
  fallbackFilename: string,
): Promise<void> {
  const token = getStoredTabToken();
  const headers = new Headers();
  if (token) {
    headers.set(TAB_TOKEN_HEADER, token);
  }

  const res = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
  });

  if (res.status === 401) {
    clearStoredTabToken();
    window.location.assign('/login');
    return;
  }

  if (!res.ok) {
    throw new Error(`Download failed (${res.status}).`);
  }

  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || fallbackFilename;

  const blob = await res.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.URL.revokeObjectURL(objectUrl);
  }
}
