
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

// Verify Facebook signed deletion requests
async function verifyDeletionRequest(signedRequest, secret) {
  if (!signedRequest || !secret) return false;

  const parts = signedRequest.split(".");
  if (parts.length !== 2) return false;

  try {
    const decode = value => {
      const binary = atob(
        value.replace(/-/g, "+").replace(/_/g, "/")
          .padEnd(Math.ceil(value.length / 4) * 4, "=")
      );

      return Uint8Array.from(binary, c => c.charCodeAt(0));
    };

    const signature = decode(parts[0]);
    const payloadBytes = decode(parts[1]);

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const expected = new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(parts[1])
      )
    );

    if (signature.length !== expected.length) return false;

    let mismatch = 0;

    for (let i = 0; i < expected.length; i++) {
      mismatch |= signature[i] ^ expected[i];
    }

    if (mismatch !== 0) return false;

    const payload = JSON.parse(
      new TextDecoder().decode(payloadBytes)
    );

    if (
      payload.algorithm !== "HMAC-SHA256" ||
      !payload.user_id
    ) {
      return false;
    }

    return payload;
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // FACEBOOK DATA DELETION STATUS
    if (url.pathname === "/api/data-deletion-status") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405 });
      }

      const code = url.searchParams.get("code");

      if (!code || !/^[A-F0-9]{32}$/.test(code)) {
        return Response.json(
          { error: "Invalid confirmation code" },
          { status: 400 }
        );
      }

      const saved = await env.LIVE_STATUS.get("deletion:" + code);

      if (!saved) {
        return Response.json(
          { error: "Request not found" },
          { status: 404 }
        );
      }

      return Response.json(JSON.parse(saved), {
        headers: { "Cache-Control": "no-store" }
      });
    }

    // FACEBOOK DATA DELETION CALLBACK
    if (url.pathname === "/api/data-deletion") {
      if (request.method !== "POST") {
        return new Response("Method not allowed. Use POST.", {
          status: 405,
          headers: { "Allow": "POST" }
        });
      }

      let form;

      try {
        form = await request.formData();
      } catch {
        return Response.json(
          { error: "Invalid request format" },
          { status: 400 }
        );
      }

      const signedRequest = form.get("signed_request");

      const payload = await verifyDeletionRequest(
        signedRequest,
        env.META_APP_SECRET
      );

      if (!payload) {
        return Response.json(
          { error: "Invalid signed request" },
          { status: 400 }
        );
      }

      // This Worker stores broadcast status, not Facebook
      // user profiles or Facebook user IDs.

      const code = crypto.randomUUID()
        .replace(/-/g, "")
        .toUpperCase();

      await env.LIVE_STATUS.put(
        "deletion:" + code,
        JSON.stringify({
          status: "completed",
          message: "No Facebook user profile data is stored by this Worker.",
          confirmation_code: code,
          completed_at: new Date().toISOString()
        }),
        { expirationTtl: 7776000 }
      );

      return Response.json({
        url: url.origin +
          "/api/data-deletion-status?code=" + code,
        confirmation_code: code
      });
    }

    // PUBLIC LIVE STATUS
    if (url.pathname === "/api/live-status") {
      const saved = await env.LIVE_STATUS.get("broadcast");

      return Response.json(
        saved ? JSON.parse(saved) : {
          live: false,
          status: "OFF_AIR",
          videoId: null
        },
        {
          headers: { "Cache-Control": "no-store" }
        }
      );
    }

    // META WEBHOOK VERIFICATION
    if (
      url.pathname === "/api/meta-webhook" &&
      request.method === "GET"
    ) {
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

      return new Response("Verification failed", {
        status: 403
      });
    }

    // META WEBHOOK EVENTS
    if (
      url.pathname === "/api/meta-webhook" &&
      request.method === "POST"
    ) {
      const body = await request.text();

      const valid = await verifySignature(
        body,
        request.headers.get("x-hub-signature-256"),
        env.META_APP_SECRET
      );

      if (!valid) {
        return new Response("Invalid signature", {
          status: 401
        });
      }

      let payload;

      try {
        payload = JSON.parse(body);
      } catch {
        return new Response("Invalid JSON", { status: 400 });
      }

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

      return new Response("EVENT_RECEIVED", {
        status: 200
      });
    }

    // WEBSITE FILES
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("TL TV Live Worker is running", {
      status: 200
    });
  }
};
