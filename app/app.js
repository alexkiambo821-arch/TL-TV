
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
  installPrompt: null,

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

    this.showMessage(container, "Loading featured shows...");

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
        throw new Error(`Banner request failed: ${response.status}`);
      }

      const banners = await response.json();
      container.replaceChildren();

      if (!Array.isArray(banners) || !banners.length) {
        this.showMessage(container, "New shows coming soon.");
        return;
      }

      banners.forEach(banner => {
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
        title.textContent = String(
          banner.title || "Featured Show"
        ).trim();

        details.appendChild(title);
        card.append(image, details);
        container.appendChild(card);
      });

      if (!container.children.length) {
        this.showMessage(container, "New shows coming soon.");
      }

    } catch (error) {
      console.error("TL TV trending shows:", error);
      this.showMessage(
        container,
        "Trending shows are temporarily unavailable."
      );
    }
  },

  safeUrl(value) {
    if (!value) return null;

    try {
      const url = new URL(value, window.location.href);

      if (
        url.protocol === "https:" ||
        url.protocol === "http:"
      ) {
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
      if (!indicator) return;

      const isLive =
        data.live === true ||
        String(data.status || "").toUpperCase() === "LIVE";

      indicator.replaceChildren();

      const dot = document.createElement("i");
      indicator.appendChild(dot);
      indicator.appendChild(
        document.createTextNode(isLive ? " LIVE" : " OFF AIR")
      );

      if (!isLive) {
        indicator.style.color = "#a3adbd";
        dot.style.background = "#7d8798";
        dot.style.boxShadow = "none";
      } else {
        indicator.style.color = "";
        dot.style.background = "";
        dot.style.boxShadow = "";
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
        .map(programme => ({
          ...programme,
          title: String(programme.title || "").trim(),
          day: String(programme.day || "").trim(),
          start_time: String(programme.start_time || "").trim(),
          end_time: String(programme.end_time || "").trim(),
          hosts: String(programme.hosts || "").trim(),
          description: String(programme.description || "").trim()
        }))
        .filter(programme =>
          programme.title &&
          days.some(day =>
            day.toLowerCase() === programme.day.toLowerCase()
          )
        )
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
        "Unable to load the programme schedule. Please try again later."
      );
    }
  },

  renderProgrammes() {
    const container = document.getElementById("programmeList");
    if (!container) return;

    container.replaceChildren();

    if (!this.programmes.length) {
      this.showMessage(
        container,
        "No programmes are currently available."
      );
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
        programme =>
          programme.day.toLowerCase() === day.toLowerCase()
      );

      if (!dayProgrammes.length) return;

      const section = document.createElement("section");
      section.className = "programme-day-section";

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
        title.textContent = programme.title;

        const host = document.createElement("p");
        host.className = "programme-host";
        host.textContent = programme.hosts
          ? `Hosted by ${programme.hosts}`
          : "TL TV Programme";

        const description = document.createElement("p");
        description.className = "programme-description";
        description.textContent = programme.description;

        card.append(top, title, host, description);
        list.appendChild(card);
      });

      section.append(heading, list);
      container.appendChild(section);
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

      const publishedArticles = articles
        .map(article => ({
          ...article,
          title: String(article.title || "").trim(),
          category: String(article.category || "News").trim(),
          summary: String(article.summary || "").trim(),
          image: this.safeUrl(article.image)
        }))
        .filter(article => article.title);

      container.replaceChildren();

      if (!publishedArticles.length) {
        this.showMessage(
          container,
          "No news articles have been published yet."
        );
        return;
      }

      publishedArticles.forEach((article, index) => {
        const card = document.createElement("article");

        card.className =
          "news-card" + (index === 0 ? " featured" : "");

        if (article.image) {
          const imageWrap = document.createElement("div");
          imageWrap.className = "news-image-wrap";

          const image = document.createElement("img");
          image.className = "news-image";
          image.src = article.image;
          image.alt = article.title;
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
        category.textContent = article.category;

        const title = document.createElement("h3");
        title.textContent = article.title;

        const date = document.createElement("p");
        date.className = "news-date";
        date.textContent = this.formatDate(article.date);

        const summary = document.createElement("p");
        summary.className = "news-summary";
        summary.textContent = article.summary;

        content.append(category, title, date, summary);
        card.appendChild(content);
        container.appendChild(card);
      });

    } catch (error) {
      console.error("TL TV news:", error);

      this.showMessage(
        container,
        "Unable to load the latest news. Please try again later."
      );
    }
  },

  formatDate(value) {
    if (!value) return "";

    const date = new Date(`${value}T00:00:00`);

    if (Number.isNaN(date.getTime())) {
      return String(value);
    }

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

    const match = cleaned.match(
      /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/
    );

    if (!match) return 0;

    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const period = match[3];

    if (minute > 59) return 0;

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
    document.querySelectorAll(
      ".mobile-nav a, .desktop-nav a"
    ).forEach(link => {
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
        alert(
          "The TL TV live player will be connected in the broadcasting integration stage."
        );
      });
    }
  },

  setupInstallation() {
    const installButton =
      document.getElementById("installButton");

    const installSection =
      document.getElementById("installSection");

    if (!installButton) return;

    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      this.installPrompt = event;

      if (installSection) {
        installSection.style.display = "flex";
      }
    });

    installButton.addEventListener("click", async () => {
      if (!this.installPrompt) {
        alert(
          "To install TL TV Digital, use your browser menu and select Install App or Add to Home Screen."
        );
        return;
      }

      this.installPrompt.prompt();
      await this.installPrompt.userChoice;
      this.installPrompt = null;
    });

    window.addEventListener("appinstalled", () => {
      this.installPrompt = null;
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
        console.error(
          "Service worker registration failed:",
          error
        );
      });
  });
}
