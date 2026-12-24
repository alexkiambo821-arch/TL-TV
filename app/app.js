
/* ==========================================
   TL TV DIGITAL
   Premium Application Foundation
   ========================================== */

const TLTV_CONFIG = {
  supabaseUrl: "https://pstkqnlabohsshnrhbfb.supabase.co",
  supabaseKey: "sb_publishable_pm9MytT4muJLqfHrAI6AVg_WjKN2RpU",
  liveWorker: "https://tl-tv-live.alexkiambo821.workers.dev"
};

const TLTV = {
  programmes: [],
  selectedDay: "All",

  init() {
    this.setYear();
    this.setupNavigation();
    this.setupInstallation();
    this.loadTrendingShows();
    this.loadLiveStatus();
    this.loadProgrammes();
    this.loadNews();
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

      if (!Array.isArray(banners) || !banners.length) {
        this.showMessage(container, "New shows coming soon.");
        return;
      }

      banners.forEach(banner => {
        if (!banner.image_url) return;

        const imageUrl = this.safeUrl(banner.image_url);
        if (!imageUrl) return;

        const card = document.createElement("a");
        card.className = "show-card";
        card.href = this.safeUrl(banner.destination_url) || "#shows";

        const image = document.createElement("img");
        image.src = imageUrl;
        image.alt = String(banner.title || "TL TV show").trim();
        image.loading = "lazy";

        const details = document.createElement("div");
        details.className = "show-card-details";

        const title = document.createElement("h3");
        title.textContent = String(banner.title || "Featured Show").trim();

        details.appendChild(title);
        card.append(image, details);
        container.appendChild(card);
      });

      if (!container.children.length) {
        this.showMessage(container, "New shows coming soon.");
      }

    } catch (error) {
      console.error("TL TV trending shows:", error);
      this.showMessage(container, "Trending shows are temporarily unavailable.");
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

      const indicator = document.querySelector(".live-indicator");
      if (indicator) {
        const isLive = data.live === true || data.status === "LIVE";
        indicator.innerHTML = isLive
          ? "<i></i> LIVE"
          : "<i></i> OFF AIR";

        if (!isLive) {
          indicator.style.color = "#a3adbd";
          indicator.querySelector("i").style.background = "#7d8798";
          indicator.querySelector("i").style.boxShadow = "none";
        }
      }

    } catch (error) {
      console.warn("Live status currently unavailable:", error);
    }
  },

  async loadProgrammes() {
    const container = document.getElementById("programmeList");
    if (!container) return;

    this.showMessage(container, "Loading programmes...");

    try {
      const response = await fetch(
        `${TLTV_CONFIG.liveWorker}/api/public/programmes`,
        { cache: "no-store" }
      );

      if (!response.ok) {
        throw new Error(`Programmes request failed: ${response.status}`);
      }

      const result = await response.json();

      const programmes = Array.isArray(result)
        ? result
        : result.programmes;

      if (!Array.isArray(programmes)) {
        throw new Error("Invalid programmes response.");
      }

      const days = [
        "Monday", "Tuesday", "Wednesday",
        "Thursday", "Friday", "Saturday", "Sunday"
      ];

      this.programmes = programmes
        .filter(programme =>
          programme.is_active !== false &&
          programme.is_active !== "false"
        )
        .map(programme => ({
          ...programme,
          title: String(programme.title || "").trim(),
          day: String(programme.day || "").trim(),
          start_time: String(programme.start_time || "").trim(),
          end_time: String(programme.end_time || "").trim(),
          hosts: String(programme.hosts || "").trim(),
          description: String(programme.description || "").trim()
        }))
        .sort((a, b) => {
          const dayDifference =
            days.indexOf(a.day) - days.indexOf(b.day);

          if (dayDifference !== 0) return dayDifference;

          return this.timeToMinutes(a.start_time) -
            this.timeToMinutes(b.start_time);
        });

      this.selectedDay = "All";
      this.renderProgrammes();

    } catch (error) {
      console.error("TL TV programmes:", error);
      this.showMessage(
        container,
        "Programmes are temporarily unavailable. Please try again later."
      );
    }
  },

  renderProgrammes() {
    const container = document.getElementById("programmeList");
    if (!container) return;

    container.replaceChildren();

    if (!this.programmes.length) {
      this.showMessage(container, "No programmes are currently available.");
      return;
    }

    const days = [
      "Monday", "Tuesday", "Wednesday",
      "Thursday", "Friday", "Saturday", "Sunday"
    ];

    const tabs = document.createElement("div");
    tabs.className = "programme-day-tabs";

    ["All", ...days].forEach(day => {
      const button = document.createElement("button");
      button.type = "button";
      button.className =
        "programme-day-tab" +
        (this.selectedDay === day ? " active" : "");
      button.textContent = day === "All" ? "All Days" : day;

      button.addEventListener("click", () => {
        this.selectedDay = day;
        this.renderProgrammes();
      });

      tabs.appendChild(button);
    });

    container.appendChild(tabs);

    const visibleDays = this.selectedDay === "All"
      ? days
      : [this.selectedDay];

    visibleDays.forEach(day => {
      const dayProgrammes = this.programmes.filter(
        programme => programme.day.toLowerCase() === day.toLowerCase()
      );

      if (!dayProgrammes.length) return;

      const heading = document.createElement("h3");
      heading.className = "programme-day-heading";
      heading.textContent = day;

      const list = document.createElement("div");
      list.className = "programme-list";

      dayProgrammes.forEach(programme => {
        const card = document.createElement("article");
        card.className = "programme-card";

        const top = document.createElement("div");
        top.className = "programme-card-top";

        const dayLabel = document.createElement("span");
        dayLabel.className = "programme-day";
        dayLabel.textContent = day;

        const time = document.createElement("span");
        time.className = "programme-time";
        time.textContent =
          `${this.formatTime(programme.start_time)} – ${this.formatTime(programme.end_time)}`;

        top.append(dayLabel, time);

        const title = document.createElement("h3");
        title.textContent = programme.title || "Untitled Programme";

        const host = document.createElement("p");
        host.className = "programme-host";
        host.textContent = programme.hosts
          ? `Hosted by ${programme.hosts}`
          : "TL TV Programme";

        const description = document.createElement("p");
        description.className = "programme-description";
        description.textContent = programme.description || "";

        card.append(top, title, host, description);
        list.appendChild(card);
      });

      container.append(heading, list);
    });
  },

  async loadNews() {
    const container = document.getElementById("newsList");
    if (!container) return;

    this.showMessage(container, "Loading latest news...");

    try {
      const response = await fetch(
        `${TLTV_CONFIG.liveWorker}/api/public/news`,
        { cache: "no-store" }
      );

      if (!response.ok) {
        throw new Error(`News request failed: ${response.status}`);
      }

      const result = await response.json();
      const articles = Array.isArray(result)
        ? result
        : result.news;

      if (!Array.isArray(articles)) {
        throw new Error("Invalid news response.");
      }

      container.replaceChildren();

      if (!articles.length) {
        this.showMessage(container, "No news articles have been published yet.");
        return;
      }

      articles.forEach((article, index) => {
        const card = document.createElement("article");
        card.className = "news-card" + (index === 0 ? " featured" : "");

        const imageUrl = this.safeUrl(article.image);

        if (imageUrl) {
          const imageWrap = document.createElement("div");
          imageWrap.className = "news-image-wrap";

          const image = document.createElement("img");
          image.className = "news-image";
          image.src = imageUrl;
          image.alt = String(article.title || "TL TV News").trim();
          image.loading = index === 0 ? "eager" : "lazy";

          image.addEventListener("error", () => {
            imageWrap.remove();
          });

          imageWrap.appendChild(image);
          card.appendChild(imageWrap);
        }

        const content = document.createElement("div");
        content.className = "news-content";

        const category = document.createElement("span");
        category.className = "news-category";
        category.textContent = String(article.category || "News").trim();

        const title = document.createElement("h3");
        title.textContent = String(article.title || "Untitled Article").trim();

        const date = document.createElement("p");
        date.className = "news-date";
        date.textContent = this.formatDate(article.date);

        const summary = document.createElement("p");
        summary.className = "news-summary";
        summary.textContent = String(article.summary || "").trim();

        content.append(category, title, date, summary);
        card.appendChild(content);
        container.appendChild(card);
      });

    } catch (error) {
      console.error("TL TV news:", error);
      this.showMessage(
        container,
        "Latest news is temporarily unavailable. Please try again later."
      );
    }
  },

  formatDate(value) {
    if (!value) return "";

    const date = new Date(value + "T00:00:00");

    if (Number.isNaN(date.getTime())) return value;

    return new Intl.DateTimeFormat("en-KE", {
      day: "numeric",
      month: "short",
      year: "numeric"
    }).format(date);
  },

  formatTime(value) {
    const cleaned = String(value || "").trim();

    const match = cleaned.match(
      /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i
    );

    if (!match) return cleaned;

    let hour = Number(match[1]);
    const minute = match[2];
    let period = match[3]?.toUpperCase();

    if (!period) {
      if (hour > 23) return cleaned;
      period = hour >= 12 ? "PM" : "AM";
      hour = hour % 12 || 12;
    }

    if (hour < 1 || hour > 12) return cleaned;

    return `${hour}:${minute} ${period}`;
  },

  timeToMinutes(value) {
    const cleaned = String(value || "").trim().toUpperCase();
    const match = cleaned.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/);

    if (!match) return 0;

    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const period = match[3];

    if (period) {
      hour = hour % 12;
      if (period === "PM") hour += 12;
    }

    return hour * 60 + minute;
  },

  showMessage(container, message) {
    const element = document.createElement("div");
    element.className = "loading-card";
    element.textContent = message;
    container.replaceChildren(element);
  },

  setupNavigation() {
    document.querySelectorAll(".mobile-nav a, .desktop-nav a")
      .forEach(link => {
        link.addEventListener("click", () => {
          const target = link.getAttribute("href");

          document.querySelectorAll(
            ".mobile-nav a, .desktop-nav a"
          ).forEach(item => {
            item.classList.toggle(
              "active",
              item.getAttribute("href") === target
            );
          });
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
          "To install TL TV Digital, use your browser menu and select Install App or Add to Home Screen."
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
        console.log(
          "TL TV Digital service worker registered:",
          registration.scope
        );
      })
      .catch(error => {
        console.error("Service worker registration failed:", error);
      });
  });
}
