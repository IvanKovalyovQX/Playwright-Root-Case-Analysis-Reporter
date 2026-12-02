/**
 * Browser script of the report. Everything is already rendered (and escaped) on the server; this only
 * filters the list, switches the inspector, tabs and theme, and copies or exports text. Plain ES2017,
 * written without template literals so the TypeScript template cannot interpolate into it.
 */
export function clientScript(): string {
  return String.raw`
(function () {
try {
  var doc = document;
  var root = doc.documentElement;
  var themeBtn = doc.getElementById("theme-toggle");
  function applyTheme(theme) {
    root.dataset.theme = theme;
    themeBtn.setAttribute("aria-pressed", String(theme === "light"));
    themeBtn.textContent = theme === "light" ? "\u263E Dark" : "\u2600 Light";
    try { localStorage.setItem("rca-theme", theme); } catch (e) {}
  }
  var savedTheme = null;
  try { savedTheme = localStorage.getItem("rca-theme"); } catch (e) {}
  applyTheme(savedTheme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  themeBtn.addEventListener("click", function () { applyTheme(root.dataset.theme === "light" ? "dark" : "light"); });

  var list = doc.getElementById("item-list");
  var inspector = doc.getElementById("inspector");
  var countEl = doc.getElementById("result-count");
  var noResults = doc.getElementById("no-results");
  var searchInput = doc.getElementById("search");
  var groupToggle = doc.getElementById("group-toggle");
  var groupState = doc.getElementById("group-state");
  var readout = doc.getElementById("trend-readout");
  var items = Array.prototype.slice.call(list.querySelectorAll("li[data-item]"));
  var pressed = doc.querySelector("#filters [aria-pressed=true]");
  var state = { status: pressed ? pressed.dataset.filter : "all", tags: new Set(), grouped: true, query: "" };
  var current = { key: "", hash: "" };
  var initial = list.querySelector("[aria-current=true]");
  if (initial) current.key = initial.dataset.open;

  function isVisible(li) {
    var kind = li.dataset.kind;
    if (kind === "issue" && !state.grouped) return false;
    if (kind === "raw" && state.grouped) return false;
    if (state.status !== "all" && li.dataset.status !== state.status) return false;
    if (state.tags.size) {
      var tags = (li.dataset.tags || "").split(" ");
      if (!tags.some(function (tag) { return state.tags.has(tag); })) return false;
    }
    if (state.query && (li.dataset.search || "").indexOf(state.query) < 0) return false;
    return true;
  }

  function visibleButtons() {
    return items.filter(function (li) { return !li.hidden; }).map(function (li) { return li.querySelector("[data-open]"); });
  }

  function apply() {
    var shown = 0;
    items.forEach(function (li) {
      var visible = isVisible(li);
      li.hidden = !visible;
      if (visible) shown += 1;
    });
    countEl.textContent = "Showing " + shown + " item" + (shown === 1 ? "" : "s") + (state.grouped ? " (Grouped Root Causes)" : " (Raw Diagnostics)");
    groupState.textContent = state.grouped ? "ON (" + groupToggle.dataset.grouped + ")" : "OFF (" + groupToggle.dataset.raw + ")";
    noResults.hidden = shown > 0;
    doc.querySelectorAll("[data-filter]").forEach(function (btn) { btn.setAttribute("aria-pressed", String(btn.dataset.filter === state.status)); });
    doc.querySelectorAll("[data-tag],[data-tag-toggle]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(state.tags.has(btn.dataset.tag || btn.dataset.tagToggle)));
    });
    var buttons = visibleButtons();
    var stillShown = buttons.some(function (btn) { return btn.dataset.open === current.key; });
    if (!stillShown && buttons.length) select(buttons[0].dataset.open, buttons[0].dataset.hash || "");
  }

  function panelFor(key) {
    var panels = inspector.querySelectorAll("[data-panel]");
    for (var i = 0; i < panels.length; i += 1) if (panels[i].dataset.panel === key) return panels[i];
    return null;
  }

  function select(key, hash, scroll) {
    var panel = panelFor(key);
    if (!panel) return;
    current = { key: key, hash: hash || "" };
    inspector.querySelectorAll(".inspect").forEach(function (item) { item.hidden = item !== panel; });
    list.querySelectorAll("[data-open]").forEach(function (btn) {
      var match = btn.dataset.open === key && (!hash || btn.dataset.hash === hash) && !btn.parentElement.hidden;
      if (match) btn.setAttribute("aria-current", "true");
      else btn.removeAttribute("aria-current");
    });
    panel.querySelectorAll(".diag-list li").forEach(function (li) { li.classList.toggle("hl", !!hash && li.dataset.hash === hash); });
    try { history.replaceState(null, "", "#" + encodeURIComponent(key)); } catch (e) {}
    if (scroll && matchMedia("(max-width: 900px)").matches) panel.scrollIntoView({ block: "start" });
  }

  list.addEventListener("click", function (event) {
    var btn = event.target.closest("[data-open]");
    if (btn) select(btn.dataset.open, btn.dataset.hash || "", true);
  });
  list.addEventListener("keydown", function (event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    var buttons = visibleButtons();
    var index = buttons.indexOf(doc.activeElement);
    if (index < 0) return;
    event.preventDefault();
    var next = buttons[Math.min(buttons.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))];
    next.focus();
    select(next.dataset.open, next.dataset.hash || "");
  });

  inspector.addEventListener("click", function (event) {
    var tab = event.target.closest("[role=tab]");
    if (tab) activateTab(tab);
  });
  inspector.addEventListener("keydown", function (event) {
    var tab = event.target.closest("[role=tab]");
    if (!tab || (event.key !== "ArrowRight" && event.key !== "ArrowLeft")) return;
    var tabs = Array.prototype.slice.call(tab.parentElement.querySelectorAll("[role=tab]"));
    var next = tabs[(tabs.indexOf(tab) + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    activateTab(next);
    next.focus();
  });
  function activateTab(tab) {
    var panel = tab.closest(".inspect");
    panel.querySelectorAll("[role=tab]").forEach(function (item) {
      var on = item === tab;
      item.setAttribute("aria-selected", String(on));
      item.tabIndex = on ? 0 : -1;
      doc.getElementById(item.getAttribute("aria-controls")).hidden = !on;
    });
  }

  function flash(btn) {
    btn.setAttribute("data-done", "");
    setTimeout(function () { btn.removeAttribute("data-done"); }, 1500);
  }
  function copyText(text, btn) {
    function fallback() {
      var area = doc.createElement("textarea");
      area.value = text;
      doc.body.appendChild(area);
      area.select();
      try { doc.execCommand("copy"); } catch (e) {}
      area.remove();
      flash(btn);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { flash(btn); }, fallback);
    else fallback();
  }

  doc.addEventListener("click", function (event) {
    var target = event.target;
    var copyBtn = target.closest("[data-copy]");
    if (copyBtn) { copyText(copyBtn.dataset.copy, copyBtn); return; }
    var filterBtn = target.closest("[data-filter]");
    if (filterBtn) { state.status = filterBtn.dataset.filter; apply(); return; }
    var tagBtn = target.closest("[data-tag],[data-tag-toggle]");
    if (tagBtn) {
      var tag = tagBtn.dataset.tag || tagBtn.dataset.tagToggle;
      if (state.tags.has(tag)) state.tags.delete(tag); else state.tags.add(tag);
      if (tagBtn.dataset.tagToggle && state.status === "passed") state.status = "all";
      apply();
      return;
    }
    var hot = target.closest("[data-search-set]");
    if (hot) { searchInput.value = hot.dataset.searchSet; state.query = hot.dataset.searchSet.toLowerCase(); apply(); return; }
    var inspect = target.closest("[data-open-from]");
    if (inspect) {
      var key = inspect.dataset.openFrom;
      var li = items.filter(function (item) { return item.dataset.item === key; })[0];
      if (li && li.hidden) {
        state = { status: "all", tags: new Set(), grouped: true, query: "" };
        searchInput.value = "";
        groupToggle.checked = true;
        apply();
      }
      select(key, "");
      var btn = li && li.querySelector("[data-open]");
      if (btn) { btn.scrollIntoView({ block: "nearest" }); btn.focus({ preventScroll: true }); }
      panelFor(key).scrollIntoView({ block: "nearest" });
    }
  });
  doc.getElementById("search-clear").addEventListener("click", function () {
    searchInput.value = "";
    state.query = "";
    apply();
    searchInput.focus();
  });
  if (readout) {
    var trendEl = doc.getElementById("trend");
    function showRun(el) {
      ["run", "rate", "detail"].forEach(function (name) { readout.querySelector("[data-r=" + name + "]").textContent = el.dataset[name]; });
    }
    trendEl.addEventListener("mouseover", function (event) { var bar = event.target.closest(".run-bar"); if (bar) showRun(bar); });
    trendEl.addEventListener("focusin", function (event) { var bar = event.target.closest(".run-bar"); if (bar) showRun(bar); });
    trendEl.addEventListener("mouseleave", function () { showRun(readout); });
    trendEl.addEventListener("focusout", function () { showRun(readout); });
  }
  doc.querySelectorAll("time[datetime]").forEach(function (el) {
    var date = new Date(el.getAttribute("datetime"));
    if (!isNaN(date.getTime())) el.textContent = date.toLocaleString();
  });
  groupToggle.addEventListener("change", function () { state.grouped = groupToggle.checked; apply(); });
  searchInput.addEventListener("input", function () { state.query = searchInput.value.trim().toLowerCase(); apply(); });
  searchInput.addEventListener("keydown", function (event) {
    if (event.key === "Escape") { searchInput.value = ""; state.query = ""; apply(); }
  });
  window.addEventListener("keydown", function (event) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(doc.activeElement && doc.activeElement.tagName);
    if (event.key === "/" && !typing) { event.preventDefault(); searchInput.focus(); }
  });

  doc.getElementById("export-json").addEventListener("click", function (event) {
    var blob = new Blob([doc.getElementById("report-data").textContent], { type: "application/json" });
    var link = doc.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "data.json";
    doc.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 0);
    flash(event.currentTarget);
  });
  doc.getElementById("export-html").addEventListener("click", function (event) {
    var html = "<!DOCTYPE html>\n" + root.outerHTML;
    var blob = new Blob([html], { type: "text/html" });
    var link = doc.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "rca-report.html";
    doc.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 0);
    flash(event.currentTarget);
  });
  doc.getElementById("copy-md").addEventListener("click", function (event) {
    copyText(JSON.parse(doc.getElementById("summary-md").textContent), event.currentTarget);
  });

  var fromHash = decodeURIComponent(location.hash.slice(1));
  apply();
  if (fromHash && panelFor(fromHash)) {
    var target = items.filter(function (li) { return li.dataset.item === fromHash; })[0];
    if (target && target.hidden) { state.status = "all"; apply(); }
    select(fromHash, "");
  }
} catch (error) {
  console.error("RCA report UI failed; the static report is still readable.", error);
}
})();
`;
}
