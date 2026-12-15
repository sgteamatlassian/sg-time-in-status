import { invoke } from '@forge/bridge';

/** invoke() that never throws: errors come back as { error }. Same pattern as jsm-portal-jql-search. */
export async function call<T extends object>(name: string, payload?: Record<string, unknown>): Promise<T & { error?: string }> {
  try {
    return ((await invoke(name, payload as never)) ?? {}) as T & { error?: string };
  } catch {
    return { error: 'The request failed. Please try again.' } as T & { error?: string };
  }
}

/** Saves a Blob as a file via a temporary link. */
export function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
