const $ = (id) => document.getElementById(id),
  el = (tag, value) => {
    const x = document.createElement(tag);
    x.textContent = value;
    return x;
  };
const base = "https://fgomaujsdblpzxhnnqrg.supabase.co",
  apikey = "sb_publishable_JOUqLZDnfGu_yCa6k6FVDQ_AYwpr72i";
let session,
  groups = [],
  previous = [],
  dates,
  month,
  busy = false;
const storageKey = "sururl.daydose.session";
function storedSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return saved?.refresh_token && saved.access_token ? saved : null;
  } catch {
    return null;
  }
}
function remember({ access_token, refresh_token, expires_at, user }) {
  session = { access_token, refresh_token, expires_at, id: user?.id };
  try {
    localStorage.setItem(storageKey, JSON.stringify(session));
  } catch {
    $("status").textContent =
      "Browser storage is unavailable. Sign-in will last for this tab only.";
  }
}
function forget() {
  session = null;
  try {
    localStorage.removeItem(storageKey);
  } catch {}
  location.reload();
}
async function renew(failedToken) {
  const update = async () => {
    const saved = storedSession();
    if (saved && saved.id === session.id) session = saved;
    if (
      failedToken
        ? session.access_token !== failedToken
        : session.expires_at > Date.now() / 1000 + 60
    )
      return;
    const token = session.refresh_token;
    const next = await api("/auth/v1/token?grant_type=refresh_token", {
      refresh_token: token,
    });
    if (session?.refresh_token === token) remember(next);
  };
  return navigator.locks
    ? navigator.locks.request(storageKey, update)
    : update();
}
async function api(path, data, retry = true) {
  const auth = path.startsWith("/auth");
  if (!auth && retry && !(session.expires_at > Date.now() / 1000 + 60))
    await renew();
  const token = session?.access_token;
  const headers = {
    apikey,
    "X-Client-Info": "daydose/1.2",
    "Content-Type": "application/json",
  };
  if (!auth) headers.Authorization = "Bearer " + session.access_token;
  const r = await fetch(base + path, {
    headers,
    method: data ? "POST" : "GET",
    body: JSON.stringify(data),
    cache: "no-store",
  });
  if (!auth && retry && r.status === 401) {
    await renew(token);
    return api(path, data, false);
  }
  if (data?.refresh_token && [400, 401, 403].includes(r.status)) {
    forget();
    throw Error("Session expired.");
  }
  if (!r.ok)
    throw Error(
      data?.refresh_token
        ? "Could not renew sign-in. Try Refresh."
        : auth
          ? "Sign-in failed. Check your DayDose email and password."
          : r.status === 401
            ? "Session expired. Sign out and back in."
            : "Request failed. Refresh to check for changes before trying again.",
    );
  return r.status === 204 || path.includes("/rpc/") ? null : r.json();
}
async function run(out, work) {
  if (busy) return;
  busy = true;
  out.textContent = "Working…";
  document.body.inert = true;
  edit.inert = true;
  try {
    await work();
    out.textContent = "";
  } catch (e) {
    out.textContent = e.message;
  } finally {
    busy = false;
    document.body.inert = false;
    edit.inert = false;
  }
}
$("login").onsubmit = (e) => {
  e.preventDefault();
  run(e.target.querySelector("output"), async () => {
    remember(
      await api("/auth/v1/token?grant_type=password", {
        email: $("email").value.trim(),
        password: $("password").value,
      }),
    );
    $("password").value = "";
    await showPlanner();
  });
};
async function showPlanner() {
  $("welcome").hidden = true;
  $("planner").hidden = $("logout").hidden = false;
  try {
    await refresh();
  } catch (e) {
    $("status").textContent = e.message;
  }
}
$("logout").onclick = () => {
  fetch(base + "/auth/v1/logout?scope=local", {
    method: "POST",
    keepalive: true,
    headers: { apikey, Authorization: "Bearer " + session.access_token },
  }).catch(() => {});
  forget();
};
window.addEventListener("storage", (e) => {
  if (e.key !== storageKey && e.key !== null) return;
  const saved = storedSession();
  if (!saved || !session || saved.id !== session.id) location.reload();
  else session = saved;
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
const labels = ["Morning", "Afternoon", "Night"];
const slot = (t) => (t < "12:00" ? 0 : t < "18:00" ? 1 : 2);
const periodOf = (r) => (r.reminder_time ? slot(r.reminder_time) : r.period);
const timeKey = (r) => r.reminder_time || labels[r.period];
const iso = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
const parse = (d) => new Date(d + "T12:00:00");
const fmt = (d) =>
  parse(d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const rangeText = ([a, b]) => fmt(a) + (a === b ? "" : " – " + fmt(b));
function ranges() {
  const spans = [];
  for (const d of [...dates].sort()) {
    const last = spans.at(-1),
      tomorrow = last && parse(last[1]);
    if (last) tomorrow.setDate(tomorrow.getDate() + 1);
    if (last && iso(tomorrow) === d) last[1] = d;
    else spans.push([d, d]);
  }
  return spans;
}
async function refresh() {
  const rows = [];
  for (;;) {
    const page = await api(
      "/rest/v1/surapk_medicines?select=*&order=start_date,reminder_time,id&limit=500&offset=" +
        rows.length,
    );
    rows.push(...page);
    if (page.length < 500) break;
  }
  const map = new Map();
  for (const r of rows) {
    const key = JSON.stringify([
      r.schedule_id || r.id,
      r.name,
      r.quantity,
      r.description,
      r.instruction,
    ]);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  }
  // Android can edit one reminder independently. Only combine complete schedules.
  groups = [...map.values()].flatMap((g) => {
    const times = new Set(g.map(timeKey)),
      spans = new Set(g.map((r) => [r.start_date, r.end_date].join()));
    const unique = new Set(
      g.map((r) => [r.start_date, r.end_date, timeKey(r)].join()),
    );
    return unique.size === g.length &&
      times.size * spans.size === g.length &&
      new Set(g.map(periodOf)).size === times.size
      ? [g]
      : g.map((r) => [r]);
  });
  render();
}
function render() {
  const box = $("entries");
  box.replaceChildren();
  for (const g of groups) {
    const r = g[0],
      type = r.instruction ? "Instruction" : "Medication";
    if ($("filter").selectedIndex && $("filter").value !== type) continue;
    const card = el("article", ""),
      badge = el("em", type),
      row = el("div", ""),
      edit = el("button", "Edit");
    if (r.instruction) badge.className = "task";
    row.className = "row";
    edit.onclick = () => openEntry(g);
    row.append(el("b", r.name), edit);
    card.append(badge, row);
    if (r.quantity) card.append(el("p", "Quantity: " + r.quantity));
    if (r.description) card.append(el("p", r.description));
    card.append(
      el(
        "p",
        [...new Set(g.map((x) => rangeText([x.start_date, x.end_date])))].join(
          " · ",
        ),
      ),
      el(
        "div",
        [
          ...new Set(
            g.map(
              (x) =>
                labels[periodOf(x)] +
                (x.reminder_time ? " " + x.reminder_time.slice(0, 5) : ""),
            ),
          ),
        ].join("   ·   "),
      ),
    );
    box.append(card);
  }
  if (!box.children.length)
    box.append(
      el("p", "No matching entries. Choose Add entry to get started."),
    );
}
$("refresh").onclick = () => run($("status"), refresh);
$("filter").onchange = render;
$("add").onclick = () => openEntry([]);
$("instruction").onchange = () => {
  $("title").placeholder = $("instruction").checked ? "Use Dial soap" : "";
};
function openEntry(g) {
  previous = g;
  const r = g[0];
  $("heading").textContent = r ? "Edit entry" : "Add entry";
  $("remove").hidden = !r;
  $("instruction").checked = !!r?.instruction;
  $("instruction").onchange();
  $("title").value = r?.name || "";
  $("quantity").value = r?.quantity || "";
  $("notes").value = r?.description || "";
  $("times").replaceChildren();
  labels.forEach((name, i) => {
    const row = g.find((x) => periodOf(x) === i),
      t = row?.reminder_time;
    const label = el("label", ""),
      check = el("input", ""),
      time = el("input", "");
    check.type = "checkbox";
    check.checked = !!row;
    time.type = "time";
    time.step = "any";
    time.value = t || "";
    time.required = true;
    time.min = ["00:00", "12:00", "18:00"][i];
    time.max = ["11:59:59", "17:59:59", "23:59:59"][i];
    time.setAttribute("aria-label", name + " time");
    const custom = el("input", "");
    custom.type = "checkbox";
    custom.setAttribute("aria-label", "Set " + name + " time");
    custom.checked = !!t;
    const toggle = el("label", "");
    toggle.append(custom, " Time");
    function updateTime() {
      time.disabled = time.hidden = !custom.checked;
      if (!custom.checked) time.value = "";
    }
    check.onchange = () => {
      if (!check.checked) custom.checked = false;
      updateTime();
    };
    custom.onchange = () => {
      if (custom.checked) check.checked = true;
      updateTime();
      if (custom.checked) time.focus();
    };
    updateTime();
    label.append(check, " " + name);
    const wrap = el("div", "");
    wrap.append(label, toggle, time);
    $("times").append(wrap);
  });
  dates = new Set();
  for (const x of g)
    for (
      let d = parse(x.start_date);
      iso(d) <= x.end_date;
      d.setDate(d.getDate() + 1)
    )
      dates.add(iso(d));
  month = r ? parse(r.start_date) : new Date();
  month.setDate(1);
  calendar();
  $("edit").querySelector("output").textContent = "";
  $("editor").showModal();
  $("editor").scrollTop = 0;
}
function calendar() {
  $("count").textContent = dates.size + " dates selected";
  $("month").textContent = month.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  $("chosen").textContent =
    ranges().map(rangeText).join(" · ") ||
    "Select any dates, including across months.";
  const box = $("days");
  box.replaceChildren();
  for (const s of "Su Mo Tu We Th Fr Sa".split(" ")) box.append(el("span", s));
  for (let i = 0; i < month.getDay(); i++) box.append(el("span", ""));
  for (
    let d = new Date(month);
    d.getMonth() === month.getMonth();
    d.setDate(d.getDate() + 1)
  ) {
    const key = iso(d),
      b = el("button", d.getDate());
    b.type = "button";
    b.setAttribute("aria-label", fmt(key));
    b.setAttribute("aria-pressed", dates.has(key));
    b.onclick = () => {
      dates.has(key) ? dates.delete(key) : dates.add(key);
      calendar();
      box
        .querySelectorAll("button")
        [parse(key).getDate() - 1].focus({ preventScroll: true });
    };
    box.append(b);
  }
}
$("prev").onclick = () => {
  month.setMonth(month.getMonth() - 1);
  calendar();
};
$("next").onclick = () => {
  month.setMonth(month.getMonth() + 1);
  calendar();
};
$("clear").onclick = () => {
  dates.clear();
  calendar();
};
$("cancel").onclick = () => $("editor").close();
$("editor").oncancel = (e) => {
  if (busy) e.preventDefault();
};
function save(replacement) {
  run($("edit").querySelector("output"), async () => {
    await api("/rest/v1/rpc/daydose_save", { previous, replacement });
    $("editor").close();
    groups = [];
    $("entries").replaceChildren();
    $("filter").selectedIndex = 0;
    try {
      await refresh();
      $("status").textContent = "";
    } catch (e) {
      $("status").textContent = "Change saved. Refresh to reload.";
    }
  });
}
$("remove").onclick = () => {
  if (confirm("Delete this entire entry and its checkmarks from DayDose?"))
    save([]);
};
$("edit").onsubmit = (e) => {
  e.preventDefault();
  const name = $("title").value.trim(),
    times = [...$("times").children].flatMap((wrap, period) => {
      const [check, custom, time] = wrap.querySelectorAll("input");
      return check.checked
        ? [custom.checked ? { reminder_time: time.value } : { period }]
        : [];
    });
  if (!name || !dates.size || !times.length) {
    $("edit").querySelector("output").textContent =
      "Enter a name, select dates and choose at least one period.";
    return;
  }
  if (
    previous.some((r) =>
      r.checked_days.some(
        (d) => !dates.has(d) || !times.some((t) => periodOf(t) === periodOf(r)),
      ),
    ) &&
    !confirm(
      "This change removes checked reminders and their checkmarks. Continue?",
    )
  )
    return;
  save(
    ranges().flatMap(([start_date, end_date]) =>
      times.map((selection) => ({
        name,
        start_date,
        end_date,
        ...selection,
        quantity: $("quantity").value.trim() || null,
        description: $("notes").value,
        instruction: $("instruction").checked,
      })),
    ),
  );
};
session = storedSession();
if (session) run($("login").querySelector("output"), showPlanner);
else $("welcome").hidden = false;
