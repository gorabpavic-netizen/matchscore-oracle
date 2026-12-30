export async function postRpc<TReq, TRes>(endpoint: string, data: TReq): Promise<TRes> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data === undefined ? {} : { data }),
  });
  if (!response.ok) {
    throw new Error(`RPC ${endpoint} failed with status ${response.status}`);
  }
  return (await response.json()) as TRes;
}
