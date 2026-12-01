
async function verifySignature(body, signature, secret) {
  if (!signature || !secret || !signature.startsWith("sha256=")) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const hash = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body)
  );

  const expected = "sha256=" +
    Array.from(new Uint8Array(hash))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");

  if (signature.length !== expected.length) return false;

  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) {
    mismatch |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  }

  return mismatch === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Public live status endpoint
    if (url.pathname === "/api/live-status") {
      const saved = await env.LIVE_STATUS.get("broadcast");

      return Response.json(
        saved
          ? JSON.parse(saved)
          : {
              live: false,
              status: "OFF_AIR",
              videoId: null
            },
        {
          headers: { "Cache-Control": "no-store" }
        }
      );
    }

    // Meta webhook verification
    if (url.pathname === "/api/meta-webhook" &&
        request.method === "GET") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge");

      if (
        mode === "subscribe" &&
        token === env.WEBHOOK_VERIFY_TOKEN &&
        challenge
      ) {
        return new Response(challenge, {
          headers: { "Content-Type": "text/plain" }
        });
      }

      return new Response("Verification failed", { status: 403 });
    }

    // Meta webhook event receiver
    if (url.pathname === "/api/meta-webhook" &&
        request.method === "POST") {
      const body = await request.text();

      const valid = await verifySignature(
        body,
        request.headers.get("x-hub-signature-256"),
        env.META_APP_SECRET
      );

      if (!valid) {
        return new Response("Invalid signature", { status: 401 });
      }

      const payload = JSON.parse(body);

      if (payload.object === "page") {
        for (const entry of payload.entry || []) {
          for (const change of entry.changes || []) {
            if (change.field !== "live_videos") continue;

            const video = change.value || {};
            const status = String(video.status || "").toUpperCase();
            const live = status === "LIVE_NOW";

            await env.LIVE_STATUS.put(
              "broadcast",
              JSON.stringify({
                live,
                status: live ? "LIVE" : "OFF_AIR",
                videoId: video.id || null,
                updatedAt: new Date().toISOString()
              })
            );
          }
        }
      }

      return new Response("EVENT_RECEIVED", { status: 200 });
    }

    // Existing website files
    return env.ASSETS.fetch(request);
  }
};
