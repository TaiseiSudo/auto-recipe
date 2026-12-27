const TIMEOUT_MS = 3000;

/** DB につながれば true。理由は返さない(呼び出し元が外に出さないようにするため) */
export async function isDatabaseReachable(): Promise<boolean> {
  const url = process.env.AMPLIFY_BACKEND_URL;
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!url || !key) return false;

  try {
    const response = await fetch(`${url}/rest/rpc/health_check`, {
      headers: { apikey: key },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok && (await response.json()) === true;
  } catch {
    return false;
  }
}
