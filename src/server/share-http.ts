import "server-only";

export const shareHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export function shareReply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: shareHeaders });
}

/** Reads a JSON body without ever buffering more than `limit` bytes. Anything else returns null. */
export async function readBoundedJson(
  request: Request,
  limit: number,
): Promise<unknown> {
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    Number(request.headers.get("content-length")) > limit
  )
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export const readShareRequest = (request: Request) =>
  readBoundedJson(request, 1024);
