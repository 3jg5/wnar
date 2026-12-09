const { Readable } = require("node:stream");

const ID_RE = /^[a-zA-Z0-9_-]{10,200}$/;

function resolveDriveId(value) {
  const raw = String(value || "").trim();
  if (ID_RE.test(raw)) return raw;

  try {
    const url = new URL(raw);
    const allowedHosts = new Set([
      "drive.google.com",
      "drive.usercontent.google.com",
      "docs.google.com"
    ]);
    if (!allowedHosts.has(url.hostname)) return null;
    const fileMatch = url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,200})/);
    const docsMatch = url.pathname.match(/\/(?:document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]{10,200})/);
    return fileMatch?.[1] || docsMatch?.[1] || url.searchParams.get("id");
  } catch {
    return null;
  }
}

function jsonError(res, status, message) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({ error: message }));
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return jsonError(res, 405, "الطريقة غير مدعومة.");
  }

  const id = resolveDriveId(req.query?.id);
  if (!id || !ID_RE.test(id)) {
    return jsonError(res, 400, "معرّف ملف Google Drive غير صالح.");
  }

  const headers = {
    "User-Agent": "Mozilla/5.0 (compatible; WNAR-PDF-Reader/1.0)",
    "Accept": "application/pdf,application/octet-stream;q=0.9,*/*;q=0.7",
    "Accept-Encoding": "identity"
  };
  if (req.headers.range) headers.Range = req.headers.range;
  if (req.headers["if-range"]) headers["If-Range"] = req.headers["if-range"];

  const sources = [
    "https://drive.usercontent.google.com/download?export=download&confirm=t&id=" + encodeURIComponent(id),
    "https://drive.google.com/uc?export=download&confirm=t&id=" + encodeURIComponent(id)
  ];

  let lastStatus = 502;
  for (const sourceUrl of sources) {
    let upstream;
    try {
      upstream = await fetch(sourceUrl, {
        method: req.method,
        redirect: "follow",
        headers
      });
    } catch (error) {
      console.error("Google Drive proxy request failed:", error);
      continue;
    }

    const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
    if (!upstream.ok || contentType.includes("text/html")) {
      lastStatus = upstream.status === 404 ? 404 :
        upstream.status === 429 ? 429 :
        upstream.status === 403 ? 403 : 502;
      try { await upstream.body?.cancel(); } catch {}
      continue;
    }

    res.statusCode = upstream.status;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "inline; filename=\"wnar-document.pdf\"");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=60");
    res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
    for (const name of ["content-length", "content-range", "last-modified", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }

    if (req.method === "HEAD" || !upstream.body) {
      try { await upstream.body?.cancel(); } catch {}
      return res.end();
    }

    try {
      await new Promise((resolve, reject) => {
        const stream = Readable.fromWeb(upstream.body);
        stream.on("error", reject);
        res.on("error", reject);
        res.on("finish", resolve);
        stream.pipe(res);
      });
    } catch (error) {
      console.error("Google Drive proxy stream failed:", error);
      if (!res.headersSent) return jsonError(res, 502, "تعذّر نقل ملف PDF من Google Drive.");
      res.destroy(error);
    }
    return;
  }

  const message = lastStatus === 403
    ? "تعذّر الوصول إلى الملف. غيّر مشاركة Google Drive إلى «أي شخص لديه الرابط – مشاهد» وتأكد من السماح بالتنزيل."
    : lastStatus === 404
      ? "لم يتم العثور على الملف. تأكد من صحة رابط Google Drive."
      : lastStatus === 429
        ? "تجاوز الملف حد التنزيل المؤقت لدى Google Drive. حاول لاحقاً أو استخدم نسخة مرفوعة في ملفاتي."
        : "أعاد Google Drive صفحة تأكيد أو خطأ بدلاً من ملف PDF. تأكد من أن الملف قابل للتنزيل وأنه ملف PDF.";
  return jsonError(res, lastStatus, message);
};