/** @jsxImportSource @opentui/solid */
import type { TuiPlugin, TuiPluginApi, TuiPluginModule } from "@opencode-ai/plugin/tui"
import type { AssistantMessage, Message, Session } from "@opencode-ai/sdk/v2"
import { execFile } from "child_process"
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js"

const ID = "contexto-lateral"
const KV_VISIBLE = "contexto-lateral.visible"
const KV_BASE = "contexto-lateral.base."
const BAR_WIDTH = 22
const USAGE_URL = "https://opencode.ai/zen/go/v1/usage"

type ModelUse = {
  key: string
  providerID: string
  modelID: string
  turns: number
  input: number
  output: number
  cache: number
  reasoning: number
}

type Changes = { dirty: number; committed: number }
type Base = { branch: string; sha: string }
type UsageWindow = { status?: string; percent: number; resetsAt?: string }
type Usage = { rolling?: UsageWindow; weekly?: UsageWindow; monthly?: UsageWindow }

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })

const num = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n)

const shortModel = (id: string): string =>
  (id.split("/").at(-1) ?? id).replace(/^claude-/, "").replace(/-\d{8}$/, "")

const baseName = (path: string): string =>
  path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path

const countLines = (text: string): number => text.split(/\r?\n/).filter((line) => line.trim() !== "").length

const git = (cwd: string, args: string[]): Promise<string | null> =>
  new Promise((resolve) => {
    execFile(
      "git",
      args,
      { cwd, encoding: "utf8", timeout: 5000, maxBuffer: 1024 * 1024 },
      (error, stdout) => resolve(error ? null : String(stdout)),
    )
  })

const bar = (percent: number, width: number) => {
  const filled = Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)
  return { filled: "█".repeat(filled), empty: "░".repeat(Math.max(0, width - filled)) }
}

const quotaBar = (percent: number, width: number) => {
  const safe = Math.min(100, Math.max(0, percent))
  const filled = safe > 0 ? Math.max(1, Math.round((safe / 100) * width)) : 0
  return { filled: "█".repeat(filled), empty: "░".repeat(Math.max(0, width - filled)) }
}

const resetText = (iso: string | undefined): string => {
  if (!iso) return ""
  const remaining = Date.parse(iso) - Date.now()
  if (!Number.isFinite(remaining)) return ""
  if (remaining <= 0) return " · reinició"

  const minutes = Math.ceil(remaining / 60000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  if (days > 0) return ` · reinicia en ${days}d ${hours}h`
  if (hours > 0) return ` · reinicia en ${hours}h ${mins}m`
  return ` · reinicia en ${mins}m`
}

const providerKey = (api: TuiPluginApi): string | undefined => {
  const providers = api.state.provider
  const go = providers.find((item) => item.id === "opencode-go")
  const fallback = providers.find((item) => item.id === "opencode")
  return go?.key || fallback?.key
}

const fetchUsage = async (api: TuiPluginApi): Promise<Usage | null> => {
  const key = providerKey(api)
  if (!key) return null

  try {
    const response = await fetch(USAGE_URL, {
      headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    })
    if (!response.ok) return null
    const data = (await response.json()) as { usage?: Usage }
    return data.usage ?? null
  } catch {
    return null
  }
}

const aggregate = (messages: ReadonlyArray<Message>): ModelUse[] => {
  const map = new Map<string, ModelUse & { parents: Set<string> }>()

  for (const message of messages) {
    if (message.role !== "assistant") continue
    const assistant = message as AssistantMessage
    const key = `${assistant.providerID}/${assistant.modelID}`
    let item = map.get(key)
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
        parents: new Set(),
      }
      map.set(key, item)
    }
    item.parents.add(assistant.parentID)
    item.input += assistant.tokens.input + assistant.tokens.cache.write
    item.output += assistant.tokens.output
    item.cache += assistant.tokens.cache.read
    item.reasoning += assistant.tokens.reasoning
  }

  return [...map.values()].map(({ parents, ...rest }) => ({ ...rest, turns: parents.size }))
}

const contextOf = (api: TuiPluginApi, messages: ReadonlyArray<Message>) => {
  const last = messages.findLast(
    (message): message is AssistantMessage => message.role === "assistant" && message.tokens.output > 0,
  )
  if (!last) return null

  const tokens =
    last.tokens.input +
    last.tokens.output +
    last.tokens.reasoning +
    last.tokens.cache.read +
    last.tokens.cache.write
  const model = api.state.provider.find((item) => item.id === last.providerID)?.models[last.modelID]
  const window = model?.limit?.context
  return {
    tokens,
    window: window ?? null,
    percent: window ? Math.min(100, Math.round((tokens / window) * 100)) : null,
  }
}

function QuotaRow(props: {
  api: TuiPluginApi
  usage: () => Usage | null
  kind: keyof Usage
  label: string
}) {
  const theme = () => props.api.theme.current
  const win = createMemo(() => props.usage()?.[props.kind])
  const percent = createMemo(() => Math.min(100, Math.max(0, Math.round(win()?.percent ?? 0))))
  const color = createMemo(() =>
    percent() >= 85 ? theme().error : percent() >= 60 ? theme().warning : theme().success,
  )
  const line = createMemo(() => quotaBar(percent(), BAR_WIDTH))

  return (
    <Show when={win()}>
      <box flexDirection="column">
        <box flexDirection="row" justifyContent="space-between">
          <text fg={theme().text}>
            <b>{props.label}</b>
          </text>
          <text fg={theme().textMuted}>{resetText(win()!.resetsAt)}</text>
        </box>
        <box flexDirection="row">
          <text fg={color()}>{line().filled}</text>
          <text fg={theme().textMuted}>{line().empty}</text>
          <text fg={color()}>
            <b> {percent()}%</b>
          </text>
        </box>
      </box>
    </Show>
  )
}

function View(props: { api: TuiPluginApi; sessionID: string; visible: () => boolean }) {
  const theme = () => props.api.theme.current
  const messages = createMemo(() => props.api.state.session.messages(props.sessionID) ?? [])
  const session = createMemo(() => props.api.state.session.get(props.sessionID))
  const models = createMemo(() => aggregate(messages()))
  const context = createMemo(() => contextOf(props.api, messages()))
  const mcp = createMemo(() => props.api.state.mcp())
  const mcpOK = createMemo(() => mcp().filter((item) => item.status === "connected").length)
  const mcpBad = createMemo(
    () =>
      mcp().filter(
        (item) =>
          item.status === "failed" || item.status === "needs_auth" || item.status === "needs_client_registration",
      ).length,
  )
  const [changes, setChanges] = createSignal<Changes | null>(null)
  const [children, setChildren] = createSignal<Session[]>([])
  const [gitBranch, setGitBranch] = createSignal<string | null>(null)
  const [usage, setUsage] = createSignal<Usage | null>(null)
  let usageBusy = false

  const refreshUsage = async () => {
    if (usageBusy) return
    usageBusy = true
    try {
      const next = await fetchUsage(props.api)
      if (next) setUsage(next)
    } finally {
      usageBusy = false
    }
  }

  const project = createMemo(() => {
    const directory = props.api.state.path.directory
    const worktree = props.api.state.path.worktree
    return {
      name: baseName(worktree || directory),
      branch: props.api.state.vcs?.branch ?? gitBranch(),
    }
  })

  const contextColor = createMemo(() => {
    const percent = context()?.percent ?? 0
    return percent >= 85 ? theme().error : percent >= 60 ? theme().warning : theme().success
  })

  const contextBar = createMemo(() => bar(context()?.percent ?? 0, BAR_WIDTH))

  const contextLine = createMemo(() => {
    const value = context()
    if (!value) return ""
    return value.window
      ? `${num(value.tokens)} de ${num(value.window)} tokens · ${money.format(session()?.cost ?? 0)}`
      : `${num(value.tokens)} tokens · ${money.format(session()?.cost ?? 0)}`
  })

  const modelColor = (id: string) => {
    const palette = [theme().primary, theme().accent, theme().info, theme().warning]
    let hash = 0
    for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
    return palette[hash % palette.length]
  }

  const root = () => props.api.state.path.worktree || props.api.state.path.directory
  let gitBusy = false

  const refreshGit = async () => {
    if (gitBusy) return
    const cwd = root()
    if (!cwd) return

    gitBusy = true
    try {
      const head = await git(cwd, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"])
      if (!head) return

      const [sha, branch] = head.split(/\r?\n/)
      if (!sha || !branch) return
      setGitBranch(branch)

      const key = KV_BASE + props.sessionID
      const saved = props.api.kv.get<Base | undefined>(key, undefined)
      const base: Base = saved && saved.branch === branch ? saved : { branch, sha }
      if (!saved || saved.branch !== branch) props.api.kv.set(key, base)

      const [dirty, committed] = await Promise.all([
        git(cwd, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all"]),
        base.sha === sha ? Promise.resolve("") : git(cwd, ["diff", "--name-only", base.sha, sha]),
      ])
      if (dirty === null || committed === null) return

      const next = { dirty: countLines(dirty), committed: countLines(committed) }
      setChanges((prev) => (prev && prev.dirty === next.dirty && prev.committed === next.committed ? prev : next))
    } finally {
      gitBusy = false
    }
  }

  const refreshChildren = () => {
    const directory = props.api.state.path.worktree || props.api.state.path.directory
    void props.api.client.session
      .children({
        sessionID: props.sessionID,
        directory: directory || undefined,
      })
      .then((response) => setChildren((response.data ?? []).filter((child) => child.parentID === props.sessionID)))
      .catch(() => {})
  }

  createEffect(() => {
    const sessionID = props.sessionID
    if (!sessionID) return
    void refreshGit()
    refreshChildren()
    void refreshUsage()
  })

  const gitTimer = setInterval(() => void refreshGit(), 15000)
  const childTimer = setInterval(refreshChildren, 5000)
  const usageTimer = setInterval(() => void refreshUsage(), 60000)
  onCleanup(() => {
    clearInterval(gitTimer)
    clearInterval(childTimer)
    clearInterval(usageTimer)
  })

  const running = createMemo(() =>
    children().filter((child) => {
      const status = props.api.state.session.status(child.id)
      return status?.type === "busy" || status?.type === "retry"
    }),
  )

  const childInfo = (child: Session) => {
    const list = props.api.state.session.messages(child.id) ?? []
    const last = list.findLast(
      (message): message is AssistantMessage => message.role === "assistant" && message.tokens.output > 0,
    )
    if (!last) return { model: child.title, tokens: null as number | null, percent: null as number | null }

    const tokens =
      last.tokens.input +
      last.tokens.output +
      last.tokens.reasoning +
      last.tokens.cache.read +
      last.tokens.cache.write
    const window = props.api.state.provider.find((item) => item.id === last.providerID)?.models[last.modelID]?.limit
      ?.context
    return {
      model: shortModel(last.modelID),
      tokens,
      percent: window ? Math.min(100, Math.round((tokens / window) * 100)) : null,
    }
  }

  return (
    <Show when={props.visible()}>
      <box flexDirection="column">
        <text fg={theme().text}>
          <b>Contexto</b>
        </text>
        <Show when={context()} fallback={<text fg={theme().textMuted}>Esperando la primera respuesta…</text>}>
          <box flexDirection="row">
            <text fg={contextColor()}>{contextBar().filled}</text>
            <text fg={theme().textMuted}>{contextBar().empty}</text>
            <text fg={contextColor()}>
              <b> {context()!.percent ?? 0}%</b>
            </text>
          </box>
          <text fg={theme().textMuted}>{contextLine()}</text>
        </Show>

        <Show when={models().length > 0}>
          <text fg={theme().text}>
            <b>Modelos</b>
          </text>
          <For each={models()}>
            {(model) => (
              <box flexDirection="column">
                <box flexDirection="row">
                  <text fg={modelColor(model.modelID)}>
                    <b>● {shortModel(model.modelID)}</b>
                  </text>
                  <text fg={theme().textMuted}> ×{model.turns}</text>
                </box>
                <text fg={theme().textMuted}>
                  {"  "}↑{num(model.input)} ↓{num(model.output + model.reasoning)} ⟳{num(model.cache)}
                </text>
              </box>
            )}
          </For>
        </Show>

        <text fg={theme().text}>
          <b>Proyecto</b>
        </text>
        <text fg={theme().text}>{project().name}</text>
        <text fg={theme().textMuted}>rama: {project().branch ?? "sin git"}</text>
        <Show when={changes()}>
          <text fg={theme().textMuted}>
            archivos:{" "}
            <span style={{ fg: changes()!.dirty > 0 ? theme().error : theme().textMuted }}>
              <b>{changes()!.dirty}</b>
            </span>{" "}
            sin comitear{"  "}
            <span style={{ fg: changes()!.committed > 0 ? theme().success : theme().textMuted }}>
              <b>{changes()!.committed}</b>
            </span>{" "}
            comiteados
          </text>
        </Show>

        <Show when={mcp().length > 0}>
          <box flexDirection="row" gap={1}>
            <text fg={theme().text}>
              <b>MCP</b>
            </text>
            <Show when={mcpOK() > 0}>
              <text fg={theme().success}>✔ {mcpOK()}</text>
            </Show>
            <Show when={mcpBad() > 0}>
              <text fg={theme().error}>✘ {mcpBad()}</text>
            </Show>
          </box>
        </Show>

        <Show when={usage()}>
          <text fg={theme().text}>
            <b>Cuotas</b>
          </text>
          <QuotaRow api={props.api} usage={usage} kind="rolling" label="5 horas" />
          <QuotaRow api={props.api} usage={usage} kind="weekly" label="Semanal" />
          <QuotaRow api={props.api} usage={usage} kind="monthly" label="Mensual" />
        </Show>

        <Show when={running().length > 0}>
          <text fg={theme().text}>
            <b>Agentes en curso ({running().length})</b>
          </text>
          <For each={running()}>
            {(child) => {
              const info = childInfo(child)
              return (
                <box flexDirection="column">
                  <text fg={theme().accent}>
                    <b>● {info.model}</b>
                  </text>
                  <text fg={theme().textMuted}>{child.title}</text>
                  <text fg={info.percent !== null && info.percent >= 85 ? theme().error : theme().textMuted}>
                    {"  "}
                    {info.tokens === null
                      ? "esperando el primer paso"
                      : info.percent !== null
                        ? `${num(info.tokens)} tokens · ${info.percent}%`
                        : `${num(info.tokens)} tokens`}
                  </text>
                </box>
              )
            }}
          </For>
        </Show>
      </box>
    </Show>
  )
}

const tui: TuiPlugin = async (api) => {
  const [visible, setVisible] = createSignal(api.kv.get(KV_VISIBLE, true))

  const toggle = () => {
    const next = !visible()
    setVisible(next)
    api.kv.set(KV_VISIBLE, next)
    api.ui.toast({
      variant: "info",
      message: next ? "Panel de contexto visible" : "Panel de contexto oculto",
      duration: 2000,
    })
  }

  if (api.keymap?.registerLayer) {
    api.keymap.registerLayer({
      commands: [
        {
          name: "contexto-lateral.toggle",
          title: "Contexto: mostrar u ocultar el panel",
          category: "Contexto",
          namespace: "palette",
          slashName: "contexto",
          run: toggle,
        },
      ],
    })
  }

  if (api.command?.register) {
    const dispose = api.command.register(() => [
      {
        title: "Contexto: mostrar u ocultar el panel",
        value: "contexto-lateral.toggle",
        category: "Contexto",
        onSelect: toggle,
      },
    ])
    api.lifecycle.onDispose(dispose)
  }

  api.slots.register({
    order: 150,
    slots: {
      sidebar_content(_ctx: unknown, props: { session_id: string }) {
        return <View api={api} sessionID={props.session_id} visible={visible} />
      },
    },
  })
}

const plugin: TuiPluginModule & { id: string } = {
  id: ID,
  tui,
}

export default plugin
