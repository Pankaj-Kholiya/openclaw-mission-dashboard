const DATA_DIR = "/dashboard/data/";
const REFRESH_MS = 10000;

const TAB_STORAGE_KEY = "openclaw-dashboard-active-tab";
const THEME_STORAGE_KEY = "openclaw-dashboard-theme";
const PRESETS_STORAGE_KEY = "openclaw-dashboard-presets";
const INCIDENT_STORAGE_KEY = "openclaw-dashboard-incident-only";
const TASK_SEEN_STORAGE_KEY = "openclaw-dashboard-task-seen";
const SNAPSHOT_STORAGE_KEY = "openclaw-dashboard-kpi-snapshots";

const VALID_TABS = ["overview", "tasks", "agents", "feed"];
const STATUS_ORDER = ["backlog", "next", "in progress", "testing", "done"];
const PRIORITY_DISPLAY_ORDER = ["critical", "high", "medium", "low"];
const PRIORITY_ORDER = { critical: 4, high: 3, medium: 2, low: 1 };

const AGENT_ARCHITECTURE = {
  "agent-manager": { name: "Agent M", role: "Manager" },
  "agent-seo": { name: "Agent SEO", role: "Content Generation" },
  "agent-dev": { name: "Agent Dev", role: "Publishing & Engagement" },
  "agent-trend": { name: "Agent Trend", role: "Trend Scanning" }
};
const AGENT_DISPLAY_ORDER = ["agent-manager", "agent-seo", "agent-dev", "agent-trend"];

function isRunningStatus(status) {
  const st = String(status || "").toLowerCase();
  return st.includes("run") || st.includes("online") || st.includes("active");
}

function canonicalAgentId(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const compact = cleaned.replaceAll("-", "");

  const aliases = {
    "agent-manager": "agent-manager",
    "agent-m": "agent-manager",
    manager: "agent-manager",
    m: "agent-manager",
    agentmanager: "agent-manager",
    agentm: "agent-manager",
    agentmmanager: "agent-manager",
    "agent-seo": "agent-seo",
    seo: "agent-seo",
    agentseo: "agent-seo",
    "agent-dev": "agent-dev",
    dev: "agent-dev",
    agentdev: "agent-dev",
    "agent-trend": "agent-trend",
    trend: "agent-trend",
    agenttrend: "agent-trend"
  };

  if (aliases[cleaned]) return aliases[cleaned];
  if (aliases[compact]) return aliases[compact];

  if (/(^|-)manager($|-)/.test(cleaned) && cleaned.includes("agent")) return "agent-manager";
  if (cleaned.startsWith("agent-")) return cleaned;

  return cleaned;
}

function canonicalAgentLabel(agentId, fallback = "") {
  const canonical = canonicalAgentId(agentId) || String(agentId || "").trim();
  const meta = AGENT_ARCHITECTURE[canonical];
  if (meta && meta.name) return meta.name;
  if (fallback) return fallback;
  return prettyLabel(canonical || "unknown");
}

function resolveAgentName(agentId, agents = latestAgents) {
  if (!agentId || agentId === "Unassigned") return "Unassigned";
  const canonical = canonicalAgentId(agentId) || agentId;
  const fromAgent = agents.find((agent) => canonicalAgentId(agent.id) === canonical);
  if (fromAgent && fromAgent.name) {
    const name = String(fromAgent.name).trim();
    if (name) return name;
  }
  return canonicalAgentLabel(canonical, canonical);
}

function normalizeAgentRecord(agent) {
  const id = canonicalAgentId(agent.id || agent.name || "");
  if (!id) return null;

  const meta = AGENT_ARCHITECTURE[id] || null;
  const heartbeat = Number(agent.heartbeat);

  return {
    ...agent,
    id,
    name: String(agent.name || meta?.name || id).trim() || meta?.name || id,
    role: String(agent.role || meta?.role || "No role").trim() || meta?.role || "No role",
    status: String(agent.status || "offline").trim() || "offline",
    heartbeat: Number.isFinite(heartbeat) ? heartbeat : agent.heartbeat
  };
}

function mergeAgentsByCanonical(agents) {
  const roster = new Map();

  agents.forEach((entry) => {
    const normalized = normalizeAgentRecord(entry || {});
    if (!normalized) return;

    const existing = roster.get(normalized.id);
    if (!existing) {
      roster.set(normalized.id, normalized);
      return;
    }

    const existingHeartbeat = Number(existing.heartbeat);
    const nextHeartbeat = Number(normalized.heartbeat);

    let heartbeat = existing.heartbeat;
    if (Number.isFinite(existingHeartbeat) && Number.isFinite(nextHeartbeat)) {
      heartbeat = Math.min(existingHeartbeat, nextHeartbeat);
    } else if (Number.isFinite(nextHeartbeat)) {
      heartbeat = nextHeartbeat;
    }

    roster.set(normalized.id, {
      ...existing,
      ...normalized,
      id: normalized.id,
      name: normalized.name || existing.name,
      role: normalized.role || existing.role,
      status: isRunningStatus(existing.status) || isRunningStatus(normalized.status)
        ? "running"
        : (normalized.status || existing.status || "offline"),
      heartbeat
    });
  });

  return [...roster.values()];
}

let latestTasks = [];
let latestAgents = [];
let latestFeed = [];
let refreshTimer = null;
let feedLookup = new Map();

let taskFirstSeen = readStorageObject(TASK_SEEN_STORAGE_KEY, {});
let savedPresets = readStorageObject(PRESETS_STORAGE_KEY, {});
let kpiSnapshots = readStorageObject(SNAPSHOT_STORAGE_KEY, {});
let incidentOnlyMode = readStorageBoolean(INCIDENT_STORAGE_KEY, false);

function readStorageObject(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed;
    return fallback;
  } catch {
    return fallback;
  }
}

function readStorageBoolean(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function saveStorageObject(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore localStorage failures.
  }
}

function saveStorageValue(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore localStorage failures.
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeStatus(status) {
  const raw = String(status || "backlog").trim().toLowerCase();
  return raw === "in-progress" ? "in progress" : raw;
}

function normalizePriority(priority) {
  return String(priority || "medium").trim().toLowerCase();
}

function statusClass(value) {
  return String(value || "unknown").toLowerCase().replaceAll(" ", "-");
}

function prettyLabel(value) {
  return String(value || "unknown")
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function taskOwnerValue(task) {
  const owner = String(task?.assignedTo || "").trim();
  if (!owner) return "Unassigned";
  return canonicalAgentId(owner) || owner;
}

function taskProjectValue(task) {
  const project = String(task?.project || "").trim();
  return project || "Unassigned";
}

function formatTimestamp(value) {
  if (!value) return "--";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "--";
  return d.toLocaleString([], {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function relativeTime(value) {
  if (!value) return "now";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "now";
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function formatHeartbeat(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return "n/a";
  if (n < 60) return `${n}s`;
  return `${Math.round((n / 60) * 10) / 10}m`;
}

function dateKeyLocal(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function todayKeyOffset(daysBack) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysBack);
  return dateKeyLocal(d);
}

function pctDelta(current, previous) {
  if (previous === null || previous === undefined) return null;
  if (previous === 0) return current === 0 ? 0 : 100;
  return ((current - previous) / Math.abs(previous)) * 100;
}

async function loadJSON(file) {
  try {
    const res = await fetch(DATA_DIR + file, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function normalizeAgents(payload) {
  const agents = Array.isArray(payload)
    ? payload
    : (payload && Array.isArray(payload.agents) ? payload.agents : []);
  return mergeAgentsByCanonical(agents);
}

function summarizeStatuses(tasks) {
  const counts = {};
  for (const task of tasks) {
    const key = normalizeStatus(task.status);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function applyTheme(theme, persist = true) {
  const next = theme === "dark" ? "dark" : "light";
  document.body.classList.toggle("theme-dark", next === "dark");
  const label = document.getElementById("themeLabel");
  if (label) label.textContent = next === "dark" ? "Dark" : "Light";
  const toggle = document.getElementById("themeToggle");
  if (toggle) {
    toggle.setAttribute("aria-label", next === "dark" ? "Switch to light theme" : "Switch to dark theme");
  }
  if (persist) saveStorageValue(THEME_STORAGE_KEY, next);
}

function initThemeToggle() {
  const toggle = document.getElementById("themeToggle");
  if (!toggle) return;
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  applyTheme(saved === "dark" ? "dark" : "light", false);
  toggle.addEventListener("click", () => {
    const isDark = document.body.classList.contains("theme-dark");
    applyTheme(isDark ? "light" : "dark", true);
  });
}

function setActiveTab(tabId) {
  const nextTab = VALID_TABS.includes(tabId) ? tabId : "overview";
  document.querySelectorAll(".tab-btn[data-tab-target]").forEach((btn) => {
    const active = btn.dataset.tabTarget === nextTab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".view-panel[data-tab-section]").forEach((panel) => {
    const active = panel.dataset.tabSection === nextTab;
    panel.classList.toggle("active", active);
    panel.setAttribute("aria-hidden", String(!active));
  });
  saveStorageValue(TAB_STORAGE_KEY, nextTab);
}

function initTabs() {
  document.querySelectorAll(".tab-btn[data-tab-target]").forEach((btn) => {
    btn.addEventListener("click", () => setActiveTab(btn.dataset.tabTarget || "overview"));
  });
  const saved = localStorage.getItem(TAB_STORAGE_KEY) || "overview";
  setActiveTab(saved);
}

function setSelectOptions(selectId, options, allLabel) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const prev = select.value;
  select.innerHTML = "";
  const all = document.createElement("option");
  all.value = "";
  all.textContent = allLabel;
  select.appendChild(all);
  options.forEach((item) => {
    const opt = document.createElement("option");
    opt.value = item.value;
    opt.textContent = item.label;
    select.appendChild(opt);
  });
  select.value = options.some((item) => item.value === prev) ? prev : "";
}

function populateTaskFilterOptions(tasks, agents) {
  const statusSet = new Set(tasks.map((task) => normalizeStatus(task.status)));
  const prioritySet = new Set(tasks.map((task) => normalizePriority(task.priority)));
  const ownerSet = new Set(tasks.map((task) => taskOwnerValue(task)));
  const projectSet = new Set(tasks.map((task) => taskProjectValue(task)));

  const statusOptions = [
    ...STATUS_ORDER.filter((status) => statusSet.has(status)),
    ...[...statusSet].filter((status) => !STATUS_ORDER.includes(status)).sort((a, b) => a.localeCompare(b))
  ].map((status) => ({ value: status, label: prettyLabel(status) }));

  const priorityOptions = [
    ...PRIORITY_DISPLAY_ORDER.filter((priority) => prioritySet.has(priority)),
    ...[...prioritySet].filter((priority) => !PRIORITY_DISPLAY_ORDER.includes(priority)).sort((a, b) => a.localeCompare(b))
  ].map((priority) => ({ value: priority, label: prettyLabel(priority) }));

  const mergedAgents = mergeAgentsByCanonical(agents);
  const agentNameById = {};

  mergedAgents.forEach((agent) => {
    const id = canonicalAgentId(agent.id || "");
    if (!id) return;
    agentNameById[id] = String(agent.name || canonicalAgentLabel(id, id)).trim() || canonicalAgentLabel(id, id);
  });

  Object.keys(AGENT_ARCHITECTURE).forEach((id) => {
    if (!agentNameById[id]) agentNameById[id] = AGENT_ARCHITECTURE[id].name;
  });

  const ownerMap = new Map();
  [...ownerSet].forEach((owner) => {
    if (owner === "Unassigned") {
      ownerMap.set(owner, { value: owner, label: owner });
      return;
    }

    const id = canonicalAgentId(owner) || owner;
    const friendly = agentNameById[id] || canonicalAgentLabel(id, id);
    ownerMap.set(id, {
      value: id,
      label: friendly && friendly !== id ? `${friendly} (${id})` : friendly
    });
  });

  const ownerOptions = [...ownerMap.values()].sort((a, b) => a.label.localeCompare(b.label));

  const projectOptions = [...projectSet]
    .sort((a, b) => a.localeCompare(b))
    .map((project) => ({ value: project, label: project }));

  setSelectOptions("filterStatus", statusOptions, "All status");
  setSelectOptions("filterPriority", priorityOptions, "All priority");
  setSelectOptions("filterAgent", ownerOptions, "All agents");
  setSelectOptions("filterProject", projectOptions, "All projects");
}

function getTaskFilters() {
  return {
    status: document.getElementById("filterStatus")?.value || "",
    priority: document.getElementById("filterPriority")?.value || "",
    agent: document.getElementById("filterAgent")?.value || "",
    project: document.getElementById("filterProject")?.value || "",
    search: (document.getElementById("filterSearch")?.value || "").trim().toLowerCase()
  };
}

function applyFiltersToUI(filters) {
  const mappings = [
    ["filterStatus", filters.status || ""],
    ["filterPriority", filters.priority || ""],
    ["filterAgent", filters.agent || ""],
    ["filterProject", filters.project || ""],
    ["filterSearch", filters.search || ""]
  ];
  mappings.forEach(([id, value]) => {
    const node = document.getElementById(id);
    if (node) node.value = value;
  });
}

function matchesTaskFilters(task, filters) {
  if (filters.status && normalizeStatus(task.status) !== filters.status) return false;
  if (filters.priority && normalizePriority(task.priority) !== filters.priority) return false;
  if (filters.agent && taskOwnerValue(task) !== filters.agent) return false;
  if (filters.project && taskProjectValue(task) !== filters.project) return false;
  if (filters.search) {
    const source = `${task.title || ""} ${task.description || ""}`.toLowerCase();
    if (!source.includes(filters.search)) return false;
  }
  return true;
}

function renderPresetSelect() {
  const select = document.getElementById("presetSelect");
  if (!select) return;
  const prev = select.value;
  select.innerHTML = '<option value="">No preset selected</option>';
  Object.keys(savedPresets).sort((a, b) => a.localeCompare(b)).forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    select.appendChild(opt);
  });
  if (savedPresets[prev]) select.value = prev;
}

function saveCurrentPreset() {
  const name = prompt("Preset name:", "High Priority");
  if (!name) return;
  const cleaned = name.trim();
  if (!cleaned) return;
  savedPresets[cleaned] = getTaskFilters();
  saveStorageObject(PRESETS_STORAGE_KEY, savedPresets);
  renderPresetSelect();
  const select = document.getElementById("presetSelect");
  if (select) select.value = cleaned;
}

function applySelectedPreset() {
  const select = document.getElementById("presetSelect");
  if (!select) return;
  const selected = select.value;
  if (!selected || !savedPresets[selected]) return;
  applyFiltersToUI(savedPresets[selected]);
  renderTaskTable(latestTasks);
}

function deleteSelectedPreset() {
  const select = document.getElementById("presetSelect");
  if (!select) return;
  const selected = select.value;
  if (!selected || !savedPresets[selected]) return;
  if (!confirm(`Delete preset "${selected}"?`)) return;
  delete savedPresets[selected];
  saveStorageObject(PRESETS_STORAGE_KEY, savedPresets);
  renderPresetSelect();
}

function initTaskFiltersAndPresets() {
  ["filterStatus", "filterPriority", "filterAgent", "filterProject", "filterSearch"].forEach((id) => {
    const node = document.getElementById(id);
    if (!node) return;
    const evt = id === "filterSearch" ? "input" : "change";
    node.addEventListener(evt, () => renderTaskTable(latestTasks));
  });

  document.getElementById("clearTaskFilters")?.addEventListener("click", () => {
    applyFiltersToUI({ status: "", priority: "", agent: "", project: "", search: "" });
    renderTaskTable(latestTasks);
  });

  document.getElementById("applyPreset")?.addEventListener("click", applySelectedPreset);
  document.getElementById("savePreset")?.addEventListener("click", saveCurrentPreset);
  document.getElementById("deletePreset")?.addEventListener("click", deleteSelectedPreset);

  renderPresetSelect();
}

function resolveTaskCreatedAt(task) {
  const direct = task.created_at || task.createdAt || task.timestamp || null;
  if (direct) {
    const parsed = new Date(direct);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const id = String(task.id || task.title || "").trim();
  if (!id) return null;

  if (!taskFirstSeen[id]) taskFirstSeen[id] = new Date().toISOString();
  const seen = new Date(taskFirstSeen[id]);
  return Number.isNaN(seen.getTime()) ? null : seen;
}

function syncTaskFirstSeen(tasks) {
  let changed = false;
  tasks.forEach((task) => {
    const id = String(task.id || task.title || "").trim();
    if (!id) return;
    if (!taskFirstSeen[id]) {
      taskFirstSeen[id] = new Date().toISOString();
      changed = true;
    }
  });
  if (changed) saveStorageObject(TASK_SEEN_STORAGE_KEY, taskFirstSeen);
}

function taskAgeDays(task) {
  const created = resolveTaskCreatedAt(task);
  if (!created) return null;
  const diffMs = Date.now() - created.getTime();
  return Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
}

function setDeltaChip(id, current, previous) {
  const node = document.getElementById(id);
  if (!node) return;
  const delta = pctDelta(current, previous);
  node.className = "delta";
  if (delta === null) {
    node.textContent = "--";
    node.classList.add("flat");
    return;
  }
  const rounded = Math.round(delta);
  if (rounded > 0) {
    node.textContent = `+${rounded}%`;
    node.classList.add("up");
  } else if (rounded < 0) {
    node.textContent = `${rounded}%`;
    node.classList.add("down");
  } else {
    node.textContent = "0%";
    node.classList.add("flat");
  }
}

function countFeedInLastHours(feed, hours, offsetHours = 0) {
  const end = Date.now() - offsetHours * 60 * 60 * 1000;
  const start = end - hours * 60 * 60 * 1000;
  return feed.filter((item) => {
    const ts = new Date(item.timestamp).getTime();
    return Number.isFinite(ts) && ts >= start && ts < end;
  }).length;
}

function countFeedInLastDays(feed, days, offsetDays = 0) {
  const end = Date.now() - offsetDays * 24 * 60 * 60 * 1000;
  const start = end - days * 24 * 60 * 60 * 1000;
  return feed.filter((item) => {
    const ts = new Date(item.timestamp).getTime();
    return Number.isFinite(ts) && ts >= start && ts < end;
  }).length;
}

function updateSnapshots(doneCount, activeAgents, feed) {
  const today = todayKeyOffset(0);
  const feedToday = feed.filter((entry) => dateKeyLocal(entry.timestamp) === today).length;

  kpiSnapshots[today] = {
    doneCount,
    activeAgents,
    feedToday,
    savedAt: new Date().toISOString()
  };

  Object.keys(kpiSnapshots).forEach((key) => {
    const ageMs = Date.now() - new Date(key + "T00:00:00").getTime();
    if (Number.isFinite(ageMs) && ageMs > 45 * 24 * 60 * 60 * 1000) {
      delete kpiSnapshots[key];
    }
  });

  saveStorageObject(SNAPSHOT_STORAGE_KEY, kpiSnapshots);

  const yesterday = kpiSnapshots[todayKeyOffset(1)] || null;
  const weekAgo = kpiSnapshots[todayKeyOffset(7)] || null;

  setDeltaChip("trendDoneDay", doneCount, yesterday ? yesterday.doneCount : null);
  setDeltaChip("trendDoneWeek", doneCount, weekAgo ? weekAgo.doneCount : null);
  setDeltaChip("trendAgentsDay", activeAgents, yesterday ? yesterday.activeAgents : null);
  setDeltaChip("trendAgentsWeek", activeAgents, weekAgo ? weekAgo.activeAgents : null);

  const feedDayCurrent = countFeedInLastHours(feed, 24, 0);
  const feedDayPrev = countFeedInLastHours(feed, 24, 24);
  const feedWeekCurrent = countFeedInLastDays(feed, 7, 0);
  const feedWeekPrev = countFeedInLastDays(feed, 7, 7);
  setDeltaChip("trendFeedDay", feedDayCurrent, feedDayPrev);
  setDeltaChip("trendFeedWeek", feedWeekCurrent, feedWeekPrev);
}

function renderMiniCharts(tasks, feed) {
  const statusContainer = document.getElementById("statusMiniChart");
  const statusSummary = document.getElementById("statusMiniSummary");
  if (statusContainer && statusSummary) {
    const counts = summarizeStatuses(tasks);
    const total = tasks.length;
    const statuses = [...STATUS_ORDER, ...Object.keys(counts).filter((s) => !STATUS_ORDER.includes(s))];
    if (total === 0) {
      statusContainer.innerHTML = '<div class="mini-summary">No task data.</div>';
      statusSummary.textContent = "No data";
    } else {
      statusContainer.innerHTML = statuses
        .filter((status) => (counts[status] || 0) > 0)
        .map((status) => {
          const count = counts[status] || 0;
          const pct = Math.round((count / total) * 100);
          return `<div class="mini-row"><span>${escapeHtml(prettyLabel(status))}</span><div class="mini-track"><div class="mini-fill" style="width:${pct}%"></div></div><span class="mini-count">${count}</span></div>`;
        })
        .join("");
      statusSummary.textContent = `${total} tasks across ${Object.keys(counts).length} states`;
    }
  }

  const feedContainer = document.getElementById("feedMiniChart");
  const feedSummary = document.getElementById("feedMiniSummary");
  if (feedContainer && feedSummary) {
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    const days = [];
    const counts = {};

    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      const key = dateKeyLocal(d);
      counts[key] = 0;
      days.push({ key, label: d.toLocaleDateString([], { weekday: "short" }).slice(0, 3) });
    }

    feed.forEach((item) => {
      const key = dateKeyLocal(item.timestamp);
      if (Object.prototype.hasOwnProperty.call(counts, key)) counts[key] += 1;
    });

    const points = days.map((day) => ({ ...day, count: counts[day.key] || 0 }));
    const max = Math.max(...points.map((point) => point.count), 1);

    feedContainer.innerHTML = points
      .map((point) => {
        const h = Math.max(8, Math.round((point.count / max) * 78));
        return `<div class="spark-col"><span class="spark-value">${point.count}</span><div class="spark-bar" style="height:${h}px" title="${escapeHtml(point.label)}: ${point.count}"></div><span class="spark-day">${escapeHtml(point.label)}</span></div>`;
      })
      .join("");

    const total = points.reduce((sum, point) => sum + point.count, 0);
    const peak = [...points].sort((a, b) => b.count - a.count)[0];
    feedSummary.textContent = total === 0 ? "No activity in last 7 days" : `${total} events, peak ${peak.label} (${peak.count})`;
  }
}

function renderSlaAging(tasks) {
  const list = document.getElementById("slaAging");
  const note = document.getElementById("slaNote");
  if (!list || !note) return;

  const openTasks = tasks.filter((task) => normalizeStatus(task.status) !== "done");
  const buckets = { "0-1d": 0, "2-3d": 0, "4d+": 0, unknown: 0 };
  let overdue = 0;

  openTasks.forEach((task) => {
    const age = taskAgeDays(task);
    if (age === null) {
      buckets.unknown += 1;
      return;
    }
    if (age <= 1) buckets["0-1d"] += 1;
    else if (age <= 3) buckets["2-3d"] += 1;
    else buckets["4d+"] += 1;
    if (age >= 4) overdue += 1;
  });

  note.textContent = `${overdue} overdue`;

  const rows = [
    ["0-1d", buckets["0-1d"], "Fresh tasks"],
    ["2-3d", buckets["2-3d"], "Needs follow-up"],
    ["4d+", buckets["4d+"], "At risk"],
    ["Unknown", buckets.unknown, "Missing created date"]
  ];

  if (openTasks.length === 0) {
    list.innerHTML = '<div class="empty">No active tasks to age.</div>';
    return;
  }

  list.innerHTML = rows
    .map(([label, count, text]) => `<article class="aging-item"><div class="aging-top"><span>${label}</span><strong>${count}</strong></div><div class="aging-sub">${text}</div></article>`)
    .join("");
}

function renderWorkloadBalance(tasks, agents) {
  const list = document.getElementById("agentWorkload");
  const note = document.getElementById("workloadNote");
  if (!list || !note) return;

  const mergedAgents = mergeAgentsByCanonical(agents);
  const roster = new Map();

  mergedAgents.forEach((agent) => {
    const id = canonicalAgentId(agent.id || "");
    if (!id) return;
    roster.set(id, {
      id,
      name: resolveAgentName(id, mergedAgents),
      score: 0,
      count: 0,
      running: isRunningStatus(agent.status)
    });
  });

  tasks.forEach((task) => {
    const owner = taskOwnerValue(task);
    if (owner === "Unassigned") return;

    const id = canonicalAgentId(owner) || owner;
    if (!roster.has(id)) {
      roster.set(id, { id, name: resolveAgentName(id, mergedAgents), score: 0, count: 0, running: false });
    }

    const entry = roster.get(id);
    const priorityWeight = PRIORITY_ORDER[normalizePriority(task.priority)] || 1;
    const status = normalizeStatus(task.status);
    const statusFactor = status === "in progress" ? 1.3 : status === "next" ? 1.1 : status === "done" ? 0.2 : 1;
    entry.score += priorityWeight * statusFactor;
    entry.count += 1;
  });

  const metrics = [...roster.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ai = AGENT_DISPLAY_ORDER.indexOf(a.id);
    const bi = AGENT_DISPLAY_ORDER.indexOf(b.id);
    const ao = ai === -1 ? 999 : ai;
    const bo = bi === -1 ? 999 : bi;
    if (ao !== bo) return ao - bo;
    return a.name.localeCompare(b.name);
  });

  const avg = metrics.length > 0 ? metrics.reduce((sum, item) => sum + item.score, 0) / metrics.length : 0;
  const max = Math.max(...metrics.map((item) => item.score), 1);

  let overloaded = 0;
  metrics.forEach((item) => {
    if (item.score > avg * 1.35 && item.count >= 2) overloaded += 1;
  });
  note.textContent = overloaded > 0 ? `${overloaded} overloaded` : "Balanced";

  if (metrics.length === 0) {
    list.innerHTML = '<div class="empty">No agent workload data available.</div>';
    return;
  }

  list.innerHTML = metrics
    .map((item) => {
      let tag = "balanced";
      if (item.score > avg * 1.35 && item.count >= 2) tag = "overloaded";
      else if (item.score < avg * 0.65) tag = "underused";
      const pct = Math.max(6, Math.round((item.score / max) * 100));
      return `<article class="workload-item"><div class="workload-top"><span>${escapeHtml(item.name)}</span><span class="workload-score">${item.score.toFixed(1)}</span></div><div class="progress-track"><div class="progress-bar" style="width:${pct}%"></div></div><div class="workload-top"><span class="workload-sub">${item.count} tasks assigned</span><span class="workload-tag ${tag}">${prettyLabel(tag)}</span></div></article>`;
    })
    .join("");
}

function renderKPIs(tasks, agents, feed) {
  const statusCounts = summarizeStatuses(tasks);
  const total = tasks.length;
  const done = statusCounts.done || 0;
  const inProgress = statusCounts["in progress"] || 0;

  const mergedAgents = mergeAgentsByCanonical(agents);
  const runningAgents = mergedAgents.filter((agent) => isRunningStatus(agent.status)).length;
  const totalAgents = mergedAgents.length;

  const highPriority = tasks.filter((task) => {
    const p = normalizePriority(task.priority);
    return (p === "high" || p === "critical") && normalizeStatus(task.status) !== "done";
  }).length;

  const recentFeed = countFeedInLastHours(feed, 24, 0);
  const executionPct = total > 0 ? Math.round(((done + inProgress) / total) * 100) : 0;

  document.getElementById("kpiTotalTasks").textContent = String(total);
  document.getElementById("kpiTotalSub").textContent = `${done} done, ${inProgress} in progress`;
  document.getElementById("kpiRunningAgents").textContent = `${runningAgents}/${totalAgents || 0}`;
  document.getElementById("kpiAgentsSub").textContent = `${highPriority} high-priority tasks pending`;
  document.getElementById("kpiExecution").textContent = `${executionPct}%`;
  document.getElementById("kpiExecutionSub").textContent = "Execution coverage over total queue";
  document.getElementById("kpiFeed").textContent = String(recentFeed);
  document.getElementById("kpiFeedSub").textContent = `${feed.length} total feed events`;

  document.getElementById("navTotalTasks").textContent = String(total);
  document.getElementById("navRunningAgents").textContent = `${runningAgents}/${totalAgents || 0}`;
  document.getElementById("navFeedEvents").textContent = String(feed.length);

  document.getElementById("snapTotal").textContent = String(total);
  document.getElementById("snapAgents").textContent = `${runningAgents}/${totalAgents || 0}`;
  document.getElementById("snapHigh").textContent = String(highPriority);

  const latest = [...feed].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
  document.getElementById("snapEvent").textContent = latest ? relativeTime(latest.timestamp) : "No updates";
  document.getElementById("summaryLine").textContent = `${total} tasks across ${Object.keys(statusCounts).length || 0} states`;

  updateSnapshots(done, runningAgents, feed);
}

function renderStatusBoard(tasks) {
  const counts = summarizeStatuses(tasks);
  const total = tasks.length;
  const statuses = [...STATUS_ORDER, ...Object.keys(counts).filter((s) => !STATUS_ORDER.includes(s))];
  const board = document.getElementById("statusColumns");
  document.getElementById("workflowNote").textContent = `${statuses.length} states`;

  if (total === 0) {
    board.innerHTML = '<div class="empty">No tasks found in /dashboard/data/tasks.json.</div>';
    return;
  }

  board.innerHTML = statuses
    .map((status) => {
      const count = counts[status] || 0;
      const pct = Math.round((count / total) * 100);
      return `<article class="status-card"><div class="status-top"><span>${escapeHtml(prettyLabel(status))}</span><strong>${count}</strong></div><div class="progress-track"><div class="progress-bar" style="width:${pct}%"></div></div><span class="section-note">${pct}% of queue</span></article>`;
    })
    .join("");
}

function renderProjects(tasks) {
  const container = document.getElementById("projectList");
  const counts = {};
  tasks.forEach((task) => {
    const project = taskProjectValue(task);
    counts[project] = (counts[project] || 0) + 1;
  });

  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  document.getElementById("projectsNote").textContent = `${entries.length} projects`;

  if (entries.length === 0) {
    container.innerHTML = '<div class="empty">No projects found in tasks.</div>';
    return;
  }

  container.innerHTML = entries
    .map(([project, count]) => `<div class="project-row"><span class="project-name" title="${escapeHtml(project)}">${escapeHtml(project)}</span><span class="project-count">${count}</span></div>`)
    .join("");
}

function computeAgentLoadMap(tasks) {
  const load = {};
  tasks.forEach((task) => {
    const owner = taskOwnerValue(task);
    if (owner === "Unassigned") return;
    const id = canonicalAgentId(owner) || owner;
    const weight = PRIORITY_ORDER[normalizePriority(task.priority)] || 1;
    const factor = normalizeStatus(task.status) === "in progress" ? 1.3 : 1;
    if (!load[id]) load[id] = 0;
    load[id] += weight * factor;
  });
  return load;
}

function renderAgents(agents, tasks) {
  const container = document.getElementById("agentsGrid");
  const mergedAgents = mergeAgentsByCanonical(agents);

  const sorted = [...mergedAgents].sort((a, b) => {
    const aId = canonicalAgentId(a.id);
    const bId = canonicalAgentId(b.id);
    const ai = AGENT_DISPLAY_ORDER.indexOf(aId);
    const bi = AGENT_DISPLAY_ORDER.indexOf(bId);
    const ao = ai === -1 ? 999 : ai;
    const bo = bi === -1 ? 999 : bi;
    if (ao !== bo) return ao - bo;
    return String(resolveAgentName(aId, mergedAgents)).localeCompare(String(resolveAgentName(bId, mergedAgents)));
  });

  const running = sorted.filter((agent) => isRunningStatus(agent.status)).length;
  document.getElementById("agentsNote").textContent = `${running}/${sorted.length || 0} running`;

  if (sorted.length === 0) {
    container.innerHTML = '<div class="empty">No agents found in /dashboard/data/agents.json.</div>';
    return;
  }

  const loadMap = computeAgentLoadMap(tasks);

  container.innerHTML = sorted
    .map((agent) => {
      const statusRaw = String(agent.status || "offline").toLowerCase();
      const state = isRunningStatus(statusRaw) ? "running" : statusRaw.includes("idle") ? "idle" : "offline";
      const id = canonicalAgentId(agent.id) || "unknown";
      const name = resolveAgentName(id, sorted);
      const role = String(agent.role || AGENT_ARCHITECTURE[id]?.role || "No role");
      const load = loadMap[id] || 0;
      return `<article class="agent-card drill-target" data-drill-type="agent" data-agent-id="${escapeHtml(id)}"><div class="agent-head"><div style="min-width:0;"><p class="agent-name" title="${escapeHtml(name)}">${escapeHtml(name)}</p><p class="agent-role">${escapeHtml(role)}</p></div><span class="dot ${state}"></span></div><div class="agent-meta"><span>ID: ${escapeHtml(id)}</span><span>Heartbeat: ${escapeHtml(formatHeartbeat(agent.heartbeat))}</span></div><div class="agent-meta"><span>Load score</span><strong>${load.toFixed(1)}</strong></div></article>`;
    })
    .join("");
}

function isIncident(item) {
  const type = String(item.type || "").toLowerCase();
  const text = String(item.text || "").toLowerCase();
  if (["error", "warning", "warn", "incident", "alert"].some((t) => type.includes(t))) return true;
  return /(error|failed|failure|warning|warn|critical|offline|stalled|timeout|unavailable|overdue|blocked)/i.test(text);
}

function feedKey(item) {
  return encodeURIComponent(`${item.timestamp || ""}|${item.type || ""}|${item.agent || ""}|${item.text || ""}`);
}

function renderFeed(feed) {
  const container = document.getElementById("feedTimeline");
  const sorted = [...feed].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const filtered = incidentOnlyMode ? sorted.filter((item) => isIncident(item)) : sorted;
  const visible = filtered.slice(0, 25);

  document.getElementById("feedCountLabel").textContent = `${visible.length}/${filtered.length} ${incidentOnlyMode ? "incidents" : "events"}`;

  feedLookup = new Map();
  visible.forEach((item) => feedLookup.set(feedKey(item), item));

  if (visible.length === 0) {
    const msg = incidentOnlyMode ? "No incidents found." : "No feed events found in /dashboard/data/feed.json.";
    container.innerHTML = `<div class="empty">${escapeHtml(msg)}</div>`;
    return;
  }

  container.innerHTML = visible
    .map((item) => {
      const type = String(item.type || "system").toLowerCase();
      const key = feedKey(item);
      return `<article class="feed-item drill-target" data-drill-type="feed" data-feed-key="${key}"><div class="feed-top"><div style="display:flex; gap:7px; align-items:center;"><span class="chip status-${statusClass(type)}">${escapeHtml(prettyLabel(type))}</span><span class="section-note">${escapeHtml(item.agent || "System")}</span></div><span class="feed-time" title="${escapeHtml(formatTimestamp(item.timestamp))}">${escapeHtml(relativeTime(item.timestamp))}</span></div><p class="feed-text">${escapeHtml(item.text || "")}</p></article>`;
    })
    .join("");
}

function renderTaskTable(tasks) {
  const rowsEl = document.getElementById("taskRows");
  const filters = getTaskFilters();

  const sorted = [...tasks].sort((a, b) => {
    const aPriority = PRIORITY_ORDER[normalizePriority(a.priority)] || 0;
    const bPriority = PRIORITY_ORDER[normalizePriority(b.priority)] || 0;
    if (bPriority !== aPriority) return bPriority - aPriority;
    const aStatusIdx = STATUS_ORDER.indexOf(normalizeStatus(a.status));
    const bStatusIdx = STATUS_ORDER.indexOf(normalizeStatus(b.status));
    const aStatus = aStatusIdx === -1 ? STATUS_ORDER.length + 1 : aStatusIdx;
    const bStatus = bStatusIdx === -1 ? STATUS_ORDER.length + 1 : bStatusIdx;
    if (aStatus !== bStatus) return aStatus - bStatus;
    return String(a.title || "").localeCompare(String(b.title || ""));
  });

  const filtered = sorted.filter((task) => matchesTaskFilters(task, filters));
  const visible = filtered.slice(0, 30);

  const label = filtered.length === tasks.length
    ? `${visible.length}/${tasks.length} shown`
    : `${visible.length}/${filtered.length} filtered (${tasks.length} total)`;
  document.getElementById("tasksCountLabel").textContent = label;

  if (visible.length === 0) {
    const msg = tasks.length > 0 ? "No tasks match the selected filters." : "No tasks available.";
    rowsEl.innerHTML = `<tr><td colspan="5"><div class="empty">${escapeHtml(msg)}</div></td></tr>`;
    return;
  }

  rowsEl.innerHTML = visible
    .map((task) => {
      const status = normalizeStatus(task.status || "backlog");
      const priority = normalizePriority(task.priority || "medium");
      const owner = taskOwnerValue(task);
      const ownerName = owner === "Unassigned" ? owner : resolveAgentName(owner);
      const ownerLabel = owner === "Unassigned" ? owner : (ownerName === owner ? owner : `${ownerName} (${owner})`);
      const project = taskProjectValue(task);
      const id = String(task.id || task.title || "unknown");
      return `<tr class="drill-target" data-drill-type="task" data-task-id="${escapeHtml(id)}"><td><div class="task-title" title="${escapeHtml(task.title || "Untitled task")}">${escapeHtml(task.title || "Untitled task")}</div><div class="task-desc" title="${escapeHtml(task.description || "")}">${escapeHtml(task.description || "")}</div></td><td>${escapeHtml(ownerLabel)}</td><td><span class="chip status-${statusClass(status)}">${escapeHtml(prettyLabel(status))}</span></td><td><span class="chip priority-${statusClass(priority)}">${escapeHtml(prettyLabel(priority))}</span></td><td>${escapeHtml(project)}</td></tr>`;
    })
    .join("");
}

function updateIncidentToggleLabel() {
  const btn = document.getElementById("incidentModeToggle");
  if (!btn) return;
  btn.textContent = incidentOnlyMode ? "Incident mode: On" : "Incident mode: Off";
}

function initIncidentModeToggle() {
  updateIncidentToggleLabel();
  document.getElementById("incidentModeToggle")?.addEventListener("click", () => {
    incidentOnlyMode = !incidentOnlyMode;
    saveStorageValue(INCIDENT_STORAGE_KEY, incidentOnlyMode ? "true" : "false");
    updateIncidentToggleLabel();
    renderFeed(latestFeed);
  });
}

function keywordsFromText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 3)
    .slice(0, 8);
}

function drawerListHtml(items, emptyText) {
  if (!items || items.length === 0) return `<div class="drawer-item"><span class="drawer-muted">${escapeHtml(emptyText)}</span></div>`;
  return items
    .map((item) => `<div class="drawer-item">${item}</div>`)
    .join("");
}

function openDrawer(title, summaryItems, historyItems, relatedItems) {
  const drawer = document.getElementById("detailDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  if (!drawer || !backdrop) return;

  document.getElementById("drawerTitle").textContent = title;
  document.getElementById("drawerSummary").innerHTML = drawerListHtml(summaryItems, "No summary available.");
  document.getElementById("drawerHistory").innerHTML = drawerListHtml(historyItems, "No history found.");
  document.getElementById("drawerRelated").innerHTML = drawerListHtml(relatedItems, "No related items.");

  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  backdrop.classList.add("open");
}

function closeDrawer() {
  const drawer = document.getElementById("detailDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  if (!drawer || !backdrop) return;
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  backdrop.classList.remove("open");
}

function openTaskDetails(taskId) {
  const task = latestTasks.find((entry) => String(entry.id || entry.title || "") === taskId);
  if (!task) return;

  const keywords = keywordsFromText(task.title || "");
  const history = latestFeed
    .filter((item) => {
      const text = String(item.text || "").toLowerCase();
      if (task.id && text.includes(String(task.id).toLowerCase())) return true;
      return keywords.some((word) => text.includes(word));
    })
    .slice(0, 6)
    .map((item) => `<strong>${escapeHtml(item.agent || "System")}</strong><span class="drawer-muted">${escapeHtml(relativeTime(item.timestamp))}</span><div>${escapeHtml(item.text || "")}</div>`);

  const related = latestTasks
    .filter((entry) => entry !== task && (taskProjectValue(entry) === taskProjectValue(task) || taskOwnerValue(entry) === taskOwnerValue(task)))
    .slice(0, 6)
    .map((entry) => `<strong>${escapeHtml(entry.title || "Untitled")}</strong><span class="drawer-muted">${escapeHtml(taskProjectValue(entry))} - ${escapeHtml(taskOwnerValue(entry))}</span>`);

  const age = taskAgeDays(task);
  const summary = [
    `<strong>${escapeHtml(task.title || "Untitled task")}</strong><div>${escapeHtml(task.description || "")}</div>`,
    `<span>Status:</span> <strong>${escapeHtml(prettyLabel(normalizeStatus(task.status)))}</strong><span class="drawer-muted">Priority ${escapeHtml(prettyLabel(normalizePriority(task.priority)))}</span>`,
    `<span>Owner:</span> <strong>${escapeHtml(taskOwnerValue(task))}</strong><span class="drawer-muted">Project ${escapeHtml(taskProjectValue(task))}</span>`,
    `<span>Age:</span> <strong>${age === null ? "Unknown" : `${age}d`}</strong><span class="drawer-muted">SLA bucket based on first-seen tracking</span>`
  ];

  openDrawer(`Task - ${task.id || "Details"}`, summary, history, related);
}

function openAgentDetails(agentId) {
  const canonicalId = canonicalAgentId(agentId) || String(agentId || "").trim();
  if (!canonicalId) return;

  const mergedAgents = mergeAgentsByCanonical(latestAgents);
  const agent = mergedAgents.find((entry) => canonicalAgentId(entry.id) === canonicalId);
  if (!agent) return;

  const assigned = latestTasks
    .filter((task) => taskOwnerValue(task) === canonicalId)
    .slice(0, 8);

  const aliasSet = new Set([
    canonicalId.toLowerCase(),
    canonicalId.replaceAll("-", " ").toLowerCase(),
    String(agent.id || "").toLowerCase(),
    String(agent.name || "").toLowerCase(),
    canonicalAgentLabel(canonicalId, "").toLowerCase()
  ]);
  const aliases = [...aliasSet].filter((alias) => alias && alias.length >= 3);

  const history = latestFeed
    .filter((item) => {
      const fromAgent = String(item.agent || "").toLowerCase();
      if (!fromAgent) return false;
      return aliases.some((alias) => fromAgent.includes(alias));
    })
    .slice(0, 6)
    .map((item) => `<strong>${escapeHtml(item.type || "event")}</strong><span class="drawer-muted">${escapeHtml(relativeTime(item.timestamp))}</span><div>${escapeHtml(item.text || "")}</div>`);

  const related = assigned.map((task) => `<strong>${escapeHtml(task.title || "Untitled")}</strong><span class="drawer-muted">${escapeHtml(prettyLabel(normalizeStatus(task.status)))}</span>`);

  const displayName = resolveAgentName(canonicalId, mergedAgents);
  const summary = [
    `<strong>${escapeHtml(displayName)}</strong><span class="drawer-muted">${escapeHtml(agent.role || AGENT_ARCHITECTURE[canonicalId]?.role || "No role")}</span>`,
    `<span>Status:</span> <strong>${escapeHtml(prettyLabel(agent.status || "unknown"))}</strong><span class="drawer-muted">Heartbeat ${escapeHtml(formatHeartbeat(agent.heartbeat))}</span>`,
    `<span>Assigned tasks:</span> <strong>${assigned.length}</strong><span class="drawer-muted">Workload from active queue</span>`
  ];

  openDrawer(`Agent - ${displayName}`, summary, history, related);
}

function openFeedDetails(feedEncodedKey) {
  const key = decodeURIComponent(feedEncodedKey || "");
  const item = feedLookup.get(encodeURIComponent(key)) || null;
  if (!item) return;

  const keys = keywordsFromText(item.text || "");
  const relatedTasks = latestTasks
    .filter((task) => {
      const source = `${task.title || ""} ${task.description || ""}`.toLowerCase();
      return keys.some((k) => source.includes(k));
    })
    .slice(0, 6)
    .map((task) => `<strong>${escapeHtml(task.title || "Untitled")}</strong><span class="drawer-muted">${escapeHtml(taskOwnerValue(task))} - ${escapeHtml(taskProjectValue(task))}</span>`);

  const neighboring = latestFeed
    .slice()
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 12)
    .map((entry) => `<strong>${escapeHtml(prettyLabel(entry.type || "event"))}</strong><span class="drawer-muted">${escapeHtml(relativeTime(entry.timestamp))}</span><div>${escapeHtml(entry.text || "")}</div>`);

  const summary = [
    `<strong>${escapeHtml(prettyLabel(item.type || "event"))}</strong><span class="drawer-muted">${escapeHtml(item.agent || "System")}</span>`,
    `<div>${escapeHtml(item.text || "")}</div>`,
    `<span>Timestamp:</span> <strong>${escapeHtml(formatTimestamp(item.timestamp))}</strong>`
  ];

  openDrawer("Feed Event", summary, neighboring, relatedTasks);
}

function initDrawer() {
  document.getElementById("drawerClose")?.addEventListener("click", closeDrawer);
  document.getElementById("drawerBackdrop")?.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDrawer();
  });

  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-drill-type]");
    if (!target) return;
    const type = target.dataset.drillType;
    if (type === "task") {
      openTaskDetails(String(target.dataset.taskId || ""));
    } else if (type === "agent") {
      openAgentDetails(String(target.dataset.agentId || ""));
    } else if (type === "feed") {
      openFeedDetails(String(target.dataset.feedKey || ""));
    }
  });
}

function setRefreshState(value) {
  const node = document.getElementById("refreshState");
  if (node) node.textContent = value;
}

async function renderDashboard() {
  setRefreshState("Syncing");
  const [tasksRaw, feedRaw, agentsRaw] = await Promise.all([
    loadJSON("tasks.json"),
    loadJSON("feed.json"),
    loadJSON("agents.json")
  ]);

  const tasks = Array.isArray(tasksRaw) ? tasksRaw : [];
  const feed = Array.isArray(feedRaw) ? feedRaw : [];
  const agents = normalizeAgents(agentsRaw);

  latestTasks = tasks;
  latestFeed = feed;
  latestAgents = agents;

  syncTaskFirstSeen(tasks);
  populateTaskFilterOptions(tasks, agents);

  renderKPIs(tasks, agents, feed);
  renderMiniCharts(tasks, feed);
  renderStatusBoard(tasks);
  renderProjects(tasks);
  renderSlaAging(tasks);
  renderWorkloadBalance(tasks, agents);
  renderTaskTable(tasks);
  renderAgents(agents, tasks);
  renderFeed(feed);

  document.getElementById("lastUpdated").textContent = formatTimestamp(new Date().toISOString());
  setRefreshState("Live");

  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(renderDashboard, REFRESH_MS);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) renderDashboard();
});

initThemeToggle();
initTabs();
initTaskFiltersAndPresets();
initIncidentModeToggle();
initDrawer();
renderDashboard();



/* ENHANCEMENTS_V2 */
(function () {
  const NOTE_KEY = "openclaw-dashboard-task-notes";
  const OVERRIDE_KEY = "openclaw-dashboard-task-overrides";
  const LOCAL_FEED_KEY = "openclaw-dashboard-local-feed";
  const ALERT_CURSOR_KEY = "openclaw-dashboard-alert-cursor-v2";
  const OVERDUE_KEY = "openclaw-dashboard-overdue-v2";

  let taskNotes = readStorageObject(NOTE_KEY, {});
  let taskOverrides = readStorageObject(OVERRIDE_KEY, {});
  let localFeed = readStorageObject(LOCAL_FEED_KEY, []);
  let alertCursor = localStorage.getItem(ALERT_CURSOR_KEY) || "";
  let overdueLast = Number(localStorage.getItem(OVERDUE_KEY) || "0");
  let lastOfflineCount = -1;
  let drawerTaskId = "";

  function normalizeTaskId(task) {
    return String(task?.id || task?.title || "").trim();
  }

  function countOverdue(tasks) {
    return tasks.filter((task) => normalizeStatus(task.status) !== "done" && (taskAgeDays(task) ?? 0) >= 4).length;
  }

  function parseDeps(task) {
    const source = task.depends_on ?? task.dependsOn ?? task.blockers ?? task.blockedBy ?? [];
    const out = new Set();
    if (Array.isArray(source)) source.forEach((x) => x && out.add(String(x).trim()));
    else if (typeof source === "string") source.split(/[;,\n]+/).map((x) => x.trim()).filter(Boolean).forEach((x) => out.add(x));
    const text = `${task.title || ""} ${task.description || ""}`;
    (text.match(/(?:depends on|waiting on|blocked by)\s+([a-z0-9_-]+)/gi) || []).forEach((m) => {
      const id = m.split(/\s+/).pop();
      if (id) out.add(id);
    });
    return [...out];
  }

  function appendLocalFeed(type, agent, text) {
    localFeed = [{ timestamp: new Date().toISOString(), type, agent, text }, ...localFeed].slice(0, 100);
    saveStorageObject(LOCAL_FEED_KEY, localFeed);
  }

  function showToastLite(message, type = "info") {
    const stack = document.getElementById("toastStack");
    if (!stack) return;
    const node = document.createElement("div");
    node.className = `toast ${type}`;
    node.textContent = message;
    stack.appendChild(node);
    requestAnimationFrame(() => node.classList.add("show"));
    setTimeout(() => {
      node.classList.remove("show");
      setTimeout(() => node.remove(), 220);
    }, 4200);
  }

  function applyOverrides() {
    latestTasks = latestTasks.map((task) => {
      const id = normalizeTaskId(task);
      if (!id || !taskOverrides[id]) return task;
      return { ...task, ...taskOverrides[id] };
    });
    latestFeed = [...localFeed, ...latestFeed].slice(0, 500);
  }

  function renderFleetRibbon() {
    const overall = document.getElementById("fleetOverall");
    const healthyEl = document.getElementById("fleetHealthyCount");
    const staleEl = document.getElementById("fleetStaleCount");
    const offlineEl = document.getElementById("fleetOfflineCount");
    const subline = document.getElementById("fleetSubline");
    if (!overall || !healthyEl || !staleEl || !offlineEl || !subline) return;

    const agents = mergeAgentsByCanonical(latestAgents || []);
    let healthy = 0;
    let stale = 0;
    let offline = 0;
    agents.forEach((agent) => {
      if (!isRunningStatus(agent.status)) offline += 1;
      else if (!Number.isFinite(Number(agent.heartbeat)) || Number(agent.heartbeat) > 900) stale += 1;
      else healthy += 1;
    });
    healthyEl.textContent = String(healthy);
    staleEl.textContent = String(stale);
    offlineEl.textContent = String(offline);
    let cls = "healthy";
    let label = "All Healthy";
    if (offline > 0) { cls = "incident"; label = "Incident"; }
    else if (stale > 0) { cls = "degraded"; label = "Degraded"; }
    overall.className = `fleet-overall ${cls}`;
    overall.textContent = label;
    subline.textContent = `${agents.length} agents checked. ${healthy} healthy, ${stale} stale, ${offline} offline.`;
  }

  function renderManagerCenter() {
    const routed = document.getElementById("mgrRouted");
    const blocked = document.getElementById("mgrBlocked");
    const reassigned = document.getElementById("mgrReassigned");
    const last = document.getElementById("mgrLastAction");
    const at = document.getElementById("mgrLastActionAt");
    if (!routed || !blocked || !reassigned || !last || !at) return;

    const tasks = latestTasks || [];
    const feed = latestFeed || [];
    routed.textContent = String(tasks.filter((t) => taskOwnerValue(t) !== "Unassigned" && taskOwnerValue(t) !== "agent-manager" && normalizeStatus(t.status) !== "done").length);
    blocked.textContent = String(tasks.filter((t) => normalizeStatus(t.status).includes("blocked") || /waiting|dependency|unavailable/i.test(`${t.title || ""} ${t.description || ""}`)).length);
    reassigned.textContent = String(feed.filter((f) => /(reassign|rerout|transfer|moved)/i.test(String(f.text || ""))).length);
    const managerEvt = [...feed]
      .filter((f) => /agent m|agent-manager|manager/i.test(String(f.agent || "")))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
    last.textContent = managerEvt ? String(managerEvt.text || "No action text") : "No orchestration event yet.";
    at.textContent = managerEvt ? relativeTime(managerEvt.timestamp) : "No action yet";
  }

  function renderHeartbeatMap() {
    const grid = document.getElementById("heartbeatGrid");
    const note = document.getElementById("heartbeatNote");
    if (!grid || !note) return;
    const agents = mergeAgentsByCanonical(latestAgents || []);
    if (agents.length === 0) {
      grid.innerHTML = '<div class="empty">No agents available for heartbeat map.</div>';
      note.textContent = "No agents";
      return;
    }
    const slots = [0, 10, 20, 30, 40, 50];
    const now = Date.now();
    let healthyNow = 0;
    grid.innerHTML = agents.map((agent) => {
      const id = canonicalAgentId(agent.id) || "";
      const name = resolveAgentName(id, agents);
      const hb = Math.max(120, Number(agent.heartbeat) || 300);
      const running = isRunningStatus(agent.status);
      const last = [...(latestFeed || [])]
        .filter((f) => {
          const src = String(f.agent || "").toLowerCase();
          return src.includes(id.toLowerCase()) || src.includes(name.toLowerCase()) || src.includes(id.replaceAll("-", " "));
        })
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
      const lastTs = last ? new Date(last.timestamp).getTime() : null;
      const cells = slots.map((offset, idx) => {
        const ref = now - offset * 60 * 1000;
        const age = lastTs ? Math.max(0, Math.floor((ref - lastTs) / 1000)) : Number.POSITIVE_INFINITY;
        let state = "offline";
        if (running) {
          if (age <= hb * 2) state = "healthy";
          else if (age <= hb * 4) state = "stale";
        }
        if (idx === 0 && state === "healthy") healthyNow += 1;
        return `<span class="heat-cell ${state}" title="${escapeHtml(name)} - ${offset}m: ${prettyLabel(state)}"></span>`;
      }).join("");
      return `<div class="heatmap-row"><span class="heatmap-agent">${escapeHtml(name)}</span>${cells}</div>`;
    }).join("");
    note.textContent = `Fresh now: ${healthyNow}/${agents.length}. Columns show now to 50m ago.`;
  }

  function renderRisk() {
    const label = document.getElementById("riskLabel");
    const eta = document.getElementById("riskEta");
    const intake = document.getElementById("riskIntake");
    const completion = document.getElementById("riskCompletion");
    const overdue = document.getElementById("riskOverdue");
    const sub = document.getElementById("riskSubline");
    if (!label || !eta || !intake || !completion || !overdue || !sub) return;
    const tasks = latestTasks || [];
    const feed = latestFeed || [];
    const open = tasks.filter((t) => normalizeStatus(t.status) !== "done");
    const created24 = tasks.filter((t) => {
      const d = resolveTaskCreatedAt(t);
      return d && Date.now() - d.getTime() <= 86400000;
    }).length;
    const done24 = feed.filter((f) => {
      const ts = new Date(f.timestamp).getTime();
      return Number.isFinite(ts) && Date.now() - ts <= 86400000 && /(done|completed|resolved|closed|published|shipped)/i.test(String(f.text || ""));
    }).length;
    const overdueCount = countOverdue(tasks);
    const ratio = (created24 + 1) / (done24 + 1);
    let risk = "low";
    let text = "Low Risk";
    if (overdueCount > 0 || ratio > 1.25) { risk = "high"; text = "High Risk"; }
    else if (ratio > 0.9) { risk = "medium"; text = "Medium Risk"; }
    label.className = `risk-pill ${risk}`;
    label.textContent = text;
    intake.textContent = String(created24);
    completion.textContent = String(done24);
    overdue.textContent = String(overdueCount);
    eta.textContent = done24 > 0 ? `~${Math.max(1, Math.round((open.length / done24) * 24))}h` : (open.length > 0 ? "Unknown" : "0h");
    sub.textContent = `Backlog ${open.length}. Intake/completion ratio ${ratio.toFixed(2)}.`;
  }

  function renderDependencies() {
    const list = document.getElementById("dependencyList");
    const note = document.getElementById("dependencyNote");
    if (!list || !note) return;
    const rows = [];
    (latestTasks || []).forEach((task) => {
      const id = normalizeTaskId(task);
      if (!id) return;
      const deps = parseDeps(task);
      if (deps.length === 0 && normalizeStatus(task.status).includes("blocked")) {
        rows.push({ taskId: id, depId: "unknown", blocked: true, reason: "Blocked status without dependency ID" });
      }
      deps.forEach((dep) => {
        const depTask = (latestTasks || []).find((t) => normalizeTaskId(t).toLowerCase() === dep.toLowerCase());
        const blocked = depTask ? normalizeStatus(depTask.status) !== "done" : true;
        rows.push({ taskId: id, depId: dep, blocked, reason: depTask ? `Dependency status: ${prettyLabel(normalizeStatus(depTask.status))}` : "Dependency task not found" });
      });
    });
    note.textContent = rows.length === 0 ? "No blockers" : `${rows.filter((r) => r.blocked).length} blocked links`;
    if (rows.length === 0) {
      list.innerHTML = '<div class="empty">No dependency links found in tasks.</div>';
      return;
    }
    list.innerHTML = rows.slice(0, 20).map((r) => `<article class="dependency-item"><div class="dependency-main"><span class="dep-task">${escapeHtml(r.taskId)}</span><span class="dep-arrow">waits for</span><span class="dep-task">${escapeHtml(r.depId)}</span><span class="dep-state ${r.blocked ? "blocked" : "clear"}">${r.blocked ? "Blocked" : "Clear"}</span></div><span class="drawer-muted">${escapeHtml(r.reason)}</span></article>`).join("");
  }

  function emitAlerts() {
    const feed = [...(latestFeed || [])].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    const cursor = alertCursor ? new Date(alertCursor).getTime() : 0;
    feed.filter((f) => new Date(f.timestamp).getTime() > cursor && isIncident(f)).slice(-3).forEach((item) => {
      showToastLite(`${prettyLabel(item.type || "incident")}: ${String(item.text || "").slice(0, 140)}`, String(item.type || "").toLowerCase().includes("error") ? "error" : "warn");
    });
    const latest = feed.length ? feed[feed.length - 1].timestamp : "";
    if (latest) {
      alertCursor = latest;
      saveStorageValue(ALERT_CURSOR_KEY, latest);
    }
    const over = countOverdue(latestTasks || []);
    if (over > overdueLast && over > 0) showToastLite(`Overdue tasks increased to ${over}.`, "warn");
    overdueLast = over;
    saveStorageValue(OVERDUE_KEY, String(over));

    const offlineCount = mergeAgentsByCanonical(latestAgents || []).filter((a) => !isRunningStatus(a.status)).length;
    if (offlineCount !== lastOfflineCount && offlineCount > 0) {
      showToastLite(`${offlineCount} agent(s) currently offline.`, "warn");
    }
    lastOfflineCount = offlineCount;
  }

  function exportSnapshot() {
    const day = new Date().toISOString().slice(0, 10);
    const agents = mergeAgentsByCanonical(latestAgents || []);
    const workload = computeAgentLoadMap(latestTasks || []);
    const incidents = (latestFeed || []).filter((f) => isIncident(f)).slice(0, 20);
    const md = [
      `# OpenClaw Daily Snapshot (${day})`,
      "",
      `- Total tasks: ${(latestTasks || []).length}`,
      `- Active agents: ${agents.filter((a) => isRunningStatus(a.status)).length}/${agents.length}`,
      `- Overdue tasks: ${countOverdue(latestTasks || [])}`,
      "",
      "## Workload",
      ...Object.entries(workload).sort((a, b) => b[1] - a[1]).map(([id, score]) => `- ${resolveAgentName(id, agents)} (${id}): ${score.toFixed(1)}`),
      "",
      "## Incidents",
      ...(incidents.length ? incidents.map((i) => `- [${prettyLabel(i.type)}] ${formatTimestamp(i.timestamp)} - ${i.text || ""}`) : ["- None"])
    ].join("\n");
    const csvRows = [["section", "key", "value"], ["kpi", "total_tasks", String((latestTasks || []).length)], ["kpi", "active_agents", String(agents.filter((a) => isRunningStatus(a.status)).length)], ["kpi", "overdue_tasks", String(countOverdue(latestTasks || []))]];
    Object.entries(workload).forEach(([id, score]) => csvRows.push(["workload", id, score.toFixed(1)]));
    incidents.forEach((i) => csvRows.push(["incident", formatTimestamp(i.timestamp), `${prettyLabel(i.type)}: ${String(i.text || "").replace(/\r?\n/g, " ")}`]));
    const csv = csvRows.map((r) => r.map((x) => `"${String(x).replaceAll('"', '""')}"`).join(",")).join("\n");
    const dl = (name, data, type) => {
      const blob = new Blob([data], { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 500);
    };
    dl(`openclaw-snapshot-${day}.md`, md, "text/markdown;charset=utf-8");
    setTimeout(() => dl(`openclaw-snapshot-${day}.csv`, csv, "text/csv;charset=utf-8"), 120);
    showToastLite("Daily snapshot exported (.md + .csv).", "success");
  }

  function refreshAllPanels() {
    populateTaskFilterOptions(latestTasks || [], latestAgents || []);
    renderKPIs(latestTasks || [], latestAgents || [], latestFeed || []);
    renderMiniCharts(latestTasks || [], latestFeed || []);
    renderStatusBoard(latestTasks || []);
    renderProjects(latestTasks || []);
    renderSlaAging(latestTasks || []);
    renderWorkloadBalance(latestTasks || [], latestAgents || []);
    renderTaskTable(latestTasks || []);
    renderAgents(latestAgents || [], latestTasks || []);
    renderFeed(latestFeed || []);
    renderFleetRibbon();
    renderManagerCenter();
    renderHeartbeatMap();
    renderRisk();
    renderDependencies();
  }

  function syncDrawerActions() {
    const hint = document.getElementById("quickActionHint");
    const assign = document.getElementById("qaAssign");
    const priority = document.getElementById("qaPriority");
    const note = document.getElementById("qaNote");
    const saveBtn = document.getElementById("qaSave");
    const doneBtn = document.getElementById("qaMarkDone");
    if (!hint || !assign || !priority || !note || !saveBtn || !doneBtn) return;

    const agents = mergeAgentsByCanonical(latestAgents || []);
    const prev = assign.value;
    assign.innerHTML = '<option value="">Unassigned</option>' + agents.map((a) => {
      const id = canonicalAgentId(a.id);
      const name = resolveAgentName(id, agents);
      return `<option value="${escapeHtml(id)}">${escapeHtml(name === id ? id : `${name} (${id})`)}</option>`;
    }).join("");

    const task = (latestTasks || []).find((t) => normalizeTaskId(t) === drawerTaskId) || null;
    [assign, priority, note, saveBtn, doneBtn].forEach((n) => { n.disabled = !task; });
    if (!task) {
      hint.textContent = "Open a task row to enable quick actions.";
      assign.value = "";
      priority.value = "medium";
      note.value = "";
      return;
    }
    hint.textContent = `Editing ${drawerTaskId}`;
    assign.value = taskOwnerValue(task) === "Unassigned" ? "" : taskOwnerValue(task);
    priority.value = normalizePriority(task.priority || "medium");
    note.value = taskNotes[drawerTaskId] || "";
    if (!assign.value && prev && [...assign.options].some((o) => o.value === prev)) assign.value = prev;
  }

  function applyAction(markDone) {
    const task = (latestTasks || []).find((t) => normalizeTaskId(t) === drawerTaskId);
    if (!task) {
      showToastLite("Open a task row before applying actions.", "warn");
      return;
    }
    const assign = document.getElementById("qaAssign");
    const priority = document.getElementById("qaPriority");
    const note = document.getElementById("qaNote");
    const owner = String(assign?.value || "").trim();
    const p = String(priority?.value || normalizePriority(task.priority)).trim().toLowerCase();
    const noteText = String(note?.value || "").trim();
    const id = drawerTaskId;
    taskOverrides[id] = { ...(taskOverrides[id] || {}), assignedTo: owner, priority: p, ...(markDone ? { status: "done" } : {}) };
    saveStorageObject(OVERRIDE_KEY, taskOverrides);
    if (noteText) taskNotes[id] = noteText;
    else delete taskNotes[id];
    saveStorageObject(NOTE_KEY, taskNotes);
    task.assignedTo = owner;
    task.priority = p;
    if (markDone) task.status = "done";
    appendLocalFeed("task", "Agent M", markDone ? `Task ${id} marked done from dashboard quick actions.` : `Task ${id} updated: owner ${owner || "Unassigned"}, priority ${p}.`);
    latestFeed = [...localFeed, ...(latestFeed || [])].slice(0, 500);
    refreshAllPanels();
    showToastLite(markDone ? "Task marked done." : "Task updated.", "success");
  }

  document.addEventListener("click", (event) => {
    const taskRow = event.target.closest('[data-drill-type="task"][data-task-id]');
    if (taskRow) drawerTaskId = String(taskRow.dataset.taskId || "");
  });

  document.getElementById("qaSave")?.addEventListener("click", () => applyAction(false));
  document.getElementById("qaMarkDone")?.addEventListener("click", () => applyAction(true));
  document.getElementById("exportSnapshot")?.addEventListener("click", exportSnapshot);

  function tick() {
    applyOverrides();
    renderFleetRibbon();
    renderManagerCenter();
    renderHeartbeatMap();
    renderRisk();
    renderDependencies();
    syncDrawerActions();
    emitAlerts();
  }

  setTimeout(tick, 250);
  setInterval(tick, 3000);
})();
