(() => {
  "use strict";

  // Fixed cycle lengths.
  const COUNTDOWN_SECONDS = 10 * 60;
  const WISHING_SECONDS = 3 * 60;
  const TOTAL_CYCLE_SECONDS = COUNTDOWN_SECONDS + WISHING_SECONDS;
  const STORAGE_KEY = "server-cycle-tracker-v1";
  const MAX_HISTORY = 2000;
  const TIMELINE_MINUTES = 60;

  const COLORS = {
    countdown: "#69a7f5",
    wishing: "#e5ad59",
    idle: "#596477"
  };

  const $ = (selector) => document.querySelector(selector);

  function makeDefaultState() {
    return {
      nextServerId: 10,

      servers: Array.from({ length: 9 }, (_, index) => ({
        id: index + 1,
        name: `Server ${index + 1}`,
        phase: null,
        endAt: null,
        observedAt: null,
        lastObservedPhase: null,
        cyclesCompleted: 0,
        history: []
      })),

      events: []
    };
  }


  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);

      if (!raw) return makeDefaultState();

      const parsed = JSON.parse(raw);

      if (!parsed || !Array.isArray(parsed.servers)) {
        return makeDefaultState();
      }

      parsed.events = Array.isArray(parsed.events) ? parsed.events : [];

      parsed.servers = parsed.servers.map(server => ({
        id: server.id,
        name: server.name || `Server ${server.id}`,
        phase: server.phase === "countdown" || server.phase === "wishing"
          ? server.phase : null,
        endAt: Number.isFinite(server.endAt) ? server.endAt : null,
        observedAt: Number.isFinite(server.observedAt) ? server.observedAt : null,
        lastObservedPhase: server.lastObservedPhase || null,
        cyclesCompleted: Number.isFinite(server.cyclesCompleted)
          ? server.cyclesCompleted : 0,
        history: Array.isArray(server.history) ? server.history : []
      }));

      const highestId = parsed.servers.reduce(
        (highest, server) => Math.max(highest, server.id),
        0
      );

      parsed.nextServerId = Math.max(
        Number(parsed.nextServerId) || 10,
        highestId + 1
      );

      return parsed;

    } catch (error) {
      console.warn("Could not load saved tracker data:", error);
      return makeDefaultState();
    }
  }

  let state = loadState();
  let toastTimeout = null;
  let lastRenderedSecond = -1;
  let notificationsEnabled = false;

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      showToast("Could not save data. Browser storage may be full.");
      console.error(error);
    }
  }

  function formatTime(totalSeconds) {
    const safe = Math.max(0, Math.ceil(totalSeconds));
    const minutes = Math.floor(safe / 60);
    const seconds = safe % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function formatDateTime(timestamp) {
    return new Date(timestamp).toLocaleString([], {
      month: "short", day: "numeric", year: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
  }

  function formatClock(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit", minute: "2-digit"
    });
  }

  function getRemaining(server, now = Date.now()) {
    if (!server.phase || !server.endAt) return null;
    return Math.max(0, Math.ceil((server.endAt - now) / 1000));
  }

  function addEvent(server, type, title, details, timestamp = Date.now()) {
    const event = {
      id: `${timestamp}-${server.id}-${Math.random().toString(36).slice(2, 8)}`,
      serverId: server.id,
      serverName: server.name,
      type,
      title,
      details,
      timestamp
    };
    state.events.unshift(event);
    if (state.events.length > MAX_HISTORY) state.events.length = MAX_HISTORY;
    server.history.unshift(event.id);
    if (server.history.length > 100) server.history.length = 100;
  }

  function transitionServer(server, transitionAt) {
    if (server.phase === "countdown") {
      server.phase = "wishing";
      server.endAt = transitionAt + WISHING_SECONDS * 1000;
      addEvent(
        server,
        "transition",
        "Wishing period started",
        "The 10-minute countdown ended; 3-minute wishing period began.",
        transitionAt
      );
      notifyPhaseChange(server, "Wishing period started");
    } else if (server.phase === "wishing") {
      server.phase = "countdown";
      server.endAt = transitionAt + COUNTDOWN_SECONDS * 1000;
      server.cyclesCompleted += 1;
      addEvent(
        server,
        "cycle",
        "New countdown started",
        `Wishing period ended; cycle ${server.cyclesCompleted} began.`,
        transitionAt
      );
      notifyPhaseChange(server, "New countdown started");
    }
  }

  // Catch up through every phase boundary if the tab was inactive.
  function advanceServer(server, now = Date.now()) {
    if (!server.phase || !server.endAt) return false;
    let changed = false;
    let safety = 0;

    while (server.endAt <= now && safety < 1000) {
      const boundary = server.endAt;
      transitionServer(server, boundary);
      changed = true;
      safety += 1;
    }
    return changed;
  }

  function notifyPhaseChange(server, message) {
    if (!notificationsEnabled || !("Notification" in window) ||
        Notification.permission !== "granted") return;
        new Notification(`${server.name}: ${message}`, {      body: message === "Wishing period started"
        ? "The 3-minute wishing window is now active."
        : "A new 10-minute countdown has started."
    });
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function parseMMSS(value) {
    const match = String(value).trim().match(/^(\d{1,2}):([0-5]\d)$/);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function addServer() {
  // Find the lowest available server number, starting at 1.
  const usedIds = new Set(state.servers.map(server => server.id));

  let id = 1;

  while (usedIds.has(id)) {
    id++;
  }

  const server = {
    id,
    name: `Server ${id}`,
    phase: null,
    endAt: null,
    observedAt: null,
    lastObservedPhase: null,
    cyclesCompleted: 0,
    history: []
  };

  state.servers.push(server);

  saveState();
  updateHistoryFilter();
  renderAll();

  showToast(`${server.name} added.`);
}

  function removeEmptyServers() {
    const emptyServers = state.servers.filter(server =>
      !server.observedAt &&
      (!server.history || server.history.length === 0) &&
      (server.cyclesCompleted || 0) === 0
    );

    if (emptyServers.length === 0) {
      showToast("No empty servers to remove.");
      return;
    }

    const confirmed = confirm(
      `Remove all ${emptyServers.length} empty server cards?`
    );

    if (!confirmed) return;

    state.servers = state.servers.filter(server =>
      !emptyServers.includes(server)
    );

    saveState();
    updateHistoryFilter();
    renderAll();

    showToast(`Removed ${emptyServers.length} empty server cards.`);
  }

  function renameServer(serverId, newName) {
    const server = state.servers.find(item => item.id === serverId);

    if (!server) return;

    const name = newName.trim();

    if (!name) {
      showToast("Server name cannot be empty.");
      return;
    }

    server.name = name;

    saveState();
    renderAll();

    showToast("Server renamed.");
  }


  function removeServer(serverId) {
    const server = state.servers.find(item => item.id === serverId);

    if (!server) return;

    confirmAction(
      "Remove server?",
      `Are you sure you want to remove "${server.name}"? Its timer will stop. Existing event history will be retained.`,
      () => {
        state.servers = state.servers.filter(item => item.id !== serverId);

        saveState();
        updateHistoryFilter();
        renderAll();

        showToast(`${server.name} removed.`);
      }
    );
  }


  function updateHistoryFilter() {
    const filter = $("#historyFilter");
    const currentValue = filter.value;

    filter.innerHTML = '<option value="all">All servers</option>';

    state.servers.forEach(server => {
      const option = document.createElement("option");

      option.value = server.id;
      option.textContent = server.name;

      filter.appendChild(option);
    });

    if (
      currentValue === "all" ||
      state.servers.some(server => String(server.id) === currentValue)
    ) {
      filter.value = currentValue;
    } else {
      filter.value = "all";
    }
  }

  function registerObservation(serverId, phase, timeString) {
    const server = state.servers.find(item => item.id === serverId);
    const seconds = parseMMSS(timeString);
    if (seconds === null) {
      showToast("Enter time as MM:SS, for example 06:30.");
      return;
    }

    const maximum = phase === "countdown" ? COUNTDOWN_SECONDS : WISHING_SECONDS;
    if (seconds > maximum) {
      showToast(phase === "countdown"
        ? "Countdown observations must be between 00:00 and 10:00."
        : "Wishing observations must be between 00:00 and 03:00.");
      return;
    }

    const now = Date.now();
    const previousPhase = server.phase;
    server.phase = phase;
    server.endAt = now + seconds * 1000;
    server.observedAt = now;
    server.lastObservedPhase = phase;

    addEvent(
      server,
      "observation",
      "Observation registered",
      `${phase === "countdown" ? "Countdown" : "Wishing"} phase observed at ${formatTime(seconds)} remaining.` +
        (previousPhase ? ` Previous tracked phase: ${previousPhase}.` : ""),
      now
    );

    // If an observation is exactly at 00:00, immediately move into the next phase.
    advanceServer(server, now);
    saveState();
    renderAll();
    showToast(`Server ${serverId} observation saved.`);
  }

  function serverSortValue(server, now) {
    if (!server.phase) return Number.POSITIVE_INFINITY;
    return Math.max(0, server.endAt - now);
  }

  function getSortedServers(now) {
    const sort = $("#sortSelect").value;
    const servers = [...state.servers];

    if (sort === "next") {
      servers.sort((a, b) => serverSortValue(a, now) - serverSortValue(b, now));
    } else if (sort === "wishing") {
      servers.sort((a, b) => {
        const aWish = a.phase === "wishing" ? 0 : 1;
        const bWish = b.phase === "wishing" ? 0 : 1;
        return aWish - bWish || serverSortValue(a, now) - serverSortValue(b, now);
      });
    } else {
      servers.sort((a, b) => a.id - b.id);
    }
    return servers;
  }

  function cardMarkup(server, now) {
    const tracked = Boolean(server.phase && server.endAt);
    const remaining = tracked ? getRemaining(server, now) : null;
    const phaseClass = tracked ? server.phase : "untracked";
    const phaseLabel = tracked
      ? (server.phase === "countdown" ? "Countdown" : "Wishing")
      : "Not tracked";
    const nextEvent = tracked
      ? (server.phase === "countdown" ? "Wishing begins" : "Countdown resets")
      : "Enter an observed time to begin tracking";
    const nextTime = tracked ? formatClock(server.endAt) : "";
    const lastObserved = server.observedAt
      ? `Observed ${formatDateTime(server.observedAt)}`
      : "No observation recorded";
    const remainingText = tracked ? formatTime(remaining) : "--:--";
    const percent = tracked
      ? Math.max(0, Math.min(1, remaining / (server.phase === "countdown" ? COUNTDOWN_SECONDS : WISHING_SECONDS)))
      : 0;

    return `
      <article class="server-card ${server.phase === "wishing" ? "is-wishing" : ""} ${!tracked ? "is-untracked" : ""}" data-server-id="${server.id}">
        <div class="card-top">
          <input
            class="server-name-input"
            type="text"
            name="serverName"
            value="${escapeHtml(server.name)}"
            aria-label="Server name"
            maxlength="40"
          >

          <div class="card-actions">
            <button
              class="text-button danger-text remove-server-button"
              type="button"
              data-server-id="${server.id}"
              title="Remove server"
            >
              Remove
            </button>
            <span class="phase-pill ${phaseClass}">${phaseLabel}</span>
          </div>
        </div>
        <div class="timer-row">
          <svg class="timer-svg" viewBox="0 0 72 72" aria-label="Server ${server.id} phase progress">
            <circle class="ring-track" cx="36" cy="36" r="30"></circle>
            <circle class="ring-progress" cx="36" cy="36" r="30"></circle>
          </svg>
          <div>
            <div class="timer-value">${remainingText}</div>
            <div class="timer-caption">${tracked ? "TIME REMAINING" : "AWAITING OBSERVATION"}</div>
            <div class="next-event">${tracked ? `${nextEvent}: <strong>${nextTime}</strong>` : nextEvent}</div>
          </div>
        </div>
        <div class="card-divider"></div>
        <form class="observation-form" data-server-id="${server.id}">
          <div class="field">
            <label for="phase-${server.id}">Observed phase</label>
            <select id="phase-${server.id}" name="phase">
              <option value="countdown" ${server.phase === "countdown" ? "selected" : ""}>Countdown</option>
              <option value="wishing" ${server.phase === "wishing" ? "selected" : ""}>Wishing</option>
            </select>
          </div>
          <div class="field">
            <label for="time-${server.id}">Remaining (MM:SS)</label>
            <input id="time-${server.id}" name="time" type="text" inputmode="numeric"
              placeholder="${server.phase === "wishing" ? "02:00" : "08:30"}"
              value="" maxlength="5" autocomplete="off">
          </div>
          <button class="button button-primary" type="submit">Update</button>
        </form>
        <div class="card-meta">
          <span>${lastObserved}</span>
          <span>${server.cyclesCompleted} cycles</span>
        </div>
      </article>
    `;
  }

  
  function renderCards(now) {
    // Keep form controls stable between per-second timer refreshes.
    const grid = d3.select("#serverGrid");
    const gridNode = grid.node();

    const existing = new Map(
      Array.from(gridNode.querySelectorAll(".server-card"))
        .map(node => [Number(node.dataset.serverId), node])
    );

    const ordered = getSortedServers(now);

    ordered.forEach((server, index) => {
      let node = existing.get(server.id);

      if (!node) {
        const wrapper = document.createElement("div");
        wrapper.innerHTML = cardMarkup(server, now);
        node = wrapper.firstElementChild;
      } else {
        updateCardContents(node, server, now);
      }

      // Only move a card if its position actually needs to change.
      // This prevents text inputs from losing focus every second.
      if (gridNode.children[index] !== node) {
        gridNode.insertBefore(node, gridNode.children[index] || null);
      }
    });

    const activeIds = new Set(state.servers.map(server => server.id));

    gridNode.querySelectorAll(".server-card").forEach(node => {
      const id = Number(node.dataset.serverId);

      if (!activeIds.has(id)) {
        node.remove();
      }
    });

    grid.selectAll(".observation-form")
      .on("submit", function(event) {
        event.preventDefault();

        const form = this;
        const serverId = Number(form.dataset.serverId);

        registerObservation(
          serverId,
          form.elements.phase.value,
          form.elements.time.value
        );

        form.elements.time.value = "";
      });
    
    grid.selectAll(".server-name-input")
      .on("change", function() {
        const serverId = Number(this.closest(".server-card").dataset.serverId);

        renameServer(serverId, this.value);
      });

    grid.selectAll(".remove-server-button")
      .on("click", function() {
        const serverId = Number(this.dataset.serverId);

        removeServer(serverId);
      });

    updateRings(now);
  }


  function updateCardContents(node, server, now) {
    const nameInput = node.querySelector(".server-name-input");

    if (document.activeElement !== nameInput) {
      nameInput.value = server.name;
    }
    const tracked = Boolean(server.phase && server.endAt);
    const remaining = tracked ? getRemaining(server, now) : null;
    const phaseClass = tracked ? server.phase : "untracked";
    const phaseLabel = tracked
      ? (server.phase === "countdown" ? "Countdown" : "Wishing")
      : "Not tracked";
    const nextEvent = tracked
      ? (server.phase === "countdown" ? "Wishing begins" : "Countdown resets")
      : "Enter an observed time to begin tracking";
    const nextTime = tracked ? formatClock(server.endAt) : "";
    const lastObserved = server.observedAt
      ? `Observed ${formatDateTime(server.observedAt)}`
      : "No observation recorded";

    node.classList.toggle("is-wishing", server.phase === "wishing");
    node.classList.toggle("is-untracked", !tracked);
    node.querySelector(".phase-pill").className = `phase-pill ${phaseClass}`;
    node.querySelector(".phase-pill").textContent = phaseLabel;
    node.querySelector(".timer-value").textContent = tracked ? formatTime(remaining) : "--:--";
    node.querySelector(".timer-caption").textContent = tracked ? "TIME REMAINING" : "AWAITING OBSERVATION";
    node.querySelector(".next-event").innerHTML = tracked
      ? `${nextEvent}: <strong>${nextTime}</strong>`
      : nextEvent;
    node.querySelector(".card-meta span:first-child").textContent = lastObserved;
    node.querySelector(".card-meta span:last-child").textContent = `${server.cyclesCompleted} cycles`;
    const phaseSelect = node.querySelector('select[name="phase"]');
    if (document.activeElement !== phaseSelect) phaseSelect.value = server.phase || "countdown";
  }

  function updateRings(now) {
    d3.selectAll(".server-card").each(function() {
      const id = Number(this.dataset.serverId);
      const server = state.servers.find(item => item.id === id);
      const tracked = Boolean(server.phase && server.endAt);
      const remaining = tracked ? getRemaining(server, now) : 0;
      const total = server.phase === "wishing" ? WISHING_SECONDS : COUNTDOWN_SECONDS;
      const fraction = tracked ? Math.max(0, Math.min(1, remaining / total)) : 0;
      const circumference = 2 * Math.PI * 30;
      const color = tracked ? COLORS[server.phase] : COLORS.idle;

      const svg = d3.select(this).select("svg");
      svg.select(".ring-track")
        .attr("fill", "none").attr("stroke", "#303a4b").attr("stroke-width", 5);
      svg.select(".ring-progress")
        .attr("fill", "none")
        .attr("stroke", color)
        .attr("stroke-width", 5)
        .attr("stroke-linecap", "round")
        .attr("transform", "rotate(-90 36 36)")
        .attr("stroke-dasharray", circumference)
        .attr("stroke-dashoffset", circumference * (1 - fraction));
    });
  }

  function renderStats(now) {
    const tracked = state.servers.filter(server => server.phase);
    const wishing = tracked.filter(server => server.phase === "wishing");
    const cycles = state.servers.reduce((sum, server) => sum + server.cyclesCompleted, 0);
    const next = tracked
      .map(server => ({ server, endAt: server.endAt }))
      .sort((a, b) => a.endAt - b.endAt)[0];

    $("#trackedCount").innerHTML = `${tracked.length} <small>/ ${state.servers.length}</small>`;
    $("#wishingCount").textContent = wishing.length;
    $("#cycleCount").textContent = cycles;
    $("#nextChange").textContent = next ? formatTime(getRemaining(next.server, now)) : "—";
    $("#nextChangeServer").textContent = next
      ? `${next.server.name} · ${next.server.phase === "countdown" ? "Wishing begins" : "Countdown begins"}`
      : "No active timers";
  }

  function buildTimelineSegments(server, now, horizonEnd) {
    if (!server.phase || !server.endAt) return [];
    const segments = [];
    let phase = server.phase;
    let cursor = now;
    let boundary = server.endAt;
    let safety = 0;

    while (cursor < horizonEnd && safety < 30) {
      const end = Math.min(boundary, horizonEnd);
      if (end > cursor) segments.push({ start: cursor, end, phase });
      if (boundary >= horizonEnd) break;

      cursor = boundary;
      if (phase === "countdown") {
        phase = "wishing";
        boundary += WISHING_SECONDS * 1000;
      } else {
        phase = "countdown";
        boundary += COUNTDOWN_SECONDS * 1000;
      }
      safety += 1;
    }
    return segments;
  }

  function renderTimeline(now) {
    const container = $("#timelineChart");
    const activeServers = state.servers.filter(server => server.phase);
    if (!activeServers.length) {
      container.innerHTML = '<div class="empty-chart">Register an observation for a server to see its timeline.</div>';
      return;
    }

    const width = Math.max(640, container.clientWidth - 24);
    const margin = { top: 10, right: 18, bottom: 27, left: 78 };
    const rowHeight = 28;
    const height = margin.top + margin.bottom + state.servers.length * rowHeight;
    const end = now + TIMELINE_MINUTES * 60 * 1000;
    const x = d3.scaleTime().domain([new Date(now), new Date(end)]).range([margin.left, width - margin.right]);
    const y = d3.scaleBand().domain(state.servers.map(server => server.id)).range([margin.top, height - margin.bottom]).paddingInner(.36);

    const svg = d3.select(container).html("").append("svg")
      .attr("width", width).attr("height", height)
      .attr("viewBox", `0 0 ${width} ${height}`);

    const ticks = x.ticks(d3.timeMinute.every(10));
    svg.append("g").attr("class", "timeline-grid")
      .selectAll("line").data(ticks).join("line")
      .attr("x1", d => x(d)).attr("x2", d => x(d))
      .attr("y1", margin.top - 3).attr("y2", height - margin.bottom);

    svg.append("g").attr("class", "timeline-axis")
      .attr("transform", `translate(0,${height - margin.bottom})`)
      .call(d3.axisBottom(x).ticks(d3.timeMinute.every(10)).tickFormat(d3.timeFormat("%H:%M")).tickSize(0))
      .call(g => g.select(".domain").attr("stroke", "#344052"));

    svg.append("g").selectAll("text.timeline-label")
      .data(state.servers).join("text")
      .attr("class", "timeline-label")
      .attr("x", margin.left - 12)
      .attr("y", server => y(server.id) + y.bandwidth() / 2 + 3)
      .attr("text-anchor", "end")
      .text(server => server.name);

    const rows = svg.append("g");
    state.servers.forEach(server => {
      const rowY = y(server.id);
      rows.append("rect")
        .attr("x", margin.left).attr("y", rowY)
        .attr("width", width - margin.left - margin.right)
        .attr("height", y.bandwidth())
        .attr("rx", 3).attr("fill", "#202938");

      const segments = buildTimelineSegments(server, now, end);
      rows.selectAll(`.segment-${server.id}`)
        .data(segments).join("rect")
        .attr("class", "timeline-bar")
        .attr("x", d => x(new Date(d.start)))
        .attr("y", rowY)
        .attr("width", d => Math.max(0, x(new Date(d.end)) - x(new Date(d.start))))
        .attr("height", y.bandwidth())
        .attr("fill", d => COLORS[d.phase])
        .append("title")
        .text(d => `${server.name}: ${d.phase} · ${formatClock(d.start)}–${formatClock(d.end)}`);
    });

    svg.append("line")
      .attr("class", "timeline-now")
      .attr("x1", x(new Date(now))).attr("x2", x(new Date(now)))
      .attr("y1", margin.top - 3).attr("y2", height - margin.bottom);
  }

  function renderHistory() {
    const filter = $("#historyFilter").value;

    const events = state.events.filter(event =>
      filter === "all" || event.serverId === Number(filter)
    );

    const visible = events.slice(0, 100);
    const tbody = d3.select("#historyBody");

    // Clear existing rows before rendering.
    tbody.selectAll("*").remove();

    if (!visible.length) {
      tbody.append("tr")
        .append("td")
        .attr("colspan", 5)
        .attr("class", "empty-table")
        .text("No events match this filter.");
    } else {
      tbody.selectAll("tr")
        .data(visible, event => event.id)
        .join("tr")
        .html(event => {
          const tagClass = event.type === "observation" ? "observation" :
            event.type === "cycle" ? "cycle" : "transition";

          const source = event.type === "observation"
            ? "Manual observation"
            : "Calculated";

          return `
            <td>${formatDateTime(event.timestamp)}</td>
            <td>${escapeHtml(event.serverName || `Server ${event.serverId}`)}</td>
            <td><span class="event-tag ${tagClass}">${escapeHtml(event.title)}</span></td>
            <td>${escapeHtml(event.details)}</td>
            <td>${source}</td>
          `;
        });
    }

    $("#historyCount").textContent =
      `${events.length} event${events.length === 1 ? "" : "s"} · showing ${visible.length}`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    }[character]));
  }

  function renderAll(now = Date.now()) {
    renderCards(now);
    renderStats(now);
    renderTimeline(now);
    renderHistory();
  }

  function exportCSV() {
    const headers = ["Timestamp", "Server", "Event", "Details", "Source"];
    const rows = state.events.map(event => [
      new Date(event.timestamp).toISOString(),
      event.serverName || `Server ${event.serverId}`,
      event.title,
      event.details,
      event.type === "observation" ? "Manual observation" : "Calculated"
    ]);
    const csv = [headers, ...rows].map(row =>
      row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(",")
    ).join("\r\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `server-event-history-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("Event history exported as CSV.");
  }

  function requestNotifications() {
    if (!("Notification" in window)) {
      showToast("This browser does not support desktop notifications.");
      return;
    }
    Notification.requestPermission().then(permission => {
      notificationsEnabled = permission === "granted";
      $("#notificationsButton").textContent = notificationsEnabled ? "Alerts enabled" : "Enable alerts";
      showToast(notificationsEnabled ? "Phase-change alerts enabled." : "Notification permission was not granted.");
    });
  }

  function confirmAction(title, message, onConfirm) {
    const dialog = $("#confirmDialog");
    $("#dialogTitle").textContent = title;
    $("#dialogMessage").textContent = message;
    const confirmButton = $("#dialogConfirm");
    confirmButton.onclick = () => {
      onConfirm();
      dialog.close();
    };
    dialog.showModal();
  }

  function updateClock() {
    const now = new Date();
    $("#currentClock").textContent = now.toLocaleTimeString([], {
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    $("#currentDate").textContent = now.toLocaleDateString([], {
      weekday: "long", month: "long", day: "numeric", year: "numeric"
    });
  }

  function tick() {
    try {
      const now = Date.now();
      let changed = false;

      state.servers.forEach(server => {
        if (advanceServer(server, now)) {
          changed = true;
        }
      });

      if (changed) saveState();

      const second = Math.floor(now / 1000);

      updateClock();

      if (second !== lastRenderedSecond) {
        renderCards(now);
        renderStats(now);
        updateRings(now);

        if (second % 5 === 0) {
          renderTimeline(now);
        }

        if (changed) {
          renderHistory();
        }

        lastRenderedSecond = second;
      }
    } catch (error) {
      console.error("Timer update failed:", error);
    }
  }

  $("#addServerButton").addEventListener("click", addServer);
  $("#removeEmptyServersButton").addEventListener("click", removeEmptyServers);
  $("#sortSelect").addEventListener("change", () => renderCards());
  $("#historyFilter").addEventListener("change", renderHistory);
  $("#exportButton").addEventListener("click", exportCSV);
  $("#notificationsButton").addEventListener("click", requestNotifications);

  $("#clearHistoryButton").addEventListener("click", () => {
    confirmAction(
      "Clear event history?",
      "This removes the saved event log for all nine servers. Active countdowns will continue running.",
      () => {
        state.events = [];
        state.servers.forEach(server => { server.history = []; });
        saveState();
        renderHistory();
        showToast("Event history cleared.");
      }
    );
  });

  // Catch up on any phase changes that occurred while the page was closed.
  let caughtUp = false;
  state.servers.forEach(server => {
    if (advanceServer(server, Date.now())) caughtUp = true;
  });
  if (caughtUp) saveState();

  updateHistoryFilter();
  renderAll();
  updateClock();
  setInterval(tick, 250);

  window.addEventListener("resize", () => renderTimeline());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      const now = Date.now();
      let changed = false;
      state.servers.forEach(server => {
        if (advanceServer(server, now)) changed = true;
      });
      if (changed) saveState();
      renderAll(now);
    }
  });
})();
