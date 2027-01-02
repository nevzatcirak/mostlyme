// A link from a notification leads to one conversation. Signing in reloads the page at "/", so the place is kept
// in this tab meanwhile. Only our own pages are kept, never an address.
const KEY = "mostlyme-place", PLACE = /^#(requests|conversations(\/[0-9a-f-]{36})?|connect\/[\w.-]{1,8000})$/;
export function keepPlace() { try { if (PLACE.test(location.hash)) sessionStorage.setItem(KEY, location.hash); } catch { /* Not essential. */ } }
export function takePlace(): string | null {
  try { const kept = sessionStorage.getItem(KEY); sessionStorage.removeItem(KEY); return kept && PLACE.test(kept) ? kept : null; } catch { return null; }
}
