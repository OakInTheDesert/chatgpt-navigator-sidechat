(() => {
  function createMessageView(makeEl, cleanText) {
    function protectMath(text) {
      let prefix = "\uE000";
      while (text.includes(prefix)) prefix += "\uE000";
      const formulas = [];
      const tokens = /(^[ \t]*```[^\n]*(?:\n|$)[\s\S]*?(?:^[ \t]*```[ \t]*(?:\n|$)|(?![\s\S])))|(`[^`\n]+`)|\\\(|\\\[|\$\$|\$/gm;
      let markdown = "";
      let offset = 0;
      let match;
      while ((match = tokens.exec(text))) {
        if (match[1] || match[2]) continue;
        let slashes = 0;
        for (let i = match.index - 1; i >= 0 && text[i] === "\\"; i--) slashes += 1;
        if (slashes % 2) continue;
        const open = match[0];
        const close = open === "\\(" ? "\\)" : open === "\\[" ? "\\]" : open;
        const start = tokens.lastIndex;
        let depth = 0;
        let end = -1;
        for (let i = start; i < text.length; i++) {
          if (depth === 0 && text.startsWith(close, i)) { end = i; break; }
          if (text[i] === "\\") i += 1;
          else if (text[i] === "{") depth += 1;
          else if (text[i] === "}") depth = Math.max(0, depth - 1);
        }
        if (end < 0) continue;
        const tex = text.slice(start, end);
        if (!tex.trim() || (open === "$" && (/^\s|\s$|\n/.test(tex) || /\d/.test(text[end + 1] || "")))) continue;
        markdown += text.slice(offset, match.index) + prefix + formulas.length + "\uE001";
        formulas.push({ tex, displayMode: open === "\\[" || open === "$$" });
        offset = end + close.length;
        tokens.lastIndex = offset;
      }
      return { markdown: markdown + text.slice(offset), formulas, prefix };
    }

    function renderMathTokens(root, math) {
      if (!math.formulas.length) return;
      const tokens = new RegExp(math.prefix + "(\\d+)\uE001", "g");
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const node of nodes) {
        if (!node.textContent.includes(math.prefix)) continue;
        const fragment = document.createDocumentFragment();
        let offset = 0;
        let match;
        tokens.lastIndex = 0;
        while ((match = tokens.exec(node.textContent))) {
          fragment.append(document.createTextNode(node.textContent.slice(offset, match.index)));
          const formula = math.formulas[Number(match[1])];
          const el = makeEl("span", { class: formula.displayMode ? "csc-md-math" : "csc-md-inline-math" });
          try {
            katex.render(formula.tex, el, {
              displayMode: formula.displayMode,
              throwOnError: false,
              trust: false,
              strict: "ignore",
              maxSize: 20,
              maxExpand: 1000
            });
          } catch {
            el.textContent = formula.tex;
          }
          fragment.append(el);
          offset = match.index + match[0].length;
        }
        fragment.append(document.createTextNode(node.textContent.slice(offset)));
        node.replaceWith(fragment);
      }
    }

    function appendInlineMarkdown(parent, text) {
      let rest = String(text || "");
      const patterns = [
        { type: "code", re: /`([^`\n]+)`/ },
        { type: "link", re: /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/ },
        { type: "strong", re: /\*\*([^*]+(?:\*(?!\*)[^*]*)*)\*\*/ },
        { type: "strong", re: /__([^_]+(?:_(?!_)[^_]*)*)__/ },
        { type: "del", re: /~~([^~]+)~~/ },
        { type: "em", re: /\*([^*\n]+)\*/ },
        { type: "em", re: /_([^_\n]+)_/ }
      ];

      while (rest) {
        let best = null;
        for (const p of patterns) {
          const m = rest.match(p.re);
          if (m && (!best || m.index < best.match.index || (m.index === best.match.index && patterns.indexOf(p) < patterns.indexOf(best.pattern)))) {
            best = { pattern: p, match: m };
          }
        }
        if (!best) {
          parent.appendChild(document.createTextNode(rest));
          break;
        }
        const { pattern, match } = best;
        if (match.index > 0) parent.appendChild(document.createTextNode(rest.slice(0, match.index)));
        let el;
        if (pattern.type === "code") {
          el = makeEl("code", { class: "csc-md-inline-code" }, match[1]);
        } else if (pattern.type === "link") {
          el = makeEl("a", { class: "csc-md-link", href: match[2], target: "_blank", rel: "noopener noreferrer" });
          appendInlineMarkdown(el, match[1]);
        } else {
          el = makeEl(pattern.type === "strong" ? "strong" : pattern.type === "del" ? "del" : "em");
          appendInlineMarkdown(el, match[1]);
        }
        parent.appendChild(el);
        rest = rest.slice(match.index + match[0].length);
      }
    }

    function markdownCells(line) {
      let value = String(line || "").trim();
      if (value.startsWith("|")) value = value.slice(1);
      if (value.endsWith("|")) value = value.slice(0, -1);
      return value.split("|").map(cell => cell.trim());
    }

    function isTableDivider(line) {
      const cells = markdownCells(line);
      return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
    }

    function isBlockStart(lines, i) {
      const line = lines[i] || "";
      const next = lines[i + 1] || "";
      return /^\s*```/.test(line) || /^\s*#{1,6}\s+/.test(line) || /^\s*>\s?/.test(line) || /^\s*([-+*])\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line) || /^\s*(---+|___+|\*\*\*+)\s*$/.test(line) || (line.includes("|") && isTableDivider(next));
    }

    function renderMarkdown(text) {
      const root = makeEl("div", { class: "csc-markdown" });
      const math = protectMath(String(text || "").replace(/\r\n?/g, "\n"));
      const lines = math.markdown.split("\n");
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { i += 1; continue; }

        const fence = line.match(/^\s*```([^`]*)\s*$/);
        if (fence) {
          const lang = cleanText(fence[1] || "");
          i += 1;
          const body = [];
          while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
          if (i < lines.length) i += 1;
          const pre = makeEl("pre", { class: "csc-md-code" });
          const code = makeEl("code", {}, body.join("\n"));
          if (lang) code.dataset.language = lang;
          pre.appendChild(code);
          root.appendChild(pre);
          continue;
        }

        const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
        if (heading) {
          const h = makeEl(`h${Math.min(6, heading[1].length + 1)}`, { class: "csc-md-heading" });
          appendInlineMarkdown(h, heading[2]);
          root.appendChild(h);
          i += 1;
          continue;
        }

        if (/^\s*(---+|___+|\*\*\*+)\s*$/.test(line)) {
          root.appendChild(makeEl("hr", { class: "csc-md-hr" }));
          i += 1;
          continue;
        }

        if (/^\s*>\s?/.test(line)) {
          const quoteLines = [];
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) quoteLines.push(lines[i++].replace(/^\s*>\s?/, ""));
          const quote = makeEl("blockquote", { class: "csc-md-quote" });
          const p = makeEl("p");
          appendInlineMarkdown(p, quoteLines.join("\n"));
          quote.appendChild(p);
          root.appendChild(quote);
          continue;
        }

        const ulMatch = line.match(/^\s*([-+*])\s+(.+)$/);
        const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
        if (ulMatch || olMatch) {
          const ordered = !!olMatch;
          const list = makeEl(ordered ? "ol" : "ul", { class: "csc-md-list" });
          while (i < lines.length) {
            const m = ordered ? lines[i].match(/^\s*\d+[.)]\s+(.+)$/) : lines[i].match(/^\s*[-+*]\s+(.+)$/);
            if (!m) break;
            const li = makeEl("li");
            appendInlineMarkdown(li, m[1]);
            list.appendChild(li);
            i += 1;
          }
          root.appendChild(list);
          continue;
        }

        if (line.includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
          const headers = markdownCells(line);
          i += 2;
          const tableWrap = makeEl("div", { class: "csc-md-table-wrap" });
          const table = makeEl("table", { class: "csc-md-table" });
          const thead = makeEl("thead");
          const trh = makeEl("tr");
          for (const cell of headers) {
            const th = makeEl("th");
            appendInlineMarkdown(th, cell);
            trh.appendChild(th);
          }
          thead.appendChild(trh);
          table.appendChild(thead);
          const tbody = makeEl("tbody");
          while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
            const tr = makeEl("tr");
            const cells = markdownCells(lines[i]);
            for (let c = 0; c < headers.length; c += 1) {
              const td = makeEl("td");
              appendInlineMarkdown(td, cells[c] || "");
              tr.appendChild(td);
            }
            tbody.appendChild(tr);
            i += 1;
          }
          table.appendChild(tbody);
          tableWrap.appendChild(table);
          root.appendChild(tableWrap);
          continue;
        }

        const paragraph = [];
        while (i < lines.length && lines[i].trim()) {
          if (paragraph.length && isBlockStart(lines, i)) break;
          paragraph.push(lines[i]);
          i += 1;
        }
        const p = makeEl("p", { class: "csc-md-p" });
        appendInlineMarkdown(p, paragraph.join("\n"));
        root.appendChild(p);
      }
      renderMathTokens(root, math);
      return root;
    }

    let renderedMessages = null;
    let renderedCount = 0;
    let scrollFrame = null;

    function clear(box) {
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
      scrollFrame = null;
      box.replaceChildren();
      renderedMessages = null;
      renderedCount = 0;
    }

    function render(box, messages) {
      // The active history is append-only; switching or clearing replaces its array.
      if (messages !== renderedMessages || messages.length < renderedCount) {
        clear(box);
        renderedMessages = messages;
      }
      if (messages.length === renderedCount) return;
      const fragment = document.createDocumentFragment();
      for (let i = renderedCount; i < messages.length; i += 1) {
        const message = messages[i];
        const role = message.role === "user" ? "csc-user" : "csc-assistant";
        const wrap = makeEl("div", { class: `csc-chat-msg ${role}${message.error ? " csc-error" : ""}` });
        const label = message.role === "user" ? "You" : (message.error ? "Error" : "Side Chat");
        wrap.appendChild(makeEl("div", { class: "csc-chat-msg-role" }, label));
        const bubble = makeEl("div", { class: "csc-chat-msg-bubble" });
        if (message.error) bubble.textContent = message.text;
        else bubble.appendChild(renderMarkdown(message.text));
        wrap.appendChild(bubble);
        fragment.appendChild(wrap);
      }
      box.appendChild(fragment);
      renderedCount = messages.length;
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null;
        box.scrollTop = box.scrollHeight;
      });
    }

    return { clear, render };
  }

  globalThis.CSCMessageView = { create: createMessageView };
})();
