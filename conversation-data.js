(() => {
  function messageText(message, normalizeText) {
    const content = message?.content;
    if (!content) return "";
    if (content.content_type === "text" || content.content_type === "multimodal_text") {
      return normalizeText((content.parts || []).filter(part => typeof part === "string").join("\n\n"));
    }
    return "";
  }

  function linearize(data, normalizeText = text => text.trim()) {
    const mapping = data?.mapping;
    if (!mapping || !data?.current_node) return [];
    const chain = [];
    let node = mapping[data.current_node];
    for (let hops = 0; node && hops < 10000; hops += 1) {
      chain.push(node);
      node = node.parent ? mapping[node.parent] : null;
    }
    chain.reverse();

    const messages = [];
    for (const item of chain) {
      const message = item?.message;
      const role = message?.author?.role;
      if (!message || (role !== "user" && role !== "assistant")) continue;
      if (message.recipient && message.recipient !== "all") continue;
      if (message.metadata?.is_visually_hidden_from_conversation) continue;
      const text = messageText(message, normalizeText);
      if (!text) continue;
      messages.push({ messageId: String(message.id || item.id || ""), role, text });
    }
    return messages;
  }

  globalThis.CSCConversationData = { linearize };
})();
