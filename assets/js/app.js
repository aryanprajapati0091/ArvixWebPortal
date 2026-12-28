"use strict";

(() => {
  const DRAFT_KEY = "arvix_releases_draft";
  const ACCENT_KEY = "arvix_accent";
  const PUBLISHED_KEY = "arvix_published";
  const ACCENT_VARS = ["--accent", "--accent-light", "--accent-rgb", "--accent-2", "--accent-ink"];
  const PAGE_SIZE = 6;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const h = (tag, props, ...children) => {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([key, value]) => {
      if (value === false || value === null || value === undefined) return;
      if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "class") node.className = value;
      else node.setAttribute(key, value === true ? "" : value);
    });
    node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  };

  const icon = (name) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    svg.setAttribute("class", `icon i-${name}`);
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  };

  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const celebrate = (origin, amount) => {
    if (!origin || reducedMotion()) return;
    const box = origin.getBoundingClientRect();
    const layer = h("div", { class: "confetti", "aria-hidden": "true" });
    for (let index = 0; index < amount; index += 1) {
      const bit = h("i");
      const angle = (Math.PI * 2 * index) / amount;
      const reach = 40 + Math.random() * (amount * 2.4);
      bit.style.setProperty("--x", `${Math.cos(angle) * reach}px`);
      bit.style.setProperty("--y", `${Math.sin(angle) * reach}px`);
      bit.style.setProperty("--h", String((index * 47) % 360));
      layer.append(bit);
    }
    layer.style.setProperty("left", `${box.left + box.width / 2}px`);
    layer.style.setProperty("top", `${box.top + box.height / 2}px`);
    (document.querySelector("dialog[open]") || document.body).append(layer);
    setTimeout(() => layer.remove(), 900);
  };

  const initRipple = () => {
    document.addEventListener("pointerdown", (event) => {
      const button = event.target.closest(".btn, .tabs button");
      if (!button || button.disabled || reducedMotion()) return;
      const box = button.getBoundingClientRect();
      const ripple = h("span", { class: "ripple", "aria-hidden": "true" });
      ripple.style.setProperty("left", `${event.clientX - box.left}px`);
      ripple.style.setProperty("top", `${event.clientY - box.top}px`);
      button.append(ripple);
      setTimeout(() => ripple.remove(), 600);
    });
  };

  const countTo = (node, target) => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still || !target) {
      node.textContent = target;
      return;
    }
    let start = 0;
    const tick = (time) => {
      start = start || time;
      const progress = Math.min(1, (time - start) / 800);
      node.textContent = Math.round(target * (1 - Math.pow(1 - progress, 3)));
      if (progress < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const store = {
    get(key) {
      try { return localStorage.getItem(key); } catch (error) { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); return true; } catch (error) { return false; }
    },
    remove(key) {
      try { localStorage.removeItem(key); } catch (error) { return false; }
      return true;
    }
  };

  const safeUrl = (value) => {
    try {
      const url = new URL(String(value));
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (error) {
      return "";
    }
  };

  const detectType = (name, url) => {
    const path = String(url).split(/[?#]/)[0].toLowerCase();
    if (path.endsWith(".apk")) return "apk";
    if (path.endsWith(".iso")) return "os";
    return /^arvix\s*os$/i.test(String(name).trim()) ? "os" : "apk";
  };

  const clean = (value, fallback = "") => {
    const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
    return text || fallback;
  };

  const normalize = (raw) => {
    if (!raw || typeof raw !== "object") return null;
    const appName = clean(raw.app_name);
    const version = clean(raw.version);
    const title = clean(raw.title);
    const url = safeUrl(raw.url);
    if (!appName || !version || !title || !url) return null;
    const type = raw.type === "os" || raw.type === "apk" ? raw.type : detectType(appName, url);
    const sha = clean(raw.sha256).toLowerCase();
    const date = clean(raw.date);
    return {
      id: clean(raw.id, `${type}|${appName}|${version}|${url}`),
      type,
      app_name: appName,
      version,
      title,
      url,
      platform: clean(raw.platform, type === "os" ? "x86_64 (64-bit)" : "Android"),
      size: clean(raw.size, "Not specified"),
      sha256: /^[a-f0-9]{64}$/.test(sha) ? sha : "",
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
      changelog: clean(raw.changelog, "No changelog provided for this release."),
      latest: raw.latest === true
    };
  };

  const normalizeList = (data) => (Array.isArray(data) ? data.map(normalize).filter(Boolean) : []);

  const readDraft = () => {
    const text = store.get(DRAFT_KEY);
    if (text === null) return null;
    try {
      const data = JSON.parse(text);
      return Array.isArray(data) ? normalizeList(data) : null;
    } catch (error) {
      return null;
    }
  };

  const fetchLive = async () => {
    const response = await fetch(`data/releases.json?t=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`data/releases.json returned ${response.status}`);
    return normalizeList(await response.json());
  };

  const serialize = (list) => `${JSON.stringify(list, null, 2)}\n`;

  const readPublished = () => {
    try {
      return JSON.parse(store.get(PUBLISHED_KEY));
    } catch (error) {
      return null;
    }
  };

  const settleDraft = (live) => {
    const draft = readDraft();
    if (!draft) return false;
    const mine = serialize(draft);
    const online = serialize(live);
    const published = readPublished();
    const superseded = Boolean(published) && published.content === mine && online !== published.before;
    if (mine !== online && !superseded) return false;
    store.remove(DRAFT_KEY);
    store.remove(PUBLISHED_KEY);
    return true;
  };

  const sortReleases = (list) => [...list].sort((a, b) =>
    b.date.localeCompare(a.date) || b.version.localeCompare(a.version, undefined, { numeric: true }));

  const recommended = (list) => {
    const builds = sortReleases(list.filter((item) => item.type === "os"));
    return builds.find((item) => item.latest) || builds[0] || null;
  };

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      const area = h("textarea", { class: "trap", readonly: true });
      area.value = text;
      (document.querySelector("dialog[open]") || document.body).append(area);
      area.select();
      let done = false;
      try { done = document.execCommand("copy"); } catch (inner) { done = false; }
      area.remove();
      return done;
    }
  };

  const copyButton = (label, text) => {
    const caption = h("span", null, text ? label : "No SHA-256");
    const button = h("button", { type: "button", class: "btn btn-sm", disabled: !text }, icon("copy"), caption);
    button.addEventListener("click", async () => {
      const done = await copyText(text);
      caption.textContent = done ? "Copied" : "Copy failed";
      if (done) celebrate(button, 16);
      setTimeout(() => { caption.textContent = label; }, 1400);
    });
    return button;
  };

  const fileName = (item) => {
    let name = "";
    try {
      name = decodeURIComponent(new URL(item.url).pathname.split("/").pop());
    } catch (error) {
      name = "";
    }
    const extension = item.type === "os" ? ".iso" : ".apk";
    if (/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(name) && name.toLowerCase().endsWith(extension)) return name;
    return item.type === "os" ? "arvix-os.iso" : "arvix-app.apk";
  };

  const verifyCommand = (item) => item.sha256
    ? `echo "${item.sha256}  ${fileName(item)}" | sha256sum -c -`
    : `sha256sum ${fileName(item)}`;

  const downloadLink = (item, small) => h("a", {
    class: `btn btn-primary${small ? " btn-sm" : ""}`,
    href: item.url,
    rel: "noopener noreferrer"
  }, icon("download"), "Download");

  const showDetails = (item) => {
    let dialog = $("#modal");
    if (!dialog) {
      dialog = h("dialog", { id: "modal", "aria-labelledby": "modal-title" });
      dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
      document.body.append(dialog);
    }
    const specs = [
      ["App", item.app_name], ["Version", item.version], ["Platform", item.platform],
      ["Size", item.size], ["Released", item.date || "Not specified"], ["SHA-256", item.sha256 || "Not provided"]
    ];
    const command = verifyCommand(item);
    dialog.replaceChildren(
      h("div", { class: "modal-head" },
        h("h2", { id: "modal-title" }, item.title),
        h("button", { type: "button", class: "btn btn-sm", onclick: () => dialog.close() }, "Close")),
      h("div", { class: "modal-body" },
        h("dl", { class: "specs" }, specs.map(([term, value]) => [h("dt", null, term), h("dd", null, value)])),
        h("h3", null, "Changelog"),
        h("p", { class: "changelog" }, item.changelog),
        h("h3", null, "Verify your download"),
        h("p", { class: "muted" }, item.sha256
          ? `Run this in the folder that holds ${fileName(item)}. A good file prints OK.`
          : "The publisher did not provide a hash. This prints your file's hash, but there is nothing to compare it with."),
        h("code", { class: "cmd" }, command),
        h("div", { class: "actions" }, copyButton("Copy command", command), downloadLink(item, true)))
    );
    dialog.showModal();
  };

  const detailsButton = (item) => h("button", { type: "button", class: "btn btn-sm", onclick: () => showDetails(item) }, icon("info"), "Details");

  const emptyState = (title, text, manageLink) => h("div", { class: "empty" },
    h("span", { class: "ico big" }, icon("box")),
    h("h3", null, title),
    h("p", null, text),
    manageLink ? h("a", { class: "btn", href: "manage.html" }, icon("lock"), "Open Release Manager") : null);

  const meta = (item) => [item.version, item.platform, item.size, item.date].filter((part) => part && part !== "Not specified").join("  ·  ");

  const paginate = (items, page) => {
    const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    const current = Math.min(Math.max(page, 1), pages);
    return { current, pages, slice: items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE) };
  };

  const renderPager = (node, info, go) => {
    node.hidden = info.pages < 2;
    node.replaceChildren(
      h("button", { type: "button", class: "btn btn-sm", disabled: info.current === 1, onclick: () => go(info.current - 1) }, "Previous"),
      h("span", null, `Page ${info.current} of ${info.pages}`),
      h("button", { type: "button", class: "btn btn-sm", disabled: info.current === info.pages, onclick: () => go(info.current + 1) }, "Next"));
  };

  const matches = (item, query) => !query ||
    [item.app_name, item.version, item.title, item.platform, item.date, item.sha256, item.changelog].join(" ").toLowerCase().includes(query);

  const debounce = (fn, wait) => {
    let timer = 0;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
  };

  const state = { releases: [], failed: false, draft: false, query: "", page: 1, app: "" };

  const failureState = () => emptyState("Releases could not be loaded", "Check your connection and reload the page.", false);

  const renderHome = () => {
    const builds = state.releases.filter((item) => item.type === "os");
    const apps = new Set(state.releases.filter((item) => item.type === "apk").map((item) => item.app_name.toLowerCase()));
    countTo($("#stat-os"), builds.length);
    countTo($("#stat-apk"), apps.size);
    countTo($("#stat-total"), state.releases.length);
    const top = recommended(state.releases);
    $("#hero-badge").textContent = top
      ? `Latest release ${top.version}${top.date ? ` · ${top.date}` : ""}`
      : "Security-focused Linux";
    $("#hero-cta-text").textContent = top ? `Download Arvix OS ${top.version}` : "Visit Downloads";
    $("#term-release").textContent = top ? top.version : "awaiting first build";
  };

  const renderDownloads = () => {
    const builds = sortReleases(state.releases.filter((item) => item.type === "os"));
    const top = recommended(state.releases);
    const featured = $("#featured");
    if (state.failed) featured.replaceChildren(failureState());
    else if (!top) featured.replaceChildren(emptyState("No Arvix OS builds published yet", "The first ISO will appear here as soon as it is released.", true));
    else {
      featured.replaceChildren(h("article", { class: "card featured" },
        h("p", { class: "eyebrow" }, "Recommended Stable"),
        h("h2", null, top.title),
        h("p", { class: "meta" }, meta(top)),
        h("p", { class: "muted changelog" }, top.changelog.length > 220 ? `${top.changelog.slice(0, 220)}…` : top.changelog),
        h("div", { class: "actions" }, downloadLink(top), copyButton("Copy SHA-256", top.sha256), detailsButton(top))));
    }
    $("#browser").hidden = !builds.length;
    const info = paginate(builds.filter((item) => matches(item, state.query)), state.page);
    state.page = info.current;
    $("#list").replaceChildren(...(info.slice.length ? info.slice.map((item) => h("article", { class: "card row" },
      h("div", null,
        h("h3", null, item.title, top && item.id === top.id ? h("span", { class: "tag" }, "Recommended") : null),
        h("p", { class: "meta" }, meta(item))),
      h("div", { class: "actions" }, detailsButton(item), copyButton("Copy SHA-256", item.sha256), downloadLink(item, true))))
      : [emptyState("No matching builds", "Try a different version, date or keyword.", false)]));
    renderPager($("#pager"), info, (page) => { state.page = page; renderDownloads(); });
  };

  const renderSuite = () => {
    const apks = sortReleases(state.releases.filter((item) => item.type === "apk"));
    const names = new Map();
    apks.forEach((item) => { if (!names.has(item.app_name.toLowerCase())) names.set(item.app_name.toLowerCase(), item.app_name); });
    if (!names.has(state.app)) state.app = "";
    const tabs = [["", "All APKs"], ...[...names].sort((a, b) => a[1].localeCompare(b[1]))];
    $("#browser").hidden = !apks.length;
    $("#tabs").replaceChildren(...tabs.map(([key, label]) => h("button", {
      type: "button",
      "aria-pressed": String(state.app === key),
      onclick: () => { state.app = key; state.page = 1; renderSuite(); $(`#tabs button[aria-pressed="true"]`).focus(); }
    }, label)));
    const blank = $("#blank");
    if (state.failed) blank.replaceChildren(failureState());
    else if (!apks.length) blank.replaceChildren(emptyState("No ArvixSuite APKs published yet", "Companion apps will appear here as soon as they are released.", true));
    else blank.replaceChildren();
    const found = apks.filter((item) => (!state.app || item.app_name.toLowerCase() === state.app) && matches(item, state.query));
    const info = paginate(found, state.page);
    state.page = info.current;
    $("#grid").replaceChildren(...(info.slice.length ? info.slice.map((item) => h("article", { class: "card lift apk" },
      h("div", { class: "apk-top" },
        h("span", { class: "monogram", "aria-hidden": "true" }, (item.app_name.match(/[\p{L}\p{N}]+/gu) || ["?"]).map((word) => word[0]).join("").slice(0, 2).toUpperCase()),
        h("div", null, h("h3", null, item.app_name), h("p", { class: "meta" }, item.version))),
      h("p", null, item.title, item.latest ? h("span", { class: "tag" }, "Latest") : null),
      h("p", { class: "meta" }, meta(item)),
      h("div", { class: "actions" }, detailsButton(item), copyButton("Copy SHA-256", item.sha256), downloadLink(item, true))))
      : [emptyState("No matching APKs", "Try a different app or keyword.", false)]));
    renderPager($("#pager"), info, (page) => { state.page = page; renderSuite(); });
  };

  const renderers = { home: renderHome, downloads: renderDownloads, suite: renderSuite };

  let loadTicket = 0;

  const loadReleases = async () => {
    const render = renderers[document.body.dataset.page];
    if (!render) return;
    const ticket = ++loadTicket;
    let live = null;
    try {
      live = await fetchLive();
    } catch (error) {
      live = null;
    }
    if (ticket !== loadTicket) return;
    if (live) settleDraft(live);
    const draft = readDraft();
    Object.assign(state, { releases: draft || live || [], failed: !draft && !live, draft: Boolean(draft) });
    const note = $("#draft-note");
    if (note) {
      const published = readPublished();
      note.hidden = !draft;
      note.textContent = draft && published && published.content === serialize(draft)
        ? "Published to GitHub. The live site is still updating."
        : "Not live yet. Only this browser can see these releases until they are published from the Release Manager.";
    }
    render();
  };

  const applyAccent = (name, save) => {
    const themes = window.ARVIX_ACCENTS;
    const key = themes[name] ? name : "orange";
    ACCENT_VARS.forEach((variable, index) => document.documentElement.style.setProperty(variable, themes[key][index]));
    $$(".accents button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.accent === key)));
    if (save) store.set(ACCENT_KEY, key);
  };

  const initImages = () => {
    $$("img[data-fallback], img[data-optional]").forEach((image) => {
      const recover = () => {
        const fallback = image.dataset.fallback;
        if (fallback) {
          delete image.dataset.fallback;
          image.src = fallback;
        } else if (image.hasAttribute("data-optional")) {
          image.hidden = true;
        }
      };
      image.addEventListener("error", recover);
      if (image.complete && image.naturalWidth === 0 && image.loading !== "lazy") recover();
    });
  };

  const initChrome = () => {
    initImages();
    applyAccent(store.get(ACCENT_KEY) || "orange", false);
    $$(".accents button").forEach((button) => button.addEventListener("click", () => {
      applyAccent(button.dataset.accent, true);
      celebrate(button, 14);
    }));
    const toggle = $(".menu-btn");
    toggle.addEventListener("click", () => {
      const open = $(".nav-links").classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    $("#year").textContent = new Date().getFullYear();
  };

  const initMotion = () => {
    const items = $$("[data-reveal]");
    if ("IntersectionObserver" in window) {
      document.documentElement.classList.add("motion");
      items.forEach((item) => item.style.setProperty("--delay", `${(Array.from(item.parentElement.children).indexOf(item) % 4) * 90}ms`));
      const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("in");
        observer.unobserve(entry.target);
      }), { threshold: 0.12 });
      items.forEach((item) => observer.observe(item));
    }
    const bar = $("#progress");
    const top = $("#to-top");
    let queued = false;
    const update = () => {
      queued = false;
      const range = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = `scaleX(${range > 0 ? Math.min(1, window.scrollY / range) : 0})`;
      top.classList.toggle("show", window.scrollY > 500);
    };
    window.addEventListener("scroll", () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(update);
    }, { passive: true });
    top.addEventListener("click", () => window.scrollTo({ top: 0 }));
    update();
  };

  const initSlider = () => {
    const track = $("#slider");
    if (!track) return;
    const slides = $$(".slide", track);
    const dots = $("#dots");
    let active = 0;
    const go = (index) => {
      const next = (index + slides.length) % slides.length;
      track.scrollTo({ left: slides[next].offsetLeft - slides[0].offsetLeft, behavior: "smooth" });
    };
    const buttons = slides.map((slide, index) => h("button", { type: "button", "aria-label": `Show slide ${index + 1}`, onclick: () => go(index) }));
    dots.append(...buttons);
    const mark = () => {
      active = Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / track.clientWidth)));
      buttons.forEach((button, index) => button.setAttribute("aria-current", String(index === active)));
      slides.forEach((slide, index) => slide.classList.toggle("active", index === active));
    };
    let queued = false;
    track.addEventListener("scroll", () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; mark(); });
    }, { passive: true });
    $("#prev").addEventListener("click", () => go(active - 1));
    $("#next").addEventListener("click", () => go(active + 1));
    mark();
  };

  const initSearch = () => {
    const input = $("#search");
    if (!input) return;
    input.addEventListener("input", debounce(() => {
      state.query = input.value.trim().toLowerCase();
      state.page = 1;
      renderers[document.body.dataset.page]();
    }, 220));
  };

  const initContact = () => {
    const form = $("#contact-form");
    if (!form) return;
    const status = $("#contact-status");
    const say = (text, bad) => {
      status.textContent = text;
      status.classList.toggle("bad", Boolean(bad));
    };
    const read = () => {
      const data = Object.fromEntries(["name", "email", "topic", "subject", "message"].map((key) => [key, form.elements[key].value.trim()]));
      const errors = {
        name: data.name ? "" : "Enter your name.",
        email: !data.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) ? "" : "Enter a valid email address or leave this empty.",
        subject: data.subject ? "" : "Enter a subject.",
        message: data.message ? "" : "Write a message."
      };
      Object.entries(errors).forEach(([key, text]) => {
        form.elements[key].setAttribute("aria-invalid", String(Boolean(text)));
        $(`#err-${key}`).textContent = text;
      });
      const bad = Object.keys(errors).find((key) => errors[key]);
      if (bad) {
        form.elements[bad].focus();
        say("Fix the highlighted fields.", true);
        return null;
      }
      return data;
    };
    const report = (data) => [
      `Topic: ${data.topic}`, `Subject: ${data.subject}`, `Name: ${data.name}`,
      `Email: ${data.email || "Not provided"}`, "", data.message
    ].join("\n");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = read();
      if (!data) return;
      const subject = encodeURIComponent(`[${data.topic}] ${data.subject}`);
      window.location.href = `mailto:${form.dataset.recipient}?subject=${subject}&body=${encodeURIComponent(report(data))}`;
      say("Opening your mail app. If nothing happens, use Copy Formatted Report.");
    });
    $("#copy-report").addEventListener("click", async () => {
      const data = read();
      if (!data) return;
      const done = await copyText(report(data));
      say(done ? "Report copied to your clipboard." : "Copying failed. Use Open in Mail App instead.", !done);
    });
  };

  window.Arvix = { $, $$, h, icon, celebrate, store, DRAFT_KEY, PUBLISHED_KEY, serialize, settleDraft, safeUrl, detectType, normalize, normalizeList, readDraft, fetchLive, sortReleases };

  initChrome();
  initRipple();
  initMotion();
  initSlider();
  initSearch();
  initContact();
  loadReleases();

  window.addEventListener("storage", (event) => {
    if (event.key === ACCENT_KEY) applyAccent(event.newValue, false);
    if (event.key === DRAFT_KEY || event.key === null) loadReleases();
  });
})();
