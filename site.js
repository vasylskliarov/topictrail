// A small local subset of demo.go. Membership visibility and commits are independent.
const samples = {
  "orders.created": {
    ends: [124820, 125604, 124320, 126840, 125034, 126110, 125788, 123965],
    groups: ["billing-service", "warehouse-sync", "audit-export"]
  },
  "payments.events": {
    ends: [84001, 87343, 85111, 85032, 85825, 84732],
    groups: ["billing-service", "audit-export"]
  },
  "inventory.changes": {
    ends: [32800, 30845, 34634, 30495, 34210, 33677],
    groups: ["search-indexer", "warehouse-sync"]
  }
};
const readers = {
  "billing-service": {prefix: "billing", gaps: [340, 0, 2160, 8420, 138, 4620, 0]},
  "search-indexer": {prefix: "indexer", gaps: [0, 74, 53, 9, 0, 74]}
};
const statuses = {
  active: ["Assigned now", ""],
  stored: ["Stored offset only", "history"],
  unknown: ["Unknown", "circle-help"]
};
function observation(name, end, id) {
  if (name === "warehouse-sync") {
    return {state: "stored", member: "Unassigned", commit: id === 1 ? 0 : end - 22000 - id * 700};
  }
  if (name === "audit-export") {
    return {state: "unknown", member: "Unknown", commit: [end - 95, "Access denied", "Partial data", "Read error"][id % 4]};
  }
  const {prefix, gaps} = readers[name];
  return {state: "active", member: prefix + "-0" + (id % 3 + 1), commit: gaps[id] === undefined ? "No commit" : end - gaps[id]};
}

const $ = selector => document.querySelector(selector);
const topic = $("#topic");
const groups = $(".groups");
const parts = $(".parts");
let groupID = 0, partID = 3;

function icon(name) {
  return name ? `<svg aria-hidden="true"><use href="assets/icons.svg#${name}"/></svg>` : "";
}

function buildMap() {
  const {groups: names, ends} = samples[topic.value];
  groups.innerHTML = names.map(name => {
    const {state} = observation(name, ends[0], 0);
    const [label, symbol] = statuses[state];
    return `<button type="button"><span>${name}</span><span class="status ${state}">${icon(symbol)}${label}</span></button>`;
  }).join("");
  parts.innerHTML = ends.map((_, id) =>
    `<button type="button" aria-label="Partition ${id}">P${id}</button>`).join("");
}

const format = n => typeof n === "number" ? n.toLocaleString("en-US") : n;
function showReading() {
  const {ends, groups: names} = samples[topic.value];
  const end = ends[partID];
  const {member, commit, state} = observation(names[groupID], end, partID);
  let lag = commit;
  if (typeof commit === "number") {
    lag = commit < Math.max(0, end - 100000) || commit > end ? "Out of range" : end - commit;
  }
  const hints = {
    active: "An assignment alone doesn’t prove processing.",
    stored: "A commit can outlast the member that saved it.",
    unknown: "Access to the assignment list is restricted."
  };
  $("#part-title").textContent = "Partition " + partID;
  $("#member").textContent = "Member · " + member;
  $("#commit").textContent = format(commit);
  $("#end").textContent = format(end);
  $("#lag").textContent = format(lag);
  $("#commit").classList.toggle("missing", typeof commit !== "number");
  $("#lag").classList.toggle("missing", typeof lag !== "number");
  $("#hint").textContent = lag === "No commit" ? "The member holds this partition but has no stored offset." :
    lag === "Out of range" ? "The commit is below the retained start of " + format(end - 100000) + "." : hints[state];
}

// Route each connection to the real center of its button, including after reflow.
function connect(svg, source, targets, selected, animate) {
  const rect = svg.getBoundingClientRect();
  const center = el => el.getBoundingClientRect().left - rect.left + el.offsetWidth / 2;
  const x = center(source), h = rect.height, y = h / 2;
  function route(target) {
    const tx = center(target), sign = Math.sign(tx - x);
    const r = Math.min(11, y - 2, Math.abs(tx - x) / 2);
    return `M${x} 0 V${y-r} Q${x} ${y} ${x+sign*r} ${y} H${tx-sign*r} Q${tx} ${y} ${tx} ${y+r} V${h}`;
  }
  const active = targets[selected];
  svg.innerHTML = Array.from(targets, t => `<path d="${route(t)}"/>`).join("") +
    `<path class="path" d="${route(active)}"/>
    <circle cx="${x}" cy="1" r="3"/><circle cx="${center(active)}" cy="${h-1}" r="3"/>`;
  if (animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const pulse = svg.querySelector(".path").cloneNode();
    pulse.setAttribute("class", "pulse");
    pulse.setAttribute("pathLength", "100");
    svg.append(pulse);
  }
}

function draw(animate = false) {
  connect($("#branches"), $(".topic"), groups.children, groupID, animate);
  connect($("#routes"), groups.children[groupID], parts.children, partID, animate);
}
function update(animate) {
  [...groups.children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === groupID)));
  [...parts.children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === partID)));
  showReading();
  draw(animate);
}
topic.onchange = () => {
  groupID = 0;
  partID = 3;
  buildMap();
  update(true);
};
for (const row of [groups, parts]) {
  row.onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    const index = [...row.children].indexOf(button);
    if (row === groups) groupID = index;
    else partID = index;
    update(true);
  };
  row.onkeydown = event => {
    if (!["ArrowRight", "ArrowLeft"].includes(event.key)) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const choices = [...row.children];
    const next = choices[(choices.indexOf(event.target) + step + choices.length) % choices.length];
    next.focus({preventScroll:true});
    next.click();
  };
}
buildMap();
update(false);
new ResizeObserver(() => draw()).observe($(".map"));
document.fonts.ready.then(() => draw());

const menu = $("#menu"), nav = $("#navigation");
function setMenu(open) {
  nav.classList.toggle("open", open);
  menu.setAttribute("aria-expanded", String(open));
  menu.innerHTML = icon(open ? "x" : "menu");
  if (open) nav.querySelector("a").focus({preventScroll:true});
}
menu.onclick = () => setMenu(!nav.classList.contains("open"));
document.addEventListener("click", e => {
  if (nav.classList.contains("open") && !e.composedPath().includes(menu)) setMenu(false);
});
document.addEventListener("focusin", e => {
  if (nav.classList.contains("open") && !nav.contains(e.target) && !menu.contains(e.target)) setMenu(false);
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && nav.classList.contains("open")) {
    setMenu(false);
    menu.focus();
  }
});
document.querySelectorAll('a[href="#demo"]').forEach(a => {
  a.addEventListener("click", event => {
    event.preventDefault();
    $("#demo").scrollIntoView({block:"nearest"});
    topic.focus({preventScroll: true});
    draw(true);
  });
});

const dialog = $("#media"), video = $("video");
function preview(isVideo) {
  video.hidden = !isVideo;
  $("#media img").hidden = isVideo;
  $("#description").hidden = !isVideo;
  dialog.showModal();
  if (isVideo) video.play().catch(() => {
    if (dialog.open && !video.hidden) $("#description").textContent = "Use the player controls to start playback. A WebM-capable browser is required.";
  });
}
document.querySelectorAll(".watch").forEach(b => b.onclick = () => preview(true));
$(".still").onclick = () => preview(false);
$("#media button").onclick = () => dialog.close();
dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
dialog.onclose = () => {
  video.pause();
  video.currentTime = 0;
};
