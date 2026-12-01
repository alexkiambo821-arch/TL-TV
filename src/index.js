
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // TL TV live status endpoint
    if (url.pathname === "/api/live-status") {
      return Response.json({
        live: false,
        status: "not_configured",
        message: "TL TV automatic detection is being configured."
      }, {
        headers: {
          "Cache-Control": "no-store"
        }
      });
    }

    // Keep serving the existing TL TV website
    return env.ASSETS.fetch(request);
  }
};
