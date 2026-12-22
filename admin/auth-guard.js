
(async function () {
  "use strict";

  const config = window.TLTV_CONFIG;

  function showError(message) {
    document.body.innerHTML = `
      <div style="
        background:#080e1a;
        color:white;
        min-height:100vh;
        display:grid;
        place-items:center;
        font-family:Arial;
        text-align:center;
        padding:25px;
      ">
        <div>
          <h2>TL TV DIGITAL</h2>
          <p>${String(message).replace(/[&<>"']/g, c => ({
            "&":"&amp;",
            "<":"&lt;",
            ">":"&gt;",
            '"':"&quot;",
            "'":"&#39;"
          })[c])}</p>
          <a href="login.html" style="color:#55a9ff">
            Return to Login
          </a>
        </div>
      </div>`;
  }

  try {
    if (
      !config ||
      !config.SUPABASE_URL ||
      !config.SUPABASE_PUBLISHABLE_KEY ||
      !window.supabase
    ) {
      throw new Error("Supabase configuration unavailable.");
    }

    const client = window.supabase.createClient(
      config.SUPABASE_URL,
      config.SUPABASE_PUBLISHABLE_KEY
    );

    const {
      data: sessionData,
      error: sessionError
    } = await client.auth.getSession();

    if (sessionError) throw sessionError;

    const session = sessionData.session;

    if (!session) {
      window.location.replace("login.html");
      return;
    }

    const {
      data: roleData,
      error: roleError
    } = await client
      .from("tltv_admin_roles")
      .select("role")
      .eq("user_id", session.user.id)
      .maybeSingle();

    if (roleError) throw roleError;

    const allowedRoles = [
      "super_admin",
      "administrator",
      "editor",
      "broadcast_operator"
    ];

    if (
      !roleData ||
      !allowedRoles.includes(roleData.role)
    ) {
      await client.auth.signOut();
      window.location.replace("login.html");
      return;
    }

    window.TLTV_ADMIN = {
      supabase: client,
      user: session.user,
      role: roleData.role
    };

    // Prevent repeated login records during the same
    // authenticated browser-tab session.
    const loginKey =
      "tltv_login_logged_" +
      session.user.id +
      "_" +
      session.expires_at;

    try {
      if (!sessionStorage.getItem(loginKey)) {
        const { error: logError } = await client
          .from("tltv_activity_logs")
          .insert({
            user_id: session.user.id,
            actor_email: session.user.email,
            action: "Administrator login",
            module: "Authentication",
            details: {
              role: roleData.role
            }
          });

        if (logError) {
          console.error("Activity log error:", logError);
        } else {
          sessionStorage.setItem(loginKey, "true");
        }
      }
    } catch (logError) {
      console.error(
        "Login tracking error:",
        logError
      );
    }

    document.body.style.visibility = "visible";

    window.dispatchEvent(
      new Event("tltv-admin-ready")
    );

  } catch (error) {
    console.error(
      "TL TV authentication error:",
      error
    );

    showError(
      error.message ||
      "Unable to verify administrator access."
    );

    document.body.style.visibility = "visible";
  }

})();
