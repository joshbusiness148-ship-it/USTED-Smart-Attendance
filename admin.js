
(() => {
  const cfg = window.SMARTATTEND_CONFIG || {};
  const ready = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("YOUR_") && !cfg.SUPABASE_ANON_KEY.includes("YOUR_");

  const $ = id => document.getElementById(id);
  const loginView = $("login-view");
  const dashboard = $("dashboard-view");

  let db, currentUser, latestLink = "", selectedSession = null, selectedRows = [];

  function feedback(id, text, kind = "info") {
    const el = $(id);
    el.textContent = text;
    el.className = `feedback ${kind}`;
    el.classList.remove("hidden");
  }

  function hide(id) {
    $(id).classList.add("hidden");
  }

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function localDate() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }

  $("session-date").value = localDate();

  if (!ready) {
    feedback("login-feedback", "Setup required: add your Supabase URL and anon key in config.js, then reload this page.", "error");
    return;
  }

  db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  $("login-form").addEventListener("submit", async e => {
    e.preventDefault();
    hide("login-feedback");

    const { data, error } = await db.auth.signInWithPassword({
      email: $("email").value.trim(),
      password: $("password").value
    });

    if (error) {
      feedback("login-feedback", error.message, "error");
      return;
    }

    currentUser = data.user;
    await showDashboard();
  });

  $("logout-btn").addEventListener("click", async () => {
    await db.auth.signOut();
    location.reload();
  });

  $("refresh-btn").addEventListener("click", loadDashboard);

  async function showDashboard() {
    const { data: profile, error } = await db.from("profiles")
      .select("role")
      .eq("id", currentUser.id)
      .maybeSingle();

    if (error || !profile || profile.role !== "admin") {
      await db.auth.signOut();
      feedback("login-feedback", "This account is not registered as an administrator. Ask the project owner to grant admin access in Supabase.", "error");
      return;
    }

    loginView.classList.add("hidden");
    dashboard.classList.remove("hidden");
    $("logout-btn").classList.remove("hidden");
    $("admin-email").textContent = currentUser.email || "";

    await loadDashboard();
  }

  async function loadDashboard() {
    const [sessionsRes, studentsRes, attendanceRes] = await Promise.all([
      db.from("attendance_sessions").select("*").order("created_at", { ascending: false }),
      db.from("students").select("id", { count: "exact", head: true }),
      db.from("attendance_records").select("id", { count: "exact", head: true })
    ]);

    if (sessionsRes.error) {
      console.error(sessionsRes.error);
      return;
    }

    const sessions = sessionsRes.data || [];

    $("stat-sessions").textContent = sessions.length;
    $("stat-students").textContent = studentsRes.count ?? "—";
    $("stat-attendance").textContent = attendanceRes.count ?? "—";

    const ids = sessions.map(s => s.id);
    let counts = {};

    if (ids.length) {
      const { data: rows } = await db.from("attendance_records")
        .select("session_id")
        .in("session_id", ids);

      (rows || []).forEach(r => {
        counts[r.session_id] = (counts[r.session_id] || 0) + 1;
      });
    }

    $("sessions-table").innerHTML = sessions.length
      ? sessions.map(s => {
          const active = s.is_open && new Date(s.expires_at) > new Date();

          return `<tr>
            <td><strong>${esc(s.class_name)}</strong><small>${esc(s.topic || "No topic supplied")}</small></td>
            <td>${esc(s.lecturer_name)}</td>
            <td>${new Date(s.session_date + "T00:00:00").toLocaleDateString()}</td>
            <td><span class="pill ${active ? "pill-green" : "pill-grey"}">${active ? "Open" : "Closed"}</span></td>
            <td>${counts[s.id] || 0}</td>
            <td class="actions-cell">
              <button class="table-btn" data-view="${s.id}">View</button>
              ${active ? `<button class="table-btn danger-text" data-close="${s.id}">Close</button>` : ""}
              <button class="table-btn" data-qr="${s.id}">QR</button>
            </td>
          </tr>`;
        }).join("")
      : `<tr><td colspan="6" class="empty-cell">No sessions yet. Create your first attendance session above.</td></tr>`;

    $("sessions-table").querySelectorAll("[data-view]").forEach(b =>
      b.addEventListener("click", () => viewRecords(b.dataset.view, sessions))
    );

    $("sessions-table").querySelectorAll("[data-close]").forEach(b =>
      b.addEventListener("click", () => closeSession(b.dataset.close))
    );

    $("sessions-table").querySelectorAll("[data-qr]").forEach(b =>
      b.addEventListener("click", () => showQrForSession(b.dataset.qr, sessions))
    );
  }

  $("session-form").addEventListener("submit", async e => {
    e.preventDefault();
    hide("create-feedback");

    const className = $("class-name").value.trim();
    const lecturer = $("lecturer-name").value.trim();
    const date = $("session-date").value;
    const duration = Number($("duration").value);

    if (!className || !lecturer || !date) return;

    const token = crypto.randomUUID();
    const expires = new Date(Date.now() + duration * 60000).toISOString();

    const { data, error } = await db.from("attendance_sessions").insert({
      class_name: className,
      lecturer_name: lecturer,
      topic: $("topic").value.trim() || null,
      session_date: date,
      expires_at: expires,
      token,
      created_by: currentUser.id,
      is_open: true
    }).select().single();

    if (error) {
      feedback("create-feedback", error.message, "error");
      return;
    }

    $("session-form").reset();
    $("session-date").value = localDate();
    $("duration").value = "120";

    await loadDashboard();
    await renderQr(data);
  });

  // QR CODE GENERATION
  async function renderQr(session) {
    try {
      selectedSession = session;

      if (typeof QRCode === "undefined" || typeof QRCode.toCanvas !== "function") {
        throw new Error("QR library is not loaded. Check the QRCode script in admin.html.");
      }

      const canvas = $("qr-canvas");

      if (!canvas) {
        throw new Error("QR canvas element was not found in admin.html.");
      }

      latestLink = `${location.origin}${location.pathname.replace(/admin\.html$/, "")}?session=${encodeURIComponent(session.id)}&token=${encodeURIComponent(session.token)}`;

      $("qr-placeholder").classList.add("hidden");
      $("qr-result").classList.remove("hidden");

      $("qr-session-title").textContent =
        `${session.class_name} • ${session.lecturer_name}`;

      $("qr-expiry").textContent =
        `Valid until ${new Date(session.expires_at).toLocaleString()}`;

      await QRCode.toCanvas(canvas, latestLink, {
        width: 240,
        margin: 2,
        color: {
          dark: "#3f2b20",
          light: "#ffffff"
        }
      });

    } catch (error) {
      console.error("QR generation error:", error);
      feedback("create-feedback", error.message, "error");
    }
  }

  async function showQrForSession(id, sessions) {
    const s = sessions.find(x => x.id === id);
    if (!s) return;

    if (!s.is_open || new Date(s.expires_at) <= new Date()) {
      feedback("create-feedback", "This session is closed or expired. Its QR code can no longer be used.", "error");
      return;
    }

    await renderQr(s);
    $("qr-result").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  $("download-qr").addEventListener("click", () => {
    const canvas = $("qr-canvas");

    if (!canvas || !canvas.toDataURL) {
      feedback("create-feedback", "Generate a QR code before downloading.", "error");
      return;
    }

    const a = document.createElement("a");
    a.download = "USTED-Smart-Attendance-session-QR.png";
    a.href = canvas.toDataURL("image/png");
    a.click();
  });

  $("copy-link").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(latestLink);
      $("copy-link").textContent = "Copied!";
      setTimeout(() => $("copy-link").textContent = "Copy link", 1600);
    } catch {
      feedback("create-feedback", "Copy was blocked by the browser. You can download the QR code instead.", "error");
    }
  });

  async function closeSession(id) {
    if (!confirm("Close this attendance session? Students will no longer be able to check in.")) return;

    const { error } = await db.from("attendance_sessions")
      .update({ is_open: false })
      .eq("id", id);

    if (error) alert(error.message);
    else await loadDashboard();
  }

  async function viewRecords(id, sessions) {
    const s = sessions.find(x => x.id === id);
    if (!s) return;

    selectedSession = s;
    $("records-title").textContent = `${s.class_name} — ${s.session_date}`;

    const { data, error } = await db.from("attendance_records")
      .select("created_at, students(full_name,index_number)")
      .eq("session_id", id)
      .order("created_at", { ascending: true });

    if (error) {
      alert(error.message);
      return;
    }

    selectedRows = (data || []).map(r => ({
      name: r.students?.full_name || "",
      index: r.students?.index_number || "",
      time: new Date(r.created_at).toLocaleString()
    }));

    $("records-table").innerHTML = selectedRows.length
      ? selectedRows.map(r =>
          `<tr><td>${esc(r.name)}</td><td>${esc(r.index)}</td><td>${esc(r.time)}</td></tr>`
        ).join("")
      : `<tr><td colspan="3" class="empty-cell">No attendance records for this session yet.</td></tr>`;

    $("records-section").classList.remove("hidden");
    $("records-section").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  $("export-btn").addEventListener("click", () => {
    if (!selectedRows.length) {
      alert("There are no records to export.");
      return;
    }

    const csv = [
      ["Student name", "Index number", "Time recorded"],
      ...selectedRows.map(r => [r.name, r.index, r.time])
    ].map(row =>
      row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")
    ).join("\r\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");

    a.href = url;
    a.download = `USTED-Smart-Attendance-${(selectedSession?.class_name || "attendance").replace(/[^a-z0-9]+/gi, "-")}.csv`;
    a.click();

    URL.revokeObjectURL(url);
  });

  db.auth.getSession().then(async ({ data }) => {
    if (data.session) {
      currentUser = data.session.user;
      await showDashboard();
    }
  });

})();
