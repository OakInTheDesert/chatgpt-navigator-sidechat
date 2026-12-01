(() => {
  if (window.__CSC_LOADED__) return;
  window.__CSC_LOADED__ = true;

  const DEFAULTS = {
    panelWidth: 390,
    docked: true,
    activeTab: "outline",
    outlineMode: "user",
    contextMode: "recent",
    apiKey: "",
    apiUrl: "https://api.openai.com/v1/responses",
    model: "",
    reasoningEffort: "medium",
    maxOutputTokens: 3000,
    maxContextChars: 120000,
    autoCollapseOnMainClick: true,
    prefetchConversationData: true,
    autoScanHistory: true,
    customInstructions: "Act as a rigorous side-chat research assistant. Use the supplied main-conversation context as reference, but answer the side-chat user's latest request directly. Distinguish facts from assumptions. For equations, code, or technical claims, check internal consistency before answering."
  };

  const state = {
    settings: { ...DEFAULTS },
    panelVisible: true,
    lastSelection: "",
    lastSelectionInfo: null,
    references: [],
    outlineNeedsRender: true,
    outlineCache: newOutlineCache(),
    turns: [],
    scanningHistory: false,
    navigationSequence: 0,
    cancelNativeNavigation: null,
    historyScanDoneForRoute: "",
    conversationPrefetchDoneForRoute: "",
    conversationPrefetchInFlight: false,
    conversationPrefetchError: "",
    chatgptAccessToken: null,
    chatgptAccessTokenAt: 0,
    outlinePersistTimer: null,
    activeTurnId: null,
    activeRouteKey: "",
    routeEpoch: 0,
    routeLoadPromise: null,
    messageRouteKeys: new Map(),
    domRouteKeys: new WeakMap(),
    chatStores: new Map(),
    chatStore: null,
    chatHistory: [],
    sending: false,
    observer: null,
    intersection: null,
    renderTimer: null,
    lastUrl: location.href
  };

  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const cleanText = text => (text || "").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const compactText = text => cleanText(text).replace(/\s+/g, " ");

  const messageView = CSCMessageView.create(makeEl, cleanText);
  const outlineIndex = CSCOutline.createIndex({ cleanText, stableTextHash, rootMatchesTurn });
  const outlineView = CSCOutline.createView(makeEl, compactText, navigateToTurn);
  let referenceSave = Promise.resolve();
  let referenceWrite = null;
  let settingsSave = Promise.resolve();
  const outlineWrites = new Map();

  function storageGet(keys) {
    return new Promise(resolve => chrome.storage.local.get(keys, resolve));
  }
  function storageSet(obj) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(obj, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  }

  function routeKey() {
    // Keep side-chat history isolated per ChatGPT route/conversation.
    const path = location.pathname.replace(/\/+$/, "") || "/";
    return `csc:history:${location.host}${path}`;
  }

  function captureRoute() {
    return { key: routeKey(), epoch: state.routeEpoch };
  }

  function isCurrentRoute(route) {
    return route.key === routeKey() && route.epoch === state.routeEpoch;
  }

  function belongsToCurrentRoute(turn) {
    const key = routeKey();
    if (turn.messageId) {
      const owner = state.messageRouteKeys.get(turn.messageId);
      return !owner || owner === key;
    }
    const owner = turn.root && state.domRouteKeys.get(turn.root);
    return !owner || owner.key === key || owner.role !== turn.role || owner.text !== turn.text;
  }

  function rememberTurnRoute(turn, key = routeKey()) {
    if (turn.messageId) state.messageRouteKeys.set(turn.messageId, key);
    if (turn.root) state.domRouteKeys.set(turn.root, { key, role: turn.role, text: turn.text });
  }

  function makeEl(tag, attrs = {}, text = "") {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") el.className = v;
      else if (k.startsWith("data-")) el.setAttribute(k, v);
      else el[k] = v;
    }
    if (text) el.textContent = text;
    return el;
  }

  function icon(name) {
    const shapes = {
      "panel-close": '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M16 3v18m-7-12 3 3-3 3"/>',
      "panel-open": '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M16 3v18m-4-12-3 3 3 3"/>',
      settings: '<path d="m10 3-.5 2.2a7 7 0 0 0-1.8 1L5.6 5.5l-2 3.5 1.6 1.5a7 7 0 0 0 0 3l-1.6 1.5 2 3.5 2.1-.7a7 7 0 0 0 1.8 1L10 21h4l.5-2.2a7 7 0 0 0 1.8-1l2.1.7 2-3.5-1.6-1.5a7 7 0 0 0 0-3L20.4 9l-2-3.5-2.1.7a7 7 0 0 0-1.8-1L14 3Z"/><circle cx="12" cy="12" r="3"/>',
      refresh: '<path d="M20 5v6h-6M4 19v-6h6"/><path d="M6.2 6.2A8 8 0 0 1 20 11M4 13a8 8 0 0 0 13.8 4.8"/>',
      "new-chat": '<path d="M7 19H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-7l-4 3Z"/><path d="M9 11h6m-3-3v6"/>',
      trash: '<path d="M4 6h16M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7"/>',
      close: '<path d="m6 6 12 12M18 6 6 18"/>',
      attach: '<path d="m9 15 7-7a3 3 0 0 0-4.2-4.2l-8 8a5 5 0 0 0 7.1 7.1l8.5-8.5a2 2 0 0 0-2.8-2.8l-8.5 8.5"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      send: '<path d="m21 3-7 18-4-7-7-4 18-7ZM10 14 21 3"/>',
      outline: '<path d="M10 6h10M10 12h10M10 18h10M4 6h.01M4 12h.01M4 18h.01"/>',
      chat: '<path d="M7 19H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-7l-4 3Z"/><path d="M7 9h10M7 13h6"/>'
    };
    return `<svg class="csc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${shapes[name]}</svg>`;
  }

  function buildPanel() {
    const panel = makeEl("aside", { id: "csc-panel" });
    panel.innerHTML = `
      <div id="csc-resize-handle" title="Drag to resize"></div>
      <div class="csc-header">
        <div class="csc-title-row">
          <div class="csc-title">Navigator + Side Chat</div>
          <div class="csc-title-row" style="margin:0; gap:5px">
            <span class="csc-pill" id="csc-api-pill"><span class="csc-status-dot" id="csc-api-dot"></span><span id="csc-api-label">API</span></span>
            <button class="csc-icon-btn" id="csc-settings-btn" title="Settings" aria-label="Settings">${icon("settings")}</button>
            <button class="csc-icon-btn" id="csc-collapse-btn" title="Collapse side panel" aria-label="Collapse side panel">${icon("panel-close")}</button>
          </div>
        </div>
        <div class="csc-tabbar">
          <button class="csc-tab csc-active" data-csc-tab="outline">${icon("outline")}<span>Outline</span></button>
          <button class="csc-tab" data-csc-tab="chat">${icon("chat")}<span>Side Chat</span></button>
        </div>
      </div>
      <div class="csc-body">
        <section class="csc-view csc-active" data-csc-view="outline">
          <div class="csc-outline-controls">
            <input id="csc-outline-search" class="csc-input" placeholder="Search turns…" />
            <select id="csc-outline-mode" class="csc-select">
              <option value="user">User prompts</option>
              <option value="all">Prompt + answer</option>
            </select>
            <button class="csc-icon-btn" id="csc-rescan-outline" title="Reload full history (conversation data first, DOM scan fallback)" aria-label="Reload conversation outline">${icon("refresh")}</button>
          </div>
          <div id="csc-outline-status" class="csc-outline-status"></div>
          <div id="csc-outline-list"></div>
        </section>
        <section class="csc-view" data-csc-view="chat">
          <div class="csc-chat-toolbar">
            <div class="csc-thread-row">
              <select id="csc-chat-thread" class="csc-select" title="Side-chat history" aria-label="Side-chat history" disabled></select>
              <div class="csc-thread-actions">
                <button class="csc-icon-btn" id="csc-new-thread" title="New side-chat thread" aria-label="New side-chat thread">${icon("new-chat")}</button>
                <button class="csc-icon-btn" id="csc-clear-thread" title="Clear current side-chat history" aria-label="Clear current side-chat history">${icon("trash")}</button>
              </div>
            </div>
          </div>
          <div id="csc-chat-messages"></div>
          <div class="csc-compose">
            <div class="csc-context-row">
              <select id="csc-context-mode" class="csc-select" aria-label="Main-chat context">
                <option value="recent">Recent 12 turns</option>
                <option value="full">Full conversation</option>
                <option value="none">No main-chat context</option>
              </select>
              <span id="csc-context-meta" class="csc-context-meta"></span>
              <button class="csc-icon-btn" id="csc-add-selection" title="Attach selection" aria-label="Attach selection">${icon("attach")}</button>
              <button class="csc-icon-btn" id="csc-clear-references" title="Clear attached references" aria-label="Clear attached references">${icon("trash")}</button>
            </div>
            <div id="csc-reference-list" class="csc-reference-list"></div>
            <div class="csc-input-row">
              <textarea id="csc-chat-input" class="csc-textarea" rows="1" aria-label="Side Chat message" title="Enter to send · Shift+Enter for a new line" placeholder="Message…"></textarea>
              <button class="csc-button csc-primary" id="csc-send-btn" title="Send (Enter)" aria-label="Send message">${icon("send")}</button>
            </div>
          </div>
        </section>
      </div>
      <section class="csc-settings" id="csc-settings">
        <div class="csc-settings-head"><strong>Settings</strong><button class="csc-icon-btn" id="csc-settings-close" title="Close settings" aria-label="Close settings">${icon("close")}</button></div>
        <div class="csc-settings-scroll">
          <div class="csc-field">
            <label class="csc-label" for="csc-api-key">OpenAI API key</label>
            <input id="csc-api-key" class="csc-input" type="password" autocomplete="off" placeholder="sk-…" />
            <div class="csc-help">Stored in chrome.storage.local for this browser profile. The key is sent only to the API URL you configure below when Side Chat sends a request. ChatGPT subscriptions and API billing are separate.</div>
          </div>
          <div class="csc-field">
            <label class="csc-label" for="csc-api-url">API URL / Base URL</label>
            <input id="csc-api-url" class="csc-input" type="url" spellcheck="false" placeholder="https://api.openai.com/v1/responses" />
            <div class="csc-help">Accepts a full Responses endpoint or a base URL. For example, <code>https://gateway.example.com/v1</code> becomes <code>/v1/responses</code>. Custom servers must implement an OpenAI Responses-compatible endpoint.</div>
            <div class="csc-settings-actions" style="justify-content:flex-start; margin-top:8px">
              <button class="csc-button" id="csc-authorize-api-host">Authorize custom host</button>
              <span id="csc-api-host-status" class="csc-help" style="margin:0"></span>
            </div>
          </div>
          <div class="csc-field">
            <label class="csc-label" for="csc-model">Model</label>
            <input id="csc-model" class="csc-input" placeholder="Model ID" />
          </div>
          <div class="csc-field">
            <label class="csc-label" for="csc-reasoning">Reasoning effort</label>
            <select id="csc-reasoning" class="csc-select">
              <option value="none">None / model default</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="xhigh">Extra high</option>
              <option value="max">Max</option>
            </select>
          </div>
          <div class="csc-field">
            <label class="csc-label" for="csc-max-output">Max output tokens</label>
            <input id="csc-max-output" class="csc-input" type="number" min="256" max="128000" step="256" />
          </div>
          <div class="csc-field">
            <label class="csc-label" for="csc-max-context">Max copied context characters</label>
            <input id="csc-max-context" class="csc-input" type="number" min="10000" max="1000000" step="10000" />
            <div class="csc-help">If a long conversation exceeds this limit, the extension keeps the newest portion.</div>
          </div>
          <div class="csc-field">
            <label class="csc-label" for="csc-instructions">Side Chat instructions</label>
            <textarea id="csc-instructions" class="csc-textarea"></textarea>
          </div>
          <div id="csc-settings-save-error" class="csc-help" role="alert" hidden></div>
          <div class="csc-settings-actions">
            <button class="csc-button" id="csc-clear-key">Clear API key</button>
            <button class="csc-button csc-primary" id="csc-save-settings">Save</button>
          </div>
        </div>
      </section>
    `;
    document.documentElement.appendChild(panel);

    const badge = makeEl("button", { id: "csc-collapsed-badge", class: "csc-collapsed-badge", title: "Expand side panel" });
    badge.setAttribute("aria-label", "Expand side panel");
    badge.innerHTML = `<span class="csc-badge-content">${icon("panel-open")}<span class="csc-badge-label">Outline / Chat</span></span>`;
    badge.style.display = "none";
    document.documentElement.appendChild(badge);

    const selectionAction = makeEl("button", { id: "csc-selection-action", class: "csc-selection-action", title: "Attach the selected main-chat text to Side Chat" });
    selectionAction.innerHTML = `${icon("attach")}<span>Add to Side Chat</span>`;
    selectionAction.style.display = "none";
    document.documentElement.appendChild(selectionAction);
  }

  async function loadSettings() {
    const data = await storageGet(["csc:settings"]);
    state.settings = { ...DEFAULTS, ...(data["csc:settings"] || {}) };
    applySettingsToUI();
    applyLayout();
    setActiveTab(state.settings.activeTab || "outline", false);
  }

  function applySettingsToUI() {
    $("csc-outline-mode").value = state.settings.outlineMode;
    if (!["recent", "full", "none"].includes(state.settings.contextMode)) state.settings.contextMode = "none";
    $("csc-context-mode").value = state.settings.contextMode;
    $("csc-api-key").value = state.settings.apiKey || "";
    $("csc-api-url").value = state.settings.apiUrl || DEFAULTS.apiUrl;
    $("csc-model").value = state.settings.model || "";
    $("csc-reasoning").value = state.settings.reasoningEffort || "medium";
    $("csc-max-output").value = state.settings.maxOutputTokens || 3000;
    $("csc-max-context").value = state.settings.maxContextChars || 120000;
    $("csc-instructions").value = state.settings.customInstructions || DEFAULTS.customInstructions;
    updateApiPill();
  }

  function applyLayout() {
    const width = clamp(Number(state.settings.panelWidth) || 390, 300, Math.min(680, window.innerWidth - 24));
    document.documentElement.style.setProperty("--csc-panel-width", `${width}px`);
    document.body?.classList.toggle("csc-docked", !!state.settings.docked && state.panelVisible && window.innerWidth > 900);
    resizeChatInput();
  }

  function updateApiPill(status = null, label = null) {
    const dot = $("csc-api-dot");
    const text = $("csc-api-label");
    dot.className = "csc-status-dot";
    if (status) dot.classList.add(status);
    else if (state.settings.apiKey) dot.classList.add(state.settings.model ? "csc-ok" : "csc-bad");
    text.textContent = label || (state.settings.apiKey ? (state.settings.model || "Model needed") : "API key needed");
  }

  function setActiveTab(tab, persist = true) {
    const valid = tab === "chat" ? "chat" : "outline";
    document.querySelectorAll("#csc-panel [data-csc-tab]").forEach(el => el.classList.toggle("csc-active", el.dataset.cscTab === valid));
    document.querySelectorAll("#csc-panel [data-csc-view]").forEach(el => el.classList.toggle("csc-active", el.dataset.cscView === valid));
    const changed = state.settings.activeTab !== valid;
    state.settings.activeTab = valid;
    if (persist && changed) saveSettings({ activeTab: valid }, false);
    if (valid === "chat") {
      renderChat();
      renderReferences();
      updateContextMeta();
      resizeChatInput();
    }
  }

  function reportSaveResult(label, saved) {
    if (!saved) updateApiPill("csc-bad", label);
    else if ($("csc-api-label").textContent === label) {
      updateApiPill(state.sending ? "csc-busy" : null, state.sending ? "Thinking…" : null);
    }
  }

  function saveSettings(fields, applyOnSuccess = true) {
    settingsSave = settingsSave.then(async () => {
      try {
        await storageSet({ "csc:settings": { ...state.settings, ...fields } });
        if (applyOnSuccess) Object.assign(state.settings, fields);
        reportSaveResult("Settings not saved", true);
        return true;
      } catch {
        reportSaveResult("Settings not saved", false);
        return false;
      }
    });
    return settingsSave;
  }

  const MESSAGE_SELECTOR = '[data-message-author-role="user"], [data-message-author-role="assistant"], li[data-message-role="user"], li[data-message-role="assistant"], [data-chatgpt-search-unit-key$=":user"], [data-chatgpt-search-unit-key$=":assistant"], [data-content-search-unit-key$=":user"], [data-content-search-unit-key$=":assistant"], [data-chatgpt-search-message-ids]';

  function conversationRoot() {
    const roots = Array.from(document.querySelectorAll('main, [role="main"]'));
    return roots.find(root => root.getClientRects().length && getComputedStyle(root).visibility !== "hidden")
      || (roots.length ? null : document.body);
  }

  function findTurnRoot(messageEl) {
    const unit = messageEl.closest('[data-chatgpt-search-unit-key], [data-chatgpt-search-message-ids], li[data-message-role]');
    if (unit) return unit;
    const legacy = messageEl.closest('[data-testid^="conversation-turn"], article[data-turn], section[data-turn]');
    if (legacy) return legacy;
    const shell = messageEl.closest('[data-turn-id-container]');
    return shell?.querySelector('[data-testid^="conversation-turn"], article[data-turn], section[data-turn]')
      || shell || messageEl.closest('[data-content-search-unit-key], article') || messageEl.parentElement || messageEl;
  }

  function turnRole(root) {
    const role = root.getAttribute("data-message-author-role") || root.getAttribute("data-message-role") || root.getAttribute("data-turn");
    if (role === "user" || role === "assistant") return role;
    const key = root.getAttribute("data-chatgpt-search-unit-key") || root.getAttribute("data-content-search-unit-key") || "";
    return key.match(/:(user|assistant)$/)?.[1]
      || root.querySelector('[data-message-author-role], [data-conversation-role]')?.getAttribute("data-message-author-role")
      || root.querySelector('[data-conversation-role]')?.getAttribute("data-conversation-role") || "";
  }

  function turnMessageIds(root) {
    const ids = (root.getAttribute("data-chatgpt-search-message-ids") || "").trim().split(/\s+/).filter(Boolean);
    for (const node of [root, ...root.querySelectorAll('[data-message-id], [data-message-uuid], [data-chatgpt-selection-message-id]')]) {
      const id = node.getAttribute("data-message-id") || node.getAttribute("data-message-uuid") || node.getAttribute("data-chatgpt-selection-message-id");
      if (id) ids.push(id);
    }
    if (root.matches('li[data-message-role]') && root.id) ids.push(root.id);
    if (!ids.length) {
      const id = root.getAttribute("data-turn-id") || root.getAttribute("data-turn-id-container");
      if (id) ids.push(id);
    }
    return [...new Set(ids)];
  }

  function turnContent(root, role, messageId = "") {
    const selector = `[data-message-author-role="${role}"]`;
    if (root.matches(selector)) return root;
    const selected = messageId ? root.querySelector(`[data-chatgpt-selection-message-id="${CSS.escape(messageId)}"]`) : null;
    return selected || root.querySelector(selector)
      || root.querySelector(role === "user" ? '[data-user-message-bubble]' : '[data-markdown-text-style="assistant-message"], .markdown')
      || root;
  }

  function turnText(root, role, messageId = "") {
    const content = turnContent(root, role, messageId);
    if (content !== root || root.matches('[data-message-author-role]')) return cleanText(content.innerText || content.textContent || "");
    const copy = content.cloneNode(true);
    copy.querySelectorAll('[data-conversation-role], [data-message-attribution], [data-message-actions], [data-message-content-controls], h5.sr-only, h6.sr-only, button:not([data-user-message-bubble]), [popover], script, style').forEach(node => node.remove());
    return cleanText(copy.textContent || "");
  }

  function rootMatchesTurn(root, turn) {
    const ids = turnMessageIds(root);
    if (turn.messageId && ids.length) return ids.includes(turn.messageId);
    return turnRole(root) === turn.role && turnText(root, turn.role) === turn.text;
  }

  function outlineCacheKey() {
    const path = location.pathname.replace(/\/+$/, "") || "/";
    return `csc:outline:v3:${location.host}${path}`;
  }

  function stableTextHash(text) {
    let h = 2166136261;
    const sample = String(text || "").slice(0, 4000);
    for (let i = 0; i < sample.length; i += 1) {
      h ^= sample.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function turnOrderFromId(id, fallback = 0) {
    const match = String(id || "").match(/conversation-turn-(\d+)/i);
    return match ? Number(match[1]) : fallback;
  }


  function conversationIdFromPath() {
    const match = location.pathname.match(/\/c\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]) : null;
  }

  function getPersistentTurnShells() {
    const nodes = conversationRoot()?.querySelectorAll(`${MESSAGE_SELECTOR}, [data-testid^="conversation-turn-"], [data-turn-id-container]`) || [];
    const shells = [];
    const seenRoots = new Set();
    for (const node of nodes) {
      if ($("csc-panel")?.contains(node)) continue;
      const root = findTurnRoot(node);
      if (seenRoots.has(root)) continue;
      seenRoots.add(root);
      const role = turnRole(root);
      if (role && role !== "user" && role !== "assistant") continue;
      const messageIds = turnMessageIds(root);
      if (messageIds.length && messageIds.every(messageId => !belongsToCurrentRoute({ messageId }))) continue;
      if (!messageIds.length && !belongsToCurrentRoute({ root, role, text: turnText(root, role) })) continue;
      const id = root.getAttribute("data-testid") || root.id || (messageIds[0] ? `csc-api-${messageIds[0]}` : "");
      if (!id) continue;
      shells.push({ id, role, messageId: messageIds[0] || "", messageIds, root, order: turnOrderFromId(id, shells.length + 1) });
    }
    return shells;
  }

  async function fetchChatGptAccessToken(force = false) {
    if (!force && state.chatgptAccessToken && Date.now() - state.chatgptAccessTokenAt < 10 * 60 * 1000) {
      return state.chatgptAccessToken;
    }
    const response = await fetch(`${location.origin}/api/auth/session`, { credentials: "include" });
    if (!response.ok) throw new Error(`session HTTP ${response.status}`);
    const data = await response.json();
    if (!data?.accessToken) throw new Error("ChatGPT session did not expose an access token");
    state.chatgptAccessToken = data.accessToken;
    state.chatgptAccessTokenAt = Date.now();
    return data.accessToken;
  }

  function mergePrefetchedTurns(prefetched) {
    prefetched.forEach(turn => rememberTurnRoute(turn));
    const existingById = new Map(state.turns.map(turn => [turn.id, turn]));
    const existingByMessageId = new Map(state.turns.filter(turn => turn.messageId).map(turn => [turn.messageId, turn]));
    const matchedExistingIds = new Set();
    const next = [];

    for (const incoming of prefetched) {
      const existing = existingById.get(incoming.id) || (incoming.messageId ? existingByMessageId.get(incoming.messageId) : null);
      if (existing) matchedExistingIds.add(existing.id);
      next.push({
        id: existing?.id || incoming.id,
        messageId: incoming.messageId || existing?.messageId || "",
        role: incoming.role,
        text: existing?.root?.isConnected && existing.text ? existing.text : incoming.text,
        root: existing?.root?.isConnected ? existing.root : (incoming.root?.isConnected ? incoming.root : null),
        // `order` is the canonical sequence from the conversation data chain. Once
        // established, DOM virtualization must never overwrite it.
        order: Number.isFinite(incoming.order) ? incoming.order : (existing?.order ?? next.length + 1),
        domOrder: Number.isFinite(incoming.domOrder) ? incoming.domOrder : (existing?.domOrder ?? null),
        source: "conversation-data"
      });
    }

    // Preserve a newly streaming live turn that may not have landed in the conversation payload yet.
    for (const existing of state.turns) {
      if (!matchedExistingIds.has(existing.id) && belongsToCurrentRoute(existing)
        && existing.root?.isConnected && rootMatchesTurn(existing.root, existing)) next.push(existing);
    }
    state.turns = CSCOutline.sortTurns(next);
    markOutlineChanged();
  }

  async function prefetchConversationOutline(force = false) {
    const currentRoute = routeKey();
    const request = captureRoute();
    const isCurrent = () => isCurrentRoute(request) && state.conversationPrefetchInFlight === request;
    const conversationId = conversationIdFromPath();
    if (!conversationId || state.settings.prefetchConversationData === false) return false;
    if (!force && state.conversationPrefetchDoneForRoute === currentRoute) return true;
    if (state.conversationPrefetchInFlight) return false;

    state.conversationPrefetchInFlight = request;
    state.conversationPrefetchError = "";
    updateOutlineStatus("Loading full conversation history…");

    try {
      let messages = [];
      let backgroundError = "";
      try {
        const result = await chrome.runtime.sendMessage({
          type: "CSC_FETCH_CHATGPT_CONVERSATION",
          origin: location.origin,
          conversationId
        });
        if (result?.ok && Array.isArray(result.messages)) messages = result.messages;
        else backgroundError = result?.error || "background conversation fetch failed";
      } catch (error) {
        backgroundError = error?.message || String(error);
      }
      if (!isCurrent()) return false;

      // Direct same-origin fallback for Chromium variants whose service-worker cookie behavior differs.
      if (!messages.length) {
        try {
          let token = await fetchChatGptAccessToken(false);
          if (!isCurrent()) return false;
          let response = await fetch(`${location.origin}/backend-api/conversation/${encodeURIComponent(conversationId)}`, {
            credentials: "include",
            headers: { Authorization: `Bearer ${token}` }
          });
          if (response.status === 401 || response.status === 403) {
            state.chatgptAccessToken = null;
            token = await fetchChatGptAccessToken(true);
            if (!isCurrent()) return false;
            response = await fetch(`${location.origin}/backend-api/conversation/${encodeURIComponent(conversationId)}`, {
              credentials: "include",
              headers: { Authorization: `Bearer ${token}` }
            });
          }
          if (!response.ok) throw new Error(`conversation HTTP ${response.status}`);
          messages = CSCConversationData.linearize(await response.json(), cleanText);
        } catch (directError) {
          throw new Error(`${backgroundError || "Conversation prefetch failed"}; direct fallback: ${directError?.message || directError}`);
        }
      }
      if (!isCurrent()) return false;
      if (!messages.length) throw new Error("conversation payload contained no visible user/assistant messages");

      const shells = getPersistentTurnShells();
      const shellByMessageId = new Map(shells.flatMap(shell => shell.messageIds.map(id => [id, shell])));
      const exactPositionalAlignment = shells.length === messages.length && shells.every((shell, index) =>
        (!shell.role || shell.role === messages[index].role) && turnText(shell.root, messages[index].role, messages[index].messageId) === messages[index].text);

      const prefetched = messages.map((message, index) => {
        let shell = message.messageId ? shellByMessageId.get(message.messageId) : null;
        if (!shell && exactPositionalAlignment) shell = shells[index];
        return {
          id: message.messageId ? `csc-api-${message.messageId}` : (shell?.id || `csc-api-${index + 1}`),
          messageId: message.messageId,
          role: message.role,
          text: message.text,
          root: shell?.root || null,
          // The API branch chain is authoritative for history order. DOM turn numbers
          // are kept only as a navigation hint because long-chat virtualization can
          // recycle or otherwise make them non-canonical.
          order: index + 1,
          domOrder: Number.isFinite(shell?.order) ? shell.order : null
        };
      });

      mergePrefetchedTurns(prefetched);
      state.conversationPrefetchDoneForRoute = currentRoute;
      state.historyScanDoneForRoute = currentRoute;
      await persistOutlineCache(request);
      if (!isCurrent()) return false;
      renderOutline();
      resetIntersectionObserver();
      updateContextMeta();
      updateOutlineStatus(`Full history loaded: ${messages.length} turns`);
      setTimeout(() => {
        if (isCurrentRoute(request) && state.conversationPrefetchDoneForRoute === currentRoute) updateOutlineStatus("");
      }, 1800);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      state.conversationPrefetchError = error?.message || String(error);
      updateOutlineStatus("Full-history prefetch unavailable; using DOM fallback.");
      setTimeout(() => { if (isCurrentRoute(request)) updateOutlineStatus(""); }, 2400);
      if (state.settings.autoScanHistory !== false && state.historyScanDoneForRoute !== currentRoute) {
        state.historyScanDoneForRoute = currentRoute;
        setTimeout(() => { if (isCurrentRoute(request)) scanConversationHistory(false); }, 450);
      }
      return false;
    } finally {
      if (state.conversationPrefetchInFlight === request) state.conversationPrefetchInFlight = false;
    }
  }

  function extractTurns() {
    if (state.activeRouteKey && state.activeRouteKey !== routeKey()) return [];
    const nodes = conversationRoot()?.querySelectorAll(MESSAGE_SELECTOR) || [];
    const turns = [];
    const seenRoots = new Set();
    const knownRoles = new Map(state.turns.filter(turn => turn.messageId).map(turn => [turn.messageId, turn.role]));

    for (const node of nodes) {
      if ($("csc-panel")?.contains(node)) continue;
      const root = findTurnRoot(node);
      const role = turnRole(root);
      if ((role !== "user" && role !== "assistant") || seenRoots.has(root)) continue;
      const messageIds = turnMessageIds(root);
      const messageId = messageIds.find(id => knownRoles.get(id) === role) || messageIds[0] || "";
      const text = turnText(root, role, messageId);
      if (!text) continue;
      seenRoots.add(root);
      let id = messageId ? `csc-api-${messageId}` : (root.getAttribute("data-testid") || root.id || root.getAttribute("data-chatgpt-search-unit-key") || root.getAttribute("data-content-search-unit-key") || root.dataset.cscTurnId);
      if (!id) {
        id = `csc-${role}-${stableTextHash(text)}`;
        root.dataset.cscTurnId = id;
      }
      const order = turnOrderFromId(id, turns.length + 1);
      const turn = { id, messageId, role, text, root, order, source: "dom" };
      if (!belongsToCurrentRoute(turn)) continue;
      rememberTurnRoute(turn);
      turns.push(turn);
    }
    return turns;
  }

  function newOutlineCache() {
    return { snapshot: [], revision: 0, savedRevision: 0 };
  }

  function markOutlineChanged() {
    state.outlineNeedsRender = true;
    state.outlineCache.revision += 1;
  }

  function mergeLiveTurns(liveTurns, persist = true) {
    if (state.activeRouteKey && state.activeRouteKey !== routeKey()) return false;
    const { changed, rootsChanged } = outlineIndex.merge(state.turns, liveTurns);
    for (const turn of liveTurns) rememberTurnRoute(turn);
    if (changed) markOutlineChanged();
    if (persist && state.outlineCache.revision !== state.outlineCache.savedRevision) schedulePersistOutlineCache();
    return rootsChanged;
  }

  async function loadOutlineCache(route = captureRoute()) {
    const key = outlineCacheKey();
    const pending = outlineWrites.get(key);
    if (pending) await pending;
    if (!isCurrentRoute(route)) return;
    const data = await storageGet([key]);
    if (!isCurrentRoute(route)) return;
    const cached = Array.isArray(data[key]) ? data[key] : [];
    state.turns = CSCOutline.sortTurns(cached.map((t, idx) => ({
      id: String(t.id || `cached-${idx}`),
      messageId: String(t.messageId || ""),
      role: t.role === "assistant" ? "assistant" : "user",
      text: String(t.text || ""),
      order: Number.isFinite(Number(t.order)) ? Number(t.order) : turnOrderFromId(t.id, idx + 1),
      domOrder: t.domOrder != null && Number.isFinite(Number(t.domOrder)) ? Number(t.domOrder) : null,
      source: "cache",
      root: null
    })).filter(t => t.text));
    state.turns.forEach(turn => rememberTurnRoute(turn, route.key));
    state.outlineCache.snapshot = CSCOutline.snapshot(state.turns);
    state.outlineNeedsRender = true;
  }

  function schedulePersistOutlineCache() {
    clearTimeout(state.outlinePersistTimer);
    const route = captureRoute();
    state.outlinePersistTimer = setTimeout(() => persistOutlineCache(route), 450);
  }

  async function persistOutlineCache(route = captureRoute()) {
    if (!isCurrentRoute(route) || state.activeRouteKey !== route.key) return;
    const cache = state.outlineCache;
    const key = outlineCacheKey();
    while (outlineWrites.has(key)) await outlineWrites.get(key);
    if (!isCurrentRoute(route) || cache.savedRevision === cache.revision) return;
    const revision = cache.revision;
    const compact = CSCOutline.snapshot(state.turns);
    if (CSCOutline.sameSnapshot(compact, cache.snapshot)) {
      cache.savedRevision = revision;
      return;
    }
    const saving = storageSet({ [key]: compact }).then(() => {
      cache.snapshot = compact;
      cache.savedRevision = revision;
    }).catch(error => {
      console.warn("[CSC outline cache]", error);
    }).finally(() => {
      outlineWrites.delete(key);
    });
    outlineWrites.set(key, saving);
    await saving;
  }

  function scheduleOutlineUpdate() {
    clearTimeout(state.renderTimer);
    state.renderTimer = setTimeout(() => updateOutline().catch(err => console.warn("[CSC outline]", err)), 220);
  }

  async function handleRouteChange() {
    state.cancelNativeNavigation?.();
    state.activeRouteKey = routeKey();
    state.routeEpoch += 1;
    const route = captureRoute();
    clearTimeout(state.outlinePersistTimer);
    state.navigationSequence += 1;
    state.scanningHistory = false;
    state.conversationPrefetchInFlight = false;
    state.intersection?.disconnect();
    const rescanButton = $("csc-rescan-outline");
    if (rescanButton) rescanButton.disabled = false;
    state.outlineNeedsRender = true;
    state.outlineCache = newOutlineCache();
    state.activeTurnId = null;
    state.lastSelection = "";
    state.lastSelectionInfo = null;
    state.references = [];
    state.chatStore = null;
    state.chatHistory = [];
    state.turns = [];
    messageView.clear($("csc-chat-messages"));
    state.historyScanDoneForRoute = "";
    state.conversationPrefetchDoneForRoute = "";
    state.conversationPrefetchError = "";
    renderOutline();
    renderChat();
    renderReferences();
    updateContextMeta();
    updateOutlineStatus("");
    $("csc-selection-action")?.style.setProperty("display", "none");
    const loading = Promise.all([loadChatHistory(route), loadReferences(route), loadOutlineCache(route)]);
    state.routeLoadPromise = loading;
    try {
      await loading;
    } finally {
      if (state.routeLoadPromise === loading) state.routeLoadPromise = null;
    }
  }

  async function updateOutline() {
    const currentKey = routeKey();
    const loading = state.activeRouteKey !== currentKey ? handleRouteChange() : state.routeLoadPromise;
    const route = captureRoute();
    if (loading) await loading;
    if (!isCurrentRoute(route)) return;

    const rootsChanged = mergeLiveTurns(extractTurns());
    const needsRender = state.outlineNeedsRender;
    if (needsRender) {
      renderOutline();
      updateContextMeta();
    } else if (rootsChanged) {
      outlineView.updateMounts();
    }
    if (needsRender || rootsChanged) resetIntersectionObserver();

    if (state.settings.prefetchConversationData !== false && state.conversationPrefetchDoneForRoute !== currentKey && !state.conversationPrefetchInFlight && !state.conversationPrefetchError) {
      prefetchConversationOutline(false).catch(err => console.warn("[CSC full-history prefetch]", err));
      return;
    }

    if (state.settings.prefetchConversationData === false && state.settings.autoScanHistory !== false && state.historyScanDoneForRoute !== currentKey && !state.scanningHistory) {
      state.historyScanDoneForRoute = currentKey;
      setTimeout(() => { if (isCurrentRoute(route)) scanConversationHistory(false); }, 500);
    }
  }

  function updateOutlineStatus(text = "") {
    const el = $("csc-outline-status");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("csc-visible", !!text);
  }

  function renderOutline() {
    const query = compactText($("csc-outline-search")?.value || "").toLowerCase();
    const mode = $("csc-outline-mode")?.value || state.settings.outlineMode || "user";
    outlineView.render($("csc-outline-list"), state.turns, mode, query, state.activeTurnId);
    state.outlineNeedsRender = false;
  }

  function setCurrentOutline(id) {
    state.activeTurnId = id;
    outlineView.setCurrent(id);
  }

  function getConversationScroller() {
    const main = conversationRoot();
    if (!main) return null;
    const timeline = main.querySelector('[data-app-action-timeline-scroll]');
    if (timeline && timeline.clientHeight > 0 && timeline.clientWidth > 0
      && /(auto|scroll|overlay)/.test(getComputedStyle(timeline).overflowY)
      && timeline.scrollHeight > timeline.clientHeight + 2) return timeline;
    const live = state.turns.find(t => t.root?.isConnected && main.contains(t.root))?.root || main.querySelector(MESSAGE_SELECTOR) || main;
    let el = live instanceof Element ? live : null;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = getComputedStyle(el);
      if (/(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 2) return el;
      el = el.parentElement;
    }
    const candidates = Array.from(main.querySelectorAll('div, section, ol')).filter(node =>
      !$("csc-panel")?.contains(node) && node.clientHeight > Math.min(180, window.innerHeight * 0.25)
      && node.scrollHeight > node.clientHeight + 2 && /(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY));
    candidates.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth);
    if (candidates.length) return candidates[0];
    return document.scrollingElement || document.documentElement;
  }

  function conversationScrollRange(scroller) {
    const travel = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const reversed = scroller.scrollTop < 0 || getComputedStyle(scroller).flexDirection === "column-reverse";
    return { min: reversed ? -travel : 0, max: reversed ? 0 : travel, travel };
  }

  function conversationScrollOffset(scroller, range = conversationScrollRange(scroller)) {
    return clamp(scroller.scrollTop - range.min, 0, range.travel);
  }

  function setConversationScrollOffset(scroller, offset) {
    const range = conversationScrollRange(scroller);
    scroller.scrollTo({ top: range.min + clamp(offset, 0, range.travel), behavior: "instant" });
  }

  function conversationViewportTop(scroller) {
    return scroller === document.scrollingElement || scroller === document.documentElement
      ? 0 : scroller.getBoundingClientRect().top + scroller.clientTop;
  }

  function alignConversationTurn(scroller, root) {
    const range = conversationScrollRange(scroller);
    const delta = root.getBoundingClientRect().top - conversationViewportTop(scroller) - Math.min(80, scroller.clientHeight * 0.12);
    if (Math.abs(delta) > 1) scroller.scrollTo({ top: clamp(scroller.scrollTop + delta, range.min, range.max), behavior: "instant" });
  }

  function findNavigationRoot(turn) {
    const main = conversationRoot();
    if (!main) return null;
    if (turn.messageId) {
      const id = CSS.escape(turn.messageId);
      const node = main.querySelector(`[data-message-id="${id}"], [data-message-uuid="${id}"], [data-chatgpt-selection-message-id="${id}"], [data-chatgpt-search-message-ids~="${id}"], li[data-message-role][id="${id}"], [data-turn-id="${id}"], [data-turn-id-container="${id}"]`);
      if (node && !$("csc-panel")?.contains(node)) return findTurnRoot(node);
    }

    const root = turn.root?.isConnected && main.contains(turn.root) ? turn.root : null;
    if (!root) return null;
    return rootMatchesTurn(root, turn) ? root : null;
  }

  function requestNativeNavigation(messageId, isCurrent) {
    if (!messageId || document.documentElement.getAttribute("data-csc-native-navigation") !== "ready") return Promise.resolve(false);
    return new Promise(resolve => {
      const requestId = crypto.randomUUID();
      const pathname = location.pathname;
      const finish = used => {
        window.removeEventListener("message", onResult);
        clearTimeout(timer);
        clearInterval(poll);
        if (state.cancelNativeNavigation === cancel) state.cancelNativeNavigation = null;
        resolve(used);
      };
      const cancel = () => {
        window.postMessage({ type: "CSC_NATIVE_NAVIGATION_CANCEL", requestId }, location.origin);
        finish(false);
      };
      const onResult = event => {
        if (event.source === window && event.origin === location.origin
          && event.data?.type === "CSC_NATIVE_NAVIGATION_RESULT" && event.data.requestId === requestId) finish(event.data.used === true);
      };
      const timer = setTimeout(cancel, 8500);
      const poll = setInterval(() => { if (!isCurrent()) cancel(); }, 50);
      state.cancelNativeNavigation = cancel;
      window.addEventListener("message", onResult);
      window.postMessage({ type: "CSC_NATIVE_NAVIGATION_REQUEST", requestId, pathname, messageId }, location.origin);
    });
  }

  async function navigateToTurn(turnId, options = {}) {
    state.cancelNativeNavigation?.();
    const sequence = ++state.navigationSequence;
    const currentRoute = routeKey();
    const target = state.turns.find(t => t.id === turnId);
    if (!target) return false;
    // The message UUID stays stable across cache refreshes and DOM remounts.
    const messageId = target.messageId;
    const resolveTurn = () => messageId
      ? state.turns.find(t => t.messageId === messageId)
      : state.turns.find(t => t.id === turnId);
    const isCurrent = () => sequence === state.navigationSequence && routeKey() === currentRoute;
    updateOutlineStatus("Locating conversation turn…");
    await requestNativeNavigation(messageId, isCurrent);
    if (!isCurrent()) return false;
    const scroller = getConversationScroller();
    if (!scroller) {
      updateOutlineStatus("Open the conversation view to locate this turn.");
      return false;
    }
    let lower = 0;
    let upper = conversationScrollRange(scroller).travel;
    let previousMax = upper;
    let lastAnchor = null;
    let bootstrapped = false;
    let lastScrollAt = 0;
    let fingerprint = "";
    let lastProgressAt = Date.now();
    const deadline = lastProgressAt + 120000;
    let status = "Locating conversation turn…";
    updateOutlineStatus("Locating conversation turn…");

    while (isCurrent() && Date.now() < deadline && Date.now() - lastProgressAt < 12000) {
      const live = extractTurns();
      mergeLiveTurns(live, false);
      const turn = resolveTurn();
      if (!turn) break;
      const range = conversationScrollRange(scroller);
      const top = conversationScrollOffset(scroller, range);
      const nextFingerprint = `${Math.round(range.travel)}:${Math.round(top)}:${live.map(item => item.messageId || item.id).join("|")}`;
      if (nextFingerprint !== fingerprint) {
        fingerprint = nextFingerprint;
        lastProgressAt = Date.now();
      }
      const root = findNavigationRoot(turn);
      if (root) {
        outlineIndex.setRoot(state.turns, turn, root);
        const content = turnContent(root, turn.role, turn.messageId);
        if (turnText(root, turn.role, turn.messageId)) {
          alignConversationTurn(scroller, content);
          await sleep(100);
          if (!isCurrent()) return false;
          const current = resolveTurn();
          const currentRoot = current && findNavigationRoot(current);
          if (currentRoot && turnText(currentRoot, current.role, current.messageId)) {
            const rect = turnContent(currentRoot, current.role, current.messageId).getBoundingClientRect();
            const viewTop = conversationViewportTop(scroller);
            if (rect.height > 0 && rect.bottom > viewTop && rect.top < viewTop + scroller.clientHeight) {
              outlineIndex.setRoot(state.turns, current, currentRoot);
              schedulePersistOutlineCache();
              renderOutline();
              resetIntersectionObserver();
              setCurrentOutline(current.id);
              updateOutlineStatus("");
              return true;
            }
          }
        }
        const rect = root.getBoundingClientRect();
        const viewTop = conversationViewportTop(scroller);
        if (lastAnchor !== root || rect.bottom <= viewTop || rect.top >= viewTop + scroller.clientHeight) {
          alignConversationTurn(scroller, root);
          lastAnchor = root;
        }
        await sleep(150);
        continue;
      }

      if (Math.abs(range.travel - previousMax) > 1) {
        lower = 0;
        upper = range.travel;
        previousMax = range.travel;
      }
      const viewTop = conversationViewportTop(scroller);
      const viewportBottom = viewTop + scroller.clientHeight;
      const liveRoots = new Set(live.map(item => item.root));
      const visible = state.turns.filter(t => t.root?.isConnected && liveRoots.has(t.root) && Number.isFinite(t.order))
        .map(t => ({ turn: t, rect: t.root.getBoundingClientRect() }))
        .filter(item => item.rect.height > 0 && item.rect.bottom > viewTop && item.rect.top < viewportBottom);
      let nextTop = top;
      if (visible.length && Number.isFinite(turn.order)) {
        bootstrapped = true;
        const lo = Math.min(...visible.map(item => item.turn.order));
        const hi = Math.max(...visible.map(item => item.turn.order));
        if (turn.order < lo) {
          upper = Math.min(upper, top);
          nextTop = (lower + upper) / 2;
        } else if (turn.order > hi) {
          lower = Math.max(lower, top);
          nextTop = (lower + upper) / 2;
        } else {
          const before = visible.filter(item => item.turn.order < turn.order).sort((a, b) => b.turn.order - a.turn.order)[0];
          const after = visible.filter(item => item.turn.order > turn.order).sort((a, b) => a.turn.order - b.turn.order)[0];
          if (before && after) nextTop = top + (before.rect.bottom + after.rect.top) / 2 - viewTop - scroller.clientHeight / 2;
        }
      } else if (Date.now() - lastScrollAt < 1500) {
        nextTop = top;
      } else if (!bootstrapped) {
        const orders = state.turns.filter(item => Number.isFinite(item.order)).map(item => item.order);
        const first = Math.min(...orders);
        const last = Math.max(...orders);
        nextTop = last > first ? (turn.order - first) / (last - first) * range.travel : 0;
        bootstrapped = true;
      } else {
        nextTop = 0;
      }
      nextTop = clamp(nextTop, 0, range.travel);
      if (Math.abs(nextTop - top) > 1) {
        setConversationScrollOffset(scroller, nextTop);
        lastScrollAt = Date.now();
      }
      const nextStatus = nextTop <= 2 ? "Loading earlier messages…" : "Locating conversation turn…";
      if (nextStatus !== status) {
        status = nextStatus;
        updateOutlineStatus(status);
      }
      await sleep(150);
    }
    if (!isCurrent()) return false;
    updateOutlineStatus("This turn is not available in the current conversation view.");
    setTimeout(() => {
      if (isCurrent()) updateOutlineStatus("");
    }, 2400);
    return false;
  }

  async function scanConversationHistory(force = false) {
    if (state.scanningHistory) return;
    if (!force && state.settings.autoScanHistory === false) return;
    const scroller = getConversationScroller();
    if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 100) return;
    const sequence = state.navigationSequence;
    const scan = captureRoute();
    const canScan = () => sequence === state.navigationSequence && isCurrentRoute(scan);

    state.scanningHistory = scan;
    const button = $("csc-rescan-outline");
    if (button) button.disabled = true;
    const startRange = conversationScrollRange(scroller);
    const startTop = conversationScrollOffset(scroller, startRange);
    const startHeight = Math.max(1, startRange.travel);
    const wasNearBottom = startHeight - startTop < Math.max(160, scroller.clientHeight * 0.15);
    const startRatio = clamp(startTop / startHeight, 0, 1);
    let fingerprint = "";
    let lastProgressAt = Date.now();
    const deadline = lastProgressAt + 120000;

    try {
      updateOutlineStatus("Scanning virtualized history…");
      mergeLiveTurns(extractTurns(), false);
      while (canScan() && Date.now() < deadline && Date.now() - lastProgressAt < 12000) {
        const range = conversationScrollRange(scroller);
        const currentTop = conversationScrollOffset(scroller, range);
        const nextFingerprint = `${Math.round(range.travel)}:${Math.round(currentTop)}:${state.turns.length}`;
        if (nextFingerprint !== fingerprint) {
          fingerprint = nextFingerprint;
          lastProgressAt = Date.now();
        }
        const jump = Math.max(scroller.clientHeight * 1.15, 720);
        const nextTop = Math.max(0, currentTop - jump);
        setConversationScrollOffset(scroller, nextTop);
        await sleep(150);
        if (!canScan()) return;
        mergeLiveTurns(extractTurns(), false);
      }

      if (!canScan()) return;
      // One final pass at/near the top catches delayed hydration.
      setConversationScrollOffset(scroller, 0);
      await sleep(220);
      if (!canScan()) return;
      mergeLiveTurns(extractTurns(), false);
      await persistOutlineCache(scan);
      if (!canScan()) return;
      renderOutline();
      resetIntersectionObserver();
      updateContextMeta();
      updateOutlineStatus(`Outline cached: ${state.turns.length} turns`);
    } finally {
      const endMax = conversationScrollRange(scroller).travel;
      if (canScan()) {
        setConversationScrollOffset(scroller, wasNearBottom ? endMax : startRatio * endMax);
        await sleep(160);
        if (canScan()) {
          mergeLiveTurns(extractTurns(), false);
          resetIntersectionObserver();
        }
      }
      if (state.scanningHistory === scan) {
        state.scanningHistory = false;
        if (button) button.disabled = false;
      }
      setTimeout(() => {
        if (canScan()) updateOutlineStatus("");
      }, 1700);
    }
  }

  function resetIntersectionObserver() {
    state.intersection?.disconnect();
    const ratios = new Map();
    const mounted = state.turns.filter(turn => turn.root?.isConnected);
    const idsByRoot = new Map(mounted.map(turn => [turn.root, turn.id]));
    state.intersection = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = idsByRoot.get(entry.target);
        if (id) ratios.set(id, entry.isIntersecting ? entry.intersectionRatio : 0);
      }
      let best = null;
      let bestRatio = 0;
      for (const [id, ratio] of ratios.entries()) {
        if (ratio > bestRatio) { best = id; bestRatio = ratio; }
      }
      if (best && best !== state.activeTurnId) setCurrentOutline(best);
    }, { threshold: [0.05, 0.2, 0.5, 0.8] });
    mounted.forEach(turn => state.intersection.observe(turn.root));
  }

  function selectionSourceForNode(node) {
    const el = node instanceof Element ? node : node?.parentElement;
    const roleNode = el?.closest?.('[data-message-author-role="user"], [data-message-author-role="assistant"]');
    if (!roleNode || $("csc-panel")?.contains(roleNode)) return { label: "Main chat selection", role: null, turnId: null };
    const role = roleNode.getAttribute("data-message-author-role");
    const root = findTurnRoot(roleNode);
    const index = state.turns.findIndex(t => t.root === root);
    return {
      label: `${role === "user" ? "User" : "Assistant"} turn ${index >= 0 ? index + 1 : ""}`.trim(),
      role,
      turnId: index >= 0 ? state.turns[index].id : null
    };
  }

  function positionSelectionAction(rect) {
    const action = $("csc-selection-action");
    if (!action || !rect || (!rect.width && !rect.height)) return;
    const left = clamp(rect.left + Math.min(rect.width / 2, 80), 8, Math.max(8, window.innerWidth - 170));
    const top = clamp(rect.bottom + 8, 8, Math.max(8, window.innerHeight - 44));
    action.style.left = `${left}px`;
    action.style.top = `${top}px`;
    action.style.display = "inline-flex";
  }

  function captureSelection() {
    const sel = window.getSelection();
    const action = $("csc-selection-action");
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      if (action) action.style.display = "none";
      return;
    }
    const anchor = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    if (anchor && ($("csc-panel")?.contains(anchor) || action?.contains(anchor))) {
      if (action) action.style.display = "none";
      return;
    }
    const text = cleanText(sel.toString());
    if (!text) return;

    const source = selectionSourceForNode(sel.anchorNode);
    state.lastSelection = text.slice(0, 60000);
    state.lastSelectionInfo = {
      text: state.lastSelection,
      label: source.label,
      role: source.role,
      turnId: source.turnId,
      capturedAt: Date.now()
    };

    try {
      const range = sel.getRangeAt(0);
      let rect = range.getBoundingClientRect();
      if ((!rect.width && !rect.height) && range.getClientRects().length) {
        rect = range.getClientRects()[range.getClientRects().length - 1];
      }
      positionSelectionAction(rect);
    } catch {
      // Text is still cached even if the selection rectangle cannot be measured.
    }
    renderReferences();
    updateContextMeta();
  }

  function referenceKey() {
    const path = location.pathname.replace(/\/+$/, "") || "/";
    return `csc:refs:${location.host}${path}`;
  }

  async function loadReferences(route = captureRoute()) {
    const key = referenceKey();
    if (referenceWrite?.key === key) await referenceWrite.promise.catch(() => {});
    if (!isCurrentRoute(route)) return;
    const data = await storageGet([key]);
    if (!isCurrentRoute(route)) return;
    state.references = Array.isArray(data[key]) ? data[key] : [];
    renderReferences();
    updateContextMeta();
  }

  function saveReferences(edit) {
    const route = captureRoute();
    const key = referenceKey();
    const ready = state.routeLoadPromise;
    referenceSave = referenceSave.then(async () => {
      if (ready) await ready;
      if (!isCurrentRoute(route)) return false;
      const previous = state.references;
      const next = edit(previous);
      if (next === previous) return true;
      const refs = next.slice(-12).map(ref => ({
        id: ref.id,
        text: String(ref.text || "").slice(0, 60000),
        label: String(ref.label || "Main chat selection").slice(0, 120),
        role: ref.role || null,
        turnId: ref.turnId || null,
        ts: ref.ts || Date.now()
      }));
      const promise = storageSet({ [key]: refs });
      referenceWrite = { key, promise };
      try {
        await promise;
      } catch {
        if (isCurrentRoute(route)) reportSaveResult("References not saved", false);
        return false;
      } finally {
        referenceWrite = null;
      }
      if (!isCurrentRoute(route)) return false;
      state.references = refs;
      reportSaveResult("References not saved", true);
      renderReferences();
      updateContextMeta();
      return true;
    });
    return referenceSave;
  }

  async function addSelectionReference(info = state.lastSelectionInfo) {
    const text = cleanText(info?.text || state.lastSelection || "");
    if (!text) return false;
    const label = info?.label || "Main chat selection";
    return saveReferences(refs => {
      if (refs.some(ref => ref.text === text && ref.label === label)) return refs;
      return [...refs, {
        id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text,
        label,
        role: info?.role || null,
        turnId: info?.turnId || null,
        ts: Date.now()
      }];
    });
  }

  function removeReference(id) {
    return saveReferences(refs => refs.filter(ref => ref.id !== id));
  }

  function clearReferences() {
    return saveReferences(() => []);
  }

  function renderReferences() {
    const list = $("csc-reference-list");
    const addBtn = $("csc-add-selection");
    if (!list) return;
    if (addBtn) {
      addBtn.disabled = !state.lastSelection;
      addBtn.title = state.lastSelection ? "Attach the last selection captured from the main ChatGPT conversation" : "Select text in the main ChatGPT conversation first";
    }
    $("csc-clear-references")?.toggleAttribute("disabled", state.references.length === 0);
    list.textContent = "";

    for (const ref of state.references) {
      const card = makeEl("div", { class: "csc-reference-card" });
      const head = makeEl("div", { class: "csc-reference-card-head" });
      head.appendChild(makeEl("span", { class: "csc-reference-source" }, ref.label || "Main chat selection"));
      const remove = makeEl("button", { class: "csc-reference-remove", title: "Remove reference" });
      remove.setAttribute("aria-label", "Remove reference");
      remove.innerHTML = icon("close");
      remove.addEventListener("click", () => removeReference(ref.id));
      head.appendChild(remove);
      const preview = makeEl("div", { class: "csc-reference-preview" }, compactText(ref.text).slice(0, 220));
      card.append(head, preview);
      list.appendChild(card);
    }
  }

  function formatConversation(turns) {
    return turns.map((t, i) => `[${i + 1}] ${t.role === "user" ? "USER" : "ASSISTANT"}\n${t.text}`).join("\n\n");
  }

  function formatReferences(refs) {
    if (!refs.length) return "";
    return refs.map((ref, i) => `[REFERENCE ${i + 1} · ${ref.label || "Main chat selection"}]\n${ref.text}`).join("\n\n");
  }

  function buildContext() {
    const mode = $("csc-context-mode").value;
    let baseLabel = "No base context";
    let baseText = "";

    if (mode === "recent") {
      const recent = state.turns.slice(-12);
      baseText = formatConversation(recent);
      baseLabel = `Recent ${recent.length} turns`;
    } else if (mode === "full") {
      baseText = formatConversation(state.turns);
      baseLabel = `Full conversation (${state.turns.length} turns)`;
    }

    const maxChars = clamp(Number(state.settings.maxContextChars) || 120000, 10000, 1000000);
    let refsText = formatReferences(state.references);
    let truncated = false;
    let refsTruncated = false;

    // Explicit references have priority over background conversation context.
    if (refsText.length > maxChars) {
      refsText = refsText.slice(0, maxChars);
      refsTruncated = true;
      truncated = true;
      baseText = "";
    } else {
      const separatorBudget = baseText && refsText ? 80 : 0;
      const remainingForBase = Math.max(0, maxChars - refsText.length - separatorBudget);
      if (baseText.length > remainingForBase) {
        baseText = baseText.slice(baseText.length - remainingForBase);
        truncated = true;
      }
    }

    const sections = [];
    if (baseText) sections.push(`BASE MAIN-CHAT CONTEXT (${baseLabel}):\n${baseText}`);
    if (refsText) sections.push(`EXPLICIT REFERENCES FROM MAIN CHAT (selected text only):\n${refsText}`);
    const text = sections.join("\n\n---\n\n");

    let label = baseLabel;
    if (state.references.length) {
      label = mode === "none" ? `${state.references.length} reference${state.references.length === 1 ? "" : "s"}` : `${baseLabel} + ${state.references.length} ref${state.references.length === 1 ? "" : "s"}`;
    }
    if (mode === "none" && !state.references.length) label = "No main-chat context";

    return { text, label, truncated, refsTruncated };
  }

  function updateContextMeta() {
    if (!$("csc-context-mode")) return;
    const ctx = buildContext();
    const chars = ctx.text.length;
    $("csc-context-meta").textContent = chars ? `${chars < 1000 ? chars : (chars / 1000).toFixed(chars < 10000 ? 1 : 0) + "k"} chars${ctx.truncated ? "*" : ""}` : "0 chars";
    $("csc-context-mode").title = ctx.label + (ctx.truncated ? (ctx.refsTruncated ? " · context limit reached" : " · base context truncated") : "");
  }

  function newChatThread(messages = []) {
    return { id: crypto.randomUUID(), createdAt: messages[0]?.ts || Date.now(), messages };
  }

  function currentChatStore() {
    return state.chatStore?.key === routeKey() ? state.chatStore : null;
  }

  async function loadChatHistory(route = captureRoute()) {
    let store = state.chatStores.get(route.key);
    if (!store) {
      const data = await storageGet([route.key]);
      if (!isCurrentRoute(route)) return;
      const saved = data[route.key];
      const threads = saved?.version === 1 && Array.isArray(saved.threads)
        ? saved.threads.filter(t => t && typeof t.id === "string" && Array.isArray(t.messages))
        : [];
      if (!threads.length) threads.push(newChatThread(Array.isArray(saved) ? saved : []));
      store = {
        key: route.key,
        threads,
        activeThreadId: threads.some(t => t.id === saved?.activeThreadId) ? saved.activeThreadId : threads[0].id,
        saving: Promise.resolve()
      };
      state.chatStores.set(route.key, store);
    }
    if (!isCurrentRoute(route)) return;
    state.chatStore = store;
    state.chatHistory = store.threads.find(t => t.id === store.activeThreadId).messages;
    renderChat();
  }

  async function persistChatHistory(store = currentChatStore()) {
    if (!store) return false;
    const saved = structuredClone({ version: 1, activeThreadId: store.activeThreadId, threads: store.threads });
    // Serialize snapshots so a slower save cannot overwrite a newer thread or reply.
    store.saving = store.saving.catch(() => {}).then(() => storageSet({ [store.key]: saved }));
    try {
      await store.saving;
      if (currentChatStore() === store) reportSaveResult("History not saved", true);
      return true;
    } catch {
      if (currentChatStore() === store) reportSaveResult("History not saved", false);
      return false;
    }
  }

  function renderChatThreads() {
    const select = $("csc-chat-thread");
    if (!select) return;
    const store = currentChatStore();
    select.replaceChildren();
    for (const thread of [...(store?.threads || [])].reverse()) {
      const title = compactText(thread.messages.find(m => m.role === "user")?.text).slice(0, 60) || "New chat";
      const date = new Date(thread.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      select.appendChild(makeEl("option", { value: thread.id }, `${title} · ${date}`));
    }
    if (store) select.value = store.activeThreadId;
    select.disabled = !store;
    $("csc-new-thread").disabled = !store;
    $("csc-clear-thread").disabled = !store || !state.chatHistory.length;
    $("csc-send-btn").disabled = !store || state.sending;
  }

  function renderChat() {
    const box = $("csc-chat-messages");
    if (!box || !state.panelVisible || state.settings.activeTab !== "chat") return;
    renderChatThreads();
    messageView.render(box, state.chatHistory);
  }

  function buildApiInput(userText, contextText, messages = state.chatHistory) {
    const input = [];
    input.push({ role: "system", content: state.settings.customInstructions || DEFAULTS.customInstructions });

    const history = messages.filter(m => !m.error).slice(-10, -1);
    for (const m of history) {
      input.push({ role: m.role === "assistant" ? "assistant" : "user", content: m.text });
    }

    let content = userText;
    if (contextText) {
      content = `MAIN CHATGPT CONVERSATION CONTEXT (reference only):\n---\n${contextText}\n---\n\nSIDE-CHAT REQUEST:\n${userText}`;
    }
    input.push({ role: "user", content });
    return input;
  }

  function resizeChatInput() {
    const input = $("csc-chat-input");
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight + 2, 120)}px`;
  }

  async function sendSideChat() {
    const store = currentChatStore();
    if (state.sending || !store) return;
    const inputEl = $("csc-chat-input");
    const userText = cleanText(inputEl.value);
    if (!userText) return;
    if (!state.settings.apiKey) {
      openSettings();
      updateApiPill("csc-bad", "API key needed");
      return;
    }
    if (!state.settings.model) {
      openSettings();
      $("csc-model").focus();
      updateApiPill("csc-bad", "Model needed");
      return;
    }

    const ctx = buildContext();
    const thread = store.threads.find(t => t.id === store.activeThreadId);
    const messages = thread.messages;
    messages.push({ role: "user", text: userText, ts: Date.now() });
    const request = {
      type: "CSC_OPENAI_RESPONSE",
      apiKey: state.settings.apiKey,
      apiUrl: state.settings.apiUrl,
      model: state.settings.model,
      reasoningEffort: state.settings.reasoningEffort,
      maxOutputTokens: state.settings.maxOutputTokens,
      input: buildApiInput(userText, ctx.text, messages)
    };
    inputEl.value = "";
    resizeChatInput();
    state.sending = true;
    updateApiPill("csc-busy", "Thinking…");
    renderChat();
    await persistChatHistory(store);

    try {
      const response = await chrome.runtime.sendMessage(request);
      if (!response?.ok) throw new Error(response?.error || "Unknown API error.");
      if (thread.messages === messages) messages.push({ role: "assistant", text: response.text, ts: Date.now() });
      updateApiPill("csc-ok", request.model);
    } catch (error) {
      if (thread.messages === messages) messages.push({ role: "assistant", text: error?.message || String(error), error: true, ts: Date.now() });
      updateApiPill("csc-bad", "API error");
    } finally {
      state.sending = false;
      renderChat();
      await persistChatHistory(store);
    }
  }

  function openSettings() {
    applySettingsToUI();
    $("csc-settings-save-error").hidden = true;
    $("csc-settings").classList.add("csc-open");
    refreshApiHostStatus();
  }
  function closeSettings() {
    $("csc-settings").classList.remove("csc-open");
  }

  async function saveSettingsFromUI() {
    const fields = {
      apiKey: $("csc-api-key").value.trim(),
      apiUrl: $("csc-api-url").value.trim() || DEFAULTS.apiUrl,
      model: $("csc-model").value.trim(),
      reasoningEffort: $("csc-reasoning").value,
      maxOutputTokens: clamp(Number($("csc-max-output").value) || 3000, 256, 128000),
      maxContextChars: clamp(Number($("csc-max-context").value) || 120000, 10000, 1000000),
      customInstructions: cleanText($("csc-instructions").value) || DEFAULTS.customInstructions
    };
    const button = $("csc-save-settings");
    const error = $("csc-settings-save-error");
    button.disabled = true;
    error.hidden = true;
    const saved = await saveSettings(fields);
    button.disabled = false;
    if (!saved) {
      error.textContent = "Settings could not be saved. Try again.";
      error.hidden = false;
      return;
    }
    applyLayout();
    updateApiPill();
    updateContextMeta();
    closeSettings();
  }

  function isOfficialApiUrl(rawUrl) {
    try {
      const url = new URL(rawUrl || DEFAULTS.apiUrl);
      return url.protocol === "https:" && url.hostname === "api.openai.com";
    } catch {
      return false;
    }
  }

  async function authorizeApiHost() {
    const rawUrl = $("csc-api-url").value.trim() || DEFAULTS.apiUrl;
    const status = $("csc-api-host-status");

    if (isOfficialApiUrl(rawUrl)) {
      status.textContent = "Official OpenAI host is already allowed.";
      return;
    }

    status.textContent = "Requesting permission…";
    try {
      const response = await chrome.runtime.sendMessage({
        type: "CSC_REQUEST_API_HOST_PERMISSION",
        apiUrl: rawUrl
      });
      if (!response?.ok) throw new Error(response?.error || "Permission request failed.");
      status.textContent = response.granted ? `Authorized: ${response.pattern}` : "Permission was not granted.";
    } catch (error) {
      status.textContent = error?.message || String(error);
    }
  }

  async function refreshApiHostStatus() {
    const rawUrl = $("csc-api-url").value.trim() || DEFAULTS.apiUrl;
    const status = $("csc-api-host-status");
    if (isOfficialApiUrl(rawUrl)) {
      status.textContent = "Official OpenAI host is already allowed.";
      return;
    }
    try {
      const response = await chrome.runtime.sendMessage({
        type: "CSC_CHECK_API_HOST_PERMISSION",
        apiUrl: rawUrl
      });
      if (!response?.ok) throw new Error(response?.error || "Could not check host permission.");
      status.textContent = response.granted ? `Authorized: ${response.pattern}` : "Custom host not authorized yet.";
    } catch (error) {
      status.textContent = error?.message || String(error);
    }
  }

  function bindEvents() {
    document.querySelectorAll("#csc-panel [data-csc-tab]").forEach(btn => btn.addEventListener("click", () => setActiveTab(btn.dataset.cscTab)));
    $("csc-outline-search").addEventListener("input", renderOutline);
    $("csc-outline-mode").addEventListener("change", async e => {
      const control = e.target;
      const value = control.value;
      control.disabled = true;
      await saveSettings({ outlineMode: value });
      control.value = state.settings.outlineMode;
      control.disabled = false;
      renderOutline();
    });
    $("csc-rescan-outline").addEventListener("click", async () => {
      const route = captureRoute();
      state.conversationPrefetchDoneForRoute = "";
      state.conversationPrefetchError = "";
      if (state.settings.prefetchConversationData !== false) {
        const loaded = await prefetchConversationOutline(true);
        if (loaded || !isCurrentRoute(route)) return;
      }
      await scanConversationHistory(true);
    });
    $("csc-context-mode").addEventListener("change", async e => {
      const control = e.target;
      const value = control.value;
      control.disabled = true;
      await saveSettings({ contextMode: value });
      control.value = state.settings.contextMode;
      control.disabled = false;
      updateContextMeta();
    });
    $("csc-add-selection").addEventListener("click", async () => {
      const added = await addSelectionReference();
      if (added) setActiveTab("chat");
    });
    $("csc-clear-references").addEventListener("click", clearReferences);

    const selectionAction = $("csc-selection-action");
    selectionAction.addEventListener("pointerdown", e => {
      // Prevent the helper itself from clearing the browser selection before we attach it.
      e.preventDefault();
      e.stopPropagation();
    });
    selectionAction.addEventListener("click", async e => {
      e.preventDefault();
      e.stopPropagation();
      const added = await addSelectionReference();
      if (!added) return;
      selectionAction.classList.add("csc-added");
      selectionAction.innerHTML = `${icon("check")}<span>Added</span>`;
      setActiveTab("chat");
      setTimeout(() => {
        selectionAction.classList.remove("csc-added");
        selectionAction.innerHTML = `${icon("attach")}<span>Add to Side Chat</span>`;
        selectionAction.style.display = "none";
      }, 650);
    });

    $("csc-send-btn").addEventListener("click", sendSideChat);
    $("csc-chat-input").addEventListener("input", resizeChatInput);
    $("csc-chat-input").addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        sendSideChat();
      }
    });
    $("csc-new-thread").addEventListener("click", async () => {
      const store = currentChatStore();
      if (!store) return;
      if (!state.chatHistory.length) {
        $("csc-chat-input").focus();
        return;
      }
      const thread = newChatThread();
      store.threads.push(thread);
      store.activeThreadId = thread.id;
      state.chatHistory = thread.messages;
      $("csc-chat-input").value = "";
      resizeChatInput();
      renderChat();
      $("csc-chat-input").focus();
      await persistChatHistory(store);
    });
    $("csc-chat-thread").addEventListener("change", async e => {
      const store = currentChatStore();
      const thread = store?.threads.find(t => t.id === e.target.value);
      if (!thread) return;
      store.activeThreadId = thread.id;
      state.chatHistory = thread.messages;
      $("csc-chat-input").value = "";
      resizeChatInput();
      renderChat();
      await persistChatHistory(store);
    });
    $("csc-clear-thread").addEventListener("click", async () => {
      const store = currentChatStore();
      if (!store) return;
      const thread = store.threads.find(t => t.id === store.activeThreadId);
      state.chatHistory = thread.messages = [];
      renderChat();
      await persistChatHistory(store);
    });

    $("csc-settings-btn").addEventListener("click", openSettings);
    $("csc-settings-close").addEventListener("click", closeSettings);
    $("csc-save-settings").addEventListener("click", saveSettingsFromUI);
    $("csc-authorize-api-host").addEventListener("click", authorizeApiHost);
    $("csc-api-url").addEventListener("change", refreshApiHostStatus);
    $("csc-clear-key").addEventListener("click", () => { $("csc-api-key").value = ""; });

    $("csc-collapse-btn").addEventListener("click", () => togglePanel(false));
    $("csc-collapsed-badge").addEventListener("click", () => togglePanel(true));

    document.addEventListener("selectionchange", captureSelection, { passive: true });
    document.addEventListener("click", e => {
      if (state.settings.autoCollapseOnMainClick === false || !state.panelVisible) return;
      const target = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (!target) return;
      if ($("csc-panel")?.contains(target) || $("csc-collapsed-badge")?.contains(target) || $("csc-selection-action")?.contains(target)) return;
      const inMainChat = target.closest('main, [role="main"], [data-message-author-role], [data-testid^="conversation-turn"]');
      if (inMainChat) togglePanel(false);
    }, false);
    window.addEventListener("resize", applyLayout, { passive: true });

    const handle = $("csc-resize-handle");
    handle.addEventListener("pointerdown", e => {
      e.preventDefault();
      const startWidth = state.settings.panelWidth;
      handle.setPointerCapture(e.pointerId);
      const onMove = ev => {
        const width = clamp(window.innerWidth - ev.clientX - 8, 300, Math.min(680, window.innerWidth - 24));
        state.settings.panelWidth = width;
        applyLayout();
      };
      const onUp = async ev => {
        handle.releasePointerCapture(ev.pointerId);
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        if (!await saveSettings({ panelWidth: state.settings.panelWidth }, false)) {
          state.settings.panelWidth = startWidth;
          applyLayout();
        }
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
    });

    document.addEventListener("keydown", e => {
      if (e.altKey && e.shiftKey && e.code === "KeyO") {
        e.preventDefault();
        togglePanel(!state.panelVisible);
      }
    }, true);

    chrome.runtime.onMessage.addListener(message => {
      if (message?.type === "CSC_TOGGLE_PANEL") togglePanel(!state.panelVisible);
    });
  }

  function togglePanel(visible) {
    state.panelVisible = !!visible;
    $("csc-panel").classList.toggle("csc-hidden", !state.panelVisible);
    $("csc-collapsed-badge").style.display = state.panelVisible ? "none" : "block";
    applyLayout();
    if (state.panelVisible) renderChat();
  }

  function startObservers() {
    const checkRoute = () => {
      state.lastUrl = location.href;
      if (state.activeRouteKey === routeKey()) return;
      handleRouteChange().then(scheduleOutlineUpdate).catch(err => console.warn("[CSC route]", err));
    };
    state.observer = new MutationObserver(records => {
      if (location.href !== state.lastUrl) checkRoute();
      const selector = 'main, [role="main"]';
      if (!document.querySelector(selector) || records.some(record => {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        return target?.closest(selector) || [...record.addedNodes, ...record.removedNodes].some(node =>
          node instanceof Element && (node.matches(selector) || node.querySelector(selector)));
      })) scheduleOutlineUpdate();
    });
    state.observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    setInterval(() => {
      if (location.href !== state.lastUrl) checkRoute();
    }, 1000);
    window.addEventListener("popstate", checkRoute);
  }

  async function init() {
    buildPanel();
    bindEvents();
    await loadSettings();
    await handleRouteChange();
    startObservers();
    await updateOutline();

    // A few delayed passes help with ChatGPT's client-side hydration/virtualized history.
    for (const ms of [500, 1200, 2500]) {
      await sleep(ms);
      scheduleOutlineUpdate();
    }
  }

  init().catch(err => console.error("[ChatGPT Navigator + Side Chat]", err));
})();
