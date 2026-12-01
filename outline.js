(() => {
  const CACHE_LIMIT = 1200;
  const CACHE_TEXT_LIMIT = 6000;

  function sortTurns(turns) {
    return turns.sort((a, b) => {
      const first = Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER;
      const second = Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER;
      return first - second || String(a.id).localeCompare(String(b.id));
    });
  }

  function snapshot(turns) {
    return turns.slice(-CACHE_LIMIT).map((turn, index) => ({
      id: turn.id,
      messageId: turn.messageId || "",
      role: turn.role,
      text: String(turn.text || "").slice(0, CACHE_TEXT_LIMIT),
      order: Number.isFinite(turn.order) ? turn.order : index + 1,
      domOrder: Number.isFinite(turn.domOrder) ? turn.domOrder : null
    }));
  }

  function sameSnapshot(left, right) {
    return left.length === right.length && left.every((turn, index) => {
      const other = right[index];
      return turn.id === other.id && turn.messageId === other.messageId && turn.role === other.role
        && turn.text === other.text && turn.order === other.order && turn.domOrder === other.domOrder;
    });
  }

  function createIndex({ cleanText, stableTextHash, rootMatchesTurn }) {
    let indexedTurns = null;
    let maxOrder = 0;
    let signatures = null;
    const byId = new Map();
    const byMessageId = new Map();
    const mounted = new Set();
    const anonymous = new Set();
    const signature = turn => `${turn.role}:${stableTextHash(cleanText(turn.text))}`;

    function addSignature(turn) {
      if (!signatures) return;
      const key = signature(turn);
      if (!signatures.has(key)) signatures.set(key, new Set());
      signatures.get(key).add(turn);
    }

    function removeSignature(turn) {
      if (!signatures) return;
      const key = signature(turn);
      const candidates = signatures.get(key);
      candidates?.delete(turn);
      if (!candidates?.size) signatures.delete(key);
    }

    function index(turns) {
      if (indexedTurns === turns && byId.size === turns.length) return;
      indexedTurns = turns;
      maxOrder = 0;
      signatures = null;
      byId.clear();
      byMessageId.clear();
      mounted.clear();
      anonymous.clear();
      for (const turn of turns) {
        byId.set(turn.id, turn);
        if (turn.messageId) byMessageId.set(turn.messageId, turn);
        else anonymous.add(turn);
        if (turn.root) mounted.add(turn);
        if (Number.isFinite(turn.order)) maxOrder = Math.max(maxOrder, turn.order);
      }
    }

    function setRoot(turns, turn, root) {
      index(turns);
      if (turn.root === root) return false;
      turn.root = root;
      if (root) mounted.add(turn);
      else mounted.delete(turn);
      return true;
    }

    function findMatch(live) {
      const messageMatch = live.messageId && byMessageId.get(live.messageId);
      if (messageMatch) return messageMatch;
      const idMatch = byId.get(live.id);
      if (idMatch && (!live.messageId || !idMatch.messageId || live.messageId === idMatch.messageId)) return idMatch;
      if (live.messageId && !anonymous.size) return null;

      // Only build the text index for DOM variants that cannot match by message ID.
      if (!signatures) {
        signatures = new Map();
        indexedTurns.forEach(addSignature);
      }
      const candidates = signatures.get(signature(live));
      let unique = null;
      for (const candidate of candidates || []) {
        if (live.messageId && candidate.messageId && live.messageId !== candidate.messageId) continue;
        if (cleanText(candidate.text) !== cleanText(live.text)) continue;
        if (unique) return null;
        unique = candidate;
      }
      return unique;
    }

    function merge(turns, liveTurns) {
      index(turns);
      let changed = false;
      let rootsChanged = false;
      const touched = new Set();
      for (const live of liveTurns) {
        let turn = findMatch(live);
        if (!turn) {
          turn = {
            ...live,
            id: live.messageId ? `csc-api-${live.messageId}` : live.id,
            order: ++maxOrder,
            domOrder: Number.isFinite(live.order) ? live.order : null
          };
          turns.push(turn);
          byId.set(turn.id, turn);
          if (turn.messageId) byMessageId.set(turn.messageId, turn);
          else anonymous.add(turn);
          if (turn.root) {
            mounted.add(turn);
            rootsChanged = true;
          }
          addSignature(turn);
          changed = true;
        } else {
          const messageId = live.messageId || turn.messageId || "";
          if (turn.text !== live.text || turn.role !== live.role || turn.messageId !== messageId) {
            removeSignature(turn);
            if (turn.messageId !== messageId && turn.messageId) byMessageId.delete(turn.messageId);
            Object.assign(turn, { text: live.text, role: live.role, messageId });
            if (messageId) {
              byMessageId.set(messageId, turn);
              anonymous.delete(turn);
            }
            addSignature(turn);
            changed = true;
          }
          if (setRoot(turns, turn, live.root)) rootsChanged = true;
        }
        touched.add(turn);
      }
      for (const turn of mounted) {
        if (touched.has(turn)) continue;
        if (!turn.root?.isConnected || !rootMatchesTurn(turn.root, turn)) {
          setRoot(turns, turn, null);
          rootsChanged = true;
        }
      }
      return { changed, rootsChanged };
    }

    return { merge, setRoot };
  }

  function createView(makeEl, compactText, navigateToTurn) {
    let mode = null;
    let entries = new Map();
    let rowsById = new Map();
    let groupsById = new Map();
    let currentRow = null;
    let currentGroup = null;
    const previews = new WeakMap();

    function preview(turn) {
      let cached = previews.get(turn);
      if (!cached || cached.text !== turn.text) {
        cached = { text: turn.text, compact: compactText(turn.text) };
        previews.set(turn, cached);
      }
      return cached.compact;
    }

    function setText(node, value) {
      if (node.textContent !== value) node.textContent = value;
    }

    function makeRow(className, children) {
      const row = makeEl("button", { class: className });
      row.append(...children);
      row.addEventListener("click", () => navigateToTurn(row.dataset.turnId));
      return row;
    }

    function makeEntry(grouped) {
      const number = makeEl("span", { class: grouped ? "csc-outline-num csc-outline-pair-num" : "csc-outline-num" });
      const prompt = makeEl("span", { class: grouped ? "csc-outline-pair-text" : "csc-outline-text" });
      const promptRow = grouped
        ? makeRow("csc-outline-pair-row csc-outline-prompt-row", [makeEl("span", { class: "csc-outline-pair-role" }, "YOU"), prompt])
        : makeRow("csc-outline-item", [number, prompt]);
      if (!grouped) return { node: promptRow, number, prompt, promptRow };

      const answer = makeEl("span", { class: "csc-outline-pair-text" });
      const answerRow = makeRow("csc-outline-pair-row csc-outline-answer-row", [makeEl("span", { class: "csc-outline-pair-role" }, "AI"), answer]);
      const rows = makeEl("div", { class: "csc-outline-pair-rows" });
      rows.append(promptRow, answerRow);
      const node = makeEl("div", { class: "csc-outline-pair" });
      node.append(number, rows);
      return { node, number, prompt, promptRow, answer, answerRow };
    }

    function groupTurns(turns) {
      const groups = [];
      let group = null;
      for (const turn of turns) {
        if (turn.role === "user") {
          group = { user: turn, assistants: [] };
          groups.push(group);
        } else if (group) {
          group.assistants.push(turn);
        } else {
          groups.push({ user: null, assistants: [turn] });
        }
      }
      return groups;
    }

    function updateMounts() {
      for (const entry of entries.values()) {
        entry.node.classList.toggle("csc-cached", entry.turns.every(turn => !turn.root?.isConnected));
      }
    }

    function setCurrent(id) {
      const row = rowsById.get(id) || null;
      const group = groupsById.get(id) || null;
      if (currentRow !== row) {
        currentRow?.classList.remove("csc-current");
        row?.classList.add("csc-current");
        currentRow = row;
      }
      if (currentGroup !== group) {
        currentGroup?.classList.remove("csc-current-group");
        group?.classList.add("csc-current-group");
        currentGroup = group;
      }
      (group || row)?.scrollIntoView({ block: "nearest" });
    }

    function render(list, turns, nextMode, query, activeTurnId) {
      if (mode !== nextMode) {
        mode = nextMode;
        entries.clear();
        list.replaceChildren();
      }
      const grouped = mode === "all";
      const groups = grouped ? groupTurns(turns) : turns.filter(turn => turn.role === "user").map(user => ({ user, assistants: [] }));
      const nextEntries = new Map();
      rowsById = new Map();
      groupsById = new Map();
      for (const group of groups) {
        const members = group.user ? [group.user, ...group.assistants] : group.assistants;
        if (query && !members.map(turn => turn.text).join("\n").toLowerCase().includes(query)) continue;
        const key = members[0].id;
        const entry = entries.get(key) || makeEntry(grouped);
        entry.turns = members;
        setText(entry.number, String(nextEntries.size + 1).padStart(2, "0"));
        if (group.user) {
          if (entry.promptRow.dataset.turnId !== group.user.id) entry.promptRow.dataset.turnId = group.user.id;
          setText(entry.prompt, preview(group.user).slice(0, 260));
          rowsById.set(group.user.id, entry.promptRow);
        }
        if (grouped) {
          const assistant = group.assistants[0];
          entry.promptRow.hidden = !group.user;
          entry.answerRow.hidden = !assistant;
          if (!group.user && entry.promptRow.dataset.turnId) delete entry.promptRow.dataset.turnId;
          if (!assistant && entry.answerRow.dataset.turnId) delete entry.answerRow.dataset.turnId;
          if (assistant) {
            if (entry.answerRow.dataset.turnId !== assistant.id) entry.answerRow.dataset.turnId = assistant.id;
            setText(entry.answer, group.assistants.map(preview).filter(Boolean).join(" · ").slice(0, 360));
            rowsById.set(assistant.id, entry.answerRow);
          }
          const ids = members.map(turn => turn.id).join(" ");
          if (entry.node.dataset.turnIds !== ids) entry.node.dataset.turnIds = ids;
          members.forEach(turn => groupsById.set(turn.id, entry.node));
        }
        nextEntries.set(key, entry);
      }

      if (!nextEntries.size) {
        const emptyText = turns.length ? (grouped ? "No matching exchanges." : "No matching prompts.") : "No conversation turns detected yet.";
        list.replaceChildren(makeEl("div", { class: "csc-empty" }, emptyText));
      } else {
        if (!entries.size) list.replaceChildren();
        for (const [key, entry] of entries) if (!nextEntries.has(key)) entry.node.remove();
        let cursor = list.firstChild;
        for (const { node } of nextEntries.values()) {
          if (node === cursor) cursor = cursor.nextSibling;
          else list.insertBefore(node, cursor);
        }
      }
      entries = nextEntries;
      updateMounts();
      setCurrent(activeTurnId);
    }

    return { render, setCurrent, updateMounts };
  }

  globalThis.CSCOutline = { createIndex, createView, sameSnapshot, snapshot, sortTurns };
})();
