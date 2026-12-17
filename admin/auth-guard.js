
(async function () {
  const config = window.TLTV_CONFIG;

  if (!config) {
    window.location.replace('login.html');
    return;
  }

  const client = window.supabase.createClient(
    config.SUPABASE_URL,
    config.SUPABASE_PUBLISHABLE_KEY
  );

  const { data, error } = await client.auth.getSession();

  if (error || !data.session) {
    window.location.replace('login.html');
    return;
  }

  window.TLTV_ADMIN = {
    supabase: client,
    user: data.session.user
  };
})();
