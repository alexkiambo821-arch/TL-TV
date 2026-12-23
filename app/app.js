
/* ==========================================
   TL TV DIGITAL
   Application Foundation
   ========================================== */

const TLTV_CONFIG = {
  supabaseUrl: "https://pstkqnlabohsshnrhbfb.supabase.co",
  supabaseKey: "sb_publishable_pm9MytT4muJLqfHrAI6AVg_WjKN2RpU",
  liveWorker: "https://tl-tv-live.alexkiambo821.workers.dev"
};

const TLTV = {
  init() {
    this.setYear();
    this.setupNavigation();
    this.setupInstallation();
    this.loadTrendingShows();
    this.loadLiveStatus();
    this.prepareContentSections();
  },

  setYear() {
    const year = document.getElementById("currentYear");
    if (year) year.textContent = new Date().getFullYear();
  },

  async supabaseRequest(endpoint) {
    const response = await fetch(
      `${TLTV_CONFIG.supabaseUrl}/rest/v1/${endpoint}`,
      {
        headers: {
          apikey: TLTV_CONFIG.supabaseKey,
          Authorization: `Bearer ${TLTV_CONFIG.supabaseKey}`,
          Accept: "application/json"
        }
      }
    );

    if (!response.ok) {
      throw new Error(`Database request failed: ${response.status}`);
    }

    return response.json();
  },

  async loadTrendingShows() {
    const container = document.getElementById("trendingShows");
    if (!container) return;

    try {
      const response = await fetch(
        `${TLTV_CONFIG.supabaseUrl}/rest/v1/rpc/get_active_homepage_banners`,
        {
          method: "POST",
          headers: {
            apikey: TLTV_CONFIG.supabaseKey,
            Authorization: `Bearer ${TLTV_CONFIG.supabaseKey}`,
            "Content-Type": "application/json"
          },
          body: "{}"
        }
      );

      if (!response.ok) {
        throw new Error("Could not load trending shows.");
      }

      const banners = await response.json();

      container.replaceChildren();

      if (!Array.isArray(banners) || banners.length === 0) {
        container.innerHTML =
          '<div class="loading-card">New shows coming soon.</div>';
        return;
      }

      banners.forEach(banner => {
        if (!banner.image_url) return;

        const card = document.createElement("a");
        card.className = "show-card";
        card.href = this.safeUrl(banner.destination_url) || "#shows";

        const image = document.createElement("img");
        image.src = banner.image_url;
        image.alt = banner.title || "TL TV show";
        image.loading = "lazy";

        const details = document.createElement("div");
        details.className = "show-card-details";

        const title = document.createElement("h3");
        title.textContent = banner.title || "Featured Show";

        details.appendChild(title);
        card.appendChild(image);
        card.appendChild(details);

        container.appendChild(card);
      });

      if (!container.children.length) {
        container.innerHTML =
          '<div class="loading-card">New shows coming soon.</div>';
      }

    } catch (error) {
      console.error("TL TV trending shows:", error);

      container.innerHTML =
        '<div class="loading-card">Trending shows are temporarily unavailable.</div>';
    }
  },

  safeUrl(value) {
    if (!value) return null;

    try {
      const url = new URL(value, window.location.href);

      if (url.protocol === "https:" || url.protocol === "http:") {
        return url.href;
      }
    } catch (error) {
      console.warn("Invalid URL:", value);
    }

    return null;
  },

  async loadLiveStatus() {
    try {
      const response = await fetch(
        `${TLTV_CONFIG.liveWorker}/api/live-status`,
        { cache: "no-store" }
      );

      if (!response.ok) return;

      const data = await response.json();
      console.log("TL TV broadcast status:", data);

      // The actual video player will be integrated
      // after we verify the Worker response structure.

    } catch (error) {
      console.warn("Live status currently unavailable:", error);
    }
  },

  prepareContentSections() {
    const programmes = document.getElementById("programmeList");
    const news = document.getElementById("newsList");

    if (programmes) {
      programmes.innerHTML =
        '<div class="loading-card">Programme integration is coming next.</div>';
    }

    if (news) {
      news.innerHTML =
        '<div class="loading-card">News integration is coming next.</div>';
    }
  },

  setupNavigation() {
    document.querySelectorAll(".mobile-nav a, .desktop-nav a")
      .forEach(link => {
        link.addEventListener("click", () => {
          document.querySelectorAll(
            ".mobile-nav a, .desktop-nav a"
          ).forEach(item => item.classList.remove("active"));

          document.querySelectorAll(
            `[href="${link.getAttribute("href")}"]`
          ).forEach(item => item.classList.add("active"));
        });
      });

    const search = document.getElementById("searchButton");

    if (search) {
      search.addEventListener("click", () => {
        alert("TL TV Digital search is coming soon.");
      });
    }

    const notifications =
      document.getElementById("notificationButton");

    if (notifications) {
      notifications.addEventListener("click", () => {
        alert("You have no new notifications.");
      });
    }

    const liveButton =
      document.getElementById("watchLiveButton");

    if (liveButton) {
      liveButton.addEventListener("click", () => {
        alert("The TL TV live player will be connected in the broadcasting integration stage.");
      });
    }
  },

  setupInstallation() {
    let installPrompt = null;

    const installButton =
      document.getElementById("installButton");

    const installSection =
      document.getElementById("installSection");

    if (!installButton) return;

    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      installPrompt = event;

      if (installSection) {
        installSection.style.display = "flex";
      }
    });

    installButton.addEventListener("click", async () => {
      if (!installPrompt) {
        alert(
          "To install TL TV Digital, use your browser menu and select Install App or Add to Home Screen. The app installation setup will be completed next."
        );
        return;
      }

      installPrompt.prompt();

      await installPrompt.userChoice;
      installPrompt = null;
    });

    window.addEventListener("appinstalled", () => {
      installPrompt = null;
      installButton.textContent = "APP INSTALLED";
      installButton.disabled = true;
    });
  }
};

document.addEventListener("DOMContentLoaded", () => {
  TLTV.init();
});
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .then(registration => {
        console.log("TL TV Digital service worker registered:", registration.scope);
      })
      .catch(error => {
        console.error("Service worker registration failed:", error);
      });
  });
}
