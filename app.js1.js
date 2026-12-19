/* =========================================================
   MISKE MADEENA 2026 - KHADAM FEST MANAGEMENT SYSTEM
   Integrated Admin, Team Leader and Judge Portals
   ========================================================= */

const SUPABASE_URL = window.MM_SUPABASE_URL;
const SUPABASE_KEY = window.MM_SUPABASE_PUBLISHABLE_KEY;

if (!window.supabase || !SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error("Supabase configuration is missing. Check config.js.");
}

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const PHOTO_BUCKET = "participant-photos";
const POSTER_BUCKET = "poster-templates";

let currentUser = null;
let currentProfile = null;
let teamsCache = [];
let competitionsCache = [];
let registrationSettingsCache = null;

const byId = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
}[char]));

function notify(message, type = "info") {
  const toast = document.createElement("div");
  toast.className = `mm-toast ${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4200);
}

function setMessage(target, message, success = false) {
  if (!target) return;
  target.textContent = message;
  target.classList.toggle("success-text", success);
  target.classList.toggle("error-text", !success);
}

function buttonBusy(button, busy, busyText = "PLEASE WAIT...") {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    button.textContent = busyText;
  } else {
    button.disabled = false;
    button.textContent = button.dataset.originalText || "SUBMIT";
    delete button.dataset.originalText;
  }
}

function isRegistrationOpen(settings) {
  if (!settings || settings.registration_status !== "open") return false;
  if (settings.allow_after_deadline) return true;
  return !settings.registration_deadline || Date.now() <= new Date(settings.registration_deadline).getTime();
}

function registrationStatusText(settings) {
  return isRegistrationOpen(settings) ? "OPEN" : "CLOSED";
}

function localDateTimeValue(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function downloadCSV(filename, rows) {
  if (!rows?.length) return notify("No data to export.", "warning");
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const csv = [columns.join(","), ...rows.map((row) => columns.map((key) => {
    const value = String(row[key] ?? "").replace(/"/g, '""');
    return `"${value}"`;
  }).join(","))].join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function requireOk(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function getUserProfile(userId) {
  const { data, error } = await db.from("profiles").select("*").eq("id", userId).single();
  if (error) throw error;
  return data;
}

async function getRegistrationSettings() {
  const { data, error } = await db.from("registration_settings").select("*").eq("id", true).maybeSingle();
  if (error) throw error;
  registrationSettingsCache = data;
  return data;
}

async function loadTeams() {
  const { data, error } = await db.from("teams").select("id,name,created_at").order("name");
  if (error) throw error;
  teamsCache = data || [];
  return teamsCache;
}

async function loadCompetitions(category = null) {
  let query = db.from("competitions").select("id,name,category,event_type,max_marks,is_active,created_at").order("category").order("name");
  if (category) query = query.eq("category", category);
  const { data, error } = await query;
  if (error) throw error;
  competitionsCache = data || [];
  return competitionsCache;
}

async function invokeFunction(name, body) {
  const { data, error } = await db.functions.invoke(name, { body });
  if (error) {
    let details = error.message || "Function request failed.";
    try {
      if (error.context?.json) {
        const bodyData = await error.context.json();
        details = bodyData?.details ? `${bodyData.error || details}: ${bodyData.details}` : (bodyData?.error || bodyData?.message || details);
      }
    } catch (_) { /* keep original error */ }
    throw new Error(details);
  }
  if (!data?.success) throw new Error(data?.error || "The server did not confirm the action.");
  return data;
}

/* ------------------------- LOGIN / SESSION ------------------------- */

const loginForm = byId("loginForm");

if (loginForm) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = byId("loginButton");
    const message = byId("loginMessage");
    buttonBusy(button, true, "SIGNING IN...");
    setMessage(message, "Checking your account...");
    try {
      const email = byId("email").value.trim().toLowerCase();
      const password = byId("password").value;
      const { data, error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      currentUser = data.user;
      currentProfile = await getUserProfile(currentUser.id);
      await routeByRole();
    } catch (error) {
      console.error("Login error:", error);
      await db.auth.signOut();
      currentUser = null;
      currentProfile = null;
      setMessage(message, error.message || "Login failed.");
    } finally {
      buttonBusy(button, false);
    }
  });
}

async function routeByRole() {
  if (!currentUser || !currentProfile) throw new Error("User profile not found.");
  if (currentProfile.role === "admin") return showDashboard();
  if (currentProfile.role === "team_leader" && currentProfile.team_id) return showTeamLeaderPortal();
  if (currentProfile.role === "judge") return showJudgePortal();
  throw new Error("This account does not have portal access.");
}

async function restoreSession() {const publicParticipantId =
    new URLSearchParams(window.location.search)
        .get("participant");

if (publicParticipantId) {
    await renderQRPublicResults(publicParticipantId);
    return;
}
  try {
    const qrToken = new URLSearchParams(location.search).get("qr");
    if (qrToken) return showPublicResults(qrToken);
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (!data.session) return;
    currentUser = data.session.user;
    currentProfile = await getUserProfile(currentUser.id);
    await routeByRole();
  } catch (error) {
    console.error("Session restore error:", error);
  }
}

async function logout() {
  const { error } = await db.auth.signOut();
  if (error) return notify(`Logout failed: ${error.message}`, "error");
  currentUser = null;
  currentProfile = null;
  location.href = location.pathname;
}


/* ------------------------- ADMIN SHELL ------------------------- */

const ADMIN_VIEWS = [
  ["overview", "Overview"], ["teams", "Team Management"],
  ["team-leaders", "Team Leader Management"], ["participants", "Participant Management"],
  ["competitions", "Competition Management"], ["judges", "Judge Management"],
  ["marks", "Marks Management"], ["results", "Results & Rankings"],
  ["leaderboard", "Team Leaderboard"], ["posters", "Poster Generator"],
  ["certificates", "Certificates"], ["attendance", "Attendance"],
  ["reports", "Reports"], ["settings", "Settings"]
];

function installQadamDashboardStyles() {
  if (document.getElementById("qadam-dashboard-styles")) return;

  const style = document.createElement("style");
  style.id = "qadam-dashboard-styles";

  style.textContent = `
    .admin-shell {
      background: #06131a;
      color: #e9fff9;
    }

    .admin-sidebar {
      background: linear-gradient(180deg,#071b20,#06131a);
      border-right: 1px solid #17443e;
    }

    .admin-logo {
      background: linear-gradient(135deg,#0b9b7d,#075747);
      color: #f4d58a;
      box-shadow: 0 0 24px #0bbf9633;
    }

    .admin-brand strong { color:#f1d38b; letter-spacing:1.5px; }
    .admin-brand small { color:#6bdcc0; }
    .sidebar-label { color:#5caa98; }

    .nav-item {
      color: #a8c8c1;
      border-radius: 10px;
    }

    .nav-item:hover {
      background: #0e302f;
      color: #fff;
    }

    .nav-item.active {
      background: linear-gradient(100deg,#0b6658,#10483f);
      border-color: #1bc6a0;
      box-shadow: 0 5px 20px #00b98b22;
    }

    .admin-topbar {
      min-height: 78px;
      background: #081a20;
      border-bottom: 1px solid #17443e;
    }

    .admin-topbar strong {
      color: #8ce8d0;
      letter-spacing: 2px;
    }

    .admin-topbar p { color:#8aaea5; }

    .qadam-wordmark {
      color: #f0cf83;
      letter-spacing: 7px;
      font-weight: 800;
      font-size: 19px;
      text-shadow: 0 0 18px #e4bd6b55;
    }

    .qadam-dashboard { color:#eafff9; }

    .qadam-welcome-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 18px;
      margin: 0 0 22px;
    }

    .qadam-eyebrow {
      color: #63cbb1;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 2.3px;
      text-transform: uppercase;
    }

    .qadam-welcome-row h1 {
      margin: 6px 0 4px;
      font-size: clamp(24px,3vw,34px);
      color: #f4d995;
      letter-spacing: 1px;
    }

    .qadam-welcome-row p {
      color: #92b6ad;
      font-size: 13px;
      margin: 0;
    }

    .qadam-live-chip {
      border: 1px solid #1a715f;
      background: #0b2927;
      color: #79e2c7;
      padding: 9px 13px;
      border-radius: 30px;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 1px;
      white-space: nowrap;
    }

    .qadam-live-chip span {
      display: inline-block;
      width: 7px;
      height: 7px;
      background: #38d6a9;
      border-radius: 50%;
      margin-right: 7px;
      box-shadow: 0 0 10px #38d6a9;
    }

    .qadam-kpi-grid {
      display: grid;
      grid-template-columns: repeat(5,minmax(0,1fr));
      gap: 13px;
      margin-bottom: 17px;
    }

    .qadam-kpi {
      position: relative;
      overflow: hidden;
      padding: 17px;
      min-height: 112px;
      border: 1px solid #1b574f;
      border-radius: 14px;
      background: linear-gradient(145deg,#0d2a2c,#091b22);
      box-shadow: 0 10px 25px #0002;
    }

    .qadam-kpi:after {
      content: "";
      position: absolute;
      width: 105px;
      height: 105px;
      right: -36px;
      bottom: -55px;
      border-radius: 50%;
      background: #19c39a22;
    }

    .qadam-kpi-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }

    .qadam-kpi-icon {
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: #0d4a42;
      color: #7ce7c9;
      font-size: 18px;
    }

    .qadam-kpi-label {
      color: #9fc4bb;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 1px;
    }

    .qadam-kpi h2 {
      margin: 11px 0 0;
      font-size: 28px;
      color: #f5f8ee;
      font-variant-numeric: tabular-nums;
    }

    .qadam-grid-main {
      display: grid;
      grid-template-columns: minmax(0,1.55fr) minmax(280px,1fr);
      gap: 15px;
      margin-bottom: 15px;
    }

    .qadam-grid-three {
      display: grid;
      grid-template-columns: repeat(3,minmax(0,1fr));
      gap: 15px;
      margin-bottom: 15px;
    }

    .qadam-card {
      min-width: 0;
      padding: 18px;
      border: 1px solid #1a4d48;
      border-radius: 15px;
      background: linear-gradient(145deg,#0c2529,#09191f);
      box-shadow: 0 12px 30px #0002;
    }

    .qadam-card-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      margin-bottom: 14px;
    }

    .qadam-card-head h2 {
      margin: 0;
      color: #e8fff8;
      font-size: 15px;
    }

    .qadam-card-head p {
      margin: 5px 0 0;
      color: #80a79d;
      font-size: 11px;
    }

    .qadam-card-tag {
      color: #f0cf83;
      border: 1px solid #69582f;
      background: #2c2819;
      padding: 5px 8px;
      border-radius: 20px;
      font-size: 9px;
      white-space: nowrap;
    }

    .qadam-chart-svg {
      width: 100%;
      height: auto;
      display: block;
      overflow: visible;
    }

    .qadam-chart-svg text {
      fill: #84aaa0;
      font-size: 10px;
      font-family: Arial,sans-serif;
    }

    .qadam-chart-grid {
      stroke: #1b4541;
      stroke-width: 1;
    }

    .qadam-chart-line {
      fill: none;
      stroke: #35d6b2;
      stroke-width: 3;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .qadam-chart-dot {
      fill: #e7fff7;
      stroke: #24cba6;
      stroke-width: 3;
    }

    .qadam-category-layout {
      display: flex;
      align-items: center;
      gap: 18px;
      min-height: 195px;
    }

    .qadam-donut {
      width: 150px;
      height: 150px;
      flex: 0 0 150px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      position: relative;
    }

    .qadam-donut:before {
      content: "";
      position: absolute;
      inset: 25px;
      border-radius: 50%;
      background: #0b2024;
      border: 1px solid #214d46;
    }

    .qadam-donut-center {
      position: relative;
      z-index: 1;
      text-align: center;
    }

    .qadam-donut-center strong {
      display: block;
      color: #fff4d6;
      font-size: 22px;
    }

    .qadam-donut-center span {
      color: #91b4aa;
      font-size: 10px;
    }

    .qadam-legend {
      display: grid;
      gap: 12px;
      min-width: 0;
      flex: 1;
    }

    .qadam-legend-row {
      display: grid;
      grid-template-columns: 10px minmax(0,1fr) auto;
      align-items: center;
      gap: 8px;
      color: #b8d3cc;
      font-size: 11px;
    }

    .qadam-legend-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
    }

    .qadam-legend-row strong {
      color: #f1f8f4;
      font-size: 11px;
    }

    .qadam-bars {
      display: grid;
      gap: 13px;
    }

    .qadam-bar-row {
      display: grid;
      grid-template-columns: 66px minmax(0,1fr) 30px;
      gap: 9px;
      align-items: center;
      color: #b8d3cc;
      font-size: 11px;
    }

    .qadam-bar-track {
      height: 10px;
      border-radius: 20px;
      background: #102f31;
      overflow: hidden;
    }

    .qadam-bar-fill {
      height: 100%;
      border-radius: 20px;
      background: linear-gradient(90deg,#0db98f,#67e2bf);
    }

    .qadam-status-list {
      display: grid;
      gap: 13px;
    }

    .qadam-status-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      color: #a9c9c0;
      font-size: 12px;
    }

    .qadam-status-row strong {
      color: #f3d58d;
      font-size: 14px;
    }

    .qadam-activity {
      display: grid;
      gap: 0;
    }

    .qadam-activity-item {
      display: flex;
      gap: 11px;
      padding: 11px 0;
      border-bottom: 1px solid #173c39;
    }

    .qadam-activity-item:last-child { border-bottom: 0; }

    .qadam-activity-icon {
      flex: 0 0 30px;
      height: 30px;
      display: grid;
      place-items: center;
      border-radius: 9px;
      color: #79e4c7;
      background: #10483e;
    }

    .qadam-activity-item strong {
      display: block;
      color: #eafff8;
      font-size: 11px;
      font-weight: 700;
    }

    .qadam-activity-item small {
      display: block;
      margin-top: 4px;
      color: #82a89e;
      font-size: 10px;
    }

    .qadam-quick-actions {
      display: grid;
      grid-template-columns: repeat(2,minmax(0,1fr));
      gap: 9px;
    }

    .qadam-action {
      min-height: 72px;
      border: 1px solid #23675a;
      border-radius: 11px;
      background: linear-gradient(145deg,#103a35,#0a2427);
      color: #baf5e4;
      font-size: 11px;
      font-weight: 800;
      cursor: pointer;
      transition: transform .18s,border-color .18s,background .18s;
    }

    .qadam-action:hover {
      transform: translateY(-2px);
      border-color: #55d8b7;
      background: #12483e;
    }

    .qadam-action span {
      display: block;
      margin-bottom: 6px;
      color: #f0cf83;
      font-size: 20px;
    }

    .qadam-empty {
      padding: 18px;
      text-align: center;
      color: #84aaa0;
      font-size: 12px;
    }

    .qadam-footnote {
      color: #658c81;
      font-size: 10px;
      margin-top: 10px;
    }

    @media(max-width:1250px) {
      .qadam-kpi-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }
    }

    @media(max-width:900px) {
      .qadam-grid-main,
      .qadam-grid-three { grid-template-columns:1fr; }
    }

    @media(max-width:600px) {
      .qadam-kpi-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .qadam-welcome-row { align-items:flex-start; flex-direction:column; }
      .qadam-category-layout { flex-direction:column; }
      .qadam-donut { width:135px; height:135px; flex-basis:135px; }
    }
      /* QADAM PREMIUM BLUE THEME */

    .admin-shell {
      background: #06101f;
      color: #eaf3ff;
    }

    .admin-sidebar {
      background: linear-gradient(180deg, #081a35, #050d1c);
      border-right-color: #193d70;
    }

    .admin-logo {
      background: linear-gradient(135deg, #087cff, #063b91);
      box-shadow: 0 0 24px #087cff55;
    }

    .admin-brand strong {
      color: #dceaff;
    }

    .admin-brand small,
    .sidebar-label {
      color: #72aaff;
    }

    .nav-item:hover {
      background: #102b50;
    }

    .nav-item.active {
      background: linear-gradient(100deg, #0758b9, #10336b);
      border-color: #278bff;
    }

    .admin-topbar {
      background: #08162b;
      border-bottom-color: #193d70;
    }

    .admin-topbar strong {
      color: #8fc4ff;
    }

    .qadam-wordmark {
      color: #e8c879;
    }

    .qadam-live-chip {
      background: #102748;
      border-color: #2367b5;
      color: #9bcdff;
    }

    .qadam-live-chip span {
      background: #36a5ff;
      box-shadow: 0 0 10px #36a5ff;
    }

    .qadam-kpi,
    .qadam-card {
      background: linear-gradient(145deg, #102747, #09182c);
      border-color: #244d7e;
    }

    .qadam-kpi-icon {
      background: #153e70;
      color: #8fcaff;
    }

    .qadam-card-tag {
      background: #172d4c;
      border-color: #55749c;
      color: #f0d18a;
    }

    .qadam-chart-grid {
      stroke: #294567;
    }

    .qadam-chart-line {
      stroke: #37aaff;
    }

    .qadam-chart-dot {
      fill: #ffffff;
      stroke: #2196ff;
    }

    .qadam-bar-track {
      background: #1b3455;
    }

    .qadam-bar-fill {
      background: linear-gradient(90deg, #087cff, #4dc5ff);
    }

    .qadam-activity-item {
      border-bottom-color: #233f63;
    }

    .qadam-activity-icon {
      background: #153c68;
      color: #8bcaff;
    }

    .qadam-action {
      background: linear-gradient(145deg, #123968, #0a2040);
      border-color: #2866a8;
      color: #c8e4ff;
    }

    .qadam-action:hover {
      background: #164a82;
      border-color: #55b5ff;
    }
    `;

  document.head.appendChild(style);
}

function showDashboard() {
  installQadamDashboardStyles();

  document.body.innerHTML = `
    <div class="admin-shell">
      <aside class="admin-sidebar">
        <div class="admin-brand">
          <div class="admin-logo">✦</div>
          <div>
            <strong>MISKE MADEENA</strong>
            <small>FEST 2026 · QADAM</small>
          </div>
        </div>

        <p class="sidebar-label">MAIN MENU</p>

        <nav class="admin-nav" id="adminNav">
          ${ADMIN_VIEWS.map(([key, label], i) =>
            `<button class="nav-item ${i === 0 ? "active" : ""}" data-view="${key}">◈ ${label}</button>`
          ).join("")}
        </nav>

        <div class="sidebar-bottom">
          <div class="admin-profile">
            <div class="admin-avatar">A</div>
            <div>
              <strong>Administrator</strong>
              <small>${esc(currentUser?.email)}</small>
            </div>
          </div>

          <button class="logout-button" id="logoutButton">
            ↪ Logout
          </button>
        </div>
      </aside>

      <main class="admin-main">
        <header class="admin-topbar">
          <div>
            <strong>QADAM · FEST MANAGEMENT</strong>
            <p>Advanced management dashboard</p>
          </div>
          <span class="qadam-wordmark">QADAM</span>
        </header>

        <section class="dashboard-content" id="dashboardContent">
          <p>Loading dashboard...</p>
        </section>
      </main>
    </div>
  `;

  byId("adminNav").addEventListener("click", (event) => {
    const button = event.target.closest("[data-view]");
    if (!button) return;

    document.querySelectorAll(".nav-item").forEach((item) => {
      item.classList.toggle("active", item === button);
    });

    openView(button.dataset.view);
  });

  byId("logoutButton").addEventListener("click", logout);
  openView("overview");
}

async function openView(view) {
  const actions = {
    overview: renderOverview,
    teams: renderTeams,
    "team-leaders": renderTeamLeaders,
    participants: renderParticipants,
    competitions: renderCompetitions,
    judges: renderJudges,
    marks: renderMarks,
    results: renderResults,
    leaderboard: renderLeaderboard,
    posters: renderPosters,
    certificates: renderCertificates,
    attendance: renderAttendance,
    reports: renderReports,
    settings: renderSettings
  };

  const content = byId("dashboardContent");
  if (!content) return;

  content.innerHTML = `<div class="module-panel"><p>Loading ${esc(view)}...</p></div>`;

  try {
    if (!actions[view]) throw new Error("Unknown dashboard module.");
    await actions[view]();
  } catch (error) {
    console.error(`${view} view error:`, error);

    content.innerHTML = `
      <div class="module-panel">
        <h2>Unable to load ${esc(view)}</h2>
        <p class="error-text">${esc(error.message)}</p>
      </div>
    `;
  }
}

function panel(title, subtitle = "") {
  return `
    <div class="page-heading">
      <div>
        <h1>${esc(title)}</h1>
        ${subtitle ? `<p>${esc(subtitle)}</p>` : ""}
      </div>
    </div>
  `;
}

function moduleCard(content) {
  return `<section class="module-panel module-card">${content}</section>`;
}

function inputField(label, id, type = "text", attrs = "") {
  return `<label for="${id}">${esc(label)}</label><input id="${id}" type="${type}" ${attrs}>`;
}

function selectField(label, id, options) {
  return `<label for="${id}">${esc(label)}</label><select id="${id}">${options}</select>`;
}

/* ------------------------- OVERVIEW ------------------------- */

async function renderOverview() {
  const content = byId("dashboardContent");

  content.innerHTML = `
    <div class="qadam-dashboard">

      <div class="qadam-welcome-row">
        <div>
          <div class="qadam-eyebrow">MISKE MADEENA 2026 · FEST MANAGEMENT</div>
          <h1>QADAM Dashboard</h1>
          <p>Your event at a glance — live information from the management system.</p>
        </div>
        <div class="qadam-live-chip"><span></span> LIVE OVERVIEW</div>
      </div>

      <div class="qadam-kpi-grid" id="qadamStats">
        <div class="qadam-kpi">Loading dashboard data...</div>
      </div>

      <div class="qadam-grid-main">
        <section class="qadam-card">
          <div class="qadam-card-head">
            <div>
              <h2>Participant Registration Trend</h2>
              <p>New participants added across the last seven weeks</p>
            </div>
            <span class="qadam-card-tag">WEEKLY</span>
          </div>
          <div id="qadamTrendChart" class="qadam-empty">Loading trend...</div>
        </section>

        <section class="qadam-card">
          <div class="qadam-card-head">
            <div>
              <h2>Participants by Category</h2>
              <p>Junior, Senior and General breakdown</p>
            </div>
            <span class="qadam-card-tag">CATEGORY</span>
          </div>
          <div id="qadamCategoryChart" class="qadam-category-layout">
            <div class="qadam-empty">Loading categories...</div>
          </div>
        </section>
      </div>

      <div class="qadam-grid-three">

        <section class="qadam-card">
          <div class="qadam-card-head">
            <div>
              <h2>Competitions by Category</h2>
              <p>Number of competitions in each group</p>
            </div>
          </div>
          <div id="qadamCompetitionChart" class="qadam-bars">
            <div class="qadam-empty">Loading competitions...</div>
          </div>
        </section>

        <section class="qadam-card">
          <div class="qadam-card-head">
            <div>
              <h2>Competition Status</h2>
              <p>Active and inactive competitions</p>
            </div>
          </div>
          <div id="qadamCompetitionStatus" class="qadam-status-list">
            <div class="qadam-empty">Loading status...</div>
          </div>
        </section>

        <section class="qadam-card">
          <div class="qadam-card-head">
            <div>
              <h2>Quick Actions</h2>
              <p>Jump to common management tasks</p>
            </div>
          </div>

          <div class="qadam-quick-actions">
            <button class="qadam-action" data-qadam-view="participants">
              <span>＋</span>Participants
            </button>
            <button class="qadam-action" data-qadam-view="competitions">
              <span>🏆</span>Competitions
            </button>
            <button class="qadam-action" data-qadam-view="results">
              <span>✓</span>Results
            </button>
            <button class="qadam-action" data-qadam-view="reports">
              <span>▤</span>Reports
            </button>
          </div>
        </section>

      </div>

      <div class="qadam-grid-main">
        <section class="qadam-card">
          <div class="qadam-card-head">
            <div>
              <h2>Recent Registrations</h2>
              <p>Latest participants added to the system</p>
            </div>
            <span class="qadam-card-tag">RECENT</span>
          </div>
          <div id="qadamRecentActivity" class="qadam-activity">
            <div class="qadam-empty">Loading activity...</div>
          </div>
        </section>

        <section class="qadam-card">
          <div class="qadam-card-head">
            <div>
              <h2>Registration Controls</h2>
              <p>Current participant registration availability</p>
            </div>
          </div>
          <div id="qadamRegistrationStatus" class="qadam-status-list">
            Loading registration status...
          </div>
          <button id="goSettings" class="primary-button" style="margin-top:16px">
            MANAGE REGISTRATION
          </button>
        </section>
      </div>

      <p class="qadam-footnote">
        Dashboard figures are loaded from your connected Supabase project.
        Charts show available database records.
      </p>

    </div>
  `;

  const countRequest = (table, filters = []) => {
    let query = db.from(table).select("id", { count: "exact", head: true });
    filters.forEach(([column, value]) => {
      query = query.eq(column, value);
    });
    return query;
  };

  const now = new Date();
  const trendStart = new Date(now.getTime() - 49 * 24 * 60 * 60 * 1000);

  const [
    teamsCount,
    participantsCount,
    competitionsCount,
    registrationsCount,
    approvedResultsCount,
    juniorCount,
    seniorCount,
    generalCount,
    activeCompetitionsCount,
    trendRows,
    competitionsRows,
    recentParticipants,
    settings
  ] = await Promise.all([
    countRequest("teams"),
    countRequest("participants"),
    countRequest("competitions"),
    countRequest("registrations"),
    countRequest("results", [["status", "approved"]]),
    countRequest("participants", [["category", "Junior"]]),
    countRequest("participants", [["category", "Senior"]]),
    countRequest("participants", [["category", "General"]]),
    countRequest("competitions", [["is_active", true]]),

    db.from("participants")
      .select("created_at")
      .gte("created_at", trendStart.toISOString())
      .order("created_at", { ascending: true })
      .limit(1000),

    db.from("competitions")
      .select("id,name,category,is_active,created_at")
      .order("created_at", { ascending: false })
      .limit(300),

    db.from("participants")
      .select("id,full_name,chest_number,category,created_at")
      .order("created_at", { ascending: false })
      .limit(5),

    getRegistrationSettings()
  ]);

  const responses = [
    teamsCount, participantsCount, competitionsCount,
    registrationsCount, approvedResultsCount, juniorCount,
    seniorCount, generalCount, activeCompetitionsCount
  ];

  responses.forEach((response) => {
    if (response.error) throw response.error;
  });

  if (trendRows.error) throw trendRows.error;
  if (competitionsRows.error) throw competitionsRows.error;
  if (recentParticipants.error) throw recentParticipants.error;

  const value = (response) => Number(response.count || 0);

  const metrics = [
    ["TOTAL PARTICIPANTS", value(participantsCount), "♙"],
    ["TOTAL REGISTRATIONS", value(registrationsCount), "▤"],
    ["TOTAL COMPETITIONS", value(competitionsCount), "🏆"],
    ["APPROVED RESULTS", value(approvedResultsCount), "✓"],
    ["REGISTERED TEAMS", value(teamsCount), "◉"]
  ];

  byId("qadamStats").innerHTML = metrics.map(([label, amount, icon]) => `
    <article class="qadam-kpi">
      <div class="qadam-kpi-top">
        <span class="qadam-kpi-label">${label}</span>
        <span class="qadam-kpi-icon">${icon}</span>
      </div>
      <h2>${amount.toLocaleString()}</h2>
    </article>
  `).join("");

  // Weekly participant registration chart
  const weeklyValues = Array.from({ length: 7 }, (_, index) => {
    const start = new Date(trendStart.getTime() + index * 7 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);

    const count = (trendRows.data || []).filter((row) => {
      const created = new Date(row.created_at).getTime();
      return Number.isFinite(created) &&
        created >= start.getTime() &&
        created < end.getTime();
    }).length;

    return { label: `W${index + 1}`, count };
  });

  const maxWeekly = Math.max(1, ...weeklyValues.map((item) => item.count));
  const chartW = 640;
  const chartH = 205;
  const left = 34;
  const right = 12;
  const top = 12;
  const bottom = 32;

  const plotW = chartW - left - right;
  const plotH = chartH - top - bottom;

  const points = weeklyValues.map((item, index) => {
    const x = left + (plotW * index / (weeklyValues.length - 1));
    const y = top + plotH - (item.count / maxWeekly) * plotH;
    return { x, y, ...item };
  });

  const pointString = points
    .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");

  const areaPath =
    `M ${points[0].x} ${top + plotH} L ` +
    `${points.map((point) => `${point.x} ${point.y}`).join(" L ")} ` +
    `L ${points[points.length - 1].x} ${top + plotH} Z`;

  const gridLines = [0, 1, 2, 3].map((step) => {
    const y = top + (plotH * step / 3);
    return `<line class="qadam-chart-grid" x1="${left}" y1="${y}" x2="${chartW - right}" y2="${y}" />`;
  }).join("");

  const labels = points.map((point) =>
    `<text x="${point.x}" y="${chartH - 8}" text-anchor="middle">${point.label}</text>`
  ).join("");

  const dots = points.map((point) =>
    `<circle class="qadam-chart-dot" cx="${point.x}" cy="${point.y}" r="4">
      <title>${point.label}: ${point.count} participants</title>
    </circle>`
  ).join("");

  byId("qadamTrendChart").innerHTML = `
    <svg class="qadam-chart-svg" viewBox="0 0 ${chartW} ${chartH}" role="img" aria-label="Weekly participant registration trend">
      <defs>
        <linearGradient id="qadamTrendFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color="#22d6ad" stop-opacity=".34"/>
          <stop offset="100%" stop-color="#22d6ad" stop-opacity=".01"/>
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#qadamTrendFill)"/>
      <polyline class="qadam-chart-line" points="${pointString}"/>
      ${dots}
      ${labels}
    </svg>
  `;

  // Category breakdown
  const categoryValues = [
    { label: "Junior", count: value(juniorCount), color: "#27d4aa" },
    { label: "Senior", count: value(seniorCount), color: "#2697df" },
    { label: "General", count: value(generalCount), color: "#e3bd69" }
  ];

  const categoryTotal = categoryValues.reduce(
    (sum, item) => sum + item.count, 0
  );

  let angle = 0;

  const gradientParts = categoryValues.map((item) => {
    const next = angle + (categoryTotal ? item.count / categoryTotal * 360 : 0);
    const part = `${item.color} ${angle.toFixed(1)}deg ${next.toFixed(1)}deg`;
    angle = next;
    return part;
  });

  const categoryGradient = categoryTotal
    ? `conic-gradient(${gradientParts.join(",")})`
    : "conic-gradient(#25413d 0deg 360deg)";

  byId("qadamCategoryChart").innerHTML = `
    <div class="qadam-donut" style="background:${categoryGradient}">
      <div class="qadam-donut-center">
        <strong>${categoryTotal.toLocaleString()}</strong>
        <span>Participants</span>
      </div>
    </div>

    <div class="qadam-legend">
      ${categoryValues.map((item) => `
        <div class="qadam-legend-row">
          <span class="qadam-legend-dot" style="background:${item.color}"></span>
          <span>${item.label}</span>
          <strong>${item.count.toLocaleString()}</strong>
        </div>
      `).join("")}
    </div>
  `;

  // Competitions by category
  const competitionValues = ["Junior", "Senior", "General"].map((label) => ({
    label,
    count: (competitionsRows.data || []).filter((item) => item.category === label).length
  }));

  const maxCompetitions = Math.max(
    1,
    ...competitionValues.map((item) => item.count)
  );

  byId("qadamCompetitionChart").innerHTML = competitionValues.map((item) => `
    <div class="qadam-bar-row">
      <span>${item.label}</span>
      <div class="qadam-bar-track">
        <div class="qadam-bar-fill" style="width:${(item.count / maxCompetitions * 100).toFixed(1)}%"></div>
      </div>
      <strong>${item.count}</strong>
    </div>
  `).join("");

  // Active and inactive competitions
  const activeCount = value(activeCompetitionsCount);
  const inactiveCount = Math.max(
    0,
    value(competitionsCount) - activeCount
  );

  byId("qadamCompetitionStatus").innerHTML = `
    <div class="qadam-status-row">
      <span>Active competitions</span>
      <strong>${activeCount}</strong>
    </div>

    <div class="qadam-bar-track">
      <div class="qadam-bar-fill"
        style="width:${value(competitionsCount) ? activeCount / value(competitionsCount) * 100 : 0}%">
      </div>
    </div>

    <div class="qadam-status-row">
      <span>Inactive competitions</span>
      <strong>${inactiveCount}</strong>
    </div>

    <div class="qadam-status-row">
      <span>Total competitions</span>
      <strong>${value(competitionsCount)}</strong>
    </div>
  `;

  // Recent participants
  const latest = recentParticipants.data || [];

  byId("qadamRecentActivity").innerHTML = latest.length
    ? latest.map((person) => `
        <div class="qadam-activity-item">
          <span class="qadam-activity-icon">＋</span>
          <div>
            <strong>${esc(person.full_name || "New participant")}</strong>
            <small>
              ${esc(person.category || "Category not set")} ·
              ${person.chest_number ? `Chest No. ${esc(person.chest_number)} · ` : ""}
              ${esc(formatDate(person.created_at))}
            </small>
          </div>
        </div>
      `).join("")
    : `<div class="qadam-empty">No participant registrations found yet.</div>`;

  // Registration status
  byId("qadamRegistrationStatus").innerHTML = `
    <div class="qadam-status-row">
      <span>Registration status</span>
      <strong class="${isRegistrationOpen(settings) ? "success-text" : "error-text"}">
        ${registrationStatusText(settings)}
      </strong>
    </div>

    <div class="qadam-status-row">
      <span>Registration deadline</span>
      <strong>
        ${settings?.registration_deadline ? esc(formatDate(settings.registration_deadline)) : "Not set"}
      </strong>
    </div>

    <div class="qadam-status-row">
      <span>Results approved</span>
      <strong>${value(approvedResultsCount).toLocaleString()}</strong>
    </div>
  `;

  byId("goSettings").onclick = () => activateView("settings");

  document.querySelectorAll("[data-qadam-view]").forEach((button) => {
    button.onclick = () => activateView(button.dataset.qadamView);
  });
}

function activateView(view) {
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });

  openView(view);
}

/* ------------------------- TEAMS ------------------------- */


/* ------------------------- TEAMS ------------------------- */

async function renderTeams() {
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Team Management", "Create, edit and manage participating teams")}
    ${moduleCard(`<form id="teamForm" class="management-form">${inputField("Team Name", "teamName", "text", "required placeholder=\"Enter team name\"")}<button class="primary-button" type="submit">ADD TEAM</button><p id="teamMessage" class="form-message"></p></form>`)}
    ${moduleCard(`<div class="section-heading"><h2>Registered Teams</h2><button id="exportTeams" class="secondary-button">EXPORT CSV</button></div><div id="teamList">Loading teams...</div>`)}`;
  byId("teamForm").addEventListener("submit", addTeam);
  byId("exportTeams").onclick = async () => downloadCSV("teams.csv", await loadTeams());
  await displayTeams();
}
async function addTeam(event) {
  event.preventDefault();
  const name = byId("teamName").value.trim();
  try {
    const { error } = await db.from("teams").insert({ name });
    if (error) throw error;
    setMessage(byId("teamMessage"), "Team added successfully.", true);
    byId("teamForm").reset();
    await displayTeams();
  } catch (error) { setMessage(byId("teamMessage"), error.message); }
}
async function displayTeams() {
  const list = byId("teamList");
  const teams = await loadTeams();
  if (!teams.length) return list.innerHTML = `<p class="muted">No teams added yet.</p>`;
  list.innerHTML = `<div class="data-grid">${teams.map((team) => `<article class="data-card"><h3>${esc(team.name)}</h3><small>Created ${formatDate(team.created_at)}</small><div class="button-row"><button data-team-edit="${team.id}" class="secondary-button">EDIT</button><button data-team-delete="${team.id}" class="danger-button">DELETE</button></div></article>`).join("")}</div>`;
  list.querySelectorAll("[data-team-edit]").forEach((button) => button.onclick = () => editTeam(button.dataset.teamEdit));
  list.querySelectorAll("[data-team-delete]").forEach((button) => button.onclick = () => deleteTeam(button.dataset.teamDelete));
}
async function editTeam(id) {
  const team = teamsCache.find((row) => row.id === id);
  const name = prompt("Updated team name:", team?.name || "");
  if (name === null) return;
  if (!name.trim()) return notify("Team name cannot be empty.", "warning");
  const { error } = await db.from("teams").update({ name: name.trim() }).eq("id", id);
  if (error) return notify(error.message, "error");
  notify("Team updated.", "success");
  displayTeams();
}
async function deleteTeam(id) {
  const { count, error: checkError } = await db.from("participants").select("id", { count: "exact", head: true }).eq("team_id", id);
  if (checkError) return notify(checkError.message, "error");
  if (count) return notify("This team has participants. Move or remove them before deleting the team.", "warning");
  if (!confirm("Permanently delete this team?")) return;
  const { error } = await db.from("teams").delete().eq("id", id);
  if (error) return notify(error.message, "error");
  notify("Team deleted.", "success");
  displayTeams();
}

/* ------------------------- TEAM LEADERS ------------------------- */

async function renderTeamLeaders() {
  const teams = await loadTeams();
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Team Leader Management", "Create portal accounts and assign a team")}
    ${moduleCard(`<form id="leaderForm" class="management-form">
      ${inputField("Team Leader Name", "leaderName", "text", "required")}
      ${inputField("Email Address", "leaderEmail", "email", "required")}
      ${inputField("Mobile Number", "leaderPhone", "tel", "placeholder=\"Optional contact number\"")}
      ${inputField("Temporary Password", "leaderPassword", "password", "required minlength=8")}
      ${selectField("Assign Team", "leaderTeam", `<option value=\"\">Select team</option>${teams.map(t => `<option value=\"${t.id}\">${esc(t.name)}</option>`).join("")}`)}
      <button type="submit" class="primary-button" id="createLeaderButton">CREATE TEAM LEADER</button><p id="leaderMessage" class="form-message"></p>
    </form>`)}
    ${moduleCard(`<h2>Existing Team Leaders</h2><div id="leaderList">Loading...</div>`)}`;
  byId("leaderForm").onsubmit = createTeamLeader;
  await displayTeamLeaders();
}
async function createTeamLeader(event) {
  event.preventDefault();
  const button = byId("createLeaderButton");
  buttonBusy(button, true, "CREATING...");
  try {
    await invokeFunction("create-team-leader", {
      full_name: byId("leaderName").value.trim(),
      email: byId("leaderEmail").value.trim().toLowerCase(),
      phone: byId("leaderPhone").value.trim(),
      password: byId("leaderPassword").value,
      team_id: byId("leaderTeam").value
    });
    setMessage(byId("leaderMessage"), "Team Leader account created.", true);
    byId("leaderForm").reset();
    await displayTeamLeaders();
  } catch (error) { setMessage(byId("leaderMessage"), error.message); }
  finally { buttonBusy(button, false); }
}
async function displayTeamLeaders() {
  const list = byId("leaderList");
  const { data, error } = await db.from("profiles").select("id,full_name,team_id,phone,created_at").eq("role", "team_leader").order("created_at", { ascending: false });
  if (error) throw error;
  const teams = await loadTeams();
  const names = Object.fromEntries(teams.map(t => [t.id, t.name]));
  if (!data?.length) return list.innerHTML = `<p class="muted">No team leaders created yet.</p>`;
  list.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Team</th><th>Phone</th><th>Created</th><th>Actions</th></tr></thead><tbody>${data.map(row => `<tr><td>${esc(row.full_name)}</td><td>${esc(names[row.team_id] || "No team")}</td><td>${esc(row.phone || "—")}</td><td>${formatDate(row.created_at)}</td><td><button class="secondary-button" data-leader-edit="${row.id}">EDIT</button> <button class="danger-button" data-leader-delete="${row.id}">DELETE</button></td></tr>`).join("")}</tbody></table></div>`;
  list.querySelectorAll("[data-leader-edit]").forEach(b => b.onclick = () => editTeamLeader(b.dataset.leaderEdit, data, teams));
  list.querySelectorAll("[data-leader-delete]").forEach(b => b.onclick = () => deleteTeamLeader(b.dataset.leaderDelete));
}
async function editTeamLeader(id, leaders, teams) {
  const row = leaders.find(x => x.id === id);
  if (!row) return;
  const full_name = prompt("Team Leader name:", row.full_name || ""); if (full_name === null) return;
  const email = prompt("Updated email address (required):"); if (email === null) return;
  const phone = prompt("Mobile number:", row.phone || ""); if (phone === null) return;
  const teamList = teams.map(t => `${t.id} — ${t.name}`).join("\n");
  const team_id = prompt(`Enter the team UUID from this list:\n${teamList}`, row.team_id || ""); if (team_id === null) return;
  try { await invokeFunction("manage-team-leader", { action: "update", user_id: id, full_name: full_name.trim(), email: email.trim().toLowerCase(), phone: phone.trim(), team_id: team_id.trim() }); notify("Team Leader updated.", "success"); await displayTeamLeaders(); }
  catch (error) { notify(error.message, "error"); }
}
async function deleteTeamLeader(id) {
  if (!confirm("Delete this Team Leader account? Existing participant data will be preserved.")) return;
  try { const result = await invokeFunction("manage-team-leader", { action: "delete", user_id: id }); notify(result.message || "Team Leader deleted.", "success"); await displayTeamLeaders(); }
  catch (error) { notify(error.message, "error"); }
}

/* ------------------------- COMPETITIONS ------------------------- */

async function renderCompetitions() {
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Competition Management", "Create and manage Junior, Senior and General events")}
    ${moduleCard(`<form id="competitionForm" class="management-form">
      ${inputField("Competition Name", "competitionName", "text", "required")}
      ${selectField("Category", "competitionCategory", `<option value=\"\">Select category</option><option>Junior</option><option>Senior</option><option>General</option>`)}
      ${selectField("Event Type", "competitionType", `<option value=\"\">Select event type</option><option value=\"stage\">Stage</option><option value=\"non_stage\">Non-stage</option>`)}
      ${inputField("Maximum Marks per Judge", "competitionMaxMarks", "number", "min=1 step=0.01 value=100 required")}
      <button type="submit" class="primary-button">ADD COMPETITION</button><p id="competitionMessage" class="form-message"></p>
    </form>`)}
    ${moduleCard(`<h2>Available Competitions</h2><div id="competitionList">Loading...</div>`)}`;
  byId("competitionForm").onsubmit = addCompetition;
  await displayCompetitions();
}
async function addCompetition(event) {
  event.preventDefault();
  const item = { name: byId("competitionName").value.trim(), category: byId("competitionCategory").value, event_type: byId("competitionType").value, max_marks: Number(byId("competitionMaxMarks").value), is_active: true };
  try {
    const { error } = await db.from("competitions").insert(item);
    if (error) throw error;
    setMessage(byId("competitionMessage"), "Competition added successfully.", true);
    byId("competitionForm").reset(); byId("competitionMaxMarks").value = 100;
    await displayCompetitions();
  } catch (error) { setMessage(byId("competitionMessage"), error.message); }
}
async function displayCompetitions() {
  const list = byId("competitionList");
  const rows = await loadCompetitions();
  if (!rows.length) return list.innerHTML = `<p class="muted">No competitions found.</p>`;
  list.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Category</th><th>Type</th><th>Max marks</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.category)}</td><td>${esc(r.event_type)}</td><td>${esc(r.max_marks)}</td><td>${r.is_active ? "Active" : "Inactive"}</td><td><button class="secondary-button" data-comp-edit="${r.id}">EDIT</button> <button class="danger-button" data-comp-delete="${r.id}">DELETE</button></td></tr>`).join("")}</tbody></table></div>`;
  list.querySelectorAll("[data-comp-edit]").forEach(b => b.onclick = () => editCompetition(b.dataset.compEdit));
  list.querySelectorAll("[data-comp-delete]").forEach(b => b.onclick = () => deleteCompetition(b.dataset.compDelete));
}
async function editCompetition(id) {
  const row = competitionsCache.find(x => x.id === id); if (!row) return;
  const name = prompt("Competition name:", row.name); if (name === null) return;
  const category = prompt("Category: Junior, Senior or General", row.category); if (category === null) return;
  const event_type = prompt("Event type: stage or non_stage", row.event_type); if (event_type === null) return;
  const max_marks = Number(prompt("Maximum marks per judge:", row.max_marks));
  if (!name.trim() || !["Junior", "Senior", "General"].includes(category) || !["stage", "non_stage"].includes(event_type) || !Number.isFinite(max_marks) || max_marks <= 0) return notify("Invalid competition details.", "warning");
  const { error } = await db.from("competitions").update({ name: name.trim(), category, event_type, max_marks }).eq("id", id);
  if (error) return notify(error.message, "error");
  notify("Competition updated.", "success"); await displayCompetitions();
}
async function deleteCompetition(id) {
  if (!confirm("Delete this competition and its linked registrations, marks and results? This cannot be undone.")) return;
  const { error } = await db.rpc("delete_competition_cascade", { p_competition_id: id });
  if (error) return notify(error.message, "error");
  notify("Competition and linked records deleted.", "success"); await displayCompetitions();
}

/* ------------------------- PARTICIPANTS ------------------------- */

async function renderParticipants() {
  const teams = await loadTeams();
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Participant Management", "Register participants and select category-matched competitions")}
    ${moduleCard(`<form id="participantForm" class="management-form">
      ${inputField("Participant Name", "participantName", "text", "required")}
      ${selectField("Team", "participantTeam", `<option value=\"\">Select team</option>${teams.map(t => `<option value=\"${t.id}\">${esc(t.name)}</option>`).join("")}`)}
      ${selectField("Category", "participantCategory", `<option value=\"\">Select category</option><option>Junior</option><option>Senior</option><option>General</option>`)}
      ${inputField("Age", "participantAge", "number", "min=3 max=100 required")}
      ${inputField("Class / Group", "participantClass", "text", "")}
      ${inputField("Parent WhatsApp Number", "participantPhone", "tel", "")}
      ${inputField("Participant Photo", "participantPhoto", "file", "accept=\"image/*\"")}
      <label>Choose Competitions</label><div id="participantCompetitionChoices" class="choice-list">Select a category first.</div>
      <button type="submit" class="primary-button" id="saveParticipantButton">REGISTER PARTICIPANT</button><p id="participantMessage" class="form-message"></p>
    </form>`)}
    ${moduleCard(`<div class="section-heading"><h2>Registered Participants</h2><button id="exportParticipants" class="secondary-button">EXPORT CSV</button></div><div id="participantList">Loading...</div>`)}`;
  byId("participantCategory").onchange = () => loadParticipantCompetitionOptions("participantCategory", "participantCompetitionChoices", true);
  byId("participantForm").onsubmit = addAdminParticipant;
  byId("exportParticipants").onclick = exportParticipants;
  await displayParticipants();
}
async function loadParticipantCompetitionOptions(categoryElementId, targetId, activeOnly = true) {
  const category = byId(categoryElementId).value;
  const target = byId(targetId);
  if (!category) return target.textContent = "Select a category first.";
  target.textContent = "Loading competitions...";
  try {
    let query = db.from("competitions").select("id,name,event_type,max_marks").eq("category", category).order("name");
    if (activeOnly) query = query.eq("is_active", true);
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) return target.innerHTML = `<p class="muted">No active competitions in this category.</p>`;
    target.innerHTML = data.map(c => `<label class="choice-item"><input type="checkbox" name="chosenCompetitions" value="${c.id}"><span>${esc(c.name)} <small>${esc(c.event_type)} · max ${esc(c.max_marks)}</small></span></label>`).join("");
  } catch (error) { target.textContent = error.message; }
}
function participantPhotoPath(photo, teamId, participantId) {
  if (!photo) return null;
  if (!photo.type.startsWith("image/")) throw new Error("Select a valid image file.");
  if (photo.size > 5 * 1024 * 1024) throw new Error("Photo must be 5 MB or smaller.");
  const ext = (photo.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  return `${teamId}/${participantId}/photo.${ext}`;
}
async function uploadParticipantPhoto(photo, path) {
  if (!photo || !path) return;
  const { error } = await db.storage.from(PHOTO_BUCKET).upload(path, photo, { upsert: true, contentType: photo.type });
  if (error) throw error;
}
async function addAdminParticipant(event) {
  event.preventDefault();
  const button = byId("saveParticipantButton"); buttonBusy(button, true, "REGISTERING...");
  try {
    const full_name = byId("participantName").value.trim();
    const team_id = byId("participantTeam").value;
    const category = byId("participantCategory").value;
    const age = Number(byId("participantAge").value);
    const class_group = byId("participantClass").value.trim() || null;
    const parent_phone = byId("participantPhone").value.trim() || null;
    const photo = byId("participantPhoto").files[0];
    const selected = [...document.querySelectorAll('[name="chosenCompetitions"]:checked')].map(x => x.value);
    if (!full_name || !team_id || !category || !Number.isInteger(age) || age < 3 || age > 100) throw new Error("Complete all required fields with a valid age.");
    if (!selected.length) throw new Error("Select at least one competition.");
    const id = crypto.randomUUID();
    const photo_path = participantPhotoPath(photo, team_id, id);
    const { error: participantError } = await db.from("participants").insert({ id, full_name, team_id, category, age, class_group, parent_phone, photo_path, approval_status: "approved", created_by: currentUser.id });
    if (participantError) throw participantError;
    if (photo && photo_path) await uploadParticipantPhoto(photo, photo_path);
    const registrations = selected.map(competition_id => ({ participant_id: id, competition_id, status: "approved" }));
    const { error: registrationsError } = await db.from("registrations").insert(registrations);
    if (registrationsError) throw registrationsError;
    setMessage(byId("participantMessage"), "Participant registered. Chest number is generated automatically.", true);
    byId("participantForm").reset(); byId("participantCompetitionChoices").textContent = "Select a category first.";
    await displayParticipants();
  } catch (error) { setMessage(byId("participantMessage"), error.message); }
  finally { buttonBusy(button, false); }
}
async function fetchParticipantsAdmin() {
  const { data, error } = await db.from("participants").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  const teams = await loadTeams();
  const teamNames = Object.fromEntries(teams.map(t => [t.id, t.name]));
  return (data || []).map(p => ({ ...p, team_name: teamNames[p.team_id] || "Unknown team" }));
}
async function displayParticipants() {
  const list = byId("participantList");
  const rows = await fetchParticipantsAdmin();
  if (!rows.length) return list.innerHTML = `<p class="muted">No participants registered.</p>`;
  list.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Chest No.</th><th>Name</th><th>Team</th><th>Category</th><th>Age</th><th>Approval</th><th>Actions</th></tr></thead><tbody>${rows.map(p => `<tr><td>${esc(p.chest_number || "—")}</td><td>${esc(p.full_name)}</td><td>${esc(p.team_name)}</td><td>${esc(p.category)}</td><td>${esc(p.age ?? "—")}</td><td><select data-approval="${p.id}" class="small-select"><option value="pending" ${p.approval_status === "pending" ? "selected" : ""}>Pending</option><option value="approved" ${p.approval_status === "approved" ? "selected" : ""}>Approved</option><option value="rejected" ${p.approval_status === "rejected" ? "selected" : ""}>Rejected</option></select></td><td><button class="secondary-button" data-participant-edit="${p.id}">EDIT</button> <button class="secondary-button" data-participant-qr="${p.id}">QR</button> <button class="danger-button" data-participant-delete="${p.id}">DELETE</button></td></tr>`).join("")}</tbody></table></div>`;
  list.querySelectorAll("[data-approval]").forEach(s => s.onchange = () => updateParticipantApproval(s.dataset.approval, s.value));
  list.querySelectorAll("[data-participant-edit]").forEach(b => b.onclick = () => editParticipant(b.dataset.participantEdit, rows));
  list.querySelectorAll("[data-participant-delete]").forEach(b => b.onclick = () => deleteParticipant(b.dataset.participantDelete));
  list.querySelectorAll("[data-participant-qr]").forEach(b => b.onclick = () => showParticipantQR(b.dataset.participantQr, rows));
}
async function updateParticipantApproval(id, status) {
  const { error } = await db.from("participants").update({ approval_status: status }).eq("id", id);
  if (error) { notify(error.message, "error"); return; }
  const { error: registrationError } = await db.from("registrations")
    .update({ status })
    .eq("participant_id", id);
  if (registrationError) { notify(`Participant updated, but registration status failed: ${registrationError.message}`, "error"); return; }
  notify("Participant and registration status updated.", "success");
}
async function editParticipant(id, rows) {
  const p = rows.find(x => x.id === id); if (!p) return;
  const full_name = prompt("Participant name:", p.full_name); if (full_name === null) return;
  const age = Number(prompt("Age:", p.age ?? ""));
  const class_group = prompt("Class / Group:", p.class_group || ""); if (class_group === null) return;
  const parent_phone = prompt("Parent WhatsApp number:", p.parent_phone || ""); if (parent_phone === null) return;
  if (!full_name.trim() || !Number.isInteger(age) || age < 3 || age > 100) return notify("Invalid name or age.", "warning");
  const { error } = await db.from("participants").update({ full_name: full_name.trim(), age, class_group: class_group.trim() || null, parent_phone: parent_phone.trim() || null }).eq("id", id);
  if (error) return notify(error.message, "error");
  notify("Participant updated.", "success"); await displayParticipants();
}
async function deleteParticipant(id) {
  const { data: registrations, error: registrationError } = await db.from("registrations").select("id").eq("participant_id", id);
  if (registrationError) return notify(registrationError.message, "error");
  const registrationIds = (registrations || []).map(r => r.id);
  if (registrationIds.length) {
    const [{ count: markCount, error: markError }, { count: resultCount, error: resultError }] = await Promise.all([
      db.from("marks").select("id", { count: "exact", head: true }).in("registration_id", registrationIds),
      db.from("results").select("id", { count: "exact", head: true }).in("registration_id", registrationIds)
    ]);
    if (markError) return notify(markError.message, "error");
    if (resultError) return notify(resultError.message, "error");
    if ((markCount || 0) + (resultCount || 0) > 0) return notify("This participant has marks or results. Preserve the record; deletion is blocked.", "warning");
  }
  if (!confirm("Delete participant and linked registrations? This cannot be undone.")) return;
  const { data: p } = await db.from("participants").select("photo_path").eq("id", id).maybeSingle();
  const { error } = await db.from("participants").delete().eq("id", id);
  if (error) return notify(error.message, "error");
  if (p?.photo_path) await db.storage.from(PHOTO_BUCKET).remove([p.photo_path]);
  notify("Participant deleted.", "success"); await displayParticipants();
}
async function showParticipantQR(id, rows) {
  const p = rows.find(x => x.id === id); if (!p) return;
  const token = p.public_qr_token;
  if (!token) return notify("QR token is not available. Run the supplied database migration first.", "warning");
  const url = `${location.origin}${location.pathname}?qr=${encodeURIComponent(token)}`;
  const modal = document.createElement("div"); modal.className = "mm-modal";
  modal.innerHTML = `<div class="mm-modal-card"><button class="modal-close" aria-label="Close">×</button><h2>${esc(p.full_name)}</h2><p>Chest Number: ${esc(p.chest_number)}</p><div id="participantQrCanvas" class="qr-box"></div><p class="muted">Scan to view approved results only.</p><button id="copyQrLink" class="secondary-button">COPY RESULT LINK</button><button id="printQr" class="primary-button">PRINT QR</button></div>`;
  document.body.appendChild(modal);
  modal.querySelector(".modal-close").onclick = () => modal.remove();
  if (window.QRCode) new QRCode(modal.querySelector("#participantQrCanvas"), { text: url, width: 190, height: 190 });
  else modal.querySelector("#participantQrCanvas").textContent = url;
  modal.querySelector("#copyQrLink").onclick = async () => { await navigator.clipboard.writeText(url); notify("Result link copied.", "success"); };
  modal.querySelector("#printQr").onclick = () => window.print();
}
async function exportParticipants() {
  const rows = await fetchParticipantsAdmin();
  downloadCSV("participants.csv", rows.map(({ id, full_name, chest_number, team_name, category, age, class_group, parent_phone, approval_status, created_at }) => ({ id, full_name, chest_number, team_name, category, age, class_group, parent_phone, approval_status, created_at })));
}

/* ------------------------- JUDGES & ASSIGNMENTS ------------------------- */

async function renderJudges() {
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Judge Management", "Create judge accounts and assign one or more competitions")}
    ${moduleCard(`<form id="judgeForm" class="management-form">
      ${inputField("Judge Name", "judgeName", "text", "required")}
      ${inputField("Email Address", "judgeEmail", "email", "required")}
      ${inputField("Mobile Number", "judgePhone", "tel", "placeholder=\"Optional contact number\"")}
      ${inputField("Temporary Password", "judgePassword", "password", "required minlength=8")}
      <button type="submit" id="createJudgeButton" class="primary-button">CREATE JUDGE ACCOUNT</button><p id="judgeMessage" class="form-message"></p>
    </form>`)}
    ${moduleCard(`<h2>Judges and Competition Assignments</h2><div id="judgeList">Loading judges...</div>`)}`;
  byId("judgeForm").onsubmit = createJudge;
  await displayJudges();
}
async function createJudge(event) {
  event.preventDefault(); const button = byId("createJudgeButton"); buttonBusy(button, true, "CREATING...");
  try {
    await invokeFunction("create-judge", { full_name: byId("judgeName").value.trim(), email: byId("judgeEmail").value.trim().toLowerCase(), phone: byId("judgePhone").value.trim(), password: byId("judgePassword").value });
    setMessage(byId("judgeMessage"), "Judge account created successfully.", true); byId("judgeForm").reset(); await displayJudges();
  } catch (error) { setMessage(byId("judgeMessage"), error.message); }
  finally { buttonBusy(button, false); }
}
async function displayJudges() {
  const list = byId("judgeList");
  const [{ data: judges, error }, competitions] = await Promise.all([
    db.from("profiles").select("id,full_name,phone,created_at").eq("role", "judge").order("created_at", { ascending: false }),
    loadCompetitions()
  ]);
  if (error) throw error;
  if (!judges?.length) return list.innerHTML = `<p class="muted">No judges created yet.</p>`;
  const { data: assignments, error: assignmentError } = await db.from("judge_assignments").select("id,judge_id,competition_id");
  if (assignmentError) throw assignmentError;
  const byJudge = new Map();
  (assignments || []).forEach(a => { if (!byJudge.has(a.judge_id)) byJudge.set(a.judge_id, new Set()); byJudge.get(a.judge_id).add(a.competition_id); });
  list.innerHTML = `<div class="judge-cards">${judges.map(j => {
    const chosen = byJudge.get(j.id) || new Set();
    return `<article class="data-card judge-assignment-card" data-judge-card="${j.id}"><div class="section-heading"><div><h3>${esc(j.full_name || "Unnamed Judge")}</h3><small>${esc(j.phone || "No phone saved")}</small></div><div class="button-row"><button class="secondary-button" data-judge-edit="${j.id}">EDIT</button><button class="danger-button" data-judge-delete="${j.id}">DELETE</button></div></div><p class="muted">Assigned competitions</p><div class="choice-list">${competitions.filter(c => c.is_active).map(c => `<label class="choice-item"><input type="checkbox" class="judgeCompetitionChoice" value="${c.id}" ${chosen.has(c.id) ? "checked" : ""}><span>${esc(c.name)} <small>${esc(c.category)} · ${esc(c.event_type)}</small></span></label>`).join("")}</div><button class="primary-button" data-judge-assign="${j.id}">SAVE ASSIGNMENTS</button><p class="form-message judgeAssignmentMessage"></p></article>`;
  }).join("")}</div>`;
  list.querySelectorAll("[data-judge-assign]").forEach(b => b.onclick = () => saveJudgeAssignments(b));
  list.querySelectorAll("[data-judge-edit]").forEach(b => b.onclick = () => editJudge(b.dataset.judgeEdit, judges));
  list.querySelectorAll("[data-judge-delete]").forEach(b => b.onclick = () => deleteJudge(b.dataset.judgeDelete));
}
async function saveJudgeAssignments(button) {
  const judgeId = button.dataset.judgeAssign;
  const card = button.closest("[data-judge-card]");
  const message = card.querySelector(".judgeAssignmentMessage");
  const ids = [...card.querySelectorAll(".judgeCompetitionChoice:checked")].map(x => x.value);
  buttonBusy(button, true, "SAVING...");
  try {
    // Replace the selected judge's assignment set atomically through sequential requests.
    const { error: deleteError } = await db.from("judge_assignments").delete().eq("judge_id", judgeId);
    if (deleteError) throw deleteError;
    if (ids.length) {
      const { error } = await db.from("judge_assignments").insert(ids.map(competition_id => ({ judge_id: judgeId, competition_id })));
      if (error) throw error;
    }
    setMessage(message, "Assignments saved successfully.", true);
  } catch (error) { setMessage(message, error.message); }
  finally { buttonBusy(button, false); }
}
async function editJudge(id, judges) {
  const j = judges.find(x => x.id === id); if (!j) return;
  const full_name = prompt("Judge name:", j.full_name || ""); if (full_name === null) return;
  const phone = prompt("Mobile number:", j.phone || ""); if (phone === null) return;
  try { await invokeFunction("manage-judge", { action: "update", judge_id: id, full_name: full_name.trim(), phone: phone.trim() }); notify("Judge updated.", "success"); await displayJudges(); }
  catch (error) { notify(error.message, "error"); }
}
async function deleteJudge(id) {
  if (!confirm("Delete/deactivate this judge account? Existing submitted marks will be preserved.")) return;
  try { const result = await invokeFunction("manage-judge", { action: "delete", judge_id: id }); notify(result.message || "Judge processed.", "success"); await displayJudges(); }
  catch (error) { notify(error.message, "error"); }
}

/* ------------------------- JUDGE PORTAL & MARKS ENTRY ------------------------- */

async function showJudgePortal() {
  document.body.innerHTML = `<main class="portal-shell"><header class="portal-header"><div><h1>MISKE MADEENA 2026</h1><p>KHADAM · JUDGE PORTAL</p></div><div><strong>${esc(currentProfile.full_name || "Judge")}</strong><button id="judgeLogout" class="secondary-button">LOG OUT</button></div></header><section class="portal-content"><div class="page-heading"><div><h2>My Assigned Competitions</h2><p>Only competitions assigned to your judge account are shown.</p></div></div><div id="judgeCompetitionCards">Loading assigned competitions...</div><div id="judgeWorkArea"></div></section></main>`;
  byId("judgeLogout").onclick = logout;
  await loadJudgeCompetitionCards();
}
async function loadJudgeCompetitionCards() {
  const list = byId("judgeCompetitionCards");
  const { data: assignments, error } = await db.from("judge_assignments").select("competition_id").eq("judge_id", currentUser.id);
  if (error) throw error;
  const ids = [...new Set((assignments || []).map(a => a.competition_id))];
  if (!ids.length) return list.innerHTML = `<div class="module-panel"><h3>No competitions assigned to you yet.</h3><p>Contact the administrator to receive an assignment.</p></div>`;
  const { data: competitions, error: compError } = await db.from("competitions").select("id,name,category,event_type,max_marks").in("id", ids).eq("is_active", true).order("name");
  if (compError) throw compError;
  list.innerHTML = `<div class="data-grid">${(competitions || []).map(c => `<article class="data-card"><h3>${esc(c.name)}</h3><p>${esc(c.category)} · ${esc(c.event_type)}</p><p>Maximum marks per judge: ${esc(c.max_marks)}</p><button class="primary-button" data-open-judge-competition="${c.id}">OPEN MARKS ENTRY</button></article>`).join("")}</div>`;
  list.querySelectorAll("[data-open-judge-competition]").forEach(b => b.onclick = () => openJudgeCompetition(b.dataset.openJudgeCompetition, competitions.find(c => c.id === b.dataset.openJudgeCompetition)));
}
async function openJudgeCompetition(competitionId, competition) {
  const area = byId("judgeWorkArea");
  area.innerHTML = `<section class="module-panel module-card"><h2>${esc(competition?.name || "Competition")}</h2><p>Loading participants...</p></section>`;
  try {
    const { data: registrations, error } = await db.from("registrations").select("id,participant_id,status").eq("competition_id", competitionId).eq("status", "approved");
    if (error) throw error;
    if (!registrations?.length) return area.innerHTML = `<section class="module-panel module-card"><h2>${esc(competition.name)}</h2><p>No registered participants found.</p></section>`;
    const participantIds = registrations.map(r => r.participant_id);
    const [{ data: participants, error: pError }, { data: existingMarks, error: mError }] = await Promise.all([
      db.from("participants").select("id,full_name,chest_number,category,team_id").in("id", participantIds),
      db.from("marks").select("id,registration_id,marks,status,submitted_at").eq("judge_id", currentUser.id).in("registration_id", registrations.map(r => r.id))
    ]);
    if (pError) throw pError;
    if (mError) throw mError;
    const pMap = Object.fromEntries((participants || []).map(p => [p.id, p]));
    const mMap = Object.fromEntries((existingMarks || []).map(m => [m.registration_id, m]));
    area.innerHTML = `<section class="module-panel module-card"><div class="section-heading"><div><h2>${esc(competition.name)}</h2><p>Maximum marks per participant: ${esc(competition.max_marks)}</p></div><button id="backToJudgeCompetitions" class="secondary-button">BACK</button></div><div class="table-wrap"><table><thead><tr><th>Chest No.</th><th>Participant</th><th>Marks / ${esc(competition.max_marks)}</th><th>Status</th><th>Action</th></tr></thead><tbody>${registrations.map(r => {
      const p = pMap[r.participant_id]; const m = mMap[r.id];
      return `<tr><td>${esc(p?.chest_number || "—")}</td><td>${esc(p?.full_name || "Participant")}</td><td><input class="marks-input" type="number" min="0" max="${Number(competition.max_marks)}" step="0.01" value="${m ? esc(m.marks) : ""}" data-mark-input="${r.id}" ${m?.status === "submitted" ? "disabled" : ""}></td><td><span class="status-pill ${m?.status === "submitted" ? "approved" : "pending"}">${m?.status ? esc(m.status) : "not entered"}</span></td><td>${m?.status === "submitted" ? "SUBMITTED" : `<button class="secondary-button" data-save-draft="${r.id}">SAVE DRAFT</button> <button class="primary-button" data-submit-mark="${r.id}">SUBMIT</button>`}</td></tr>`;
    }).join("")}</tbody></table></div><p class="muted">Submitted marks are locked for judges. Ask the administrator for corrections.</p></section>`;
    byId("backToJudgeCompetitions").onclick = () => { area.innerHTML = ""; };
    area.querySelectorAll("[data-save-draft]").forEach(b => b.onclick = () => saveJudgeMark(b.dataset.saveDraft, competition, "draft"));
    area.querySelectorAll("[data-submit-mark]").forEach(b => b.onclick = () => saveJudgeMark(b.dataset.submitMark, competition, "submitted"));
  } catch (error) {
    console.error("Judge participant loading error:", error);
    area.innerHTML = `<section class="module-panel module-card"><h2>Unable to load participants</h2><p class="error-text">${esc(error.message)}</p></section>`;
  }
}
async function saveJudgeMark(registrationId, competition, status) {
  const input = document.querySelector(`[data-mark-input="${CSS.escape(registrationId)}"]`);
  const marks = Number(input?.value);
  if (!input || input.value.trim() === "" || !Number.isFinite(marks) || marks < 0 || marks > Number(competition.max_marks)) return notify(`Enter marks from 0 to ${competition.max_marks}.`, "warning");
  try {
    const { data: existing, error: lookupError } = await db.from("marks").select("id,status").eq("registration_id", registrationId).eq("judge_id", currentUser.id).maybeSingle();
    if (lookupError) throw lookupError;
    if (existing?.status === "submitted") return notify("Submitted marks are locked.", "warning");
    const payload = { registration_id: registrationId, judge_id: currentUser.id, marks, status, submitted_at: status === "submitted" ? new Date().toISOString() : null };
    const result = existing
      ? await db.from("marks").update(payload).eq("id", existing.id)
      : await db.from("marks").insert(payload);
    if (result.error) throw result.error;
    notify(status === "submitted" ? "Marks submitted successfully." : "Draft saved.", "success");
    const card = document.querySelector("[data-open-judge-competition]");
    await openJudgeCompetition(competition.id, competition);
  } catch (error) { notify(error.message, "error"); }
}

/* ------------------------- MARKS ADMIN ------------------------- */

async function renderMarks() {
  const competitions = await loadCompetitions();
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Marks Management", "Review marks entered by assigned judges")}
    ${moduleCard(`<div class="filter-row">${selectField("Competition", "marksCompetitionFilter", `<option value="">All competitions</option>${competitions.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}`)}<button id="loadMarksButton" class="primary-button">LOAD MARKS</button><button id="exportMarksButton" class="secondary-button">EXPORT CSV</button></div><div id="marksList">Choose a competition or load all marks.</div>`)}`;
  byId("loadMarksButton").onclick = displayMarks;
  byId("exportMarksButton").onclick = exportMarks;
  await displayMarks();
}
async function fetchMarksAdmin() {
  let query = db.from("marks").select("id,registration_id,judge_id,marks,status,submitted_at,created_at").order("created_at", { ascending: false });
  const filter = byId("marksCompetitionFilter")?.value;
  if (filter) {
    const { data: regs, error } = await db.from("registrations").select("id").eq("competition_id", filter);
    if (error) throw error;
    const ids = (regs || []).map(r => r.id);
    if (!ids.length) return [];
    query = query.in("registration_id", ids);
  }
  const { data, error } = await query;
  if (error) throw error;
  const regIds = [...new Set((data || []).map(m => m.registration_id))];
  const judgeIds = [...new Set((data || []).map(m => m.judge_id))];
  const [{ data: regs, error: regError }, { data: judges, error: judgeError }] = await Promise.all([
    regIds.length ? db.from("registrations").select("id,participant_id,competition_id").in("id", regIds) : Promise.resolve({ data: [], error: null }),
    judgeIds.length ? db.from("profiles").select("id,full_name").in("id", judgeIds) : Promise.resolve({ data: [], error: null })
  ]);
  if (regError) throw regError; if (judgeError) throw judgeError;
  const pIds = [...new Set((regs || []).map(r => r.participant_id))];
  const cIds = [...new Set((regs || []).map(r => r.competition_id))];
  const [{ data: people, error: pError }, { data: comps, error: cError }] = await Promise.all([
    pIds.length ? db.from("participants").select("id,full_name,chest_number").in("id", pIds) : Promise.resolve({ data: [], error: null }),
    cIds.length ? db.from("competitions").select("id,name,max_marks").in("id", cIds) : Promise.resolve({ data: [], error: null })
  ]);
  if (pError) throw pError; if (cError) throw cError;
  const rm = Object.fromEntries((regs || []).map(r => [r.id, r]));
  const pm = Object.fromEntries((people || []).map(p => [p.id, p]));
  const cm = Object.fromEntries((comps || []).map(c => [c.id, c]));
  const jm = Object.fromEntries((judges || []).map(j => [j.id, j.full_name]));
  return (data || []).map(m => ({ ...m, participant: pm[rm[m.registration_id]?.participant_id], competition: cm[rm[m.registration_id]?.competition_id], judge_name: jm[m.judge_id] || "Judge" }));
}

/* DISPLAY MARKS - ADMIN */

async function displayMarks() {
    const list = byId("marksList");

    if (!list) return;

    list.textContent = "Loading marks...";

    try {
        const rows = await fetchMarksAdmin();

        if (!rows.length) {
            list.innerHTML = `<p class="muted">No marks found.</p>`;
            return;
        }

        const judges = [
            ...new Map(
                rows.map(m => [m.judge_id, m.judge_name])
            ).entries()
        ].map(([id, name]) => ({ id, name }));

        const grouped = new Map();

        rows.forEach(m => {
            if (!grouped.has(m.registration_id)) {
                grouped.set(m.registration_id, {
                    ...m,
                    marksByJudge: new Map()
                });
            }

            grouped.get(m.registration_id)
                .marksByJudge.set(m.judge_id, m);
        });

        list.innerHTML = `
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Chest No.</th>
                            <th>Participant</th>
                            <th>Competition</th>
                            ${judges.map(j => `<th>${esc(j.name)}</th>`).join("")}
                            <th>Total Submitted</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${[...grouped.values()].map(group => {
                            let total = 0;

                            const cells = judges.map(j => {
                                const mark = group.marksByJudge.get(j.id);

                                if (!mark) return `<td>—</td>`;

                                if (mark.status === "submitted") {
                                    total += Number(mark.marks);
                                }

                                return `
                                    <td>
                                        <strong>${esc(mark.marks)}</strong>
                                        <small>${esc(mark.status)}</small>

                                        <div style="display:flex;gap:5px;margin-top:8px;flex-wrap:wrap;">
                                            <button
                                                class="secondary-button"
                                                data-admin-mark-edit="${esc(mark.id)}"
                                                data-current="${esc(mark.marks)}"
                                                data-max="${esc(group.competition?.max_marks ?? 100)}">
                                                EDIT
                                            </button>

                                            <button
                                                class="danger-button"
                                                data-admin-mark-delete="${esc(mark.id)}">
                                                DELETE
                                            </button>
                                        </div>
                                    </td>
                                `;
                            }).join("");

                            return `
                                <tr>
                                    <td>${esc(group.participant?.chest_number || "—")}</td>
                                    <td>${esc(group.participant?.full_name || "—")}</td>
                                    <td>${esc(group.competition?.name || "—")}</td>
                                    ${cells}
                                    <td><strong>${total}</strong></td>
                                </tr>
                            `;
                        }).join("")}
                    </tbody>
                </table>
            </div>
        `;

        // EDIT MARKS
        list.querySelectorAll("[data-admin-mark-edit]")
            .forEach(button => {
                button.onclick = async () => {
                    const entered = prompt(
                        `Enter marks (0 to ${button.dataset.max}):`,
                        button.dataset.current
                    );

                    if (entered === null) return;

                    const value = Number(entered);
                    const max = Number(button.dataset.max);

                    if (!Number.isFinite(value) || value < 0 || value > max) {
                        notify("Invalid marks.", "warning");
                        return;
                    }

                    const { error } = await db
                        .from("marks")
                        .update({
                            marks: value,
                            status: "submitted",
                            submitted_at: new Date().toISOString()
                        })
                        .eq("id", button.dataset.adminMarkEdit);

                    if (error) {
                        notify(error.message, "error");
                        return;
                    }

                    notify("Marks updated successfully.", "success");
                    await displayMarks();
                };
            });

        // DELETE MARKS
        list.querySelectorAll("[data-admin-mark-delete]")
            .forEach(button => {
                button.onclick = async () => {
                    const markId = button.dataset.adminMarkDelete;
                    const mark = rows.find(m => m.id === markId);

                    if (!mark) return;

                    const confirmed = confirm(
                        `Delete ${mark.judge_name}'s marks for ${mark.participant?.full_name}?\n\nThis cannot be undone.`
                    );

                    if (!confirmed) return;

                    button.disabled = true;

                    try {
                        const { error } = await db
                            .from("marks")
                            .delete()
                            .eq("id", markId);

                        if (error) throw error;

                        notify(
                            "Marks deleted. Recalculate results if already generated.",
                            "success"
                        );

                        await displayMarks();

                    } catch (error) {
                        button.disabled = false;
                        notify(error.message, "error");
                    }
                };
            });

    } catch (error) {
        console.error("Display Marks Error:", error);
        list.textContent = "Unable to display marks: " + error.message;
    }
}
 
async function exportMarks() {
  const rows = await fetchMarksAdmin();
  downloadCSV("marks.csv", rows.map(m => ({ chest_number: m.participant?.chest_number, participant: m.participant?.full_name, competition: m.competition?.name, judge: m.judge_name, marks: m.marks, max_marks: m.competition?.max_marks, status: m.status, submitted_at: m.submitted_at })));
}



/* ------------------------- RESULTS ------------------------- */

async function renderResults() {
    const competitions = await loadCompetitions();
    const content = byId("dashboardContent");

    content.innerHTML = `
        ${panel(
            "Results & Rankings",
            "Average marks, individual points and approved results"
        )}

        ${moduleCard(`
            <div class="filter-row">
                ${selectField(
                    "Competition",
                    "resultCompetition",
                    `<option value="">Select competition</option>
                    ${competitions.map(c => `
                        <option value="${esc(c.id)}">
                            ${esc(c.name)} — ${esc(c.category)}
                        </option>
                    `).join("")}`
                )}

                <button id="calculateResults" class="primary-button">
                    CALCULATE / RE-CALCULATE
                </button>

                <button id="loadResults" class="secondary-button">
                    LOAD RESULTS
                </button>

                <button id="clearAllRankings"
                    class="secondary-button"
                    style="background:#a83245;color:white;">
                    CLEAR ALL INDIVIDUAL RANKING & TEAM LEADERBOARD
                </button>
            </div>

            <div id="resultsList">
                Select a competition.
            </div>
        `)}

        ${moduleCard(`
            <h2>INDIVIDUAL CHAMPIONS</h2>
            <p class="muted">
                Total approved individual points across all competitions.
            </p>

            <div id="individualChampionsList">
                Loading individual champions...
            </div>

            <button id="refreshIndividualChampions"
                class="secondary-button">
                REFRESH INDIVIDUAL CHAMPIONS
            </button>
        `)}
    `;

    byId("calculateResults").onclick = calculateResults;
    byId("loadResults").onclick = displayResults;
    byId("clearAllRankings").onclick = clearAllRankingsAndLeaderboard;

    byId("resultCompetition").onchange = displayResults;

    byId("refreshIndividualChampions").onclick =
        displayIndividualChampions;

    await displayIndividualChampions();
}


async function calculateResults() {
    const competitionId = byId("resultCompetition").value;

    if (!competitionId) {
        return notify("Select a competition first.", "warning");
    }

    const confirmed = confirm(
        "Calculate results using the average of all assigned judges?\n\n" +
        "Existing approvals will return to Pending."
    );

    if (!confirmed) return;

    try {
        const { error } = await db.rpc(
            "recalculate_competition_results",
            {
                p_competition_id: competitionId
            }
        );

        if (error) throw error;

        notify(
            "Average marks, positions and individual points calculated successfully.",
            "success"
        );

        await displayResults();

    } catch (error) {
        console.error("Calculate Results Error:", error);
        notify(error.message, "error");
    }
}


/* CLEAR ALL INDIVIDUAL RESULTS AND AUTOMATIC TEAM LEADERBOARD */

async function clearAllRankingsAndLeaderboard() {
    const confirmed = confirm(
        "CLEAR ALL INDIVIDUAL RANKINGS AND TEAM LEADERBOARD?\n\n" +
        "This will delete calculated result records and their automatic team points.\n" +
        "Original judge marks, participants, registrations and competitions will remain.\n\n" +
        "This action cannot be undone."
    );

    if (!confirmed) return;

    const typed = prompt(
        "Type CLEAR ALL to confirm deletion of all calculated results and team points:"
    );

    if (typed !== "CLEAR ALL") {
        notify("Clear operation cancelled.", "warning");
        return;
    }

    const button = byId("clearAllRankings");
    const leaderboardButton = byId("clearAllLeaderboard");

    if (button) {
        button.disabled = true;
        button.textContent = "CLEARING...";
    }

    if (leaderboardButton) {
        leaderboardButton.disabled = true;
        leaderboardButton.textContent = "CLEARING...";
    }

    try {
        // Remove automatic team points linked to calculated results.
        const { error: pointsError } = await db
            .from("team_points")
            .delete()
            .not("result_id", "is", null);

        if (pointsError) throw pointsError;

        // Remove calculated results only.
        // Original judge marks are stored separately.
        const { error: resultsError } = await db
            .from("results")
            .delete()
            .not("id", "is", null);

        if (resultsError) throw resultsError;

        notify(
            "All calculated individual results and automatic team leaderboard points have been cleared. Original judge marks remain.",
            "success"
        );

        if (byId("resultsList")) {
            const competitionSelect = byId("resultCompetition");

            if (competitionSelect && competitionSelect.value) {
                await displayResults();
            } else {
                byId("resultsList").textContent =
                    "All calculated results cleared.";
            }
        }

        if (byId("individualChampionsList")) {
            await displayIndividualChampions();
        }

        if (byId("leaderboardList")) {
            await displayLeaderboard();
        }

    } catch (error) {
        console.error("Clear All Rankings Error:", error);

        notify(
            "Unable to clear rankings: " + error.message,
            "error"
        );

    } finally {
        if (button) {
            button.disabled = false;
            button.textContent =
                "CLEAR ALL INDIVIDUAL RANKING & TEAM LEADERBOARD";
        }

        if (leaderboardButton) {
            leaderboardButton.disabled = false;
            leaderboardButton.textContent =
                "CLEAR ALL INDIVIDUAL RANKING & TEAM LEADERBOARD";
        }
    }
}


/* DISPLAY, EDIT AND DELETE RESULTS */

async function displayResults() {
    const list = byId("resultsList");
    const competitionId = byId("resultCompetition").value;

    if (!competitionId) {
        list.textContent = "Select a competition.";
        return;
    }

    list.textContent = "Loading results...";

    try {
        const [
            { data: registrations, error: regError },
            { data: competition, error: compError }
        ] = await Promise.all([
            db.from("registrations")
                .select("id,participant_id")
                .eq("competition_id", competitionId),

            db.from("competitions")
                .select("id,name,max_marks")
                .eq("id", competitionId)
                .single()
        ]);

        if (regError) throw regError;
        if (compError) throw compError;

        if (!registrations?.length) {
            list.innerHTML = "<p>No registrations found.</p>";
            return;
        }

        const registrationIds = registrations.map(r => r.id);
        const participantIds = registrations.map(r => r.participant_id);

        const [
            { data: results, error: resultError },
            { data: participants, error: peopleError },
            { data: teams, error: teamError }
        ] = await Promise.all([
            db.from("results")
                .select("*")
                .in("registration_id", registrationIds),

            db.from("participants")
                .select("id,full_name,chest_number,team_id")
                .in("id", participantIds),

            db.from("teams")
                .select("id,name")
        ]);

        if (resultError) throw resultError;
        if (peopleError) throw peopleError;
        if (teamError) throw teamError;

        if (!results?.length) {
            list.innerHTML = "<p>No calculated results found.</p>";
            return;
        }

        const registrationMap = Object.fromEntries(
            registrations.map(r => [r.id, r])
        );

        const participantMap = Object.fromEntries(
            participants.map(p => [p.id, p])
        );

        const teamMap = Object.fromEntries(
            teams.map(t => [t.id, t.name])
        );

        const maxMarks = Number(competition.max_marks);

        function renderTable() {
            const sortedResults = [...results].sort(
                (a, b) =>
                    Number(b.total_marks) - Number(a.total_marks)
            );

            list.innerHTML = `
                <div class="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>Position</th>
                                <th>Chest No.</th>
                                <th>Participant</th>
                                <th>Team</th>
                                <th>Average Marks</th>
                                <th>Individual Points</th>
                                <th>Status</th>
                                <th>Actions</th>
                            </tr>
                        </thead>

                        <tbody>
                            ${sortedResults.map(result => {
                                const registration =
                                    registrationMap[result.registration_id];

                                const participant =
                                    participantMap[registration?.participant_id];

                                return `
                                    <tr>
                                        <td>
                                            <strong>
                                                ${esc(result.position ?? "—")}
                                            </strong>
                                        </td>

                                        <td>
                                            ${esc(participant?.chest_number || "—")}
                                        </td>

                                        <td>
                                            ${esc(participant?.full_name || "—")}
                                        </td>

                                        <td>
                                            ${esc(teamMap[participant?.team_id] || "—")}
                                        </td>

                                        <td>
                                            ${Number(result.total_marks).toFixed(2)}
                                        </td>

                                        <td>
                                            ${Number(result.points).toFixed(2)}
                                        </td>

                                        <td>${esc(result.status)}</td>

                                        <td>
                                            <div style="display:flex;gap:7px;flex-wrap:wrap;">

                                                ${result.status === "pending" ? `
                                                    <button
                                                        type="button"
                                                        data-approve-result="${esc(result.id)}">
                                                        APPROVE
                                                    </button>
                                                ` : ""}

                                                <button
                                                    type="button"
                                                    data-edit-result="${esc(result.id)}">
                                                    EDIT
                                                </button>

                                                <button
                                                    type="button"
                                                    data-delete-result="${esc(result.id)}"
                                                    style="background:#a83245;color:white;">
                                                    DELETE
                                                </button>

                                            </div>
                                        </td>
                                    </tr>
                                `;
                            }).join("")}
                        </tbody>
                    </table>
                </div>
            `;
        }

        // UPDATE ALL RESULT POSITIONS AFTER EDIT OR DELETE
        async function updateCompetitionPositions() {
            const { data: currentResults, error } = await db
                .from("results")
                .select("id,total_marks")
                .in("registration_id", registrationIds);

            if (error) throw error;

            const sorted = [...currentResults].sort(
                (a, b) =>
                    Number(b.total_marks) - Number(a.total_marks)
            );

            let previousMarks = null;
            let rank = 0;

            for (let index = 0; index < sorted.length; index++) {
                const row = sorted[index];
                const marks = Number(row.total_marks);

                if (marks !== previousMarks) {
                    rank = index + 1;
                    previousMarks = marks;
                }

                const { error: updateError } = await db
                    .from("results")
                    .update({ position: rank })
                    .eq("id", row.id);

                if (updateError) throw updateError;
            }
        }

        renderTable();

        // EDIT RESULT
        list.querySelectorAll("[data-edit-result]")
            .forEach(button => {
                button.onclick = async () => {

                    const resultId = button.dataset.editResult;
                    const result = results.find(r => r.id === resultId);

                    if (!result) return;

                    const entered = prompt(
                        `Enter updated average marks (0-${maxMarks}):`,
                        result.total_marks
                    );

                    if (entered === null) return;

                    if (entered.trim() === "") {
                        alert("Marks cannot be empty.");
                        return;
                    }

                    const newMarks = Number(entered);

                    if (
                        !Number.isFinite(newMarks) ||
                        newMarks < 0 ||
                        newMarks > maxMarks
                    ) {
                        alert(`Enter valid marks between 0 and ${maxMarks}.`);
                        return;
                    }

                    const newPoints = Number(
                        ((newMarks / maxMarks) * 20).toFixed(2)
                    );

                    if (!confirm(
                        `Update result?\n\n` +
                        `Average Marks: ${newMarks}\n` +
                        `Individual Points: ${newPoints}\n\n` +
                        `Position will be recalculated.`
                    )) return;

                    button.disabled = true;
                    button.textContent = "SAVING...";

                    try {
                        const { error } = await db
                            .from("results")
                            .update({
                                total_marks: newMarks,
                                points: newPoints
                            })
                            .eq("id", resultId);

                        if (error) throw error;

                        await updateCompetitionPositions();

                        notify(
                            "Result updated. Points and rankings recalculated.",
                            "success"
                        );

                        await displayResults();

                    } catch (error) {
                        console.error(error);

                        notify(
                            "Unable to edit result: " + error.message,
                            "error"
                        );

                        button.disabled = false;
                        button.textContent = "EDIT";
                    }
                };
            });

        // DELETE RESULT
        list.querySelectorAll("[data-delete-result]")
            .forEach(button => {
                button.onclick = async () => {

                    const resultId = button.dataset.deleteResult;
                    const result = results.find(r => r.id === resultId);

                    if (!result) return;

                    const confirmed = confirm(
                        "Permanently delete this result?\n\n" +
                        "The corresponding automatic team points will also be removed.\n" +
                        "Original judge marks will remain."
                    );

                    if (!confirmed) return;

                    button.disabled = true;
                    button.textContent = "DELETING...";

                    try {
                        const { data, error } = await db
                            .from("results")
                            .delete()
                            .eq("id", resultId)
                            .select("id")
                            .maybeSingle();

                        if (error) throw error;

                        if (!data) {
                            throw new Error("Result was not deleted.");
                        }

                        await updateCompetitionPositions();

                        notify(
                            "Result deleted and remaining positions recalculated.",
                            "success"
                        );

                        await displayResults();

                    } catch (error) {
                        console.error(error);

                        notify(
                            "Delete failed: " + error.message,
                            "error"
                        );

                        button.disabled = false;
                        button.textContent = "DELETE";
                    }
                };
            });

        // APPROVE RESULT
        list.querySelectorAll("[data-approve-result]")
            .forEach(button => {
                button.onclick = async () => {

                    const resultId = button.dataset.approveResult;

                    if (!confirm(
                        "Approve this result and transfer points automatically to the team?"
                    )) return;

                    button.disabled = true;
                    button.textContent = "APPROVING...";

                    try {
                        const { data, error } = await db
                            .from("results")
                            .update({
                                status: "approved",
                                approved_by: currentUser.id,
                                approved_at: new Date().toISOString()
                            })
                            .eq("id", resultId)
                            .eq("status", "pending")
                            .select("id")
                            .maybeSingle();

                        if (error) throw error;

                        if (!data) {
                            throw new Error("Result could not be approved.");
                        }

                        notify(
                            "Result approved and team points updated automatically.",
                            "success"
                        );

                        await displayResults();

                    } catch (error) {
                        console.error(error);
                        notify(error.message, "error");

                        button.disabled = false;
                        button.textContent = "APPROVE";
                    }
                };
            });

    } catch (error) {
        console.error("Results Management Error:", error);

        list.textContent =
            "Unable to load results: " + error.message;
    }
}

/* ------------------------- AUTOMATIC TEAM LEADERBOARD ------------------------- */

/* =====================================================
   JUNIOR AND SENIOR INDIVIDUAL CHAMPIONS
===================================================== */

async function displayIndividualChampions() {

    const list = byId("individualChampionsList");

    if (!list) return;

    list.textContent = "Calculating individual champions...";

    try {

        // Only approved results count.
        const { data: results, error: resultError } = await db
            .from("results")
            .select("registration_id, points")
            .eq("status", "approved");

        if (resultError) throw resultError;

        if (!results || results.length === 0) {
            list.innerHTML = `
                <p>No approved results available yet.</p>
                <p>Calculate and approve competition results first.</p>
            `;
            return;
        }

        const registrationIds = [
            ...new Set(results.map(r => r.registration_id))
        ];

        const { data: registrations, error: registrationError } =
            await db
                .from("registrations")
                .select("id, participant_id")
                .in("id", registrationIds);

        if (registrationError) throw registrationError;

        const participantIds = [
            ...new Set(registrations.map(r => r.participant_id))
        ];

        const { data: participants, error: participantError } =
            await db
                .from("participants")
                .select("id, full_name, chest_number, category, team_id")
                .in("id", participantIds);

        if (participantError) throw participantError;

        const teamIds = [
            ...new Set(participants.map(p => p.team_id))
        ];

        const { data: teams, error: teamError } = await db
            .from("teams")
            .select("id, name")
            .in("id", teamIds);

        if (teamError) throw teamError;

        const registrationMap = Object.fromEntries(
            registrations.map(r => [r.id, r])
        );

        const participantMap = Object.fromEntries(
            participants.map(p => [p.id, p])
        );

        const teamMap = Object.fromEntries(
            teams.map(t => [t.id, t.name])
        );

        // Add every approved competition's points
        // to the corresponding participant.

        const totals = new Map();

        results.forEach(result => {

            const registration =
                registrationMap[result.registration_id];

            if (!registration) return;

            const participant =
                participantMap[registration.participant_id];

            if (!participant) return;

            // General category has no Individual Champion.
            if (!["Junior", "Senior"].includes(participant.category)) {
                return;
            }

            const points = Number(result.points);

            if (!Number.isFinite(points)) return;

            if (!totals.has(participant.id)) {

                totals.set(participant.id, {
                    id: participant.id,
                    name: participant.full_name,
                    chest_number: participant.chest_number,
                    category: participant.category,
                    team: teamMap[participant.team_id] || "Unknown",
                    points: 0,
                    competitions: 0
                });
            }

            const person = totals.get(participant.id);

            person.points += points;
            person.competitions += 1;
        });

        const allParticipants = [...totals.values()].map(p => ({
            ...p,
            points: Number(p.points.toFixed(2))
        }));

        function renderCategory(category) {

            const rows = allParticipants
                .filter(p => p.category === category)
                .sort((a, b) =>
                    b.points - a.points ||
                    a.name.localeCompare(b.name)
                );

            if (!rows.length) {
                return `
                    <div class="module-panel">
                        <h3>${category} Individual Champion</h3>
                        <p>No approved individual points yet.</p>
                    </div>
                `;
            }

            let rank = 0;
            let previousPoints = null;

            rows.forEach((person, index) => {

                if (person.points !== previousPoints) {
                    rank = index + 1;
                    previousPoints = person.points;
                }

                person.rank = rank;
            });

            const champions = rows.filter(
                person => person.rank === 1
            );

            return `
                <div class="module-panel"
                    style="margin-bottom:20px;">

                    <h2>${category.toUpperCase()} INDIVIDUAL CHAMPION</h2>

                    ${champions.map(champion => `
                        <div class="stat-card"
                            style="width:100%;margin-top:15px;">

                            <h3>🏆 ${esc(champion.name)}</h3>

                            <p>
                                Chest Number:
                                ${esc(champion.chest_number || "—")}
                            </p>

                            <p>
                                Team: ${esc(champion.team)}
                            </p>

                            <h2>
                                ${champion.points.toFixed(2)} POINTS
                            </h2>

                            <p>Individual Champion</p>
                        </div>
                    `).join("")}

                    <h3 style="margin-top:25px;">
                        ${category} Individual Rankings
                    </h3>

                    <div class="table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    <th>Rank</th>
                                    <th>Chest Number</th>
                                    <th>Participant</th>
                                    <th>Team</th>
                                    <th>Total Points</th>
                                    <th>Competitions</th>
                                </tr>
                            </thead>

                            <tbody>
                                ${rows.map(person => `
                                    <tr>
                                        <td>${person.rank}</td>
                                        <td>${esc(person.chest_number || "—")}</td>
                                        <td>${esc(person.name)}</td>
                                        <td>${esc(person.team)}</td>
                                        <td>
                                            <strong>
                                                ${person.points.toFixed(2)}
                                            </strong>
                                        </td>
                                        <td>${person.competitions}</td>
                                    </tr>
                                `).join("")}
                            </tbody>
                        </table>
                    </div>

                </div>
            `;
        }

        list.innerHTML = `
            ${renderCategory("Junior")}
            ${renderCategory("Senior")}
        `;

    } catch (error) {

        console.error("Individual Champions Error:", error);

        list.textContent =
            "Unable to calculate individual champions: " +
            error.message;
    }
}


async function renderLeaderboard() {
    const content = byId("dashboardContent");

    content.innerHTML = `
        ${panel(
            "Team Leaderboard",
            "Automatic ranking based on approved participant points"
        )}

        ${moduleCard(`
            <p class="muted">
                Team points are automatically transferred when
                individual participant results are approved.
                Manual point entry is disabled.
            </p>

            <div id="leaderboardList">
                Loading team rankings...
            </div>

            <button id="refreshLeaderboard" class="secondary-button">
                REFRESH LEADERBOARD
            </button>

            <button id="clearAllLeaderboard"
                class="secondary-button"
                style="background:#a83245;color:white;margin-top:10px;">
                CLEAR ALL INDIVIDUAL RANKING & TEAM LEADERBOARD
            </button>
        `)}
    `;

    byId("refreshLeaderboard").onclick = displayLeaderboard;
    byId("clearAllLeaderboard").onclick =
        clearAllRankingsAndLeaderboard;

    await displayLeaderboard();
}

/* DISPLAY AUTOMATIC TEAM RANKINGS */

async function displayLeaderboard() {
    const list = byId("leaderboardList");

    if (!list) return;

    list.textContent = "Loading team rankings...";

    try {
        const [
            { data: points, error: pointsError },
            { data: teams, error: teamsError }
        ] = await Promise.all([

            db.from("team_points")
                .select("team_id,points,result_id"),

            db.from("teams")
                .select("id,name")
        ]);

        if (pointsError) throw pointsError;
        if (teamsError) throw teamsError;

        const teamMap = new Map(
            (teams || []).map(team => [
                team.id,
                {
                    name: team.name,
                    points: 0,
                    participants: new Set()
                }
            ])
        );

        (points || []).forEach(record => {
            const team = teamMap.get(record.team_id);

            if (team) {
                team.points += Number(record.points || 0);
                team.participants.add(record.result_id);
            }
        });

        const rows = [...teamMap.entries()]
            .map(([id, team]) => ({
                id,
                name: team.name,
                points: Number(team.points.toFixed(2)),
                entries: team.participants.size
            }))
            .sort((a, b) =>
                b.points - a.points ||
                a.name.localeCompare(b.name)
            );

        if (!rows.length) {
            list.innerHTML = "<p>No teams registered yet.</p>";
            return;
        }

        let previousPoints = null;
        let currentRank = 0;

        rows.forEach((team, index) => {
            if (team.points !== previousPoints) {
                currentRank = index + 1;
                previousPoints = team.points;
            }

            team.rank = currentRank;
        });

        list.innerHTML = `
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Rank</th>
                            <th>Team Name</th>
                            <th>Total Team Points</th>
                            <th>Approved Entries</th>
                        </tr>
                    </thead>

                    <tbody>
                        ${rows.map(team => `
                            <tr>
                                <td><strong>${team.rank}</strong></td>

                                <td>${esc(team.name)}</td>

                                <td>
                                    <strong>
                                        ${team.points.toFixed(2)}
                                    </strong>
                                </td>

                                <td>${team.entries}</td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
        `;

    } catch (error) {
        console.error("Leaderboard Error:", error);

        list.textContent =
            "Unable to load leaderboard: " + error.message;
    }
}

/* =========================================================
   QADAM FEST MANAGEMENT
   POSTER GENERATOR - PART 1 OF 3
   ========================================================= */

let posterTemplatesCache = [];
let generatedPosterItems = [];
let generatedChestNumberItems = [];

const CHEST_CATEGORIES = ["Junior", "Senior", "General"];


/* =========================================================
   1. POSTER GENERATOR DASHBOARD
   ========================================================= */

async function renderPosters() {
    const content = byId("dashboardContent");

    content.innerHTML = `
        ${panel("QADAM Poster Generator", "Create result posters and separate chest number posters for each category.")}

        ${moduleCard(`
            <h2>Competition Result Posters</h2>
            <p class="muted">Generate posters using approved competition results.</p>
            <div class="management-form">
                ${selectField("Select Competition", "posterCompetition", `<option value="">Select competition</option>`)}
                ${selectField("Select Poster Template", "posterTemplateSelect", `<option value="">Built-in QADAM Design</option>`)}
                <button type="button" id="generateCompetitionPosters" class="primary-button">GENERATE RESULT POSTERS</button>
            </div>
        `)}

        ${moduleCard(`
            <h2>Individual Champion Posters</h2>
            <p class="muted">Generate Junior and Senior individual champion posters.</p>
            <button type="button" id="generateIndividualChampionPosters" class="primary-button">GENERATE INDIVIDUAL CHAMPION POSTERS</button>
        `)}

        ${moduleCard(`
            <h2>Team Champion Poster</h2>
            <p class="muted">Generate the overall Team Champion poster.</p>
            <button type="button" id="generateTeamChampionPoster" class="primary-button">GENERATE TEAM CHAMPION POSTER</button>
        `)}

        ${moduleCard(`
            <h2>Generated Result Posters</h2>
            <div id="posterPreview"><p class="muted">No posters generated yet.</p></div>
        `)}

        ${moduleCard(`
            <h2>Official Result Poster Templates</h2>
            <p class="muted">Upload and manage up to 20 official result poster templates.</p>
            <form id="templateForm" class="management-form">
                ${inputField("Template Title", "templateTitle", "text", "placeholder=\"Official Template 01\" required")}
                ${inputField("Poster Image", "templateFile", "file", "accept=\"image/png,image/jpeg,image/webp\" required")}
                <button type="submit" class="primary-button">UPLOAD TEMPLATE</button>
                <p id="templateMessage"></p>
            </form>
            <div id="templateList">Loading templates...</div>
        `)}

        ${moduleCard(`
            <h2>Chest Number Generator</h2>
            <p class="muted">Upload a separate design and generate posters independently for each category.</p>
            <div id="chestNumberDesigner">Loading chest number options...</div>
        `)}
    `;

    const { data: competitions, error } = await db
        .from("competitions")
        .select("id,name,category,is_active")
        .eq("is_active", true)
        .order("category")
        .order("name");
    if (error) throw error;

    byId("posterCompetition").innerHTML = `
        <option value="">Select competition</option>
        ${(competitions || []).map(c => `<option value="${esc(c.id)}">${esc(c.name)} — ${esc(c.category)}</option>`).join("")}
    `;

    byId("generateCompetitionPosters").onclick = generateCompetitionResultPosters;
    byId("generateIndividualChampionPosters").onclick = generateIndividualChampionPosters;
    byId("generateTeamChampionPoster").onclick = generateTeamChampionPoster;
    byId("templateForm").onsubmit = uploadPosterTemplate;

    await displayPosterTemplates();
    await renderChestNumberDesigner();
    showGeneratedPosters();
    displayGeneratedChestNumbers();
}

/* =========================================================
   2. OFFICIAL POSTER TEMPLATE UPLOAD
   ========================================================= */

async function uploadPosterTemplate(event) {

    event.preventDefault();

    const form = byId("templateForm");

    const button = form.querySelector(
        'button[type="submit"]'
    );

    buttonBusy(button, true, "UPLOADING...");

    let uploadedPath = null;

    try {

        const title = byId("templateTitle").value.trim();

        const file = byId("templateFile").files[0];

        if (!title) {
            throw new Error("Enter template title.");
        }

        if (!file) {
            throw new Error("Select a poster image.");
        }

        if (
            !["image/png", "image/jpeg", "image/webp"]
                .includes(file.type)
        ) {
            throw new Error(
                "Only PNG, JPG and WEBP images are allowed."
            );
        }

        if (file.size > 12 * 1024 * 1024) {
            throw new Error(
                "Maximum template size is 12 MB."
            );
        }


        /* CHECK 20 TEMPLATE LIMIT */

        const { count, error: countError } = await db
            .from("poster_templates")
            .select("id", {
                count: "exact",
                head: true
            })
            .like("title", "OFFICIAL::%");

        if (countError) throw countError;

        if (count >= 20) {
            throw new Error(
                "Maximum 20 official poster templates allowed."
            );
        }


        const safeName = file.name.replace(
            /[^a-zA-Z0-9._-]/g,
            "_"
        );

        uploadedPath =
            `official-posters/${crypto.randomUUID()}-${safeName}`;


        /* UPLOAD IMAGE */

        const { error: uploadError } = await db.storage
            .from(POSTER_BUCKET)
            .upload(uploadedPath, file, {
                contentType: file.type,
                upsert: false
            });

        if (uploadError) throw uploadError;


        /* SAVE DATABASE RECORD */

        const { error: insertError } = await db
            .from("poster_templates")
            .insert({

                title: `OFFICIAL::${title}`,

                storage_path: uploadedPath

            });

        if (insertError) throw insertError;


        setMessage(
            byId("templateMessage"),
            "Official template uploaded successfully!",
            true
        );

        form.reset();

        await displayPosterTemplates();

    } catch (error) {

        if (uploadedPath) {

            await db.storage
                .from(POSTER_BUCKET)
                .remove([uploadedPath]);

        }

        setMessage(
            byId("templateMessage"),
            error.message
        );

    } finally {

        buttonBusy(button, false);

    }

}


/* =========================================================
   3. DISPLAY OFFICIAL POSTER TEMPLATES
   ========================================================= */

async function displayPosterTemplates() {

    const list = byId("templateList");

    const select = byId("posterTemplateSelect");

    if (!list || !select) return;

    list.textContent = "Loading templates...";


    const { data, error } = await db
        .from("poster_templates")
        .select("id,title,storage_path,created_at")
        .like("title", "OFFICIAL::%")
        .order("created_at", {
            ascending: false
        });

    if (error) throw error;


    posterTemplatesCache = data || [];

    const previousValue = select.value;


    select.innerHTML = `

        <option value="">
            Built-in QADAM Design
        </option>

        ${posterTemplatesCache.map(t => `

            <option value="${esc(t.id)}">

                ${esc(
                    t.title.replace("OFFICIAL::", "")
                )}

            </option>

        `).join("")}

    `;


    if (
        posterTemplatesCache.some(
            t => t.id === previousValue
        )
    ) {

        select.value = previousValue;

    }


    if (!posterTemplatesCache.length) {

        list.innerHTML = `

            <p class="muted">

                No official templates uploaded yet.

                Built-in QADAM design is ready to use.

            </p>

        `;

        return;

    }


    list.innerHTML = `

        <div class="data-grid">

            ${posterTemplatesCache.map(t => `

                <article class="data-card">

                    <h3>

                        ${esc(
                            t.title.replace("OFFICIAL::", "")
                        )}

                    </h3>

                    <small>

                        Uploaded:
                        ${esc(formatDate(t.created_at))}

                    </small>

                    <div class="button-row">

                        <button
                            type="button"
                            class="secondary-button"
                            data-use-poster-template="${esc(t.id)}">

                            SELECT

                        </button>

                        <button
                            type="button"
                            class="secondary-button"
                            data-edit-poster-template="${esc(t.id)}">
                            EDIT
                        </button>

                        <button
                            type="button"
                            class="danger-button"
                            data-delete-poster-template="${esc(t.id)}"
                            data-path="${esc(t.storage_path)}">

                            DELETE

                        </button>

                    </div>

                </article>

            `).join("")}

        </div>

    `;


    list.querySelectorAll(
        "[data-use-poster-template]"
    ).forEach(button => {

        button.onclick = () => {

            select.value =
                button.dataset.usePosterTemplate;

            notify(
                "Poster template selected.",
                "success"
            );

        };

    });


    list.querySelectorAll("[data-edit-poster-template]").forEach(button => {
        button.onclick = () => editPosterTemplate(button.dataset.editPosterTemplate);
    });

    list.querySelectorAll(
        "[data-delete-poster-template]"
    ).forEach(button => {

        button.onclick = () => {

            deletePosterTemplate(
                button.dataset.deletePosterTemplate,
                button.dataset.path
            );

        };

    });

}


/* =========================================================
   4. DELETE OFFICIAL POSTER TEMPLATE
   ========================================================= */

async function editPosterTemplate(id) {
    const template = posterTemplatesCache.find(item => String(item.id) === String(id));
    if (!template) return notify("Template not found.", "error");
    const currentTitle = template.title.replace(/^OFFICIAL::/, "");
    const title = prompt("Edit template title:", currentTitle);
    if (title === null) return;
    if (!title.trim()) return notify("Template title cannot be empty.", "warning");
    const { error } = await db.from("poster_templates")
        .update({ title: `OFFICIAL::${title.trim()}` }).eq("id", id);
    if (error) return notify(error.message, "error");
    notify("Template updated successfully.", "success");
    await displayPosterTemplates();
}

async function deletePosterTemplate(id, path) {

    const confirmed = confirm(
        "Are you sure you want to delete this template?"
    );

    if (!confirmed) return;


    const { error: rowError } = await db
        .from("poster_templates")
        .delete()
        .eq("id", id);

    if (rowError) {

        notify(rowError.message, "error");

        return;

    }


    const { error: fileError } = await db.storage
        .from(POSTER_BUCKET)
        .remove([path]);


    if (fileError) {

        notify(
            "Template deleted from database, but storage cleanup failed: " +
            fileError.message,
            "warning"
        );

    } else {

        notify(
            "Template deleted successfully.",
            "success"
        );

    }


    await displayPosterTemplates();

}


/* =========================================================
   5. FETCH APPROVED RESULTS
   ========================================================= */

async function getApprovedPosterResultRows(
    competitionId = null
) {

    const { data: results, error: resultError } = await db
        .from("results")
        .select(
            "id,registration_id,total_marks,points,position,status,approved_at"
        )
        .eq("status", "approved");

    if (resultError) throw resultError;

    if (!results?.length) return [];


    const registrationIds = [
        ...new Set(
            results.map(r => r.registration_id)
        )
    ];


    const { data: registrations, error: registrationError } =
        await db
            .from("registrations")
            .select(
                "id,participant_id,competition_id,status"
            )
            .in("id", registrationIds);

    if (registrationError) throw registrationError;

    if (!registrations?.length) return [];


    const registrationMap = Object.fromEntries(

        registrations.map(r => [
            r.id,
            r
        ])

    );


    const filteredResults = results.filter(result => {

        const registration =
            registrationMap[result.registration_id];

        return registration &&
            (
                !competitionId ||
                registration.competition_id === competitionId
            );

    });


    if (!filteredResults.length) return [];


    const participantIds = [

        ...new Set(

            filteredResults.map(result =>

                registrationMap[
                    result.registration_id
                ].participant_id

            )

        )

    ];


    const competitionIds = [

        ...new Set(

            filteredResults.map(result =>

                registrationMap[
                    result.registration_id
                ].competition_id

            )

        )

    ];


    const [
        peopleResult,
        competitionsResult
    ] = await Promise.all([

        db.from("participants")
            .select(
                "id,full_name,chest_number,category,team_id,approval_status"
            )
            .in("id", participantIds),

        db.from("competitions")
            .select(
                "id,name,category,max_marks"
            )
            .in("id", competitionIds)

    ]);


    if (peopleResult.error) {
        throw peopleResult.error;
    }

    if (competitionsResult.error) {
        throw competitionsResult.error;
    }


    const teamIds = [

        ...new Set(

            (peopleResult.data || [])
                .map(p => p.team_id)
                .filter(Boolean)

        )

    ];


    let teams = [];

    if (teamIds.length) {

        const { data, error } = await db
            .from("teams")
            .select("id,name")
            .in("id", teamIds);

        if (error) throw error;

        teams = data || [];

    }


    const peopleMap = Object.fromEntries(

        (peopleResult.data || []).map(p => [
            p.id,
            p
        ])

    );


    const competitionsMap = Object.fromEntries(

        (competitionsResult.data || []).map(c => [
            c.id,
            c
        ])

    );


    const teamsMap = Object.fromEntries(

        teams.map(t => [
            t.id,
            t.name
        ])

    );


    return filteredResults.map(result => {

        const registration =
            registrationMap[result.registration_id];

        const participant =
            peopleMap[registration.participant_id];

        const competition =
            competitionsMap[registration.competition_id];


        if (
            !participant ||
            !competition ||
            participant.approval_status !== "approved"
        ) {

            return null;

        }


        return {

            resultId: result.id,
            registrationId: result.registration_id,
            participantId: participant.id,
            name: participant.full_name,
            participant_name: participant.full_name,
            chestNumber: participant.chest_number,
            category: participant.category,
            team: teamsMap[participant.team_id] || "—",
            team_name: teamsMap[participant.team_id] || "—",
            team_id: participant.team_id,
            competition: competition.name,
            competition_name: competition.name,
            competition_id: competition.id,
            maxMarks: Number(competition.max_marks || 100),
            averageMarks: Number(result.total_marks || 0),
            total_marks: Number(result.total_marks || 0),
            points: Number(result.points || 0),
            position: Number(result.position || 0),
            approvedAt: result.approved_at

        };

    }).filter(Boolean);

}


/* =========================================================
   6. LOAD SELECTED POSTER BACKGROUND
   ========================================================= */

async function loadSelectedPosterBitmap() {

    const templateId =
        byId("posterTemplateSelect")?.value;

    if (!templateId) return null;


    const template = posterTemplatesCache.find(
        t => t.id === templateId
    );

    if (!template) {

        throw new Error(
            "Selected poster template was not found."
        );

    }


    const { data: blob, error } = await db.storage
        .from(POSTER_BUCKET)
        .download(template.storage_path);

    if (error) throw error;


    if (typeof createImageBitmap === "function") {

        return await createImageBitmap(blob);

    }


    const url = URL.createObjectURL(blob);

    try {

        const image = new Image();

        image.src = url;

        await new Promise((resolve, reject) => {

            image.onload = resolve;

            image.onerror = () => reject(
                new Error(
                    "Unable to load poster template."
                )
            );

        });

        return image;

    } finally {

        URL.revokeObjectURL(url);

    }

}


/* =========================================================
   END OF PART 1
   PART 2 CONTINUES FROM HERE
   ========================================================= */

   // ============================================================
// QADAM POSTER GENERATOR — PART 2 OF 3
// Poster creation, preview, download and sharing functions
// ============================================================

function posterDrawFit(ctx, image, x, y, width, height) {
    const imageRatio = image.width / image.height;
    const boxRatio = width / height;

    let drawWidth;
    let drawHeight;

    if (imageRatio > boxRatio) {
        drawHeight = height;
        drawWidth = height * imageRatio;
    } else {
        drawWidth = width;
        drawHeight = width / imageRatio;
    }

    const drawX = x + (width - drawWidth) / 2;
    const drawY = y + (height - drawHeight) / 2;

    ctx.drawImage(image, drawX, drawY, drawWidth, drawHeight);
}

function posterOrdinal(position) {
    const number = Number(position);

    if (!number) return "";

    if (number === 1) return "1st";
    if (number === 2) return "2nd";
    if (number === 3) return "3rd";

    return number + "th";
}

async function buildPosterPng(row, options = {}) {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 1600;

    const ctx = canvas.getContext("2d");

    // Use the selected official template, or the built-in QADAM background.
    const selectedBackground = await loadSelectedPosterBitmap();
    if (selectedBackground) {
        posterDrawFit(ctx, selectedBackground, 0, 0, canvas.width, canvas.height);
        if (typeof selectedBackground.close === "function") selectedBackground.close();
    } else {
        const gradient = ctx.createLinearGradient(0, 0, 1200, 1600);
        gradient.addColorStop(0, "#071b49");
        gradient.addColorStop(1, "#123f82");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // Decorative border
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 12;
    ctx.strokeRect(35, 35, 1130, 1530);

    // QADAM branding
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 76px Arial";
    ctx.fillText("QADAM", 600, 160);

    ctx.font = "bold 38px Arial";
    ctx.fillText("MISKE MADEENA FEST", 600, 225);

    // Poster heading
    ctx.font = "bold 48px Arial";
    ctx.fillStyle = "#facc15";
    ctx.fillText(options.heading || "RESULT ANNOUNCEMENT", 600, 360);

    // Student / team name
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 58px Arial";

    const mainName = String(
        row.participant_name ||
        row.team_name ||
        row.name ||
        "Participant"
    );

    ctx.fillText(mainName.substring(0, 25), 600, 600);

    // Competition
    ctx.font = "36px Arial";
    ctx.fillStyle = "#dbeafe";
    ctx.fillText(
        String(row.competition_name || "Competition").substring(0, 35),
        600,
        700
    );

    // Position
    ctx.fillStyle = "#facc15";
    ctx.font = "bold 90px Arial";

    const positionText = row.position
        ? posterOrdinal(row.position)
        : "";

    ctx.fillText(positionText, 600, 900);

    // Marks
    if (row.total_marks !== undefined && row.total_marks !== null) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 42px Arial";
        ctx.fillText("Marks: " + row.total_marks, 600, 1020);
    }

    // Category
    ctx.font = "32px Arial";
    ctx.fillStyle = "#dbeafe";
    ctx.fillText(
        String(row.category || "").toUpperCase(),
        600,
        1120
    );

    // Footer
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 34px Arial";
    ctx.fillText("Congratulations!", 600, 1390);

    ctx.font = "26px Arial";
    ctx.fillText("QADAM — MISKE MADEENA FEST", 600, 1460);

    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (!blob) {
                reject(new Error("Unable to create the poster image."));
                return;
            }

            resolve({
                blob,
                url: URL.createObjectURL(blob),
                name: mainName
            });
        }, "image/png");
    });
}

function clearGeneratedPosters() {
    generatedPosterItems.forEach(item => {
        if (item.url) URL.revokeObjectURL(item.url);
    });
    generatedPosterItems = [];
    showGeneratedPosters();
}

function showGeneratedPosters() {
    const container = byId("posterPreview");
    if (!container) return;

    if (!generatedPosterItems.length) {
        container.innerHTML = `<p class="muted">No posters generated yet.</p>`;
        return;
    }

    container.innerHTML = `<div class="data-grid">${generatedPosterItems.map((item, index) => `
        <article class="data-card">
            <img src="${item.url}" alt="QADAM result poster" style="width:100%;max-width:260px;display:block;margin:auto;border-radius:8px;">
            <p style="font-weight:bold;text-align:center">${esc(item.name || "QADAM Poster")}</p>
            <div class="button-row">
                <button type="button" class="primary-button" data-result-download="${index}">DOWNLOAD</button>
                <button type="button" class="secondary-button" data-result-share="${index}">SHARE</button>
                <button type="button" class="secondary-button" data-result-edit="${index}">EDIT TITLE</button>
                <button type="button" class="danger-button" data-result-delete="${index}">DELETE</button>
            </div>
        </article>
    `).join("")}</div>`;

    container.querySelectorAll("[data-result-download]").forEach(button => button.onclick = () => downloadGeneratedPoster(Number(button.dataset.resultDownload)));
    container.querySelectorAll("[data-result-share]").forEach(button => button.onclick = () => shareGeneratedPoster(Number(button.dataset.resultShare)));
    container.querySelectorAll("[data-result-edit]").forEach(button => button.onclick = () => {
        const index = Number(button.dataset.resultEdit);
        const item = generatedPosterItems[index];
        if (!item) return;
        const name = prompt("Edit poster title:", item.name || "QADAM Poster");
        if (name === null) return;
        if (!name.trim()) return notify("Poster title cannot be empty.", "warning");
        item.name = name.trim();
        showGeneratedPosters();
    });
    container.querySelectorAll("[data-result-delete]").forEach(button => button.onclick = () => {
        const index = Number(button.dataset.resultDelete);
        const item = generatedPosterItems[index];
        if (!item || !confirm("Delete this generated poster?")) return;
        if (item.url) URL.revokeObjectURL(item.url);
        generatedPosterItems.splice(index, 1);
        showGeneratedPosters();
    });
}

function downloadGeneratedPoster(index) {
    const item = generatedPosterItems[index];

    if (!item) {
        notify("Poster not found.", "error");
        return;
    }

    const link = document.createElement("a");
    link.href = item.url;
    link.download = item.filename || "QADAM-Poster.png";

    document.body.appendChild(link);
    link.click();
    link.remove();
}

async function shareGeneratedPoster(index) {
    const item = generatedPosterItems[index];

    if (!item) {
        notify("Poster not found.", "error");
        return;
    }

    try {
        const file = new File(
            [item.blob],
            item.filename || "QADAM-Poster.png",
            { type: "image/png" }
        );

        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
                title: "QADAM Poster",
                text: "QADAM — MISKE MADEENA FEST",
                files: [file]
            });
        } else {
            downloadGeneratedPoster(index);
            notify("Poster downloaded. You can now share it.");
        }
    } catch (error) {
        if (error.name !== "AbortError") {
            console.error("Poster sharing error:", error);
            notify("Unable to share the poster.", "error");
        }
    }
}

async function generateCompetitionResultPosters() {
    try {
        const competitionSelect =
            byId("posterCompetition") ||
            byId("posterCompetitionSelect") ||
            byId("competitionPosterSelect");

        if (!competitionSelect || !competitionSelect.value) {
            notify("Please select a competition first.", "error");
            return;
        }

        const competitionId = competitionSelect.value;

        const allRows = await getApprovedPosterResultRows();

        const rows = allRows.filter(row =>
            String(row.competition_id) === String(competitionId)
        );

        if (!rows.length) {
            notify("No approved results were found for this competition.", "error");
            return;
        }

        clearGeneratedPosters();

        for (const row of rows) {
            const poster = await buildPosterPng(row, {
                heading: "COMPETITION RESULT"
            });

            generatedPosterItems.push({
                ...poster,
                filename: `QADAM-${String(row.participant_name || "Participant").replace(/[^a-z0-9]/gi, "-")}.png`
            });
        }

        showGeneratedPosters();
        notify(`${generatedPosterItems.length} posters generated successfully.`);
    } catch (error) {
        console.error("Competition poster error:", error);
        notify("Unable to generate competition posters.", "error");
    }
}

async function generateIndividualChampionPosters() {
    try {
        const allRows = await getApprovedPosterResultRows();

        const winners = allRows.filter(row =>
            Number(row.position) === 1
        );

        if (!winners.length) {
            notify("No approved first-place results were found.", "error");
            return;
        }

        clearGeneratedPosters();

        for (const row of winners) {
            const poster = await buildPosterPng(row, {
                heading: "INDIVIDUAL CHAMPION"
            });

            generatedPosterItems.push({
                ...poster,
                filename: `QADAM-Champion-${String(row.participant_name || "Student").replace(/[^a-z0-9]/gi, "-")}.png`
            });
        }

        showGeneratedPosters();
        notify(`${generatedPosterItems.length} champion posters generated successfully.`);
    } catch (error) {
        console.error("Individual champion poster error:", error);
        notify("Unable to generate champion posters.", "error");
    }
}

async function generateTeamChampionPoster() {
    try {
        const allRows = await getApprovedPosterResultRows();

        if (!allRows.length) {
            notify("No approved results were found.", "error");
            return;
        }

        const teamScores = {};

        allRows.forEach(row => {
            const teamId = row.team_id;

            if (!teamId) return;

            if (!teamScores[teamId]) {
                teamScores[teamId] = {
                    team_id: teamId,
                    team_name: row.team_name || "Team",
                    total_points: 0,
                    total_marks: 0
                };
            }

            teamScores[teamId].total_points += Number(row.points || 0);
            teamScores[teamId].total_marks += Number(row.total_marks || 0);
        });

        const teams = Object.values(teamScores).sort((a, b) =>
            b.total_points - a.total_points ||
            b.total_marks - a.total_marks
        );

        if (!teams.length) {
            notify("No team results are available.", "error");
            return;
        }

        clearGeneratedPosters();

        const winner = teams[0];

        const poster = await buildPosterPng({
            participant_name: winner.team_name,
            team_name: winner.team_name,
            total_marks: winner.total_marks,
            position: 1,
            category: "TEAM CHAMPION",
            competition_name: "Overall Team Championship"
        }, {
            heading: "TEAM CHAMPION"
        });

        generatedPosterItems.push({
            ...poster,
            filename: `QADAM-Team-Champion.png`
        });

        showGeneratedPosters();
        notify("Team champion poster generated successfully.");
    } catch (error) {
        console.error("Team champion poster error:", error);
        notify("Unable to generate the team champion poster.", "error");
    }
}

// ============================================================
// END OF PART 2
// PART 3 CONTINUES BELOW
// ============================================================

// ============================================================
// QADAM POSTER GENERATOR — PART 3 OF 3
// Chest Number Designer + QR Code + Student Poster Generation
// ============================================================

async function renderChestNumberDesigner() {
    const container = byId("chestNumberDesigner");
    if (!container) return;

    container.innerHTML = CHEST_CATEGORIES.map(category => `
        <section class="data-card" style="margin:14px 0;padding:16px;">
            <h3>${category} Chest Number Generator</h3>
            <p class="muted">Upload your own ${category} chest-number background image. The participant name, chest number and QR code will be placed on top of your design.</p>
            <form id="chestDesignForm_${category}" class="management-form" data-chest-category="${category}">
                <input type="hidden" id="chestDesignTitle_${category}" value="${category} Chest Number Design">
                <label for="chestDesignFile_${category}">Upload ${category} Chest Number Background</label>
                <input id="chestDesignFile_${category}" type="file" accept="image/png,image/jpeg,image/webp" required>
                <button type="submit" class="primary-button">UPLOAD ${category.toUpperCase()} CHEST BACKGROUND</button>
                <p id="chestDesignMessage_${category}" class="form-message"></p>
            </form>
            <div id="chestDesignPreview_${category}" style="margin:12px 0;"><p class="muted">No ${category} background uploaded yet.</p></div>
            <button type="button" id="generateChestNumbers_${category}" class="primary-button">GENERATE ${category.toUpperCase()} CHEST NUMBERS</button>
        </section>
    `).join("") + `<div id="generatedChestNumbers" style="margin-top:18px;"><p class="muted">No chest number images generated yet.</p></div>`;

    for (const category of CHEST_CATEGORIES) {
        byId(`chestDesignForm_${category}`).onsubmit = event => uploadChestNumberDesign(event, category);
        byId(`generateChestNumbers_${category}`).onclick = () => generateStudentChestNumbersForCategory(category);
    }
    await displayAllChestNumberDesigns();
}

async function uploadChestNumberDesign(event, category) {
    event.preventDefault();
    if (!CHEST_CATEGORIES.includes(category)) return notify("Invalid category.", "error");

    const file = byId(`chestDesignFile_${category}`).files[0];
    const message = byId(`chestDesignMessage_${category}`);
    const title = byId(`chestDesignTitle_${category}`).value.trim() || `${category} Chest Number Design`;
    if (!file) return setMessage(message, "Please select a design image.");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return setMessage(message, "Only PNG, JPG and WEBP images are allowed.");
    if (file.size > 12 * 1024 * 1024) return setMessage(message, "Maximum image size is 12 MB.");

    const button = byId(`chestDesignForm_${category}`).querySelector('button[type="submit"]');
    buttonBusy(button, true, "UPLOADING...");
    let newPath = null;
    try {
        const { data: existing, error: findError } = await db.from("poster_templates")
            .select("id,storage_path").eq("title", `CHEST::${category}`)
            .order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (findError) throw findError;

        newPath = `chest-designs/${category.toLowerCase()}-${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: uploadError } = await db.storage.from(POSTER_BUCKET).upload(newPath, file, { contentType: file.type, upsert: false });
        if (uploadError) throw uploadError;

        if (existing) {
            const { error: updateError } = await db.from("poster_templates")
                .update({ storage_path: newPath, title: `CHEST::${category}` }).eq("id", existing.id);
            if (updateError) throw updateError;
            if (existing.storage_path) await db.storage.from(POSTER_BUCKET).remove([existing.storage_path]);
        } else {
            const { error: insertError } = await db.from("poster_templates").insert({ title: `CHEST::${category}`, storage_path: newPath });
            if (insertError) throw insertError;
        }

        setMessage(message, `${category} design saved successfully.`, true);
        byId(`chestDesignForm_${category}`).reset();
        byId(`chestDesignTitle_${category}`).value = title;
        await displayAllChestNumberDesigns();
    } catch (error) {
        if (newPath) await db.storage.from(POSTER_BUCKET).remove([newPath]);
        setMessage(message, error.message || "Unable to save design.");
    } finally {
        buttonBusy(button, false);
    }
}

async function displayAllChestNumberDesigns() {
    const { data, error } = await db.from("poster_templates")
        .select("id,title,storage_path,created_at")
        .like("title", "CHEST::%")
        .order("created_at", { ascending: false });
    if (error) throw error;

    for (const category of CHEST_CATEGORIES) {
        const preview = byId(`chestDesignPreview_${category}`);
        if (!preview) continue;
        const design = (data || []).find(item => item.title === `CHEST::${category}`);
        if (!design) {
            preview.innerHTML = `<p class="muted">No ${category} design uploaded yet.</p>`;
            continue;
        }
        const { data: urlData, error: urlError } = await db.storage.from(POSTER_BUCKET).createSignedUrl(design.storage_path, 3600);
        if (urlError) {
            preview.textContent = urlError.message;
            continue;
        }
        preview.innerHTML = `
            <img src="${esc(urlData.signedUrl)}" alt="${category} chest number design" style="width:100%;max-width:230px;border-radius:8px;display:block;">
            <p class="muted">Saved ${category} design</p>
            <div class="button-row">
                <button type="button" class="secondary-button" data-chest-edit="${esc(design.id)}" data-category="${category}">REPLACE DESIGN</button>
                <button type="button" class="danger-button" data-chest-delete="${esc(design.id)}" data-path="${esc(design.storage_path)}" data-category="${category}">DELETE DESIGN</button>
            </div>
        `;
        preview.querySelector("[data-chest-edit]").onclick = () => {
            const input = byId(`chestDesignFile_${category}`);
            if (input) input.click();
        };
        const designInput = byId(`chestDesignFile_${category}`);
        if (designInput && !designInput.dataset.replaceBound) {
            designInput.dataset.replaceBound = "true";
            designInput.addEventListener("change", () => {
                if (designInput.files?.length) byId(`chestDesignForm_${category}`).requestSubmit();
            });
        }
        preview.querySelector("[data-chest-delete]").onclick = async buttonEvent => {
            const button = buttonEvent.currentTarget;
            if (!confirm(`Delete the ${category} chest number design?`)) return;
            const { error: rowError } = await db.from("poster_templates").delete().eq("id", button.dataset.chestDelete);
            if (rowError) return notify(rowError.message, "error");
            const { error: fileError } = await db.storage.from(POSTER_BUCKET).remove([button.dataset.path]);
            if (fileError) notify(`Design record deleted, but file cleanup failed: ${fileError.message}`, "warning");
            else notify(`${category} design deleted.`, "success");
            await displayAllChestNumberDesigns();
        };
    }
}

async function loadChestNumberDesign(category) {
    const { data, error } = await db.from("poster_templates")
        .select("id,storage_path").eq("title", `CHEST::${category}`)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error(`Upload a ${category} design before generating posters.`);
    const { data: file, error: downloadError } = await db.storage.from(POSTER_BUCKET).download(data.storage_path);
    if (downloadError) throw downloadError;
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error(`Unable to load ${category} design.`)); });
        return image;
    } finally {
        URL.revokeObjectURL(url);
    }
}

async function loadQadamQrLibrary() {
    if (window.QRCode) return;
    await new Promise((resolve, reject) => {
        const existing = document.querySelector('script[data-qadam-qr="true"]');
        if (existing) {
            if (window.QRCode) return resolve();
            existing.addEventListener("load", resolve, { once: true });
            existing.addEventListener("error", () => reject(new Error("Unable to load the QR code library.")), { once: true });
            return;
        }
        const script = document.createElement("script");
        script.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";
        script.dataset.qadamQr = "true";
        script.onload = resolve;
        script.onerror = () => reject(new Error("Unable to load the QR code library."));
        document.head.appendChild(script);
    });
}

async function createQadamQrDataUrl(link) {
    await loadQadamQrLibrary();
    return new Promise((resolve, reject) => {
        const holder = document.createElement("div");
        holder.style.cssText = "position:fixed;left:-10000px;top:0";
        document.body.appendChild(holder);
        try {
            new QRCode(holder, { text: link, width: 300, height: 300, correctLevel: QRCode.CorrectLevel.M });
            setTimeout(() => {
                const canvas = holder.querySelector("canvas");
                const image = holder.querySelector("img");
                const result = canvas ? canvas.toDataURL("image/png") : image?.src;
                holder.remove();
                if (!result) return reject(new Error("Unable to create the QR code."));
                resolve(result);
            }, 180);
        } catch (error) {
            holder.remove();
            reject(error);
        }
    });
}

function createQadamStudentResultLink(participantId) {
    const url = new URL("student-result.html", window.location.href);
    url.searchParams.set("participant", participantId);
    return url.href;
}

async function buildStudentChestNumberPoster(student, qrDataUrl, designImage) {
    // Use the uploaded category background, then overlay participant details and QR code.
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 1100;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (designImage) {
        ctx.drawImage(designImage, 0, 0, canvas.width, canvas.height);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Participant name
    ctx.fillStyle = "#111827";
    ctx.font = "bold 58px Arial";
    const participantName = String(student.full_name || "Student").trim().substring(0, 30);
    ctx.fillText(participantName, 450, 170, 820);

    // Chest number
    ctx.fillStyle = "#123f82";
    ctx.font = "bold 112px Arial";
    ctx.fillText(String(student.chest_number || "N/A"), 450, 365, 820);

    // QR code
    const qrImage = new Image();
    await new Promise((resolve, reject) => {
        qrImage.onload = resolve;
        qrImage.onerror = () => reject(new Error("Unable to load the participant result QR code."));
        qrImage.src = qrDataUrl;
    });
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrImage, 300, 530, 300, 300);

    return new Promise((resolve, reject) => canvas.toBlob(blob => {
        if (!blob) return reject(new Error("Unable to create the transparent chest number image."));
        resolve({ blob, url: URL.createObjectURL(blob), name: student.full_name, chest_number: student.chest_number, category: student.category });
    }, "image/png"));
}

async function generateStudentChestNumbersForCategory(category) {
    if (!CHEST_CATEGORIES.includes(category)) return notify("Invalid category.", "error");
    const button = byId(`generateChestNumbers_${category}`);
    buttonBusy(button, true, "GENERATING...");
    try {
        const { data: students, error } = await db.from("participants")
            .select("id,full_name,chest_number,category")
            .eq("category", category).order("chest_number", { ascending: true });
        if (error) throw error;
        if (!students?.length) throw new Error(`No ${category} participants were found.`);
        const eligible = students.filter(student => student.chest_number);
        if (!eligible.length) throw new Error(`No ${category} participants have chest numbers assigned.`);
        await loadQadamQrLibrary();
        const designImage = await loadChestNumberDesign(category);

        generatedChestNumberItems = generatedChestNumberItems.filter(item => {
            if (item.category === category) {
                if (item.url) URL.revokeObjectURL(item.url);
                return false;
            }
            return true;
        });

        for (const student of eligible) {
            const qrDataUrl = await createQadamQrDataUrl(createQadamStudentResultLink(student.id));
            const poster = await buildStudentChestNumberPoster(student, qrDataUrl, designImage);
            generatedChestNumberItems.push({
                ...poster,
                filename: `QADAM-${category}-${String(student.chest_number).replace(/[^a-z0-9-]/gi, "")}.png`
            });
        }
        displayGeneratedChestNumbers();
        notify(`${eligible.length} ${category} chest number posters generated successfully.`, "success");
    } catch (error) {
        console.error(`${category} chest number generation error:`, error);
        notify(error.message || `Unable to generate ${category} chest number posters.`, "error");
    } finally {
        buttonBusy(button, false);
    }
}

function displayGeneratedChestNumbers() {
    const container = byId("generatedChestNumbers");
    if (!container) return;
    if (!generatedChestNumberItems.length) {
        container.innerHTML = `<p class="muted">No chest number posters generated yet.</p>`;
        return;
    }
    container.innerHTML = `<h3>Generated Chest Number Posters</h3><div class="data-grid">${generatedChestNumberItems.map((item, index) => `
        <article class="data-card">
            <img src="${item.url}" alt="Chest number poster" style="width:100%;border-radius:8px;">
            <p><strong>${esc(item.name || "Student")}</strong></p>
            <p>${esc(item.category || "")} · ${esc(item.chest_number || "")}</p>
            <div class="button-row">
                <button type="button" class="primary-button" data-chest-download="${index}">DOWNLOAD</button>
                <button type="button" class="secondary-button" data-chest-edit-poster="${index}">EDIT TITLE</button>
                <button type="button" class="danger-button" data-chest-delete-poster="${index}">DELETE</button>
            </div>
        </article>
    `).join("")}</div>`;
    container.querySelectorAll("[data-chest-download]").forEach(button => button.onclick = () => downloadGeneratedChestNumber(Number(button.dataset.chestDownload)));
    container.querySelectorAll("[data-chest-edit-poster]").forEach(button => button.onclick = () => {
        const item = generatedChestNumberItems[Number(button.dataset.chestEditPoster)];
        if (!item) return;
        const name = prompt("Edit poster title:", item.name || "Student");
        if (name === null) return;
        if (!name.trim()) return notify("Poster title cannot be empty.", "warning");
        item.name = name.trim();
        displayGeneratedChestNumbers();
    });
    container.querySelectorAll("[data-chest-delete-poster]").forEach(button => button.onclick = () => {
        const index = Number(button.dataset.chestDeletePoster);
        const item = generatedChestNumberItems[index];
        if (!item || !confirm("Delete this generated chest number poster?")) return;
        if (item.url) URL.revokeObjectURL(item.url);
        generatedChestNumberItems.splice(index, 1);
        displayGeneratedChestNumbers();
    });
}

function downloadGeneratedChestNumber(index) {
    const item = generatedChestNumberItems[index];
    if (!item) return notify("Poster not found.", "error");
    const link = document.createElement("a");
    link.href = item.url;
    link.download = item.filename || "QADAM-Chest-Number.png";
    document.body.appendChild(link);
    link.click();
    link.remove();
}

// ============================================================
// QADAM POSTER GENERATOR — END OF PART 3
// ============================================================


/* ------------------------- CERTIFICATES ------------------------- */

async function renderCertificates() {
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Certificates", "Prepare printable certificates from approved results")}
    ${moduleCard(`<form id="certificateForm" class="management-form">${selectField("Competition", "certificateCompetition", `<option value=\"\">Loading...</option>`)}<button class="primary-button" type="submit">LOAD APPROVED WINNERS</button></form><div id="certificateList"></div>`)}`;
  const comps = await loadCompetitions(); byId("certificateCompetition").innerHTML = `<option value="">Select competition</option>${comps.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}`;
  byId("certificateForm").onsubmit = loadCertificateWinners;
}
async function loadCertificateWinners(event) {
  event.preventDefault(); const competitionId = byId("certificateCompetition").value; const list = byId("certificateList");
  if (!competitionId) return;
  const { data: regs, error } = await db.from("registrations").select("id,participant_id").eq("competition_id", competitionId); if (error) throw error;
  const ids = regs.map(r => r.id); if (!ids.length) return list.innerHTML = `<p>No registrations.</p>`;
  const [{ data: results, error: re }, { data: people, error: pe }, { data: comp }] = await Promise.all([
    db.from("results").select("registration_id,position,status,total_marks").in("registration_id", ids).eq("status", "approved").order("position"),
    db.from("participants").select("id,full_name,chest_number,team_id").in("id", regs.map(r => r.participant_id)),
    db.from("competitions").select("name").eq("id", competitionId).single()
  ]);
  if (re) throw re; if (pe) throw pe;
  const rmap = Object.fromEntries(regs.map(r => [r.id, r])); const pmap = Object.fromEntries(people.map(p => [p.id, p]));
  list.innerHTML = results?.length ? `<div class="data-grid">${results.map(r => { const p = pmap[rmap[r.registration_id]?.participant_id]; return `<article class="data-card"><h3>${esc(p?.full_name)}</h3><p>${esc(comp?.name)} · Position ${esc(r.position)}</p><p>Chest Number: ${esc(p?.chest_number)}</p><button class="primary-button" data-print-certificate="${esc(p?.id)}" data-name="${esc(p?.full_name)}" data-position="${r.position}" data-comp="${esc(comp?.name)}">PRINT CERTIFICATE</button></article>`; }).join("")}</div>` : `<p>No approved results yet.</p>`;
  list.querySelectorAll("[data-print-certificate]").forEach(b => b.onclick = () => printCertificate(b.dataset.name, b.dataset.comp, b.dataset.position));
}
function printCertificate(name, competition, position) {
  const win = window.open("", "_blank"); if (!win) return notify("Allow pop-ups to print certificates.", "warning");
  win.document.write(`<!doctype html><html><head><title>Certificate</title><style>body{font-family:Georgia,serif;background:#f7f1e4;color:#15233d;padding:50px;text-align:center}.cert{border:12px double #b18a45;padding:70px 35px;min-height:500px}h1{font-size:42px}h2{font-size:34px;color:#9c762e}p{font-size:21px}</style></head><body><div class="cert"><h1>MISKE MADEENA 2026</h1><h3>CERTIFICATE OF ACHIEVEMENT</h3><p>This certificate is proudly presented to</p><h2>${esc(name)}</h2><p>for achieving Position ${esc(position)} in</p><h3>${esc(competition)}</h3><p>December 25–27, 2026</p></div><script>window.print();</script></body></html>`); win.document.close();
}

/* ------------------------- ATTENDANCE ------------------------- */

async function renderAttendance() {
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Attendance", "Mark daily participant attendance")}
    ${moduleCard(`<form id="attendanceFilter" class="management-form">${inputField("Event Date", "attendanceDate", "date", `value="${new Date().toISOString().slice(0,10)}" required`)}<button class="primary-button" type="submit">LOAD PARTICIPANTS</button></form><div id="attendanceList"></div>`)}`;
  byId("attendanceFilter").onsubmit = loadAttendanceParticipants;
  await loadAttendanceParticipants(new Event("submit"));
}
async function loadAttendanceParticipants(event) {
  event?.preventDefault?.(); const list = byId("attendanceList"); if (!list) return;
  const { data: people, error } = await db.from("participants").select("id,full_name,chest_number,category").eq("approval_status", "approved").order("full_name"); if (error) throw error;
  const date = byId("attendanceDate").value; const { data: existing, error: e } = await db.from("attendance").select("participant_id,present").eq("event_date", date); if (e) throw e;
  const map = Object.fromEntries((existing || []).map(a => [a.participant_id, a.present]));
  list.innerHTML = `<div class="data-list">${people.map(p => `<label class="attendance-row"><span><strong>${esc(p.chest_number || "")}</strong> ${esc(p.full_name)} <small>${esc(p.category)}</small></span><input type="checkbox" data-attendance="${p.id}" ${map[p.id] === false ? "" : "checked"}></label>`).join("")}</div><button id="saveAttendance" class="primary-button">SAVE ATTENDANCE</button>`;
  byId("saveAttendance").onclick = async () => {
    const rows = [...list.querySelectorAll("[data-attendance]")].map(input => ({ participant_id: input.dataset.attendance, event_date: date, present: input.checked, marked_by: currentUser.id }));
    for (const row of rows) {
      const { error: saveError } = await db.from("attendance").upsert(row, { onConflict: "participant_id,event_date" });
      if (saveError) return notify(saveError.message, "error");
    }
    notify("Attendance saved.", "success");
  };
}

/* ------------------------- REPORTS / SETTINGS ------------------------- */

async function renderReports() {
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Reports", "Export operational data as CSV")}
    ${moduleCard(`<div class="report-grid"><button id="reportTeams" class="secondary-button">EXPORT TEAMS</button><button id="reportParticipants" class="secondary-button">EXPORT PARTICIPANTS</button><button id="reportCompetitions" class="secondary-button">EXPORT COMPETITIONS</button><button id="reportMarks" class="secondary-button">EXPORT MARKS</button><button id="reportResults" class="secondary-button">EXPORT RESULTS</button><button id="reportAssignments" class="secondary-button">EXPORT JUDGE ASSIGNMENTS</button></div><p class="muted">CSV files can be opened in Excel or Google Sheets.</p>`)}`;
  byId("reportTeams").onclick = async () => downloadCSV("teams.csv", await loadTeams());
  byId("reportParticipants").onclick = exportParticipants;
  byId("reportCompetitions").onclick = async () => downloadCSV("competitions.csv", await loadCompetitions());
  byId("reportMarks").onclick = exportMarks;
  byId("reportResults").onclick = async () => { const { data, error } = await db.from("results").select("*"); if (error) return notify(error.message, "error"); downloadCSV("results.csv", data); };
  byId("reportAssignments").onclick = async () => { const { data, error } = await db.from("judge_assignments").select("*"); if (error) return notify(error.message, "error"); downloadCSV("judge-assignments.csv", data); };
}
async function renderSettings() {
  const settings = await getRegistrationSettings();
  const content = byId("dashboardContent");
  content.innerHTML = `${panel("Settings", "Manage registration access and export a basic data backup")}
    ${moduleCard(`<div class="status-banner"><strong>Current Status: ${registrationStatusText(settings)}</strong><p>Deadline: ${settings?.registration_deadline ? formatDate(settings.registration_deadline) : "No deadline set"}</p></div><form id="settingsForm" class="management-form">${inputField("Registration Deadline", "registrationDeadline", "datetime-local", `value="${localDateTimeValue(settings?.registration_deadline)}"`)}<label class="checkbox-line"><input id="allowAfterDeadline" type="checkbox" ${settings?.allow_after_deadline ? "checked" : ""}> Allow registrations after deadline</label><button class="primary-button" type="submit">SAVE SETTINGS</button><p id="settingsMessage" class="form-message"></p></form><div class="button-row"><button id="openRegistration" class="secondary-button">OPEN REGISTRATION</button><button id="closeRegistration" class="danger-button">CLOSE REGISTRATION</button></div>`)}
    ${moduleCard(`<h2>Database Backup</h2><p>Download a JSON backup of the main application tables. Store it safely.</p><button id="backupButton" class="primary-button">DOWNLOAD BACKUP JSON</button>`)}`;
  byId("settingsForm").onsubmit = saveSettings;
  byId("openRegistration").onclick = () => setRegistrationStatus("open");
  byId("closeRegistration").onclick = () => setRegistrationStatus("closed");
  byId("backupButton").onclick = downloadBackup;
}
async function saveSettings(event) {
  event.preventDefault(); const deadlineValue = byId("registrationDeadline").value;
  const payload = { registration_deadline: deadlineValue ? new Date(deadlineValue).toISOString() : null, allow_after_deadline: byId("allowAfterDeadline").checked, updated_at: new Date().toISOString() };
  const { error } = await db.from("registration_settings").update(payload).eq("id", true);
  if (error) return setMessage(byId("settingsMessage"), error.message);
  setMessage(byId("settingsMessage"), "Settings saved.", true); await renderSettings();
}
async function setRegistrationStatus(status) {
  const { data: settings, error: readError } = await db.from("registration_settings").select("registration_deadline,allow_after_deadline").eq("id", true).single();
  if (readError) return notify(readError.message, "error");
  const deadlinePassed = settings.registration_deadline && Date.now() > new Date(settings.registration_deadline).getTime();
  const allow_after_deadline = status === "open" && deadlinePassed ? true : settings.allow_after_deadline;
  const { error } = await db.from("registration_settings").update({ registration_status: status, allow_after_deadline, updated_at: new Date().toISOString() }).eq("id", true);
  if (error) return notify(error.message, "error");
  notify(`Registration ${status}.`, "success"); await renderSettings();
}
async function downloadBackup() {
  const tables = ["teams", "profiles", "competitions", "participants", "registrations", "judge_assignments", "marks", "results", "team_points", "attendance", "registration_settings"];
  const backup = { created_at: new Date().toISOString(), project: "Miske Madeena 2026", tables: {} };
  for (const table of tables) {
    const { data, error } = await db.from(table).select("*");
    if (error) return notify(`Backup stopped at ${table}: ${error.message}`, "error");
    backup.tables[table] = data;
  }
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `miske-madeena-backup-${new Date().toISOString().slice(0,10)}.json`; a.click(); URL.revokeObjectURL(url);
  notify("Backup downloaded.", "success");
}

/* ------------------------- TEAM LEADER PORTAL ------------------------- */

async function showTeamLeaderPortal() {
  if (currentProfile?.role !== "team_leader" || !currentProfile.team_id) throw new Error("Team Leader access denied.");
  const teamId = currentProfile.team_id;
  const { data: team, error: teamError } = await db.from("teams").select("name").eq("id", teamId).single();
  if (teamError) throw teamError;
  document.body.innerHTML = `<main class="portal-shell"><header class="portal-header"><div><h1>MISKE MADEENA 2026</h1><p>KHADAM · TEAM LEADER PORTAL</p></div><div><strong>${esc(currentProfile.full_name || "Team Leader")}</strong><button id="tlLogout" class="secondary-button">LOG OUT</button></div></header><section class="portal-content"><div class="module-panel module-card"><p class="muted">YOUR TEAM</p><h2>${esc(team.name)}</h2><div id="tlRegistrationStatus"></div></div><section class="module-panel module-card"><h2>Participant Registration</h2><form id="tlParticipantForm" class="management-form">${inputField("Participant Name", "tlName", "text", "required")}${selectField("Category", "tlCategory", `<option value=\"\">Select category</option><option>Junior</option><option>Senior</option><option>General</option>`)}${inputField("Age", "tlAge", "number", "min=3 max=100 required")}${inputField("Class / Group", "tlClass", "text", "")}${inputField("Parent WhatsApp Number", "tlPhone", "tel", "")}${inputField("Participant Photo", "tlPhoto", "file", "accept=\"image/*\"")}<label>Select Competitions</label><div id="tlCompetitionChoices" class="choice-list">Select a category first.</div><button id="tlSubmit" class="primary-button" type="submit">REGISTER PARTICIPANT</button><p id="tlMessage" class="form-message"></p></form></section><section class="module-panel module-card"><div class="section-heading"><h2>Your Team Registrations</h2><input id="tlSearch" placeholder="Search name or chest number"></div><div id="tlParticipantList">Loading...</div></section></section></main>`;
  byId("tlLogout").onclick = logout;
  byId("tlCategory").onchange = () => loadParticipantCompetitionOptions("tlCategory", "tlCompetitionChoices", true);
  byId("tlParticipantForm").onsubmit = registerTeamParticipant;
  byId("tlSearch").oninput = filterTeamParticipantList;
  await refreshTeamLeaderRegistrationStatus();
  await loadTeamLeaderParticipants();
}
async function refreshTeamLeaderRegistrationStatus() {
  const settings = await getRegistrationSettings(); const open = isRegistrationOpen(settings);
  byId("tlRegistrationStatus").innerHTML = `<p class="${open ? "success-text" : "error-text"}">REGISTRATION ${registrationStatusText(settings)}</p><p>${settings?.registration_deadline ? `Deadline: ${formatDate(settings.registration_deadline)}` : "No deadline set"}</p>`;
  byId("tlSubmit").disabled = !open;
}
async function registerTeamParticipant(event) {
  event.preventDefault(); const button = byId("tlSubmit"); buttonBusy(button, true, "REGISTERING...");
  try {
    const settings = await getRegistrationSettings(); if (!isRegistrationOpen(settings)) throw new Error("Registration is closed.");
    const full_name = byId("tlName").value.trim(); const category = byId("tlCategory").value; const age = Number(byId("tlAge").value);
    const class_group = byId("tlClass").value.trim() || null; const parent_phone = byId("tlPhone").value.trim() || null; const photo = byId("tlPhoto").files[0];
    const selected = [...document.querySelectorAll('[name="chosenCompetitions"]:checked')].map(x => x.value);
    if (!full_name || !category || !Number.isInteger(age) || age < 3 || age > 100 || !selected.length) throw new Error("Complete all fields and select at least one competition.");
    if (category !== "General" && selected.length > 10) throw new Error("Junior and Senior participants can choose at most 10 competitions.");
    const { data: valid, error: compError } = await db.from("competitions").select("id").in("id", selected).eq("category", category).eq("is_active", true); if (compError) throw compError;
    if ((valid || []).length !== selected.length) throw new Error("One or more selected competitions are no longer available.");
    const id = crypto.randomUUID(); const photo_path = participantPhotoPath(photo, currentProfile.team_id, id);
    const { error: pError } = await db.from("participants").insert({ id, full_name, team_id: currentProfile.team_id, category, age, class_group, parent_phone, photo_path, approval_status: "pending", created_by: currentUser.id }); if (pError) throw pError;
    let photoWarning = "";
    if (photo && photo_path) {
      try { await uploadParticipantPhoto(photo, photo_path); }
      catch (uploadError) {
        photoWarning = ` Photo upload failed: ${uploadError.message}`;
        await db.from("participants").update({ photo_path: null }).eq("id", id);
      }
    }
    const registrations = selected.map(competition_id => ({ participant_id: id, competition_id, status: "pending" }));
    const { error: regError } = await db.from("registrations").insert(registrations); if (regError) throw regError;
    setMessage(byId("tlMessage"), `Registration submitted for admin review. Chest number is generated automatically.${photoWarning}`, true);
    byId("tlParticipantForm").reset(); byId("tlCompetitionChoices").textContent = "Select a category first.";
    await loadTeamLeaderParticipants();
  } catch (error) { setMessage(byId("tlMessage"), error.message); }
  finally { buttonBusy(button, false); await refreshTeamLeaderRegistrationStatus(); }
}
async function loadTeamLeaderParticipants() {
  const list = byId("tlParticipantList");
  const { data: people, error } = await db.from("participants").select("id,full_name,chest_number,category,age,approval_status,created_at").eq("team_id", currentProfile.team_id).order("created_at", { ascending: false });
  if (error) throw error;
  if (!people?.length) return list.innerHTML = `<p class="muted">No registrations yet.</p>`;
  list.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Chest No.</th><th>Name</th><th>Category</th><th>Age</th><th>Status</th></tr></thead><tbody>${people.map(p => `<tr data-tl-search="${esc(`${p.full_name} ${p.chest_number} ${p.category}`.toLowerCase())}"><td>${esc(p.chest_number || "—")}</td><td>${esc(p.full_name)}</td><td>${esc(p.category)}</td><td>${esc(p.age)}</td><td>${esc(p.approval_status)}</td></tr>`).join("")}</tbody></table></div>`;
}
function filterTeamParticipantList() {
  const q = byId("tlSearch").value.trim().toLowerCase();
  document.querySelectorAll("[data-tl-search]").forEach(row => row.style.display = row.dataset.tlSearch.includes(q) ? "" : "none");
}

/* ------------------------- PUBLIC QR RESULT VIEW ------------------------- */

async function showPublicResults(token) {
  document.body.innerHTML = `<main class="public-result-shell"><section class="module-panel module-card"><h1>MISKE MADEENA 2026</h1><p>Loading approved results...</p><div id="publicResultContent"></div></section></main>`;
  const target = byId("publicResultContent");
  const { data, error } = await db.rpc("get_public_results_by_token", { p_token: token });
  if (error) return target.innerHTML = `<p class="error-text">Unable to load results: ${esc(error.message)}</p>`;
  if (!data?.length) return target.innerHTML = `<p>No approved results are available for this QR code yet.</p>`;
  target.innerHTML = `<h2>Chest Number: ${esc(data[0].chest_number)}</h2><p>Category: ${esc(data[0].category)}</p><div class="table-wrap"><table><thead><tr><th>Competition</th><th>Total Marks</th><th>Position</th></tr></thead><tbody>${data.map(r => `<tr><td>${esc(r.competition_name)}</td><td>${esc(r.total_marks)}</td><td>${esc(r.position)}</td></tr>`).join("")}</tbody></table></div>`;
}

/* ------------------------- START ------------------------- */

restoreSession();


/* Escape text used on the public participant result page. */
function qrPosterEscape(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[char]);
}

/* =====================================================
   PUBLIC PARTICIPANT RESULTS PAGE
===================================================== */


/* =====================================================
   QADAM - PUBLIC STUDENT RESULT & OFFICIAL POSTER PORTAL
===================================================== */

async function renderQRPublicResults(participantId) {

    document.body.innerHTML = `
        <main style="
            min-height:100vh;
            background:#07111f;
            color:white;
            padding:25px 15px;
            font-family:Arial,sans-serif;
        ">
            <div style="max-width:900px;margin:auto;">

                <header style="
                    text-align:center;
                    padding:20px;
                    background:#122440;
                    border:1px solid #d6b56d;
                    border-radius:14px;
                ">
                    <h1 style="color:#d6b56d;margin:0;">
                        QADAM
                    </h1>
                    <h2>MISKE MADEENA</h2>
                    <p>STUDENT RESULT & OFFICIAL POSTER PORTAL</p>
                </header>

                <section id="qrPublicResultContent"
                    style="margin-top:22px;">
                    Loading your result...
                </section>

                <section style="
                    margin-top:30px;
                    background:#122440;
                    border:1px solid #d6b56d;
                    border-radius:14px;
                    padding:20px;
                ">
                    <h2 style="color:#d6b56d;">
                        OFFICIAL POSTERS
                    </h2>

                    <p>
                        View and download official posters
                        uploaded by the admin.
                    </p>

                    <div id="qrOfficialPosters">
                        Loading official posters...
                    </div>
                </section>

                <p style="
                    text-align:center;
                    color:#aaa;
                    margin-top:30px;
                ">
                    © MISKE MADEENA FEST
                </p>

            </div>
        </main>
    `;

    const box = byId("qrPublicResultContent");
    const posterBox = byId("qrOfficialPosters");

    try {

        if (
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
                .test(participantId)
        ) {
            throw new Error("Invalid participant QR code.");
        }

        /* LOAD APPROVED STUDENT RESULTS */

        const { data, error } = await db.rpc(
            "get_public_participant_results",
            {
                p_participant_id: participantId
            }
        );

        if (error) throw error;

        if (!data || !data.participant) {
            throw new Error(
                "Participant not found or not approved."
            );
        }

        const person = data.participant;
        const results = data.results || [];

        box.innerHTML = `
            <div style="
                background:#122440;
                border:1px solid #d6b56d;
                border-radius:14px;
                padding:22px;
            ">

                <h2>${qrPosterEscape(person.full_name)}</h2>

                <h1 style="color:#d6b56d;">
                    ${qrPosterEscape(person.chest_number)}
                </h1>

                <p>
                    Category:
                    ${qrPosterEscape(person.category)}
                </p>

            </div>

            <h2 style="color:#d6b56d;margin-top:30px;">
                MY APPROVED RESULTS
            </h2>

            ${results.length ? `
                <div style="overflow-x:auto;">
                    <table style="
                        width:100%;
                        border-collapse:collapse;
                        background:#122440;
                    ">
                        <thead>
                            <tr>
                                <th style="padding:12px;">Competition</th>
                                <th style="padding:12px;">Average</th>
                                <th style="padding:12px;">Position</th>
                                <th style="padding:12px;">Points</th>
                            </tr>
                        </thead>

                        <tbody>
                            ${results.map(r => `
                                <tr>
                                    <td style="padding:12px;">
                                        ${qrPosterEscape(r.competition)}
                                    </td>
                                    <td style="padding:12px;">
                                        ${Number(r.average_marks).toFixed(2)}
                                    </td>
                                    <td style="padding:12px;">
                                        ${r.position ?? "—"}
                                    </td>
                                    <td style="padding:12px;">
                                        ${Number(r.points).toFixed(2)}
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            ` : `
                <p>No approved results announced yet.</p>
            `}
        `;

    } catch (error) {

        box.textContent =
            "Unable to display results: " + error.message;
    }

    /* LOAD ADMIN-UPLOADED OFFICIAL POSTERS */

    try {

        const { data: posters, error: posterError } = await db
            .from("poster_templates")
            .select("id,title,storage_path,created_at")
            .order("created_at", { ascending: false });

        if (posterError) throw posterError;

        if (!posters || posters.length === 0) {

            posterBox.innerHTML = `
                <p>No official posters uploaded yet.</p>
            `;

            return;
        }

        const posterCards = await Promise.all(
            posters.map(async poster => {

                const { data: fileData, error: fileError } =
                    await db.storage
                        .from(POSTER_BUCKET)
                        .createSignedUrl(
                            poster.storage_path,
                            3600
                        );

                if (fileError || !fileData?.signedUrl) {
                    return `
                        <div style="
                            background:#1a2d49;
                            padding:15px;
                            border-radius:10px;
                        ">
                            <p>
                                ${qrPosterEscape(poster.title)}
                            </p>
                            <p>Poster temporarily unavailable.</p>
                        </div>
                    `;
                }

                const posterURL = fileData.signedUrl;

                return `
                    <div style="
                        background:#1a2d49;
                        border:1px solid #334c6d;
                        border-radius:12px;
                        padding:12px;
                        margin-bottom:18px;
                    ">

                        <h3>
                            ${qrPosterEscape(poster.title)}
                        </h3>

                        <a href="${posterURL}"
                           target="_blank"
                           rel="noopener noreferrer">

                            <img
                                src="${posterURL}"
                                alt="${qrPosterEscape(poster.title)}"
                                style="
                                    width:100%;
                                    max-height:450px;
                                    object-fit:contain;
                                    border-radius:8px;
                                    background:white;
                                "
                            >
                        </a>

                        <a
                            href="${posterURL}"
                            download
                            target="_blank"
                            rel="noopener noreferrer"
                            style="
                                display:inline-block;
                                margin-top:12px;
                                padding:12px 20px;
                                background:#d6b56d;
                                color:#07111f;
                                text-decoration:none;
                                font-weight:bold;
                                border-radius:7px;
                            "
                        >
                            DOWNLOAD POSTER
                        </a>

                    </div>
                `;
            })
        );

        posterBox.innerHTML = posterCards.join("");

    } catch (error) {

        posterBox.innerHTML = `
            <p style="color:#ff9999;">
                Unable to load official posters:
                ${qrPosterEscape(error.message)}
            </p>
        `;
    }
}