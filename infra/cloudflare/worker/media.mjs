// Отдача медиа из R2 без нагрузки на сервер. Поведение такое же, как у API
// (backend/internal/httpapi/media.go), формат ссылок закреплён в issue #12:
//   /media/p/<key>              публичная копия
//   /media/s/<key>?e=<unix>&s=<hex HMAC-SHA256(MEDIA_SIGNING_KEY, key + "\n" + e)>
// Привязки: PUBLIC, PROTECTED (R2), MEDIA_SIGNING_KEY (32 байта в base64).

const PUBLIC_TTL = 600; // права на файл могут закрыть, поэтому недолго
const enc = new TextEncoder();

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "GET" && request.method !== "HEAD")
      return fail(405, { Allow: "GET, HEAD" });

    const url = new URL(request.url);
    const m = /^\/media\/([ps])\/(.+)$/.exec(url.pathname);
    if (!m) return fail(404);
    let key;
    try {
      key = decodeURIComponent(m[2]);
    } catch {
      return fail(404);
    }
    if (!validKey(key)) return fail(404);

    if (m[1] === "s") {
      if (!(await signed(env, key, url.searchParams.get("e"), url.searchParams.get("s"))))
        return fail(403);
      return send(request, env.PROTECTED, key, "private, max-age=300");
    }

    // Целые публичные файлы держим в кэше узла; параметры запроса в ключ не входят,
    // иначе их перебором можно было бы гонять нас в R2.
    const whole = request.method === "GET" && !request.headers.has("Range");
    const cacheKey = new Request(url.origin + url.pathname);
    if (whole) {
      const hit = await caches.default.match(new Request(cacheKey, { headers: request.headers }));
      if (hit) return hit;
    }
    const response = await send(request, env.PUBLIC, key, `public, max-age=${PUBLIC_TTL}`);
    if (whole && response.status === 200)
      ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  },
};

function validKey(key) {
  if (key.length > 1024 || key.startsWith("/") || key.includes("\\")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(key)) return false;
  return key.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

async function signed(env, key, e, s) {
  if (!/^\d{1,12}$/.test(e ?? "") || !/^[0-9a-f]{64}$/.test(s ?? "")) return false;
  if (Date.now() / 1000 >= Number(e)) return false;
  const raw = Uint8Array.from(atob(env.MEDIA_SIGNING_KEY), (c) => c.charCodeAt(0));
  if (raw.length !== 32) throw new Error("MEDIA_SIGNING_KEY: нужны 32 байта в base64");
  const hmac = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const mac = Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16));
  // verify сравнивает за постоянное время
  return crypto.subtle.verify("HMAC", hmac, mac, enc.encode(`${key}\n${e}`));
}

async function send(request, bucket, key, cacheControl) {
  const head = request.method === "HEAD";
  let object;
  try {
    object = head
      ? await bucket.head(key)
      : await bucket.get(key, { range: request.headers, onlyIf: request.headers });
  } catch (err) {
    // R2 отвечает исключением на диапазон за концом файла
    if (request.headers.has("Range")) {
      const info = await bucket.head(key);
      if (info) return fail(416, { "Content-Range": `bytes */${info.size}` });
    }
    throw err;
  }
  if (!object) return fail(404);

  const h = new Headers();
  const kind = object.httpMetadata?.contentType || "application/octet-stream";
  h.set("Content-Type", kind);
  h.set("X-Content-Type-Options", "nosniff");
  // Файл не должен выполнить код на адресе сайта. PDF в песочнице Chrome не открывает.
  if (kind !== "application/pdf")
    h.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  h.set("Content-Disposition", "inline");
  h.set("Cache-Control", cacheControl);
  h.set("ETag", object.httpEtag);
  h.set("Accept-Ranges", "bytes");

  if (head) {
    h.set("Content-Length", String(object.size));
    return new Response(null, { headers: h });
  }
  if (!("body" in object) || !object.body) {
    // условие запроса не выполнено: у браузера уже свежая копия либо If-Match не совпал
    const status = request.headers.has("If-None-Match") || request.headers.has("If-Modified-Since") ? 304 : 412;
    return new Response(null, { status, headers: h });
  }
  if (request.headers.has("Range") && object.range) {
    const { start, end } = bounds(object.range, object.size);
    if (start > 0 || end < object.size - 1 || /^bytes=0-/.test(request.headers.get("Range"))) {
      h.set("Content-Range", `bytes ${start}-${end}/${object.size}`);
      h.set("Content-Length", String(end - start + 1));
      return new Response(object.body, { status: 206, headers: h });
    }
  }
  h.set("Content-Length", String(object.size));
  return new Response(object.body, { headers: h });
}

function bounds(range, size) {
  if (range.suffix !== undefined) return { start: Math.max(0, size - range.suffix), end: size - 1 };
  const start = range.offset ?? 0;
  return { start, end: range.length === undefined ? size - 1 : start + range.length - 1 };
}

function fail(status, headers = {}) {
  return new Response(`${status}\n`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
}
