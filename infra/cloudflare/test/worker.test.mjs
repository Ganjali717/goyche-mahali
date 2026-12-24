// Worker в настоящем workerd (miniflare) с настоящей логикой R2.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Miniflare } from "miniflare";

const key = randomBytes(32);
const body = randomBytes(300_000);
const file = "2026/12/ağkilsə şəkil 1.jpg";
let mf, pub, prot;

const sign = (k, e, secret = key) => createHmac("sha256", secret).update(`${k}\n${e}`).digest("hex");
const url = (k) => k.split("/").map(encodeURIComponent).join("/");
const soon = () => Math.floor(Date.now() / 1000) + 600;
const get = (path, init) => mf.dispatchFetch(`https://staging.goychemahali.az${path}`, init);
const signedPath = (k, e = soon(), s = sign(k, e)) => `/media/s/${url(k)}?e=${e}&s=${s}`;

before(async () => {
  mf = new Miniflare({
    modules: [{ type: "ESModule", path: "media.mjs", contents: readFileSync(new URL("../worker/media.mjs", import.meta.url), "utf8") }],
    compatibilityDate: "2026-08-01",
    r2Buckets: ["PUBLIC", "PROTECTED"],
    bindings: { MEDIA_SIGNING_KEY: key.toString("base64") },
  });
  pub = await mf.getR2Bucket("PUBLIC");
  prot = await mf.getR2Bucket("PROTECTED");
  await pub.put(file, body, { httpMetadata: { contentType: "image/jpeg" } });
  await prot.put("a/secret.mp3", body, { httpMetadata: { contentType: "audio/mpeg" } });
  await prot.put("a/doc.pdf", body, { httpMetadata: { contentType: "application/pdf" } });
});
after(() => mf.dispose());

test("публичный файл: содержимое, тип, защита, кэш 10 минут", async () => {
  const r = await get(`/media/p/${url(file)}`);
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), body);
  assert.equal(r.headers.get("content-type"), "image/jpeg");
  assert.equal(r.headers.get("cache-control"), "public, max-age=600");
  assert.match(r.headers.get("content-security-policy"), /sandbox/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});

test("закрытый файл: только с верной и не истёкшей подписью", async () => {
  const k = "a/secret.mp3";
  const ok = await get(signedPath(k));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "private, max-age=300");
  await ok.arrayBuffer();
  const e = soon();
  for (const path of [
    `/media/s/${k}`,
    signedPath(k, Math.floor(Date.now() / 1000) - 1),
    signedPath(k, e, sign(k, e, randomBytes(32))),
    signedPath(k, e + 1, sign(k, e)), // продлили срок сами
    signedPath("a/doc.pdf", e, sign(k, e)), // подпись от другого файла
    signedPath(k, e, sign(k, e).toUpperCase()),
    signedPath(k, `${e}.0`, sign(k, `${e}.0`)),
    signedPath(k, e, ""),
  ])
    assert.equal((await get(path)).status, 403, path);
  assert.equal((await get(`/media/p/${k}`)).status, 404); // закрытое не видно по публичному адресу
});

test("подпись совпадает с тем, что делает backend (Go)", async () => {
  // Посчитано кодом Media.signature из backend/internal/app/media.go, ключ: байты 0, 7, 14, ...
  const v = JSON.parse(readFileSync(new URL("./vector.json", import.meta.url), "utf8"));
  assert.equal(sign(v.path, v.e, Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 7) % 256))), v.s);
});

test("перемотка аудио: Range", async () => {
  const part = async (range) => {
    const r = await get(signedPath("a/secret.mp3"), { headers: { Range: range } });
    return [r.status, r.headers.get("content-range"), Buffer.from(await r.arrayBuffer())];
  };
  assert.deepEqual(await part("bytes=100-199"), [206, "bytes 100-199/300000", body.subarray(100, 200)]);
  assert.deepEqual(await part("bytes=299990-"), [206, "bytes 299990-299999/300000", body.subarray(299990)]);
  assert.deepEqual(await part("bytes=-10"), [206, "bytes 299990-299999/300000", body.subarray(299990)]);
  assert.deepEqual(await part("bytes=0-"), [206, "bytes 0-299999/300000", body]);
  const beyond = await part("bytes=300000-");
  assert.ok(beyond[0] === 416 || beyond[0] === 200, `статус ${beyond[0]}`);
});

test("HEAD, If-None-Match, PDF без песочницы", async () => {
  const h = await get(`/media/p/${url(file)}`, { method: "HEAD" });
  assert.equal(h.status, 200);
  assert.equal(h.headers.get("content-length"), "300000");
  const same = await get(signedPath("a/secret.mp3"), { headers: { "If-None-Match": (await get(signedPath("a/secret.mp3"), { method: "HEAD" })).headers.get("etag") } });
  assert.equal(same.status, 304);
  const pdf = await get(signedPath("a/doc.pdf"));
  assert.equal(pdf.headers.get("content-security-policy"), null);
  await pdf.arrayBuffer();
});

test("чужие пути и методы", async () => {
  for (const p of ["/media/", "/media/p/", "/media/x/a", "/media/p/a%2F..%2Fb", "/media/p/%2Fa", "/media/p/a%00b", "/media/p/%E0%A4%A", "/media/p/net.jpg", "/media/p/a//b"])
    assert.equal((await get(p)).status, 404, p);
  for (const method of ["POST", "PUT", "DELETE"]) assert.equal((await get(`/media/p/${url(file)}`, { method })).status, 405);
  const miss = await get("/media/p/net.jpg");
  assert.equal(miss.headers.get("cache-control"), "no-store"); // отказ не должен осесть в кэше
});
