importScripts("conversation-data.js");

const DEFAULT_OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";

function normalizeApiUrl(rawUrl) {
  const value = String(rawUrl || "").trim();
  if (!value) return DEFAULT_OPENAI_RESPONSES_URL;

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid API URL.");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("API URL must use http:// or https://.");
  }

  // Accept either a full Responses endpoint or a base URL.
  // Examples:
  //   https://api.openai.com/v1/responses -> unchanged
  //   https://gateway.example.com/v1     -> /v1/responses
  //   https://gateway.example.com        -> /v1/responses
  let path = url.pathname.replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(path)) {
    throw new Error("This extension uses the Responses API, not /chat/completions. Configure a Responses-compatible endpoint instead.");
  }
  if (!path || path === "/") path = "/v1";
  if (!/\/responses$/i.test(path)) path += "/responses";
  url.pathname = path;
  // Preserve query parameters for gateways that require them.
  url.hash = "";
  return url.toString();
}

function originPatternForUrl(rawUrl) {
  const url = new URL(normalizeApiUrl(rawUrl));
  return `${url.protocol}//${url.host}/*`;
}

function extractResponseText(data) {
  if (typeof data?.output_text === "string" && data.output_text.trim()) {
    return data.output_text.trim();
  }

  const chunks = [];
  for (const item of data?.output || []) {
    for (const part of item?.content || []) {
      if (part?.type === "output_text" && typeof part.text === "string") {
        chunks.push(part.text);
      } else if (typeof part?.text === "string") {
        chunks.push(part.text);
      }
    }
  }
  return chunks.join("\n").trim();
}



const chatgptTokenCache = new Map();

function allowedChatGptOrigin(rawOrigin) {
  try {
    const url = new URL(rawOrigin);
    return url.protocol === "https:" && (url.hostname === "chatgpt.com" || url.hostname === "chat.openai.com");
  } catch {
    return false;
  }
}

async function getChatGptAccessToken(origin, force = false) {
  const cached = chatgptTokenCache.get(origin);
  if (!force && cached?.token && Date.now() - cached.at < 10 * 60 * 1000) return cached.token;

  const response = await fetch(`${origin}/api/auth/session`, { credentials: "include" });
  if (!response.ok) throw new Error(`ChatGPT session request failed (${response.status}).`);
  const data = await response.json();
  if (!data?.accessToken) throw new Error("ChatGPT session did not expose an access token.");
  chatgptTokenCache.set(origin, { token: data.accessToken, at: Date.now() });
  return data.accessToken;
}

async function fetchChatGptConversation(message) {
  const origin = String(message.origin || "").replace(/\/$/, "");
  const conversationId = String(message.conversationId || "").trim();
  if (!allowedChatGptOrigin(origin)) throw new Error("Unsupported ChatGPT origin.");
  if (!conversationId || !/^[A-Za-z0-9_-]+$/.test(conversationId)) throw new Error("Invalid ChatGPT conversation id.");

  let token = await getChatGptAccessToken(origin, false);
  let response = await fetch(`${origin}/backend-api/conversation/${encodeURIComponent(conversationId)}`, {
    credentials: "include",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
  });
  if (response.status === 401 || response.status === 403) {
    chatgptTokenCache.delete(origin);
    token = await getChatGptAccessToken(origin, true);
    response = await fetch(`${origin}/backend-api/conversation/${encodeURIComponent(conversationId)}`, {
      credentials: "include",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
    });
  }
  if (!response.ok) throw new Error(`ChatGPT conversation request failed (${response.status}).`);
  return CSCConversationData.linearize(await response.json());
}

async function callOpenAI(message) {
  const { apiKey, apiUrl, model, reasoningEffort, input, maxOutputTokens } = message;
  if (!apiKey) throw new Error("Missing OpenAI API key.");
  if (!model) throw new Error("Missing model name.");
  if (!Array.isArray(input) || input.length === 0) throw new Error("Missing request input.");

  const body = {
    model,
    input,
    max_output_tokens: Number(maxOutputTokens) || 3000
  };

  if (reasoningEffort && reasoningEffort !== "none") {
    body.reasoning = { effort: reasoningEffort };
  }

  const endpoint = normalizeApiUrl(apiUrl);
  const endpointUrl = new URL(endpoint);
  if (endpointUrl.hostname !== "api.openai.com") {
    const pattern = originPatternForUrl(endpoint);
    const granted = await chrome.permissions.contains({ origins: [pattern] });
    if (!granted) {
      throw new Error(`Custom API host is not authorized (${endpointUrl.origin}). Open Settings and click “Authorize custom host”.`);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    let data = null;
    try {
      data = await res.json();
    } catch {
      // handled below
    }

    if (!res.ok) {
      const detail = data?.error?.message || `API request failed (${res.status}) at ${endpoint}.`;
      throw new Error(detail);
    }

    const text = extractResponseText(data);
    if (!text) throw new Error("The API returned no text output.");
    return { text, responseId: data?.id || null };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "CSC_FETCH_CHATGPT_CONVERSATION") {
    fetchChatGptConversation(message)
      .then(messages => sendResponse({ ok: true, messages }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (message?.type === "CSC_OPENAI_RESPONSE") {
    callOpenAI(message)
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (message?.type === "CSC_REQUEST_API_HOST_PERMISSION") {
    let pattern;
    try {
      pattern = originPatternForUrl(message.apiUrl);
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || String(error) });
      return;
    }

    chrome.permissions.request({ origins: [pattern] })
      .then(granted => sendResponse({ ok: true, granted, pattern }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error), pattern }));
    return true;
  }

  if (message?.type === "CSC_CHECK_API_HOST_PERMISSION") {
    let pattern;
    try {
      pattern = originPatternForUrl(message.apiUrl);
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || String(error) });
      return;
    }

    chrome.permissions.contains({ origins: [pattern] })
      .then(granted => sendResponse({ ok: true, granted, pattern }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error), pattern }));
    return true;
  }

  if (message?.type === "CSC_GET_VERSION") {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
  }
});

chrome.action.onClicked.addListener(async tab => {
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "CSC_TOGGLE_PANEL" });
  } catch {
    // The action was clicked on a non-ChatGPT page or before the content script loaded.
  }
});
