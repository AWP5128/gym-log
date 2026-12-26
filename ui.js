// Helpers for building and wiring screens. The first group builds HTML text (no browser needed,
// so it can be tested). The second group works on the page.

// ---------- HTML text ----------
export const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// <option> tags for a list of values. fmt turns a value into its label.
export const optionsHtml = (values, selected, fmt = String) =>
  values.map((v) => '<option value="' + v + '"' + (v === selected ? " selected" : "") + ">" + fmt(v) + "</option>").join("");

export const selectHtml = (id, inner, cls = "") =>
  "<select" + (cls ? ' class="' + cls + '"' : "") + ' id="' + id + '">' + inner + "</select>";

export const field = (id, label, control) => '<label for="' + id + '">' + label + "</label>" + control;

export const numField = (id, label, value, placeholder = "") =>
  field(
    id,
    label,
    '<input class="field" id="' + id + '" type="number" inputmode="decimal" step="any" min="0" value="' +
      (value ?? "") + '" placeholder="' + placeholder + '">'
  );

export const cols = (a, b) => '<div class="two"><div>' + a + "</div><div>" + b + "</div></div>";
export const box = (title, inner) => '<div class="panel"><strong>' + title + "</strong>" + inner + "</div>";
export const muted = (html, extra = "") => '<div class="muted' + (extra ? " " + extra : "") + '">' + html + "</div>";
export const ghostBtn = (id, html, extra = "") =>
  '<button class="ghost' + (extra ? " " + extra : "") + '" id="' + id + '">' + html + "</button>";
// The header of every screen below a tab: a back chevron and the title. A custom back label ("Back without saving") becomes a short note under the title.
export const subHead = (title, label = "Back") =>
  '<div class="head top subscreen"><div class="headrow"><button class="back" id="back" aria-label="' + label + '">&lsaquo;</button><h1>' + title + "</h1></div>" +
  (/^Back \w/.test(label) ? '<div class="headnote">' + label.replace(/^Back /, "Back leaves ") + "</div>" : "") + "</div>";

// ---------- Icons and the bottom tabs ----------
const ICONS = {
  home: "M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z", dumb: "M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12",
  chart: "M5 20V11M12 20V4M19 20v-6M2 20h20", act: "M3 12h4l3-8 4 16 3-8h4", person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 3.5-6 8-6s8 2 8 6",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2", plus: "M12 5v14M5 12h14",
  trophy: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H4v2a3 3 0 0 0 3 3M16 6h4v2a3 3 0 0 1-3 3M12 13v4M8 20h8M10 17h4",
  target: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 11.2a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6z",
};
export const icon = (name) => '<svg class="ic" viewBox="0 0 24 24"><path d="' + ICONS[name] + '"/></svg>';
// The five tabs along the bottom: [id, label, icon].
export const TABS = [["home", "Home", "home"], ["train", "Training", "dumb"], ["activities", "Activities", "act"], ["progress", "Progress", "chart"], ["settings", "Settings", "person"]];
export const tabsHtml = (active) =>
  '<nav class="tabs" id="tabs">' + TABS.map(([id, label, ic]) => '<button data-tab="' + id + '"' + (id === active ? ' class="on"' : "") + ">" + icon(ic) + "<span>" + label + "</span></button>").join("") + "</nav>";

// ---------- Forms described as data ----------
// A form is a list of fields, shown from a draft object d (the draft holds what has been typed or chosen).
//   { key, label, type: "text" | "number" | "select" | "choice" | "note" | "textarea", placeholder?, rows?,
//     options?: [[value, label], ...] or (d) => [...]     for select and choice
//     show?: (d) => boolean                              leave the field out when false
//     text?: string or (d) => string                     the words of a note (small: false for normal size)
//     isActive?: (d, value) => boolean                   which choice is lit (default: d[key] === value)
//     onChange?: (d, value) => void                      extra changes when it is picked or typed
//     redraw?: true                                      show the screen again after a select or choice changes }
// Two layout types hold other fields: { type: "group", title, fields } is a titled box and
// { type: "pair", fields: [a, b] } puts two fields side by side. Both can have show.
// formHtml builds the text (so it can be tested); bindForm wires the page: it keeps d up to date and calls redraw().
const optionsOf = (f, d) => (typeof f.options === "function" ? f.options(d) : f.options || []);
const visible = (fields, d) => fields.filter((f) => !f.show || f.show(d));
// The fields that hold a value, with groups and pairs opened up.
const leaves = (fields, d) => visible(fields, d).flatMap((f) => (f.type === "group" || f.type === "pair" ? leaves(f.fields, d) : [f]));

export function formHtml(fields, d, prefix = "fm_") {
  return visible(fields, d).map((f) => {
    const id = prefix + f.key;
    const value = d[f.key] ?? "";
    if (f.type === "group") return box(esc(f.title), formHtml(f.fields, d, prefix));
    if (f.type === "pair") { const [a, b] = f.fields; return cols(formHtml([a], d, prefix), formHtml([b], d, prefix)); }
    if (f.type === "note") return muted(esc(typeof f.text === "function" ? f.text(d) : f.text), f.small === false ? "" : "small");
    if (f.type === "number") return numField(id, esc(f.label), value, f.placeholder || "");
    if (f.type === "textarea") return field(id, esc(f.label), '<textarea class="field" id="' + id + '" rows="' + (f.rows || 3) + '">' + esc(value) + "</textarea>");
    if (f.type === "select") {
      const inner = optionsOf(f, d).map(([v, label]) => '<option value="' + esc(v) + '"' + (String(v) === String(d[f.key] ?? "") ? " selected" : "") + ">" + esc(label) + "</option>").join("");
      return field(id, esc(f.label), selectHtml(id, inner, "field"));
    }
    if (f.type === "choice") return "<label>" + esc(f.label) + '</label><div class="choices" id="' + id + '"></div>';
    return field(id, esc(f.label), '<input class="field" id="' + id + '" type="text"' + (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : "") + ' value="' + esc(value) + '">');
  }).join("");
}

export function bindForm(fields, d, redraw, prefix = "fm_") {
  for (const f of leaves(fields, d)) {
    const id = prefix + f.key;
    const changed = (v) => { d[f.key] = v; f.onChange?.(d, v); if (f.redraw) redraw(); };
    if (f.type === "text" || f.type === "number" || f.type === "textarea") $(id).oninput = (ev) => changed(ev.target.value);
    else if (f.type === "select") $(id).onchange = (ev) => changed(ev.target.value);
    else if (f.type === "choice") {
      addChoices(id, optionsOf(f, d).map(([v, label]) => [label, f.isActive ? f.isActive(d, v) : d[f.key] === v, () => { changed(v); if (!f.redraw) redraw(); }]));
    }
  }
}

// ---------- Lists and chips described as data ----------
// blocks() gives one screen a small kit. Each helper returns the html of a block AND remembers how to wire it, so the
// holder id is written once and a block cannot be wired without being on the page. Call bind() after app.innerHTML is set.
//   items(id, rows)                  big buttons: rows are [html, onclick]
//   chips(id, rows, cls, style)      choice buttons: rows are [label, active, onclick]; cls and style are for the holder
//   cards(id, rows)                  a name with a small line under it and chip buttons beside it:
//                                    rows are { title, sub (html), actions: [[label, onclick], ...] }
export function blocks() {
  const todo = [];
  return {
    items(id, rows) {
      todo.push(() => addItems(id, rows));
      return '<div id="' + id + '"></div>';
    },
    chips(id, rows, cls = "choices", style = "") {   // style: a helper class like "mt8", or (for the report filter grid) raw css containing ":"
      todo.push(() => addChoices(id, rows));
      const raw = style.includes(":");
      return '<div class="' + cls + (style && !raw ? " " + style : "") + '" id="' + id + '"' + (raw ? ' style="' + style + '"' : "") + "></div>";
    },
    cards(id, rows) {
      todo.push(() => rows.forEach((r, i) => r.actions.forEach(([, onclick], n) => { $(id + "_" + i + "_" + n).onclick = onclick; })));
      return rows.map((r, i) =>
        '<div class="cardhead mt10"><div>' + esc(r.title) +
        "<small>" + r.sub + "</small></div>" +
        '<span class="nowrap">' + r.actions.map(([label], n) => '<button class="chip" id="' + id + "_" + i + "_" + n + '">' + label + "</button>").join(" ") + "</span></div>"
      ).join("");
    },
    bind() { todo.splice(0).forEach((f) => f()); },
  };
}

// ---------- The page ----------
export const $ = (id) => document.getElementById(id);

// Sets the click action of each button that is on the page. The ids can share a suffix, e.g. a panel number.
export function wire(handlers, suffix = "") {
  for (const [id, onclick] of Object.entries(handlers)) {
    const el = $(id + suffix);
    if (el) el.onclick = onclick;
  }
}

// ---------- Questions and messages ----------
// The app's own panel at the bottom of the screen, in place of the browser's pop-up boxes. The buttons are
// always in the same places: Cancel on the left, the action on the right. Cancel is the default (filled and
// focused) so a change is never approved by habit. Only one panel is open at a time.
let cancelAsk = null;
export function closeAsk() {   // used by the phone's back button: same as Cancel. True when a panel was open.
  if (!cancelAsk) return false;
  cancelAsk();
  return true;
}
function panel(message, buttons) {
  closeAsk();
  return new Promise((done) => {
    const over = document.createElement("div");
    over.className = "cxov askov";
    over.innerHTML = '<div class="cxsheet asksheet" role="alertdialog" aria-modal="true"><p></p><div class="askrow"></div></div>';
    over.querySelector("p").textContent = message;
    const close = (answer) => { cancelAsk = null; over.remove(); done(answer); };
    cancelAsk = () => close(false);
    over.onclick = (ev) => { if (ev.target === over) close(false); };   // a tap outside is Cancel
    const made = buttons.map(([label, cls, answer]) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.className = cls;
      b.onclick = () => close(answer);
      return b;
    });
    over.querySelector(".askrow").append(...made);
    document.body.appendChild(over);
    made[0].focus({ preventScroll: true });
  });
}
// Resolves true only when the action button is tapped. danger colours it red (something is removed or lost).
export const ask = (message, yes, { no = "Cancel", danger = false } = {}) =>
  panel(message, [[no, "safe", false], [yes, danger ? "bad" : "", true]]);
export const tell = (message) => panel(message, [["OK", "safe", true]]);

// Adds a big button to the list with the given id for each [html, onclick] row.
export function addItems(id, rows) {
  $(id).append(...rows.map(([html, onclick]) => {
    const b = document.createElement("button");
    b.className = "item";
    b.innerHTML = html;
    b.onclick = onclick;
    return b;
  }));
}

// Adds a row of choice buttons for each [label, active, onclick] row.
export function addChoices(id, rows) {
  $(id).append(...rows.map(([label, active, onclick]) => {
    const b = document.createElement("button");
    b.textContent = label;
    if (active) b.className = "active";
    b.onclick = onclick;
    return b;
  }));
}

// Hands a file to the phone's share sheet (Save to Files, Drive, email...) or downloads it
// where sharing is not possible. Returns "shared", "downloaded" or "cancelled".
export async function sendFile(name, text) {
  for (const type of ["application/json", "text/plain"]) {
    const file = new File([text], name, { type });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return "shared";
      }
    } catch (err) {
      if (err && err.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return "downloaded";
}
