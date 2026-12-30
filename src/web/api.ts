export class ApiError extends Error {}

export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("network");
  }
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? "internal");
  // The connection can still drop while the body arrives.
  return res.json().catch(() => { throw new ApiError("network"); }) as Promise<T>;
}
