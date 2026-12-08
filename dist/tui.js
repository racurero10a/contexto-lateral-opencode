import { jsx, jsxs } from "@opentui/solid/jsx-runtime";
import { execFile } from "child_process";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
const ID = "contexto-lateral";
const KV_VISIBLE = "contexto-lateral.visible";
const KV_BASE = "contexto-lateral.base.";
const BAR_WIDTH = 22;
const USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const num = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
const shortModel = (id) => (id.split("/").at(-1) ?? id).replace(/^claude-/, "").replace(/-\d{8}$/, "");
const baseName = (path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
const countLines = (text) => text.split(/\r?\n/).filter((line) => line.trim() !== "").length;
const git = (cwd, args) => new Promise((resolve) => {
  execFile(
    "git",
    args,
    { cwd, encoding: "utf8", timeout: 5e3, maxBuffer: 1024 * 1024 },
    (error, stdout) => resolve(error ? null : String(stdout))
  );
});
const bar = (percent, width) => {
  const filled = Math.round(Math.min(100, Math.max(0, percent)) / 100 * width);
  return { filled: "\u2588".repeat(filled), empty: "\u2591".repeat(Math.max(0, width - filled)) };
};
const quotaBar = (percent, width) => {
  const safe = Math.min(100, Math.max(0, percent));
  const filled = safe > 0 ? Math.max(1, Math.round(safe / 100 * width)) : 0;
  return { filled: "\u2588".repeat(filled), empty: "\u2591".repeat(Math.max(0, width - filled)) };
};
const resetText = (iso) => {
  if (!iso) return "";
  const remaining = Date.parse(iso) - Date.now();
  if (!Number.isFinite(remaining)) return "";
  if (remaining <= 0) return " \xB7 reinici\xF3";
  const minutes = Math.ceil(remaining / 6e4);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  const mins = minutes % 60;
  if (days > 0) return ` \xB7 reinicia en ${days}d ${hours}h`;
  if (hours > 0) return ` \xB7 reinicia en ${hours}h ${mins}m`;
  return ` \xB7 reinicia en ${mins}m`;
};
const providerKey = (api) => {
  const providers = api.state.provider;
  const go = providers.find((item) => item.id === "opencode-go");
  const fallback = providers.find((item) => item.id === "opencode");
  return go?.key || fallback?.key;
};
const fetchUsage = async (api) => {
  const key = providerKey(api);
  if (!key) return null;
  try {
    const response = await fetch(USAGE_URL, {
      headers: { authorization: `Bearer ${key}`, accept: "application/json" }
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data.usage ?? null;
  } catch {
    return null;
  }
};
const aggregate = (messages) => {
  const map = /* @__PURE__ */ new Map();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const assistant = message;
    const key = `${assistant.providerID}/${assistant.modelID}`;
    let item = map.get(key);
    if (!item) {
      item = {
        key,
        providerID: assistant.providerID,
        modelID: assistant.modelID,
        turns: 0,
        input: 0,
        output: 0,
        cache: 0,
        reasoning: 0,
        parents: /* @__PURE__ */ new Set()
      };
      map.set(key, item);
    }
    item.parents.add(assistant.parentID);
    item.input += assistant.tokens.input + assistant.tokens.cache.write;
    item.output += assistant.tokens.output;
    item.cache += assistant.tokens.cache.read;
    item.reasoning += assistant.tokens.reasoning;
  }
  return [...map.values()].map(({ parents, ...rest }) => ({ ...rest, turns: parents.size }));
};
const contextOf = (api, messages) => {
  const last = messages.findLast(
    (message) => message.role === "assistant" && message.tokens.output > 0
  );
  if (!last) return null;
  const tokens = last.tokens.input + last.tokens.output + last.tokens.reasoning + last.tokens.cache.read + last.tokens.cache.write;
  const model = api.state.provider.find((item) => item.id === last.providerID)?.models[last.modelID];
  const window = model?.limit?.context;
  return {
    tokens,
    window: window ?? null,
    percent: window ? Math.min(100, Math.round(tokens / window * 100)) : null
  };
};
function QuotaRow(props) {
  const theme = () => props.api.theme.current;
  const win = createMemo(() => props.usage()?.[props.kind]);
  const percent = createMemo(() => Math.min(100, Math.max(0, Math.round(win()?.percent ?? 0))));
  const color = createMemo(
    () => percent() >= 85 ? theme().error : percent() >= 60 ? theme().warning : theme().success
  );
  const line = createMemo(() => quotaBar(percent(), BAR_WIDTH));
  return /* @__PURE__ */ jsx(Show, { when: win(), children: /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
    /* @__PURE__ */ jsxs("box", { flexDirection: "row", justifyContent: "space-between", children: [
      /* @__PURE__ */ jsx("text", { fg: theme().text, children: /* @__PURE__ */ jsx("b", { children: props.label }) }),
      /* @__PURE__ */ jsx("text", { fg: theme().textMuted, children: resetText(win().resetsAt) })
    ] }),
    /* @__PURE__ */ jsxs("box", { flexDirection: "row", children: [
      /* @__PURE__ */ jsx("text", { fg: color(), children: line().filled }),
      /* @__PURE__ */ jsx("text", { fg: theme().textMuted, children: line().empty }),
      /* @__PURE__ */ jsx("text", { fg: color(), children: /* @__PURE__ */ jsxs("b", { children: [
        " ",
        percent(),
        "%"
      ] }) })
    ] })
  ] }) });
}
function View(props) {
  const theme = () => props.api.theme.current;
  const messages = createMemo(() => props.api.state.session.messages(props.sessionID) ?? []);
  const session = createMemo(() => props.api.state.session.get(props.sessionID));
  const models = createMemo(() => aggregate(messages()));
  const context = createMemo(() => contextOf(props.api, messages()));
  const mcp = createMemo(() => props.api.state.mcp());
  const mcpOK = createMemo(() => mcp().filter((item) => item.status === "connected").length);
  const mcpBad = createMemo(
    () => mcp().filter(
      (item) => item.status === "failed" || item.status === "needs_auth" || item.status === "needs_client_registration"
    ).length
  );
  const [changes, setChanges] = createSignal(null);
  const [children, setChildren] = createSignal([]);
  const [gitBranch, setGitBranch] = createSignal(null);
  const [usage, setUsage] = createSignal(null);
  let usageBusy = false;
  const refreshUsage = async () => {
    if (usageBusy) return;
    usageBusy = true;
    try {
      const next = await fetchUsage(props.api);
      if (next) setUsage(next);
    } finally {
      usageBusy = false;
    }
  };
  const project = createMemo(() => {
    const directory = props.api.state.path.directory;
    const worktree = props.api.state.path.worktree;
    return {
      name: baseName(worktree || directory),
      branch: props.api.state.vcs?.branch ?? gitBranch()
    };
  });
  const contextColor = createMemo(() => {
    const percent = context()?.percent ?? 0;
    return percent >= 85 ? theme().error : percent >= 60 ? theme().warning : theme().success;
  });
  const contextBar = createMemo(() => bar(context()?.percent ?? 0, BAR_WIDTH));
  const contextLine = createMemo(() => {
    const value = context();
    if (!value) return "";
    return value.window ? `${num(value.tokens)} de ${num(value.window)} tokens \xB7 ${money.format(session()?.cost ?? 0)}` : `${num(value.tokens)} tokens \xB7 ${money.format(session()?.cost ?? 0)}`;
  });
  const modelColor = (id) => {
    const palette = [theme().primary, theme().accent, theme().info, theme().warning];
    let hash = 0;
    for (const char of id) hash = hash * 31 + char.charCodeAt(0) >>> 0;
    return palette[hash % palette.length];
  };
  const root = () => props.api.state.path.worktree || props.api.state.path.directory;
  let gitBusy = false;
  const refreshGit = async () => {
    if (gitBusy) return;
    const cwd = root();
    if (!cwd) return;
    gitBusy = true;
    try {
      const head = await git(cwd, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]);
      if (!head) return;
      const [sha, branch] = head.split(/\r?\n/);
      if (!sha || !branch) return;
      setGitBranch(branch);
      const key = KV_BASE + props.sessionID;
      const saved = props.api.kv.get(key, void 0);
      const base = saved && saved.branch === branch ? saved : { branch, sha };
      if (!saved || saved.branch !== branch) props.api.kv.set(key, base);
      const [dirty, committed] = await Promise.all([
        git(cwd, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all"]),
        base.sha === sha ? Promise.resolve("") : git(cwd, ["diff", "--name-only", base.sha, sha])
      ]);
      if (dirty === null || committed === null) return;
      const next = { dirty: countLines(dirty), committed: countLines(committed) };
      setChanges((prev) => prev && prev.dirty === next.dirty && prev.committed === next.committed ? prev : next);
    } finally {
      gitBusy = false;
    }
  };
  const refreshChildren = () => {
    const directory = props.api.state.path.worktree || props.api.state.path.directory;
    void props.api.client.session.children({
      sessionID: props.sessionID,
      directory: directory || void 0
    }).then((response) => setChildren((response.data ?? []).filter((child) => child.parentID === props.sessionID))).catch(() => {
    });
  };
  createEffect(() => {
    const sessionID = props.sessionID;
    if (!sessionID) return;
    void refreshGit();
    refreshChildren();
    void refreshUsage();
  });
  const gitTimer = setInterval(() => void refreshGit(), 15e3);
  const childTimer = setInterval(refreshChildren, 5e3);
  const usageTimer = setInterval(() => void refreshUsage(), 6e4);
  onCleanup(() => {
    clearInterval(gitTimer);
    clearInterval(childTimer);
    clearInterval(usageTimer);
  });
  const running = createMemo(
    () => children().filter((child) => {
      const status = props.api.state.session.status(child.id);
      return status?.type === "busy" || status?.type === "retry";
    })
  );
  const childInfo = (child) => {
    const list = props.api.state.session.messages(child.id) ?? [];
    const last = list.findLast(
      (message) => message.role === "assistant" && message.tokens.output > 0
    );
    if (!last) return { model: child.title, tokens: null, percent: null };
    const tokens = last.tokens.input + last.tokens.output + last.tokens.reasoning + last.tokens.cache.read + last.tokens.cache.write;
    const window = props.api.state.provider.find((item) => item.id === last.providerID)?.models[last.modelID]?.limit?.context;
    return {
      model: shortModel(last.modelID),
      tokens,
      percent: window ? Math.min(100, Math.round(tokens / window * 100)) : null
    };
  };
  return /* @__PURE__ */ jsx(Show, { when: props.visible(), children: /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
    /* @__PURE__ */ jsx("text", { fg: theme().text, children: /* @__PURE__ */ jsx("b", { children: "Contexto" }) }),
    /* @__PURE__ */ jsxs(Show, { when: context(), fallback: /* @__PURE__ */ jsx("text", { fg: theme().textMuted, children: "Esperando la primera respuesta\u2026" }), children: [
      /* @__PURE__ */ jsxs("box", { flexDirection: "row", children: [
        /* @__PURE__ */ jsx("text", { fg: contextColor(), children: contextBar().filled }),
        /* @__PURE__ */ jsx("text", { fg: theme().textMuted, children: contextBar().empty }),
        /* @__PURE__ */ jsx("text", { fg: contextColor(), children: /* @__PURE__ */ jsxs("b", { children: [
          " ",
          context().percent ?? 0,
          "%"
        ] }) })
      ] }),
      /* @__PURE__ */ jsx("text", { fg: theme().textMuted, children: contextLine() })
    ] }),
    /* @__PURE__ */ jsxs(Show, { when: models().length > 0, children: [
      /* @__PURE__ */ jsx("text", { fg: theme().text, children: /* @__PURE__ */ jsx("b", { children: "Modelos" }) }),
      /* @__PURE__ */ jsx(For, { each: models(), children: (model) => /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
        /* @__PURE__ */ jsxs("box", { flexDirection: "row", children: [
          /* @__PURE__ */ jsx("text", { fg: modelColor(model.modelID), children: /* @__PURE__ */ jsxs("b", { children: [
            "\u25CF ",
            shortModel(model.modelID)
          ] }) }),
          /* @__PURE__ */ jsxs("text", { fg: theme().textMuted, children: [
            " \xD7",
            model.turns
          ] })
        ] }),
        /* @__PURE__ */ jsxs("text", { fg: theme().textMuted, children: [
          "  ",
          "\u2191",
          num(model.input),
          " \u2193",
          num(model.output + model.reasoning),
          " \u27F3",
          num(model.cache)
        ] })
      ] }) })
    ] }),
    /* @__PURE__ */ jsx("text", { fg: theme().text, children: /* @__PURE__ */ jsx("b", { children: "Proyecto" }) }),
    /* @__PURE__ */ jsx("text", { fg: theme().text, children: project().name }),
    /* @__PURE__ */ jsxs("text", { fg: theme().textMuted, children: [
      "rama: ",
      project().branch ?? "sin git"
    ] }),
    /* @__PURE__ */ jsx(Show, { when: changes(), children: /* @__PURE__ */ jsxs("text", { fg: theme().textMuted, children: [
      "archivos:",
      " ",
      /* @__PURE__ */ jsx("span", { style: { fg: changes().dirty > 0 ? theme().error : theme().textMuted }, children: /* @__PURE__ */ jsx("b", { children: changes().dirty }) }),
      " ",
      "sin comitear",
      "  ",
      /* @__PURE__ */ jsx("span", { style: { fg: changes().committed > 0 ? theme().success : theme().textMuted }, children: /* @__PURE__ */ jsx("b", { children: changes().committed }) }),
      " ",
      "comiteados"
    ] }) }),
    /* @__PURE__ */ jsx(Show, { when: mcp().length > 0, children: /* @__PURE__ */ jsxs("box", { flexDirection: "row", gap: 1, children: [
      /* @__PURE__ */ jsx("text", { fg: theme().text, children: /* @__PURE__ */ jsx("b", { children: "MCP" }) }),
      /* @__PURE__ */ jsx(Show, { when: mcpOK() > 0, children: /* @__PURE__ */ jsxs("text", { fg: theme().success, children: [
        "\u2714 ",
        mcpOK()
      ] }) }),
      /* @__PURE__ */ jsx(Show, { when: mcpBad() > 0, children: /* @__PURE__ */ jsxs("text", { fg: theme().error, children: [
        "\u2718 ",
        mcpBad()
      ] }) })
    ] }) }),
    /* @__PURE__ */ jsxs(Show, { when: usage(), children: [
      /* @__PURE__ */ jsx("text", { fg: theme().text, children: /* @__PURE__ */ jsx("b", { children: "Cuotas" }) }),
      /* @__PURE__ */ jsx(QuotaRow, { api: props.api, usage, kind: "rolling", label: "5 horas" }),
      /* @__PURE__ */ jsx(QuotaRow, { api: props.api, usage, kind: "weekly", label: "Semanal" }),
      /* @__PURE__ */ jsx(QuotaRow, { api: props.api, usage, kind: "monthly", label: "Mensual" })
    ] }),
    /* @__PURE__ */ jsxs(Show, { when: running().length > 0, children: [
      /* @__PURE__ */ jsx("text", { fg: theme().text, children: /* @__PURE__ */ jsxs("b", { children: [
        "Agentes en curso (",
        running().length,
        ")"
      ] }) }),
      /* @__PURE__ */ jsx(For, { each: running(), children: (child) => {
        const info = childInfo(child);
        return /* @__PURE__ */ jsxs("box", { flexDirection: "column", children: [
          /* @__PURE__ */ jsx("text", { fg: theme().accent, children: /* @__PURE__ */ jsxs("b", { children: [
            "\u25CF ",
            info.model
          ] }) }),
          /* @__PURE__ */ jsx("text", { fg: theme().textMuted, children: child.title }),
          /* @__PURE__ */ jsxs("text", { fg: info.percent !== null && info.percent >= 85 ? theme().error : theme().textMuted, children: [
            "  ",
            info.tokens === null ? "esperando el primer paso" : info.percent !== null ? `${num(info.tokens)} tokens \xB7 ${info.percent}%` : `${num(info.tokens)} tokens`
          ] })
        ] });
      } })
    ] })
  ] }) });
}
const tui = async (api) => {
  const [visible, setVisible] = createSignal(api.kv.get(KV_VISIBLE, true));
  const toggle = () => {
    const next = !visible();
    setVisible(next);
    api.kv.set(KV_VISIBLE, next);
    api.ui.toast({
      variant: "info",
      message: next ? "Panel de contexto visible" : "Panel de contexto oculto",
      duration: 2e3
    });
  };
  if (api.keymap?.registerLayer) {
    api.keymap.registerLayer({
      commands: [
        {
          name: "contexto-lateral.toggle",
          title: "Contexto: mostrar u ocultar el panel",
          category: "Contexto",
          namespace: "palette",
          slashName: "contexto",
          run: toggle
        }
      ]
    });
  }
  if (api.command?.register) {
    const dispose = api.command.register(() => [
      {
        title: "Contexto: mostrar u ocultar el panel",
        value: "contexto-lateral.toggle",
        category: "Contexto",
        onSelect: toggle
      }
    ]);
    api.lifecycle.onDispose(dispose);
  }
  api.slots.register({
    order: 150,
    slots: {
      sidebar_content(_ctx, props) {
        return /* @__PURE__ */ jsx(View, { api, sessionID: props.session_id, visible });
      }
    }
  });
};
const plugin = {
  id: ID,
  tui
};
var tui_default = plugin;
export {
  tui_default as default
};
