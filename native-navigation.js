(() => {
  if (window.__CSC_NATIVE_NAVIGATION__) return;
  window.__CSC_NATIVE_NAVIGATION__ = true;
  let active = null;

  const markReady = () => document.documentElement.setAttribute("data-csc-native-navigation", "ready");
  if (document.documentElement) markReady();
  else document.addEventListener("DOMContentLoaded", markReady, { once: true });

  function findController(messageId) {
    const roots = Array.from(document.querySelectorAll('main, [role="main"]'));
    const main = roots.find(root => root.getClientRects().length && getComputedStyle(root).visibility !== "hidden")
      || (roots.length ? null : document.body);
    const seed = main?.querySelector('[data-chatgpt-search-unit-key], [data-content-search-unit-key]')
      || main?.querySelector('[data-turn-key], [data-content-search-turn-key]') || main;
    if (!seed) return null;
    const fiberKey = Object.keys(seed).find(key => key.startsWith("__reactFiber$"));
    const conversationId = decodeURIComponent(location.pathname.match(/\/c\/([^/?#]+)/)?.[1] || "");
    for (let fiber = fiberKey && seed[fiberKey], depth = 0; fiber && depth < 100; fiber = fiber.return, depth += 1) {
      for (const current of [fiber, fiber.alternate]) {
        const props = current?.memoizedProps;
        if (!Array.isArray(props?.entries) || props.conversationId !== conversationId) continue;
        const entry = props.entries.find(item => item.turn?.messageIds?.includes(messageId));
        if (!entry?.turnKey) continue;
        const values = [current.ref?.current, props.ref?.current];
        for (let hook = current.memoizedState, count = 0; hook && count < 100; hook = hook.next, count += 1) {
          values.push(hook.memoizedState, hook.memoizedState?.current);
        }
        for (const api of values) {
          if (typeof api?.scrollToKey !== "function" || typeof api.getEntryGeometry !== "function") continue;
          if (api.getEntryGeometry(entry.turnKey)) return { api, turnKey: entry.turnKey };
        }
      }
    }
    return null;
  }

  window.addEventListener("message", async event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const request = event.data;
    if (request?.type === "CSC_NATIVE_NAVIGATION_CANCEL") {
      if (active?.id === request.requestId) active.controller.abort();
      return;
    }
    if (request?.type !== "CSC_NATIVE_NAVIGATION_REQUEST" || request.pathname !== location.pathname
      || typeof request.requestId !== "string" || request.requestId.length > 100
      || typeof request.messageId !== "string" || !request.messageId || request.messageId.length > 128) return;
    active?.controller.abort();
    const navigation = { id: request.requestId, controller: new AbortController() };
    active = navigation;
    let used = false;
    const timer = setTimeout(() => navigation.controller.abort(), 8000);
    try {
      const target = findController(request.messageId);
      if (target) {
        const id = CSS.escape(request.messageId);
        const selector = `[data-chatgpt-search-message-ids~="${id}"], [data-chatgpt-selection-message-id="${id}"], [data-message-id="${id}"]`;
        await target.api.scrollToKey(target.turnKey, root => root.matches(selector) ? root : root.querySelector(selector) || root, {
          align: "top",
          signal: navigation.controller.signal
        });
        used = !navigation.controller.signal.aborted && request.pathname === location.pathname;
      }
    } catch {
      // Unsupported or changed page internals use the content script's DOM navigation.
    } finally {
      clearTimeout(timer);
      if (active === navigation) active = null;
      window.postMessage({ type: "CSC_NATIVE_NAVIGATION_RESULT", requestId: request.requestId, used }, location.origin);
    }
  });
})();
