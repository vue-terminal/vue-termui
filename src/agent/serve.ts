/* oxlint-disable unicorn/numeric-separators-style -- file modes */
import { chmodSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CliRenderEvents, type CliRenderer, type Renderable } from '@opentui/core'
import { inject } from '@vue/runtime-core'
import { type App, type AppAgent, rendererInjectionKey } from '../renderer/index'
import { type AgentAction, type AgentStep, agentTools, createAgent } from './agent'

/** What the app answers a request with: a tool's result, as JSON. */
type Handler = (tool: string, steps: AgentStep[]) => string | Promise<string>

// Each person's apps, each in a directory only they can open.
function directoryOf(name: string): string {
  const uid = process.getuid?.() ?? 0
  const root = join(tmpdir(), `vue-termui-agent-${uid}`)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  chmodSync(root, 0o700)
  const directory = join(root, name.replace(/[^a-zA-Z0-9._-]/g, '_'))
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  chmodSync(directory, 0o700)
  return directory
}

/** One request a line, one answer a line. Chunks arrive as bytes, and a character can span two. */
function lines(onLine: (line: string) => void): (chunk: Uint8Array) => void {
  const decoder = new TextDecoder()
  let buffer = ''
  return (chunk) => {
    buffer += decoder.decode(chunk, { stream: true })
    let end = buffer.indexOf('\n')
    while (end >= 0) {
      const line = buffer.slice(0, end).trim()
      buffer = buffer.slice(end + 1)
      if (line) {
        onLine(line)
      }
      end = buffer.indexOf('\n')
    }
  }
}

/** A JSON value, as a request can hold one: read with the checks below, never as a type it claims. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

function parseJson(source: string): Json {
  return JSON.parse(source) as Json
}
function objectOf(value: Json | undefined): JsonObject | null {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null
}
function stringOf(value: Json | undefined): string {
  return typeof value === 'string' ? value : ''
}
function textOf(value: Json): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function stepOf(value: Json): AgentStep {
  const step = objectOf(value)
  if (!step) {
    return { ref: '', action: '', args: [] }
  }
  const args = step.args
  return {
    ref: stringOf(step.ref),
    action: stringOf(step.action),
    args: Array.isArray(args) ? args.map((arg) => textOf(arg)) : [],
  }
}

function stepsOf(input: Json | undefined): AgentStep[] {
  const steps = objectOf(input)?.steps
  return Array.isArray(steps) ? steps.map((step) => stepOf(step)) : []
}

/**
 * Takes requests from `yourapp mcp` on a socket only this user can open, while
 * the app runs. Returns a function that stops.
 *
 * @internal
 */
export function listenForAgents(name: string, handle: Handler): () => void {
  let warned = false
  function warn(error: unknown): void {
    if (!warned) {
      warned = true
      console.warn(`[vue-termui] AI agents cannot reach "${name}": ${String(error)}`)
    }
  }
  let path = ''
  try {
    path = join(directoryOf(name), `${process.pid}.sock`)
  } catch (error) {
    warn(error)
    return () => {}
  }
  try {
    unlinkSync(path)
  } catch {
    // Nothing was there.
  }
  const server = createServer((socket) => {
    // Answers go out in the order the requests came in.
    let turn: Promise<unknown> = Promise.resolve()
    socket.on('error', () => {})
    socket.on(
      'data',
      lines((line) => {
        let request: Json = null
        try {
          request = parseJson(line)
        } catch {
          socket.write(`${JSON.stringify({ error: 'not JSON' })}\n`)
          return
        }
        const asked = objectOf(request)
        turn = turn
          .then(() => handle(stringOf(asked?.tool), stepsOf(asked?.input)))
          .catch((error: unknown) => JSON.stringify({ error: String(error) }))
          .then((answer) => socket.write(`${answer}\n`))
      }),
    )
  })
  function stop(): void {
    process.off('exit', stop)
    // Not running after a failed listen, which `close` accepts.
    server.close()
    try {
      unlinkSync(path)
    } catch {
      // Already gone.
    }
  }
  // The app runs without agents rather than not at all.
  function fail(error: unknown): void {
    warn(error)
    stop()
  }
  server.on('error', fail)
  process.on('exit', stop)
  try {
    server.listen(path, () => {
      try {
        chmodSync(path, 0o600)
      } catch (error) {
        fail(error)
      }
    })
  } catch (error) {
    fail(error)
  }
  return stop
}

// A socket that vanished since it was listed goes last, and fails to connect.
function modifiedAt(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/**
 * Asks the newest running instance, and clears out the sockets of ones that
 * quit. Empty when no instance runs.
 */
function ask(name: string, request: string): Promise<string> {
  let sockets: string[] = []
  try {
    const directory = directoryOf(name)
    sockets = readdirSync(directory)
      .filter((file) => file.endsWith('.sock'))
      .map((file) => join(directory, file))
      .map((path) => ({ path, time: modifiedAt(path) }))
      .toSorted((a, b) => b.time - a.time)
      .map((socket) => socket.path)
  } catch {
    // No directory to look in: no instance.
  }
  return new Promise<string>((resolve) => {
    function next(index: number): void {
      const path = sockets[index]
      if (!path) {
        resolve('')
        return
      }
      const socket = createConnection(path)
      let connected = false
      let settled = false
      // The step possibly ran, so no other instance gets the request.
      function closed(): void {
        resolve(JSON.stringify({ error: `${name} closed the connection before it answered` }))
      }
      socket.on('connect', () => {
        connected = true
      })
      socket.on(
        'data',
        lines((line) => {
          if (!settled) {
            settled = true
            socket.end()
            resolve(line)
          }
        }),
      )
      socket.on('error', (error: NodeJS.ErrnoException) => {
        if (settled) {
          return
        }
        settled = true
        if (connected) {
          closed()
          return
        }
        // Only a socket nothing listens on is one of an app that quit.
        if (error.code === 'ECONNREFUSED') {
          try {
            unlinkSync(path)
          } catch {
            // Already gone.
          }
        }
        next(index + 1)
      })
      socket.on('close', () => {
        if (!settled) {
          settled = true
          closed()
        }
      })
      socket.write(`${request}\n`)
    }
    next(0)
  })
}

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const annotations: Record<string, { readOnlyHint: boolean; destructiveHint: boolean }> = {
  snapshot: { readOnlyHint: true, destructiveHint: false },
  act: { readOnlyHint: false, destructiveHint: true },
}

function text(content: string, isError: boolean): string {
  return JSON.stringify({ content: [{ type: 'text', text: content }], isError })
}

/** Whether the app's answer tells of a failure: a step that did not run, or a request it could not handle. */
function isFailure(answer: string): boolean {
  let result: JsonObject | null = null
  try {
    result = objectOf(parseJson(answer))
  } catch {
    // Not JSON: nothing says it failed.
  }
  if (!result) {
    return false
  }
  return result.ok === undefined ? stringOf(result.error) !== '' : result.ok === false
}

/**
 * Where an MCP server reads its requests and writes its answers.
 *
 * @internal
 */
export interface McpStreams {
  input: NodeJS.ReadableStream
  output: NodeJS.WritableStream
}

/**
 * `yourapp mcp`: an MCP server on stdin and stdout whose tools drive the app
 * running in a terminal. It never takes the terminal itself. The promise
 * resolves when the input ends and every call has its answer.
 *
 * @internal
 */
export function serveMcp(
  name: string,
  { input, output }: McpStreams = { input: process.stdin, output: process.stdout },
): Promise<void> {
  function send(message: string): void {
    output.write(`${message}\n`)
  }
  function reply(id: Json, result: string): void {
    send(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":${result}}`)
  }
  function fail(id: Json, code: number, message: string): void {
    send(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }))
  }

  async function call(id: Json, tool: string, args: Json | undefined): Promise<void> {
    if (tool !== 'snapshot' && tool !== 'act') {
      fail(id, -32602, `no tool "${tool}"`)
      return
    }
    const answer = await ask(name, JSON.stringify({ tool, input: args }))
    if (!answer) {
      reply(
        id,
        text(`${name} isn't running. Start it in a terminal, then call ${tool} again.`, true),
      )
      return
    }
    reply(id, text(answer, isFailure(answer)))
  }

  const calls = new Set<Promise<void>>()
  const read = lines((line) => {
    let parsed: Json = null
    try {
      parsed = parseJson(line)
    } catch {
      fail(null, -32700, 'not JSON')
      return
    }
    const message = objectOf(parsed)
    if (!message || message.method === undefined) {
      return
    }
    const method = stringOf(message.method)
    const id = message.id ?? null
    const params = objectOf(message.params)
    if (id === null) {
      // A notification, like `notifications/initialized`: nothing to answer.
      return
    }
    if (method === 'initialize') {
      const asked = stringOf(params?.protocolVersion)
      // The client's version when it's one this speaks, else the newest.
      const version = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0]
      reply(
        id,
        JSON.stringify({
          protocolVersion: version,
          capabilities: { tools: {} },
          serverInfo: { name, title: name, version: '0.0.0' },
          instructions: `Drives ${name}, a terminal app running on this computer, through its components. Call snapshot to see it, and act to use it.`,
        }),
      )
    } else if (method === 'ping') {
      reply(id, '{}')
    } else if (method === 'tools/list') {
      const tools = agentTools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: annotations[tool.name],
      }))
      reply(id, JSON.stringify({ tools }))
    } else if (method === 'tools/call') {
      const pending = call(id, stringOf(params?.name), params?.arguments).finally(() =>
        calls.delete(pending),
      )
      calls.add(pending)
    } else {
      fail(id, -32601, `no method "${method}"`)
    }
  })
  input.on('data', read)
  return new Promise((resolve) => {
    input.on('end', () => {
      void Promise.allSettled(calls).then(() => resolve())
    })
  })
}

/**
 * Options of {@link agentServer}.
 */
export interface AgentServerOptions {
  /**
   * The app's command: `name mcp` is its MCP server.
   */
  name: string

  /**
   * Decides each step an agent asks for, before it runs.
   */
  allow: (action: AgentAction) => boolean
}

/**
 * Lets AI agents use an app, given to `createApp` as its `agent`: `yourapp mcp`
 * serves an MCP server whose `snapshot` and `act` drive the app running in a
 * terminal.
 *
 * @example
 * ```ts
 * const app = await createApp(App, null, {
 *   agent: agentServer({ name: 'files', allow: (step) => step.action !== 'submit' }),
 * })
 * app.mount()
 * ```
 */
export function agentServer(options: AgentServerOptions): AppAgent {
  return {
    serve: () => {
      if (process.argv[2] !== 'mcp') {
        return false
      }
      // `createApp` never returns in this mode, so the server ends the process.
      void serveMcp(options.name).then(() => process.exit(0))
      return true
    },
    listen: (app: App<Renderable>) => {
      const driver = createAgent(app, { allow: options.allow })
      const stop = listenForAgents(options.name, async (tool, steps) =>
        JSON.stringify(tool === 'act' ? await driver.act({ steps }) : await driver.snapshot()),
      )
      const renderer: CliRenderer | undefined = app.runWithContext(() =>
        inject(rendererInjectionKey),
      )
      renderer?.once(CliRenderEvents.DESTROY, stop)
    },
  }
}
