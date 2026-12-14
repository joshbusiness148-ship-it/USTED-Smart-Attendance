
(() => {
  "use strict";

  const cfg = window.SMARTATTEND_CONFIG || {};

  const ready =
    cfg.SUPABASE_URL &&
    cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("YOUR_") &&
    !cfg.SUPABASE_ANON_KEY.includes("YOUR_");

  const $ = id => document.getElementById(id);

  const loginView = $("login-view");
  const dashboard = $("dashboard-view");

  let db;
  let currentUser;
  let latestLink = "";
  let selectedSession = null;
  let selectedRows = [];

  function feedback(id, text, kind = "info") {
    const el = $(id);
    if (!el) return;

    el.textContent = text;
    el.className = `feedback ${kind}`;
    el.classList.remove("hidden");
  }

  function hide(id) {
    const el = $(id);
    if (el) el.classList.add("hidden");
  }

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  }

  function localDate() {
    const d = new Date();

    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  $("session-date").value = localDate();

  if (!ready) {
    feedback(
      "login-feedback",
      "Setup required: add your Supabase URL and anon key in config.js, then reload this page.",
      "error"
    );
    return;
  }

  if (!window.supabase) {
    feedback(
      "login-feedback",
      "Supabase library failed to load. Check your internet connection and reload.",
      "error"
    );
    return;
  }

  db = window.supabase.createClient(
    cfg.SUPABASE_URL,
    cfg.SUPABASE_ANON_KEY
  );

  // ADMIN LOGIN
  $("login-form").addEventListener("submit", async e => {
    e.preventDefault();
    hide("login-feedback");

    try {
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

    } catch (error) {
      console.error(error);
      feedback("login-feedback", "Login failed. Please try again.", "error");
    }
  });

  // LOGOUT
  $("logout-btn").addEventListener("click", async () => {
    await db.auth.signOut();
    location.reload();
  });

  // REFRESH DASHBOARD
  $("refresh-btn").addEventListener("click", loadDashboard);

  // CHECK ADMIN ACCESS
  async function showDashboard() {
    const { data: profile, error } = await db
      .from("profiles")
      .select("role")
      .eq("id", currentUser.id)
      .maybeSingle();

    if (error || !profile || profile.role !== "admin") {
      await db.auth.signOut();

      feedback(
        "login-feedback",
        "This account is not registered as an administrator. Ask the project owner to grant admin access in Supabase.",
        "error"
      );

      return;
    }

    loginView.classList.add("hidden");
    dashboard.classList.remove("hidden");

    $("logout-btn").classList.remove("hidden");
    $("admin-email").textContent = currentUser.email || "";

    await loadDashboard();
  }

  // LOAD DASHBOARD DATA
  async function loadDashboard() {
    try {
      const [sessionsRes, studentsRes, attendanceRes] = await Promise.all([
        db.from("attendance_sessions")
          .select("*")
          .order("created_at", { ascending: false }),

        db.from("students")
          .select("id", { count: "exact", head: true }),

        db.from("attendance_records")
          .select("id", { count: "exact", head: true })
      ]);

      if (sessionsRes.error) {
        console.error(sessionsRes.error);
        feedback("create-feedback", sessionsRes.error.message, "error");
        return;
      }

      const sessions = sessionsRes.data || [];

      $("stat-sessions").textContent = sessions.length;
      $("stat-students").textContent = studentsRes.count ?? "—";
      $("stat-attendance").textContent = attendanceRes.count ?? "—";

      const ids = sessions.map(s => s.id);
      const counts = {};

      if (ids.length) {
        const { data: rows, error } = await db
          .from("attendance_records")
          .select("session_id")
          .in("session_id", ids);

        if (error) console.error(error);

        (rows || []).forEach(r => {
          counts[r.session_id] = (counts[r.session_id] || 0) + 1;
        });
      }

      $("sessions-table").innerHTML = sessions.length
        ? sessions.map(s => {
            const active = s.is_open && new Date(s.expires_at) > new Date();

            return `<tr>
              <td>
                <strong>${esc(s.class_name)}</strong>
                <small>${esc(s.topic || "No topic supplied")}</small>
              </td>
              <td>${esc(s.lecturer_name)}</td>
              <td>${new Date(s.session_date + "T00:00:00").toLocaleDateString()}</td>
              <td>
                <span class="pill ${active ? "pill-green" : "pill-grey"}">
                  ${active ? "Open" : "Closed"}
                </span>
              </td>
              <td>${counts[s.id] || 0}</td>
              <td class="actions-cell">
                <button class="table-btn" data-view="${s.id}">View</button>
                ${active ? `<button class="table-btn danger-text" data-close="${s.id}">Close</button>` : ""}
                <button class="table-btn" data-qr="${s.id}">QR</button>
              </td>
            </tr>`;
          }).join("")
        : `<tr><td colspan="6" class="empty-cell">No sessions yet. Create your first attendance session above.</td></tr>`;

      $("sessions-table").querySelectorAll("[data-view]").forEach(b => {
        b.addEventListener("click", () =>
          viewRecords(b.dataset.view, sessions)
        );
      });

      $("sessions-table").querySelectorAll("[data-close]").forEach(b => {
        b.addEventListener("click", () =>
          closeSession(b.dataset.close)
        );
      });

      $("sessions-table").querySelectorAll("[data-qr]").forEach(b => {
        b.addEventListener("click", () =>
          showQrForSession(b.dataset.qr, sessions)
        );
      });

    } catch (error) {
      console.error("Dashboard loading error:", error);
      feedback("create-feedback", "Could not load dashboard information.", "error");
    }
  }

  // CREATE ATTENDANCE SESSION
  $("session-form").addEventListener("submit", async e => {
    e.preventDefault();
    hide("create-feedback");

    const className = $("class-name").value.trim();
    const lecturer = $("lecturer-name").value.trim();
    const date = $("session-date").value;
    const duration = Number($("duration").value);

    if (!className || !lecturer || !date || !duration) {
      feedback("create-feedback", "Please complete all required fields.", "error");
      return;
    }

    if (!currentUser) {
      feedback("create-feedback", "Please sign in again.", "error");
      return;
    }

    try {
      if (!crypto.randomUUID) {
        throw new Error("Your browser does not support secure session creation. Please use an updated browser.");
      }

      const token = crypto.randomUUID();
      const expires = new Date(Date.now() + duration * 60000).toISOString();

      const { data, error } = await db
        .from("attendance_sessions")
        .insert({
          class_name: className,
          lecturer_name: lecturer,
          topic: $("topic").value.trim() || null,
          session_date: date,
          expires_at: expires,
          token,
          created_by: currentUser.id,
          is_open: true
        })
        .select()
        .single();

      if (error) {
        feedback("create-feedback", error.message, "error");
        return;
      }

      $("session-form").reset();
      $("session-date").value = localDate();
      $("duration").value = "120";

      await loadDashboard();
      await renderQr(data);

    } catch (error) {
      console.error("Session creation error:", error);
      feedback("create-feedback", error.message || "Could not create session.", "error");
    }
  });

  // GENERATE QR CODE USING QRCODE.JS
  function renderQr(session) {
    try {
      selectedSession = session;

      const QRCodeLibrary = window.QRCode;

      // Check whether the QR library loaded correctly
      if (typeof QRCodeLibrary !== "function") {
        throw new Error(
          "The QR Code library could not load. Check your internet connection and reload the dashboard."
        );
      }

      const container = $("qr-canvas");

      if (!container) {
        throw new Error("QR display area was not found in admin.html.");
      }

      // Build the student attendance link
      const basePath = location.pathname.replace(/admin\.html$/, "");

      latestLink =
        `${location.origin}${basePath}?session=${encodeURIComponent(session.id)}&token=${encodeURIComponent(session.token)}`;

      // Display QR section
      $("qr-placeholder").classList.add("hidden");
      $("qr-result").classList.remove("hidden");

      $("qr-session-title").textContent =
        `${session.class_name} • ${session.lecturer_name}`;

      $("qr-expiry").textContent =
        `Valid until ${new Date(session.expires_at).toLocaleString()}`;

      // Remove any previous QR code
      container.innerHTML = "";

      // Generate QR code
      new QRCodeLibrary(container, {
        text: latestLink,
        width: 240,
        height: 240,
        colorDark: "#3f2b20",
        colorLight: "#ffffff",
        correctLevel: QRCodeLibrary.CorrectLevel.H
      });

      hide("create-feedback");

    } catch (error) {
      console.error("QR generation error:", error);
      feedback("create-feedback", error.message, "error");
    }
  }

  // SHOW QR FOR AN EXISTING SESSION
  function showQrForSession(id, sessions) {
    const session = sessions.find(s => s.id === id);

    if (!session) return;

    if (!session.is_open || new Date(session.expires_at) <= new Date()) {
      feedback(
        "create-feedback",
        "This session is closed or expired. Its QR code can no longer be used.",
        "error"
      );
      return;
    }

    renderQr(session);

    $("qr-result").scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }

  // DOWNLOAD QR CODE
  $("download-qr").addEventListener("click", () => {
    const container = $("qr-canvas");

    if (!container || !latestLink) {
      feedback("create-feedback", "Generate a QR code before downloading.", "error");
      return;
    }

    const canvas = container.querySelector("canvas");
    const image = container.querySelector("img");

    let imageUrl = "";

    if (canvas) {
      imageUrl = canvas.toDataURL("image/png");
    } else if (image && image.src) {
      imageUrl = image.src;
    }

    if (!imageUrl) {
      feedback("create-feedback", "The QR image is not ready yet. Please try again.", "error");
      return;
    }

    const link = document.createElement("a");
    link.download = "USTED-Smart-Attendance-QR.png";
    link.href = imageUrl;
    link.click();
  });

  // COPY ATTENDANCE LINK
  $("copy-link").addEventListener("click", async () => {
    if (!latestLink) {
      feedback("create-feedback", "Generate a QR code first.", "error");
      return;
    }

    try {
      await navigator.clipboard.writeText(latestLink);

      $("copy-link").textContent = "Copied!";

      setTimeout(() => {
        $("copy-link").textContent = "Copy link";
      }, 1600);

    } catch (error) {
      console.error(error);

      feedback(
        "create-feedback",
        "Copy was blocked by the browser. You can download the QR code instead.",
        "error"
      );
    }
  });

  // CLOSE SESSION
  async function closeSession(id) {
    if (!confirm("Close this attendance session? Students will no longer be able to check in.")) {
      return;
    }

    const { error } = await db
      .from("attendance_sessions")
      .update({ is_open: false })
      .eq("id", id);

    if (error) {
      alert(error.message);
    } else {
      await loadDashboard();
    }
  }

  // VIEW ATTENDANCE RECORDS
  async function viewRecords(id, sessions) {
    const session = sessions.find(s => s.id === id);

    if (!session) return;

    selectedSession = session;

    $("records-title").textContent =
      `${session.class_name} — ${session.session_date}`;

    const { data, error } = await db
      .from("attendance_records")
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
          `<tr>
            <td>${esc(r.name)}</td>
            <td>${esc(r.index)}</td>
            <td>${esc(r.time)}</td>
          </tr>`
        ).join("")
      : `<tr><td colspan="3" class="empty-cell">No attendance records for this session yet.</td></tr>`;

    $("records-section").classList.remove("hidden");

    $("records-section").scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  // EXPORT ATTENDANCE TO CSV
  $("export-btn").addEventListener("click", () => {
    if (!selectedRows.length) {
      alert("There are no records to export.");
      return;
    }

    const csv = [
      ["Student name", "Index number", "Time recorded"],
      ...selectedRows.map(r => [r.name, r.index, r.time])
    ]
      .map(row =>
        row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")
      )
      .join("\r\n");

    const blob = new Blob(
      [csv],
      { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;

    link.download =
      `USTED-Smart-Attendance-${(selectedSession?.class_name || "attendance").replace(/[^a-z0-9]+/gi, "-")}.csv`;

    link.click();

    URL.revokeObjectURL(url);
  });

  // RESTORE EXISTING LOGIN SESSION
  db.auth.getSession().then(async ({ data, error }) => {
    if (error) {
      console.error(error);
      return;
    }

    if (data.session) {
      currentUser = data.session.user;
      await showDashboard();
    }
  });

})();
