import { accepts, issues, maxLag, visibleRows } from "./model.js";
import type { Catalog, Column, Filter, Group, Topic, Link, Reading, Row, Snapshot, Sort, Status } from "./model.js";

const iconPaths = {
  layers: "M12 2 2 7l10 5 10-5-10-5ZM2 12l10 5 10-5M2 17l10 5 10-5",
  users: "M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M13 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM17 4.5a3.5 3.5 0 0 1 0 6.3M21 20v-2a4 4 0 0 0-3-3.9",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5",
  refresh: "M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 14-3l3 4M3 14l3 4a8.5 8.5 0 0 0 14-3",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
  history: "M3 5v5h5M4 9a8.5 8.5 0 1 1 1 8M12 7v5l3 2",
  help: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9.5 9a2.6 2.6 0 1 1 4.2 2.2C12.7 12 12 12.4 12 14M12 17h.01",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5M12 7.5h.01",
  close: "M6 6l12 12M18 6 6 18",
  shield: "m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5l8-3ZM8.5 11.5l2.5 2.6 4.5-4.7",
  flask: "M9 3h6M10 3v7L4 19a1.5 1.5 0 0 0 1.4 2h13.2a1.5 1.5 0 0 0 1.4-2l-6-9V3M8 14h8",
  arrow: "M6 18 18 6M7 6h11v11",
  up: "M12 20V4M5 11l7-7 7 7",
  down: "M12 4v16M5 13l7 7 7-7",
  sort: "m8 9 4-4 4 4M8 15l4 4 4-4",
  check: "m5 12 4 4L19 6",
  partitions: "M4 4h16v16H4zM9 4v16M15 4v16",
  hash: "M10 3 6 21M18 3l-4 18M3 9h18M2 15h18",
  copy: "M9 9h11v12H9zM15 6V3H4v12h2",
  server: "M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.5M8 16.5h.5",
};
function icon(name: keyof typeof iconPaths) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${iconPaths[name]}"/></svg>`;
}
function escapeText(s: string) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function el<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
document.querySelectorAll<HTMLElement>("[data-icon]").forEach(node => {
  node.outerHTML = icon(node.dataset.icon as keyof typeof iconPaths);
});

const statusText = {
  assigned: "Assigned now", stored: "Stored offset only", unknown: "Unknown",
};
const explanations = {
  assigned: "A visible member has an assignment. This does not prove message processing.",
  stored: "A commit is visible without a current assignment. It may be historical.",
  unknown: "Access or data is incomplete. A stored offset alone cannot rule out an active member.",
};
function badge(status: Status) {
  const symbol = status === "assigned" ? '<span class="dot"></span>' : icon(status === "stored" ? "history" : "help");
  return `<span class="badge ${status}">${symbol}${statusText[status]}</span>`;
}

const guide = el<HTMLDialogElement>("guide");
el("legend").innerHTML = (Object.keys(statusText) as Status[]).map(s =>
  `<div>${badge(s)}<span>${explanations[s]}</span></div>`).join("");
el("help").onclick = () => guide.showModal();
el("close").onclick = () => guide.close();

const search = el<HTMLInputElement>("search");
const refresh = el<HTMLButtonElement>("refresh");
const detail = el("detail");
type Session = {mode: "connect" | "demo" | "live"; token: string};
let session: Session;
let catalog: Catalog;
let refreshing = false;
let byTopic = true;
let topic = "orders.created";
let group = "billing-service";
let snapshot: Snapshot | undefined;
let filter: Filter = "all";
let sort: Sort = { column: "lag", descending: true };
let request: AbortController | undefined;
let stale = "";
let lastRefresh = 0;

const pageSize = 40;
const relationSize = 3;
const partitionSize = 50;
let listPage = 0, linkPage = 0, rowPage = 0;
let linkFilter = "";
let inspection: AbortController | undefined;
let inspectionNote = "";
let inspectingGroup = "";
let staleCatalog = false;
const state = el<HTMLSelectElement>("state");
const topicsByName = new Map<string, Topic>();
const groupsByName = new Map<string, Group>();
let topicIndex: {key:string; item:Topic}[] = [];
let groupIndex: {key:string; item:Group}[] = [];

function indexNames() {
  topicsByName.clear();
  groupsByName.clear();
  topicIndex = catalog.topics.map(item => {
    topicsByName.set(item.name, item);
    return {key:item.name.toLowerCase(), item};
  });
  groupIndex = catalog.groups.map(item => {
    groupsByName.set(item.name, item);
    return {key:item.name.toLowerCase(), item};
  });
  const value = state.value;
  state.replaceChildren(new Option("All states",""));
  for (const label of [...new Set(catalog.groups.map(g => g.state))].sort()) {
    state.add(new Option(label,label));
  }
  state.value = value;
  if (state.selectedIndex < 0) state.value = "";
}

const num = (n:number) => n.toLocaleString("en-US");
function pager(node: HTMLElement, label: string, page: number, size: number, total: number, change:(n:number)=>void) {
  node.hidden = total <= size;
  node.className = "pager";
  if (node.hidden) { node.replaceChildren(); return; }
  const start = page * size;
  node.innerHTML = `<button class="plain" aria-label="Previous ${label}" ${page ? "" : "disabled"}>‹</button>
    <span>${num(start+1)}–${num(Math.min(total,start+size))} of ${num(total)}</span>
    <button class="plain" aria-label="Next ${label}" ${start+size>=total ? "disabled" : ""}>›</button>`;
  node.querySelectorAll("button").forEach((button,i) => {
    button.onclick = () => {
      const id = node.id;
      change(page + (i ? 1 : -1));
      const buttons = el(id).querySelectorAll<HTMLButtonElement>("button");
      (buttons[i]?.disabled ? buttons[1-i] : buttons[i])?.focus({preventScroll:true});
    };
  });
}

function incomplete() {
  return Boolean(catalog.revision && (catalog.checked < catalog.groups.length || catalog.warnings?.length));
}

function list(reveal = false) {
  el("clear").hidden = !search.value;
  document.querySelector(".search kbd")!.toggleAttribute("hidden", Boolean(search.value));
  state.hidden = byTopic;
  el("reset").hidden = !(search.value || (!byTopic && state.value));
  const heading = byTopic ? ["Topic ↑", "Partitions", "Groups"] : ["Group ↑", "State", "Topics"];
  el("list-head").innerHTML = heading.map(label => `<span>${label}</span>`).join("");
  const query = search.value.trim().toLowerCase();
  const status = byTopic ? "" : state.value;
  const index: {key:string; item:Topic | Group}[] = byTopic ? topicIndex : groupIndex;
  const found = query || status ? index.filter(({key,item}) => key.includes(query) &&
    (!status || ("state" in item && item.state === status))) : index;
  if (reveal) listPage = Math.floor(found.findIndex(({item}) => item.name === (byTopic ? topic : group)) / pageSize);
  listPage = Math.max(0,Math.min(listPage, Math.ceil(found.length/pageSize)-1));
  const shown = found.slice(listPage*pageSize,(listPage+1)*pageSize);
  el("results").textContent = `${shown.length} shown / ${num(found.length)} found`;
  const partial = incomplete();
  const html = shown.map(({item}) => {
    const selected = (byTopic ? topic : group) === item.name;
    const stats = "groups" in item
      ? `<span>${num(item.partitions)}</span><span>${partial ? item.groups.length ? num(item.groups.length)+"+" : "—" : num(item.groups.length)}</span>`
      : `<span>${escapeText(item.state)}</span><span>${catalog.revision && !item.checkedAt ? "—" :
        item.partial ? item.topics.length ? num(item.topics.length)+"+" : "—" : num(item.topics.length)}</span>`;
    const name = escapeText(item.name);
    return `<button class="entry" aria-pressed="${selected}" data-name="${name}" title="${name}">
      <span>${icon(byTopic ? "hash" : "users")}${name}</span>${stats}</button>`;
  }).join("");
  el("list").innerHTML = html || '<p class="nothing">No matches. Try a different name or reset filters.</p>';
  pager(el("pages"), "results", listPage, pageSize, found.length, n => {
    listPage=n; list(); el("list").scrollTop=0;
  });
}

function filterList() {
  listPage = 0;
  list();
  el("list").scrollTop=0;
}
state.onchange = filterList;
el("reset").onclick = () => {
  search.value = state.value = "";
  search.focus();
  filterList();
};

function select(name: string, peer?: string) {
  if (refreshing) return;
  stopInspection();
  if (byTopic) {
    const item = topicsByName.get(name)!;
    if (topic!==name) linkFilter = "";
    topic = name;
    group = peer ?? item.groups[0]?.name ?? "";
  } else {
    const item = groupsByName.get(name)!;
    group = name;
    topic = peer ?? item.topics[0]?.name ?? "";
  }
  rowPage = 0;
  filter = "all";
  sort = { column: "lag", descending: true };
  list();
  drawSelection(true);
  if (!byTopic && catalog.revision && !groupsByName.get(group)?.checkedAt) {
    request?.abort();
    request = undefined;
    snapshot = undefined;
    stale = "";
    el("time").textContent = "";
    detail.innerHTML = "<p>Checking group assignments and offsets…</p>";
    inspect(group);
  } else loadRows();
}

function switchView(topics: boolean) {
  if (!catalog || refreshing || byTopic === topics) return;
  stopInspection();
  byTopic = topics;
  search.value = state.value = linkFilter = "";
  listPage = 0;
  search.placeholder = byTopic ? "Search topics" : "Search groups";
  search.setAttribute("aria-label", search.placeholder);
  el("topics").setAttribute("aria-pressed", String(byTopic));
  el("groups").setAttribute("aria-pressed", String(!byTopic));
  if (topic && group) {
    list(true);
    drawSelection(true);
    if (snapshot) table();
  } else if (byTopic) {
    select(catalog.topics[0].name);
  } else if (catalog.revision && !catalog.groups[0].checkedAt) {
    topic = group = "";
    list();
    el("selection").replaceChildren();
    detail.innerHTML = '<div class="empty"><h2>Choose a consumer group</h2><p>Search all visible names. Select one to check its assignments and offsets.</p></div>';
    enableRefresh();
  } else {
    select(catalog.groups[0].name);
  }
  el("list").querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
}

function chooseResult(button: HTMLElement) {
  select(button.dataset.name!);
  el("list").querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({preventScroll:true});
  if (window.matchMedia("(max-width: 800px)").matches) el(catalog.revision ? "coverage" : "selection").scrollIntoView();
}

el("topics").onclick = () => switchView(true);
el("groups").onclick = () => switchView(false);
el("list").onclick = event => {
  const entry = (event.target as Element).closest<HTMLElement>(".entry");
  if (entry) chooseResult(entry);
};
search.oninput = () => { if (catalog) filterList(); };
el("clear").onclick = () => {
  search.value = "";
  search.focus();
  filterList();
};
search.onkeydown = event => {
  if (event.key === "Escape") el("clear").click();
  if (event.key === "Enter" || event.key === "ArrowDown") {
    const first = el("list").querySelector<HTMLElement>(".entry");
    if (!first) return;
    event.preventDefault();
    if (event.key === "Enter") chooseResult(first);
    else first.focus();
  }
};
document.addEventListener("keydown", event => {
  if (catalog && event.key === "/" && event.target !== search && !guide.open && !event.metaKey && !event.ctrlKey) {
    event.preventDefault();
    search.focus();
    search.select();
  }
});

function count(n: number, label: string) {
  return `${n} ${label}${n === 1 ? "" : "s"}`;
}

function drawSelection(reveal = false) {
  coverage();
  const t = topicsByName.get(topic);
  const g = groupsByName.get(group);
  const links: Link[] = byTopic ? t!.groups : g!.topics;
  const selected = byTopic ? group : topic;
  const name = byTopic ? topic : group;
  const unchecked = !byTopic && catalog.revision && !g!.checkedAt;
  const partial = byTopic ? incomplete() : g?.partial;
  const total = unchecked ? "Unchecked" : partial && !links.length ? "Links unknown" :
    count(links.length, (partial ? "known " : "") + (byTopic ? "group" : "topic"));
  if (linkFilter && !links.some(row=>row.status===linkFilter)) linkFilter = "";
  const related = byTopic && linkFilter ? links.filter(row=>row.status===linkFilter) : links;
  if (reveal) linkPage = Math.floor(related.findIndex(row=>row.name===selected)/relationSize);
  linkPage=Math.max(0,Math.min(linkPage,Math.ceil(related.length/relationSize)-1));
  const summary = byTopic
    ? `${icon("partitions")}${count(t!.partitions,"partition")}<span class="dot"></span>${icon("users")}${total}`
    : `State · ${escapeText(g!.state)}<span class="dot"></span>${icon("layers")}${total}`;
  el("selection").innerHTML = `<div class="line title">
    <div class="heading"><span class="tile">${icon(byTopic ? "layers" : "users")}</span>
    <h1>${escapeText(name)}</h1><button class="plain" id="copy" aria-label="Copy name" title="Copy name">${icon("copy")}</button></div>
    <div class="summary">${summary}</div></div>
    <div class="related"><h2>${byTopic ? "Consumer groups" : "Topics"}</h2>
    <button class="plain" id="explain" title="Explain relationships" aria-label="Explain relationships">${icon("info")}</button>
    <div id="link-pages"></div>
    ${byTopic && links.length ? `<select id="relationship" aria-label="Filter by relationship">
      <option value="">All relationships</option>
      ${(Object.keys(statusText) as Status[]).map(key=>`<option value="${key}">${statusText[key]} (${links.filter(row=>row.status===key).length})</option>`).join("")}
    </select>` : ""}</div>
    <div class="cards">${related.slice(linkPage*relationSize,(linkPage+1)*relationSize).map(({name, status}) =>
    `<button class="card" data-peer="${escapeText(name)}" aria-pressed="${name === selected}" title="${explanations[status]}">
      <span class="card-name">${escapeText(name)}</span>
      ${badge(status)}<span class="radio">${icon("check")}</span></button>`).join("")}</div>`;
  pager(el("link-pages"), "links", linkPage, relationSize, related.length, n=>{linkPage=n; drawSelection();});
  const menu = el<HTMLSelectElement>("relationship");
  if (menu) {
    menu.value = linkFilter;
    menu.onchange = () => {
      linkFilter = menu.value;
      linkPage = 0;
      drawSelection();
      el("relationship").focus({preventScroll:true});
    };
    if (linkFilter && !related.length) {
      el("selection").insertAdjacentHTML("beforeend", '<p class="nothing">No checked groups match. Choose All relationships to reset.</p>');
    }
  }
  el("copy").onclick = async event => {
    const button = event.currentTarget as HTMLButtonElement;
    try {
      await navigator.clipboard.writeText(name);
      button.innerHTML = icon("check");
      setTimeout(() => button.innerHTML = icon("copy"), 1400);
    } catch {
      button.textContent = "Copy unavailable";
    }
  };
  el("explain").onclick = () => guide.showModal();
  el("selection").querySelectorAll<HTMLButtonElement>(".card").forEach(button => {
    button.onclick = () => {
      if (button.dataset.peer === selected) return;
      select(name, button.dataset.peer);
      el("selection").querySelector<HTMLElement>('[aria-pressed="true"]')!.focus({preventScroll:true});
    };
  });
}

const columns: [Column, string][] = [
  ["id", "Partition"], ["assignment", "Active assignment"], ["committed", "Committed offset"],
  ["end", "Log end"], ["lag", "Lag (offsets)"],
];
const filters: [Filter, string][] = [
  ["all", "All"], ["assigned", "Assigned"], ["behind", "With lag"], ["unknown", "Unknown"],
];
const format = (n: string) => BigInt(n).toLocaleString("en-US");
function cell(r: Reading) {
  if (r.value !== undefined) return format(r.value);
  return `<span class="unavailable ${r.issue}">${issues[r.issue]}</span>`;
}

function renderRow(row: Row, max: bigint) {
  const a = row.assignment;
  const member = a.issue ? `<span class="unavailable denied">Unknown</span>`
    : a.member ? `${icon("server")}<span class="identifier" title="${escapeText(a.member)}" ${a.member.length > 18 ? 'tabindex="0"' : ""}>${escapeText(a.member)}</span>` : '<span class="unavailable">Unassigned</span>';
  const lag = row.lag;
  const range = row.start.value !== undefined && row.end.value !== undefined
    ? `Available offsets: ${format(row.start.value)} – ${format(row.end.value)}` : "";
  const bar = lag.value === undefined ? "" :
    `<progress aria-hidden="true" value="${lag.value}" max="${max || 1n}"></progress>`;
  return `<tr><td>${row.id}</td>
    <td title="${a.issue ? issues[a.issue] : ""}"><span class="member">${member}</span></td>
    <td>${cell(row.committed)}</td><td>${cell(row.end)}</td>
    <td title="${range}"><div class="meter">${bar}<span>${cell(lag)}</span></div></td></tr>`;
}

function table() {
  const rows = snapshot!.rows;
  const shown = visibleRows(rows, filter, sort);
  rowPage = Math.max(0,Math.min(rowPage,Math.ceil(shown.length/partitionSize)-1));
  const max = maxLag(rows);
  const measured = rows.filter(row => row.lag.value !== undefined).length;
  const limited = rows.some(row => row.assignment.issue === "denied");
  const warning = stale || (limited ? "Access denied for group assignments. Only visible offsets are shown." :
    rows.some(row => row.assignment.issue) ? "Partial assignment data. Refresh after the group stabilizes." : "");
  const name = byTopic ? group : topic;
  detail.innerHTML = `
    ${warning ? `<div class="warning" role="status">${icon("info")}${escapeText(warning)}</div>` : ""}
    <div class="line toolbar">
      <div class="related"><h2>Partition lag</h2><span class="divider"></span>
      <button id="reverse" title="Open ${byTopic ? "group" : "topic"}">${escapeText(name)}${icon("arrow")}</button></div>
      <div class="filters" role="group" aria-label="Filter partitions">
      ${filters.map(([key, label]) => `<button data-filter="${key}" aria-pressed="${key === filter}">${label}
        <span>${rows.filter(row => accepts(row, key)).length}</span></button>`).join("")}</div></div>
    <div class="grid"><table aria-label="Partition lag for ${escapeText(topic)} and ${escapeText(group)}">
      <thead><tr>${columns.map(([column, label]) => {
        const order = column !== sort.column ? "none" : sort.descending ? "descending" : "ascending";
        return `<th scope="col" aria-sort="${order}"><button data-col="${column}">${label}
          ${icon(order === "none" ? "sort" : sort.descending ? "down" : "up")}</button></th>`;
      }).join("")}</tr></thead>
      <tbody>${shown.slice(rowPage*partitionSize,(rowPage+1)*partitionSize).map(row => renderRow(row, max)).join("") ||
        '<tr><td colspan="5" class="no-rows">No partitions match this filter.</td></tr>'}</tbody>
    </table></div><div id="row-pages"></div>
    <div class="line note">
      <span>${icon("info")}An assignment doesn’t prove messages are being processed.</span>
      <span>Lag available for ${measured} of ${rows.length} partitions</span></div>`;

  pager(el("row-pages"), "partitions", rowPage, partitionSize, shown.length, n=>{rowPage=n; table();});
  el("reverse").onclick = () => {
    switchView(!byTopic);
    if (window.matchMedia("(max-width: 800px)").matches) el("selection").scrollIntoView();
    el("reverse").focus({preventScroll:true});
  };
  detail.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach(button => {
    button.onclick = () => {
      rowPage = 0;
      filter = button.dataset.filter as Filter;
      table();
      detail.querySelector<HTMLElement>('[aria-pressed="true"]')!.focus({preventScroll:true});
    };
  });
  detail.querySelectorAll<HTMLButtonElement>("[data-col]").forEach(button => {
    button.onclick = () => {
      rowPage = 0;
      const column = button.dataset.col as Column;
      sort = { column, descending: sort.column === column ? !sort.descending : column === "lag" };
      table();
      detail.querySelector<HTMLElement>(`[data-col="${column}"]`)!.focus({preventScroll:true});
    };
  });
}

async function api<T>(path: string, signal: AbortSignal, body?: object): Promise<T> {
  const headers = new Headers();
  if (session) headers.set("X-TopicTrail", session.token);
  if (body) headers.set("Content-Type", "application/json");
  const response = await fetch("/api/" + path, {
    method: body ? "POST" : "GET", headers, signal, body: JSON.stringify(body),
  });
  if (response.status === 409) location.reload();
  if (!response.ok) {
    if (response.status === 403) throw new Error("Access denied.");
    if (response.status === 404) throw new Error("Link unavailable. Refresh the catalog.");
    throw new Error((await response.text()).trim() || "Snapshot unavailable.");
  }
  return response.json();
}

function message(error: unknown, signal: AbortSignal) {
  if (signal.aborted) return "Refresh timed out.";
  return error instanceof Error && !(error instanceof TypeError) ? error.message : "Snapshot unavailable.";
}

function showTime(timestamp: string) {
  const time = new Date(timestamp);
  el("time").innerHTML = `${icon("clock")}Snapshot <time datetime="${time.toISOString()}" title="${time.toUTCString()}">${time.toISOString().slice(11,19)} UTC</time>`;
}

function setLiveBadge(outdated: boolean) {
  if (session.mode !== "live") return;
  el("mode").classList.toggle("outdated", outdated);
  el("mode").innerHTML = outdated ? icon("clock") + "Stale" : icon("shield") + "Connected";
}

function report(error: unknown, signal: AbortSignal) {
  const reason = message(error, signal);
  setLiveBadge(true);
  if (snapshot) {
    stale = "Stale snapshot. " + reason + " Showing the last successful reading.";
    table();
  } else {
    detail.innerHTML = `<div class="empty"><h2>${escapeText(reason)}</h2><p>Use Refresh to try again.</p></div>`;
  }
}

function enableRefresh() {
  const current = request;
  setTimeout(() => {
    if (current === request && !refreshing && !inspection) refresh.disabled = false;
  }, Math.max(0, lastRefresh + 1000 - Date.now()));
}

async function loadRows(keepPrevious = false) {
  request?.abort();
  request = new AbortController();
  const current = request;
  if (!keepPrevious) {
    stale = "";
    snapshot = undefined;
    el("time").textContent = "";
  }
  if (!topic || !group) {
    const title = !topic && !group ? "No visible topics or groups" : byTopic ? "No known consumer groups" : "No known topics";
    const pending = byTopic && topic && incomplete() || !byTopic && groupsByName.get(group)?.partial;
    const hint = byTopic && catalog.checked < catalog.groups.length
      ? "Check the next batch or search Consumer groups and choose a name."
      : "No visible link was found. This does not rule out other readers.";
    detail.innerHTML = `<div class="empty"><h2>${pending ? "Relationships are only partially checked" : title}</h2><p>${hint}</p></div>`;
    if (catalog.indexedAt) showTime(catalog.indexedAt);
    if (session.mode === "live") enableRefresh();
    else refresh.disabled = true;
    return;
  }
  refresh.disabled = true;
  if (!snapshot) detail.innerHTML = "<p>Loading partitions…</p>";
  const timeout = setTimeout(() => current.abort(), session.mode === "demo" ? 4500 : 12000);
  try {
    const query = new URLSearchParams({topic, group});
    const result = await api<Snapshot>("partitions?" + query, current.signal);
    if (current !== request) return;
    snapshot = result;
    stale = "";
    if (result.status) {
      const forward = topicsByName.get(topic)?.groups.find(g => g.name === group);
      const reverse = groupsByName.get(group)?.topics.find(t => t.name === topic);
      if (forward && reverse && forward.status !== result.status) {
        forward.status = reverse.status = result.status;
        drawSelection();
      }
    }
    showTime(result.measuredAt);
    table();
  } catch (error) {
    if (current === request) report(error, current.signal);
  } finally {
    clearTimeout(timeout);
    if (current === request) enableRefresh();
  }
}

const utc = (s:string) => new Date(s).toISOString().slice(11,19) + " UTC";
function coverage() {
  if (!catalog.indexedAt) return;
  const info = el("visibility");
  info.hidden = false;
  const current = groupsByName.get(group)?.checkedAt;
  info.textContent = `${staleCatalog ? "Stale catalog" : "Catalog"} · ${utc(catalog.indexedAt)} · ${num(catalog.topics.length)} topics · ACLs may hide other resources.`;
  const area = el("coverage");
  area.hidden = false;
  const left = catalog.groups.length - catalog.checked;
  const scanning = inspection && !inspectingGroup;
  const warnings = catalog.warnings?.join(" ") || "";
  const note = [inspectionNote, warnings].filter(Boolean).join(" ");
  area.innerHTML = `<div class="line"><div>
    <strong>Groups · ${num(catalog.groups.length)} visible / ${num(catalog.checked)} checked</strong>
    ${incomplete() ? '<span class="badge unknown">Partial</span>' : ""}
    ${current ? `<span class="checked">Selected group · ${utc(current)}</span>` : ""}
    </div>${left && !inspectingGroup ? `<button class="outline" id="scan">${scanning ? "Cancel scan" : "Check next "+Math.min(left,250)}</button>` : ""}
    </div>${note ? `<p role="status">${escapeText(note)}</p>` : ""}`;
  const button = el<HTMLButtonElement>("scan");
  if (button) {
    button.disabled = refreshing;
    button.onclick = () => {
      if (inspection) inspection.abort();
      else inspect("");
    };
  }
}

type Inspection = {groups:Group[]; checked:number; warnings?:string[]; interrupted?:boolean};

function stopInspection() {
  if (!inspection) return;
  inspection.abort();
  inspection = undefined;
  inspectionNote = "Check cancelled. Completed batches are cached.";
  inspectingGroup = "";
  coverage();
}

function reconcile() {
  list();
  if (byTopic ? topic : group) drawSelection(true);
  else coverage();
  if (byTopic && topic && !group) {
    const first = topicsByName.get(topic)?.groups[0];
    if (first) select(topic, first.name);
    else loadRows();
  } else if (!byTopic && group && !topic && groupsByName.get(group)?.checkedAt) {
    select(group);
  } else enableRefresh();
}

async function inspect(name: string, retry = true) {
  if (inspection || refreshing) return;
  refresh.disabled = true;
  const ctrl = inspection = new AbortController();
  inspectingGroup = name;
  inspectionNote = name ? "" : "Checking assignments and offsets in batches of 25…";
  coverage();
  const timeout = setTimeout(()=>ctrl.abort("timeout"),12000);
  try {
    const result = await api<Inspection>("inspect",ctrl.signal,{group:name,revision:catalog.revision,checked:catalog.checked});
    if (inspection !== ctrl) return;
    for (const row of result.groups) {
      const cached = groupsByName.get(row.name)!;
      if (cached.checkedAt) continue;
      Object.assign(cached,row);
      for (const link of row.topics) {
        topicsByName.get(link.name)?.groups.push({name:row.name,status:link.status});
      }
    }
    catalog.checked = result.checked;
    catalog.warnings = result.warnings;
    inspectionNote = result.interrupted ? "Check timed out. Only completed batches are included." : "";
  } catch (err) {
    if (inspection !== ctrl) return;
    inspectionNote = ctrl.signal.aborted ? ctrl.signal.reason==="timeout" ? "Check timed out." :
      "Scan cancelled. Only completed batches are included." : message(err,ctrl.signal);
    // After cancellation or a second tab advancing the cursor, sync once from
    // the process cache. This endpoint never performs a broker scan.
    try {
      const cached = await api<Catalog>("catalog",AbortSignal.timeout(12000));
      if (inspection !== ctrl) return;
      if (cached.revision !== catalog.revision) { location.reload(); return; }
      catalog = cached;
      indexNames();
    } catch {
      if (inspection !== ctrl) return;
      inspectionNote += " Cached results unavailable. Refresh to retry.";
    }
  } finally {
    clearTimeout(timeout);
  }
  if (inspection !== ctrl) return;
  inspection = undefined;
  inspectingGroup = "";
  if (name && !groupsByName.get(name)?.checkedAt) {
    if (retry && !ctrl.signal.aborted && inspectionNote.startsWith("Catalog changed")) {
      inspect(name, false);
      return;
    }
    detail.innerHTML = '<div class="empty"><h2>Group not checked</h2><p>Select this group to retry.</p></div>';
  }
  reconcile();
}

function install(next: Catalog) {
  staleCatalog = false;
  inspectionNote = "";
  catalog = next;
  setLiveBadge(false);
  if (catalog.synthetic) {
    el("source").textContent = "Synthetic data";
    el("mode").innerHTML = icon("flask")+"Synthetic test";
  }
  search.disabled = false;
  const topics = el<HTMLButtonElement>("topics"), groups = el<HTMLButtonElement>("groups");
  topics.disabled = !catalog.topics.length;
  groups.disabled = !catalog.groups.length;
  indexNames();
  coverage();
  if (topics.disabled || groups.disabled) byTopic = !topics.disabled || groups.disabled;
  topics.setAttribute("aria-pressed",String(byTopic));
  groups.setAttribute("aria-pressed",String(!byTopic));
  search.placeholder = byTopic ? "Search topics" : "Search groups";
  search.setAttribute("aria-label", search.placeholder);
  const selected = topicsByName.get(topic);
  if (selected?.groups.some(g => g.name === group)) {
    list();
    drawSelection();
    loadRows(true);
  } else if (byTopic && catalog.topics.length) {
    select(selected?.name ?? catalog.topics[0].name);
  } else if (catalog.groups.length) {
    select(groupsByName.get(group)?.name ?? catalog.groups[0].name);
  } else {
    topic = group = "";
    el("selection").replaceChildren();
    list();
    loadRows();
  }
}

async function loadCatalog(reload = false) {
  refreshing = true;
  if (catalog) coverage();
  refresh.disabled = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const data = await api<Catalog>(reload ? "refresh" : "catalog", controller.signal, reload ? {group} : undefined);
    refreshing = false;
    install(data);
  } catch (error) {
    refreshing = false;
    if (catalog?.indexedAt) { staleCatalog = true; coverage(); }
    report(error,controller.signal);
    enableRefresh();
  } finally {
    clearTimeout(timeout);
  }
}

const field = (id:string) => el<HTMLInputElement>(id);
const security = el<HTMLSelectElement>("security");
const form = el<HTMLFormElement>("connection");
function updateForm() {
  const local = security.value === "local";
  const sasl = !local && security.value !== "tls";
  el("auth").hidden = !sasl;
  el("custom").hidden = local;
  field("username").required = field("password").required = sasl;
  if (!sasl) field("username").value = field("password").value = "";
  if (local) field("ca").value = "";
  el("security-note").textContent = local ? "Plaintext is limited to loopback addresses." :
    "Certificate and hostname verification are required. Credentials stay in memory until disconnect.";
}
security.onchange = updateForm;

async function change(action: string, data = {}) {
  const feedback = el(action === "disconnect" ? "startup" : "connect-message");
  const buttons = action === "disconnect" ? [field("disconnect")] : [field("submit"), field("try")];
  buttons.forEach(b => b.disabled = true);
  feedback.textContent = action === "connect" ? "Checking broker and reading metadata…" : "";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 22000);
  try {
    if (action === "disconnect") { request?.abort(); stopInspection(); }
    await api(action, controller.signal, data);
    form.reset();
    location.reload();
  } catch (error) {
    feedback.textContent = message(error,controller.signal);
    buttons.forEach(b => b.disabled = false);
  } finally {
    clearTimeout(timeout);
  }
}
form.onsubmit = event => {
  event.preventDefault();
  change("connect", {
    mode:security.value, brokers:field("brokers").value, ca:field("ca").value,
    username:field("username").value, password:field("password").value,
  });
  field("password").value = "";
};
el("try").onclick = () => change("demo");
el("disconnect").onclick = () => change("disconnect");
refresh.onclick = () => {
  lastRefresh = Date.now();
  if (session.mode === "live" || !catalog) loadCatalog(true);
  else loadRows(true);
};

async function start() {
  try {
    session = await api<Session>("session", AbortSignal.timeout(8000));
    if (session.mode === "connect") {
      el("connect").hidden = false;
      form.reset();
      updateForm();
      field("brokers").focus();
      return;
    }
    el("connect").remove();
    document.title = "TopicTrail · " + (session.mode === "live" ? "Live" : "Demo");
    el("explore").hidden = el("mode").hidden = el("actions").hidden = false;
    search.disabled = true;
    if (session.mode === "live") {
      topic = group = "";
      el("mode").classList.add("live");
      setLiveBadge(false);
      el("source").textContent = "Live Kafka";
      el("guide-mode").textContent = "Group state comes from Kafka. Relationship filters apply only to the checked links. A dash means unchecked or incomplete, and + marks a lower bound. Refresh replaces cached checks and rechecks the selected group. ACLs may hide other resources.";
    }
    loadCatalog();
  } catch {
    el("startup").textContent = "Local session unavailable. Check the printed URL and reload.";
  }
}
start();
