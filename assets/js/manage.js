"use strict";

(() => {
  if (!window.Arvix || typeof window.Arvix.settleDraft !== "function" || typeof window.Arvix.celebrate !== "function") {
    const note = document.getElementById("insecure");
    note.textContent = "This page loaded an old copy of assets/js/app.js. Upload the latest file to assets/js in your repository, then press Ctrl+Shift+R.";
    note.hidden = false;
    return;
  }

  const { $, $$, h, icon, store, DRAFT_KEY, PUBLISHED_KEY, celebrate, serialize, settleDraft, detectType, normalize, normalizeList, readDraft, fetchLive, sortReleases } = window.Arvix;

  const ITERATIONS = 310000;
  const MAX_FAILS = 5;
  const LOCK_MS = 15 * 60 * 1000;
  const LOCK_KEY = "arvix_auth_lock";
  const BASE_KEY = "arvix_draft_base";
  const REPO_KEY = "arvix_sync_target";
  const ACCOUNTS = {
    admin: { salt: "zLME/qjKbcKTKVpeNicj1w==", hash: "vIg/+j+8q7quXi538rNe2ztyW8w03QCO01FafhUI+5Y=" },
    maintainer: { salt: "9VPlgPKcU8uPEbNI6VvdzQ==", hash: "5v8YYnDoGzD4XWH+JSlcWto9odymvYfZe+lxA4wpAWg=" }
  };
  const DECOY = { salt: "iFRngh2a8x65urWtm+lFiw==", hash: "/dgJ98H3YhqYfM5Lwg8ob7uIksPVaftlpGu3B+R8iuk=" };
  const PERMISSIONS = {
    admin: ["add", "latest", "import", "export", "delete", "reload", "sync"],
    maintainer: ["add", "latest", "import", "export"]
  };

  let role = "";
  let releases = [];

  const can = (action) => Boolean(role) && PERMISSIONS[role].includes(action);

  const say = (selector, text, bad) => {
    const node = $(selector);
    if (!node) return;
    node.textContent = text;
    node.classList.toggle("bad", Boolean(bad));
  };

  const fromBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

  const toBase64 = (text) => {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 8192) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
    }
    return btoa(binary);
  };

  const derive = async (password, salt) => {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
    return new Uint8Array(bits);
  };

  const constantTimeEqual = (a, b) => {
    let difference = a.length ^ b.length;
    const length = Math.max(a.length, b.length);
    for (let index = 0; index < length; index += 1) {
      difference |= (a[index] || 0) ^ (b[index] || 0);
    }
    return difference === 0;
  };

  let memoryLock = { fails: 0, until: 0 };

  const readLock = () => {
    try {
      const saved = JSON.parse(store.get(LOCK_KEY));
      if (saved) memoryLock = { fails: Number(saved.fails) || 0, until: Number(saved.until) || 0 };
    } catch (error) {
      return memoryLock;
    }
    if (memoryLock.until && memoryLock.until <= Date.now()) writeLock({ fails: 0, until: 0 });
    return memoryLock;
  };

  const writeLock = (lock) => {
    memoryLock = lock;
    store.set(LOCK_KEY, JSON.stringify(lock));
  };

  let lockTimer = 0;

  const showLock = () => {
    clearTimeout(lockTimer);
    const button = $("#login-button");
    const remaining = readLock().until - Date.now();
    if (remaining > 0) {
      const seconds = Math.ceil(remaining / 1000);
      button.disabled = true;
      say("#login-status", `Too many failed attempts. Try again in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.`, true);
      lockTimer = setTimeout(showLock, 1000);
      return true;
    }
    if (button.disabled) say("#login-status", "");
    button.disabled = false;
    return false;
  };

  const login = async (event) => {
    event.preventDefault();
    if (showLock()) return;
    const form = event.currentTarget;
    const username = form.elements.username.value.trim().toLowerCase();
    const password = form.elements.password.value;
    const trapped = form.elements.website.value !== "";
    if (!username || !password) {
      say("#login-status", "Enter your username and password.", true);
      return;
    }
    const button = $("#login-button");
    button.disabled = true;
    say("#login-status", "Verifying…");
    const known = Object.prototype.hasOwnProperty.call(ACCOUNTS, username);
    const account = known ? ACCOUNTS[username] : DECOY;
    let matched = false;
    try {
      matched = constantTimeEqual(await derive(password, fromBase64(account.salt)), fromBase64(account.hash));
    } catch (error) {
      button.disabled = false;
      say("#login-status", "This browser could not run the password check. Open the page over HTTPS.", true);
      return;
    }
    form.elements.password.value = "";
    if (matched && known && !trapped && !(readLock().until > Date.now())) {
      writeLock({ fails: 0, until: 0 });
      button.disabled = false;
      say("#login-status", "");
      await openDashboard(username);
      return;
    }
    const fails = readLock().fails + 1;
    writeLock({ fails, until: fails >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
    button.disabled = false;
    if (!showLock()) say("#login-status", `Sign-in failed. ${MAX_FAILS - fails} attempt${MAX_FAILS - fails === 1 ? "" : "s"} left.`, true);
  };

  const saveDraft = (next) => {
    if (!store.set(DRAFT_KEY, serialize(next))) return false;
    releases = next;
    renderTable();
    return true;
  };

  const syncFromStorage = () => {
    const draft = readDraft();
    if (draft) releases = draft;
  };

  const loadWorkingCopy = async () => {
    let live = null;
    try {
      live = await fetchLive();
    } catch (error) {
      live = null;
    }
    if (live) settleDraft(live);
    const draft = readDraft();
    if (draft) {
      releases = draft;
      say("#data-status", "Editing the unpublished draft saved in this browser.");
      return;
    }
    releases = live || [];
    store.set(BASE_KEY, serialize(releases));
    if (live) say("#data-status", "Loaded the live data/releases.json.");
    else say("#data-status", "The live data/releases.json could not be read. Starting with an empty list.", true);
  };

  const refreshState = () => {
    const node = $("#live-state");
    if (!node) return;
    const pending = Boolean(readDraft()) && serialize(releases) !== store.get(BASE_KEY);
    node.textContent = pending ? "Not live yet: your changes are only in this browser." : "No unpublished changes.";
    node.classList.toggle("pending", pending);
  };

  const family = (item) => (item.type === "os" ? "os" : `apk:${item.app_name.toLowerCase()}`);

  const withLatest = (list, target) => list.map((item) =>
    family(item) === family(target) ? { ...item, latest: item.id === target.id } : item);

  const renderTable = () => {
    const body = $("#builds");
    if (!body) return;
    refreshState();
    $("#count").textContent = `${releases.length} release${releases.length === 1 ? "" : "s"}`;
    if (!releases.length) {
      body.replaceChildren(h("p", { class: "muted" }, "No builds yet. Add your first one with the form."));
      return;
    }
    body.replaceChildren(...sortReleases(releases).map((item) => h("div", { class: "card row" },
      h("div", null,
        h("h3", null, `${item.app_name} ${item.version}`, item.latest ? h("span", { class: "tag" }, "Latest") : null),
        h("p", { class: "meta" }, `${item.type === "os" ? "OS ISO" : "Android APK"}  ·  ${item.title}`)),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "btn btn-sm", disabled: item.latest, onclick: () => setLatest(item.id) }, icon("star"), "Set Latest"),
        can("delete") ? h("button", { type: "button", class: "btn btn-sm btn-danger", onclick: () => removeBuild(item.id) }, icon("trash"), "Delete") : null))));
  };

  const setLatest = (id) => {
    if (!can("latest")) return;
    syncFromStorage();
    const target = releases.find((item) => item.id === id);
    if (!target) return;
    if (saveDraft(withLatest(releases, target))) say("#data-status", `${target.app_name} ${target.version} is now the latest.`);
  };

  const removeBuild = (id) => {
    if (!can("delete")) return;
    syncFromStorage();
    const target = releases.find((item) => item.id === id);
    if (!target || !window.confirm(`Delete ${target.app_name} ${target.version} from the draft?`)) return;
    if (saveDraft(releases.filter((item) => item.id !== id))) say("#data-status", "Build deleted from the draft. Publish to update the live site.");
  };

  const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };

  const prepareUrl = (value) => {
    let text = value.trim();
    if (!text) return "";
    if (!/^[a-z][a-z0-9+.-]*:/i.test(text) || /^[^/:]+\.[^/:]+:\d+(\/|$)/.test(text)) text = `https://${text.replace(/^\/+/, "")}`;
    try {
      const url = new URL(text);
      return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") ? url.href : "";
    } catch (error) {
      return "";
    }
  };

  const setError = (form, name, text) => {
    form.elements[name].setAttribute("aria-invalid", String(Boolean(text)));
    $(`#err-${name}`).textContent = text;
  };

  const addBuild = (event) => {
    event.preventDefault();
    if (!can("add")) return;
    const form = event.currentTarget;
    const value = (name) => form.elements[name].value.trim();
    const url = prepareUrl(value("url"));
    const sha = value("sha256").split(/\s+/)[0].toLowerCase();
    const errors = {
      app_name: value("app_name") ? "" : "Enter the app or OS name, for example Arvix OS.",
      version: value("version") ? "" : "Enter a version.",
      title: value("title") ? "" : "Enter a release title.",
      url: url ? "" : value("url") ? "Enter a valid web address." : "Enter the direct download URL.",
      sha256: !sha || /^[a-f0-9]{64}$/.test(sha) ? "" : "A SHA-256 hash is 64 characters, 0-9 and a-f. Fix it or leave it empty."
    };
    Object.entries(errors).forEach(([name, text]) => setError(form, name, text));
    const firstBad = Object.keys(errors).find((name) => errors[name]);
    const result = $("#add-status");
    if (firstBad) {
      form.elements[firstBad].focus();
      say("#add-status", "Fix the highlighted fields.", true);
      return;
    }
    syncFromStorage();
    const appName = value("app_name");
    const type = value("type") || detectType(appName, url);
    const duplicate = releases.some((item) => item.type === type &&
      item.app_name.toLowerCase() === appName.toLowerCase() && item.version.toLowerCase() === value("version").toLowerCase());
    if (duplicate) {
      setError(form, "version", "This app already has a build with this version.");
      form.elements.version.focus();
      say("#add-status", "Fix the highlighted fields.", true);
      return;
    }
    const build = normalize({
      id: `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`,
      type,
      app_name: appName,
      version: value("version"),
      title: value("title"),
      url,
      platform: value("platform"),
      size: value("size"),
      sha256: sha,
      date: value("date") || today(),
      changelog: value("changelog")
    });
    const next = [...releases, build];
    if (!saveDraft(form.elements.latest.checked ? withLatest(next, build) : next)) {
      say("#add-status", "The browser refused to save the draft. Allow site storage and try again.", true);
      return;
    }
    form.reset();
    result.classList.remove("bad");
    const page = type === "os" ? "downloads.html" : "suite.html";
    const next_step = can("sync")
      ? "It is not live yet. Publish it in Go live so other people can see it."
      : "It is not live yet. Export releases.json and send it to your admin to publish.";
    result.replaceChildren(`${build.app_name} ${build.version} saved in this browser. ${next_step} `,
      h("a", { href: page, target: "_blank", rel: "noopener" }, type === "os" ? "Preview on Downloads" : "Preview on ArvixSuite"));
    if (!can("sync")) return;
    const sync = $("#sync-form");
    if (sync.elements.token.value.trim() && sync.elements.repo.value.trim()) {
      result.replaceChildren(`${build.app_name} ${build.version} saved. Publishing now, see Go live above.`);
      publish();
    } else {
      sync.scrollIntoView({ block: "start" });
      sync.elements[sync.elements.repo.value.trim() ? "token" : "repo"].focus({ preventScroll: true });
      say("#sync-status", "Enter your repository and token, then press Publish Live.");
    }
  };

  const exportJson = () => {
    if (!can("export")) return;
    syncFromStorage();
    const link = h("a", { href: URL.createObjectURL(new Blob([serialize(releases)], { type: "application/json" })), download: "releases.json" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    say("#data-status", "releases.json downloaded.");
  };

  const importJson = async (event) => {
    const input = event.currentTarget;
    const file = input.files[0];
    if (!file || !can("import")) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data)) throw new Error("The file must contain a JSON array.");
      const incoming = normalizeList(data);
      const skipped = data.length - incoming.length;
      if (data.length && !incoming.length) throw new Error("No valid releases were found in the file.");
      syncFromStorage();
      let next;
      if (can("delete")) {
        if (!window.confirm(`Replace the draft (${releases.length}) with the imported list (${incoming.length})?`)) return;
        next = incoming;
      } else {
        const known = new Set(releases.map((item) => item.id));
        const added = incoming.filter((item) => !known.has(item.id)).map((item) => ({ ...item, latest: false }));
        next = [...releases, ...added];
      }
      const count = can("delete") ? next.length : next.length - releases.length;
      if (saveDraft(next)) {
        say("#data-status", `${can("delete") ? "Imported" : "Merged"} ${count} release${count === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} invalid` : ""}.`);
      }
    } catch (error) {
      say("#data-status", `Import failed. ${error.message}`, true);
    } finally {
      input.value = "";
    }
  };

  const reloadLive = async () => {
    if (!can("reload")) return;
    if (!window.confirm("Discard the local draft and reload the live data/releases.json?")) return;
    try {
      const live = await fetchLive();
      store.remove(DRAFT_KEY);
      store.remove(PUBLISHED_KEY);
      pollTicket += 1;
      store.set(BASE_KEY, serialize(live));
      releases = live;
      renderTable();
      say("#data-status", "Draft discarded. Showing the live releases.");
    } catch (error) {
      say("#data-status", "Could not read the live file, so the draft was kept.", true);
    }
  };

  const decodeContent = (content) => {
    try {
      const text = new TextDecoder().decode(fromBase64(content.replace(/\s/g, "")));
      return serialize(normalizeList(JSON.parse(text)));
    } catch (error) {
      return null;
    }
  };

  const githubError = async (response) => {
    const body = await response.json().catch(() => ({}));
    const hints = {
      401: "The token was rejected.",
      403: "The token is not allowed to do this. It needs Contents: Read and write.",
      404: "Repository or branch not found, or the token cannot access it.",
      409: "The file changed during the push. Try again.",
      422: "GitHub rejected the update. Check the branch name and try again."
    };
    return new Error(`${hints[response.status] || `GitHub returned ${response.status}.`}${body.message ? ` (${body.message})` : ""}`);
  };

  let pollTicket = 0;

  const waitForLive = async (content) => {
    const ticket = ++pollTicket;
    for (let attempt = 0; attempt < 21; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, attempt ? 15000 : 3000));
      if (ticket !== pollTicket) return;
      let live = null;
      try {
        live = await fetchLive();
      } catch (error) {
        live = null;
      }
      if (ticket !== pollTicket) return;
      if (live && serialize(live) === content) {
        settleDraft(live);
        say("#sync-status", "Live now. Every visitor can see it.");
        celebrate($("#sync-button"), 60);
        return;
      }
    }
    say("#sync-status", "Saved on GitHub, but this site still shows the old list. In Settings, Pages, check that the branch you entered is the one being published.", true);
  };

  const publish = async () => {
    if (!can("sync")) return;
    const form = $("#sync-form");
    const repo = form.elements.repo.value.trim().replace(/^https:\/\/github\.com\//, "").replace(/(\.git)?\/*$/, "");
    const branch = form.elements.branch.value.trim();
    let token = form.elements.token.value.trim();
    const validRepo = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo);
    setError(form, "repo", validRepo ? "" : "Use the form owner/repository.");
    setError(form, "branch", branch ? "" : "Enter the branch GitHub Pages publishes from.");
    setError(form, "token", token ? "" : "Paste a fine-grained token.");
    if (!validRepo || !branch || !token) {
      say("#sync-status", "Not published. Fix the highlighted fields.", true);
      return;
    }
    form.elements.token.value = "";
    const button = $("#sync-button");
    if (button.disabled) return;
    pollTicket += 1;
    button.disabled = true;
    say("#sync-status", "Reading the current file from GitHub…");
    const endpoint = `https://api.github.com/repos/${repo}/contents/data/releases.json`;
    const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" };
    token = "";
    try {
      syncFromStorage();
      const content = serialize(releases);
      const current = await fetch(`${endpoint}?ref=${encodeURIComponent(branch)}`, { headers, cache: "no-store" });
      if (!current.ok && current.status !== 404) throw await githubError(current);
      let sha;
      let before = serialize([]);
      if (current.ok) {
        const file = await current.json();
        sha = file.sha;
        const remote = decodeContent(file.content || "");
        before = remote || before;
        if (remote !== content && remote !== store.get(BASE_KEY) &&
          !window.confirm("The file on GitHub has changed since this draft started. Overwrite it with your draft?")) {
          say("#sync-status", "Push cancelled. Export your draft, reload the live JSON, then merge your changes.", true);
          return;
        }
      }
      say("#sync-status", "Committing…");
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Update data/releases.json from Release Manager", content: toBase64(content), branch, sha })
      });
      if (!response.ok) throw await githubError(response);
      store.set(BASE_KEY, content);
      store.set(PUBLISHED_KEY, JSON.stringify({ content, before }));
      store.set(REPO_KEY, JSON.stringify({ repo, branch }));
      refreshState();
      say("#sync-status", "Saved to GitHub. Waiting for the live site to update, usually 1 to 3 minutes…");
      waitForLive(content);
    } catch (error) {
      say("#sync-status", `Push failed. ${error.message}`, true);
    } finally {
      headers.Authorization = "";
      button.disabled = false;
    }
  };

  const syncGitHub = (event) => {
    event.preventDefault();
    publish();
  };

  const openDashboard = async (username) => {
    role = username;
    const dashboard = $("#dashboard");
    dashboard.replaceChildren($("#dashboard-template").content.cloneNode(true));
    if (can("sync")) $("#admin-slot").replaceChildren($("#admin-template").content.cloneNode(true));
    $("#who").textContent = `Signed in as ${role}`;
    $("#login-panel").hidden = true;
    dashboard.hidden = false;
    $("#add-form").addEventListener("submit", addBuild);
    $("#export").addEventListener("click", exportJson);
    $("#import").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", importJson);
    $("#logout").addEventListener("click", () => window.location.reload());
    if (can("sync")) {
      $("#reload").addEventListener("click", reloadLive);
      $("#sync-form").addEventListener("submit", syncGitHub);
      try {
        const saved = JSON.parse(store.get(REPO_KEY));
        if (saved) {
          $("#sync-form").elements.repo.value = saved.repo || "";
          $("#sync-form").elements.branch.value = saved.branch || "main";
        }
      } catch (error) {
        store.remove(REPO_KEY);
      }
    } else {
      $("#import-help").textContent = "Importing merges new releases into the draft. It never removes existing ones.";
    }
    await loadWorkingCopy();
    renderTable();
  };

  window.addEventListener("storage", (event) => {
    if (event.key === LOCK_KEY && !role) showLock();
    if (event.key === DRAFT_KEY && role) {
      syncFromStorage();
      renderTable();
    }
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) window.location.reload();
  });

  if (window.crypto && window.crypto.subtle) {
    $("#login-form").hidden = false;
    $("#login-form").addEventListener("submit", login);
    showLock();
  } else {
    $("#insecure").hidden = false;
  }
})();
