// @vitest-environment node
/* oxlint-disable no-await-in-loop, unicorn/numeric-separators-style */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync } from 'node:fs'
import { type Socket, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { createTestRenderer } from '@opentui/core/testing'
import { defineComponent, h, ref } from '@vue/runtime-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Input } from '../components/Input'
import { createTuiApp } from '../renderer/index'
import { agentServer, listenForAgents, serveMcp } from './serve'

let count = 0
const uniqueName = () => `spec-${process.pid}-${count++}`
const directoryOf = (name: string) =>
  join(tmpdir(), `vue-termui-agent-${process.getuid?.() ?? 0}`, name)

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** An MCP server on a pipe: send it a line, and read the answers it wrote. */
function connect(name: string) {
  const input = new PassThrough()
  const output = new PassThrough()
  const messages: Record<string, any>[] = []
  let waiting: (() => void) | undefined
  let buffer = ''
  output.on('data', (chunk: Buffer) => {
    buffer += chunk.toString()
    const parts = buffer.split('\n')
    buffer = parts.pop()!
    for (const part of parts) messages.push(JSON.parse(part))
    waiting?.()
  })
  const done = serveMcp(name, { input, output })
  return {
    done,
    end: () => input.end(),
    send: (message: unknown) =>
      input.write(`${typeof message === 'string' ? message : JSON.stringify(message)}\n`),
    async answer(id: number | null) {
      for (;;) {
        const found = messages.find((message) => message.id === id)
        if (found) return found
        await new Promise<void>((resolve) => (waiting = resolve))
      }
    },
    messages,
  }
}

async function listening(name: string, handle: Parameters<typeof listenForAgents>[1]) {
  const stop = listenForAgents(name, handle)
  cleanups.push(stop)
  const path = join(directoryOf(name), `${process.pid}.sock`)
  await expect.poll(() => existsSync(path)).toBe(true)
  return { stop, path }
}

/** Something that is not the app on a socket of the app's directory, newer than any other. */
async function impostor(name: string, onRequest: (socket: Socket) => void) {
  mkdirSync(directoryOf(name), { recursive: true, mode: 0o700 })
  const path = join(directoryOf(name), '999999.sock')
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', () => onRequest(socket))
  })
  await new Promise<void>((resolve) => server.listen(path, resolve))
  cleanups.push(() => server.close())
  const later = new Date(Date.now() + 60_000)
  utimesSync(path, later, later)
  return path
}

/** Keeps the warnings out of the output, and gives their text. */
function warnings() {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  cleanups.push(() => warn.mockRestore())
  return () => warn.mock.calls.map((args) => args.join(' ')).join('\n')
}

const snapshotCall = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'snapshot' } }
const notRunning = (name: string) =>
  `${name} isn't running. Start it in a terminal, then call snapshot again.`

describe('the MCP server', () => {
  it('negotiates the protocol version', async () => {
    const client = connect(uniqueName())
    client.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    })
    client.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    })
    const known = await client.answer(1)
    expect(known.jsonrpc).toBe('2.0')
    expect(known.result.protocolVersion).toBe('2025-03-26')
    expect(known.result.capabilities).toEqual({ tools: {} })
    expect(known.result.serverInfo.name).toMatch(/^spec-/)
    // a version it does not speak gets the newest
    expect((await client.answer(2)).result.protocolVersion).toBe('2025-11-25')
  })

  it('answers ping, lists the tools, and ignores notifications', async () => {
    const client = connect(uniqueName())
    client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    client.send({ jsonrpc: '2.0', id: 1, method: 'ping' })
    client.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    expect((await client.answer(1)).result).toEqual({})
    const { tools } = (await client.answer(2)).result
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual(['snapshot', 'act'])
    expect(tools[0].annotations).toEqual({ readOnlyHint: true, destructiveHint: false })
    expect(tools[1].annotations).toEqual({ readOnlyHint: false, destructiveHint: true })
    expect(tools[1].inputSchema.required).toEqual(['steps'])
    // the notification got no answer
    expect(client.messages).toHaveLength(2)
  })

  it('answers errors for bad JSON, unknown methods and unknown tools', async () => {
    const client = connect(uniqueName())
    client.send('{nope')
    client.send({ jsonrpc: '2.0', id: 1, method: 'resources/list' })
    client.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'explode' } })
    expect((await client.answer(null)).error).toEqual({ code: -32700, message: 'not JSON' })
    expect((await client.answer(1)).error).toEqual({
      code: -32601,
      message: 'no method "resources/list"',
    })
    expect((await client.answer(2)).error).toEqual({ code: -32602, message: 'no tool "explode"' })
  })

  it('says to start the app when it is not running', async () => {
    const name = uniqueName()
    const client = connect(name)
    client.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'snapshot' } })
    expect((await client.answer(1)).result).toEqual({
      content: [
        {
          type: 'text',
          text: `${name} isn't running. Start it in a terminal, then call snapshot again.`,
        },
      ],
      isError: true,
    })
  })

  it('forwards a tool call to the running app over its socket', async () => {
    const name = uniqueName()
    const asked: unknown[] = []
    await listening(name, async (tool, steps) => {
      asked.push({ tool, steps })
      await new Promise((resolve) => setTimeout(resolve, 5))
      return JSON.stringify({ ok: true, tool })
    })
    const client = connect(name)
    client.send({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      // an argument that is not text reaches the app as JSON text
      params: {
        name: 'act',
        arguments: { steps: [{ ref: 'Search', action: 'type', args: ['a', 1] }] },
      },
    })
    const { result } = await client.answer(7)
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.content[0].text)).toEqual({ ok: true, tool: 'act' })
    expect(asked).toEqual([
      { tool: 'act', steps: [{ ref: 'Search', action: 'type', args: ['a', '1'] }] },
    ])
  })

  it('flags a step the app refused as an error', async () => {
    const name = uniqueName()
    const refused = JSON.stringify({ ok: false, error: 'search submit: refused', changes: [] })
    await listening(name, () => refused)
    const client = connect(name)
    client.send(snapshotCall)
    expect((await client.answer(1)).result).toEqual({
      content: [{ type: 'text', text: refused }],
      isError: true,
    })
  })

  it('flags a request the app failed to handle as an error', async () => {
    const name = uniqueName()
    await listening(name, () => {
      throw new Error('boom')
    })
    const client = connect(name)
    client.send(snapshotCall)
    const { result } = await client.answer(1)
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text)).toEqual({ error: 'Error: boom' })
  })

  it('does not flag a snapshot, nor an answer that is not JSON', async () => {
    const name = uniqueName()
    const answers = [JSON.stringify({ components: [], screen: ['error'] }), 'plain text']
    await listening(name, () => answers.shift()!)
    const client = connect(name)
    client.send(snapshotCall)
    client.send({ ...snapshotCall, id: 2 })
    expect((await client.answer(1)).result.isError).toBe(false)
    expect((await client.answer(2)).result).toEqual({
      content: [{ type: 'text', text: 'plain text' }],
      isError: false,
    })
  })

  it.each([
    ['ends', (socket: Socket) => socket.end()],
    ['drops', (socket: Socket) => socket.destroy()],
  ])('answers an error when the app %s the connection before it answers', async (_, close) => {
    const name = uniqueName()
    await impostor(name, close)
    const client = connect(name)
    client.send(snapshotCall)
    const { result } = await client.answer(1)
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text)).toEqual({
      error: `${name} closed the connection before it answered`,
    })
    client.end()
    await client.done
  })

  it('does not ask another instance after one closed the connection', async () => {
    const name = uniqueName()
    let asked = 0
    await listening(name, () => `{"asked":${++asked}}`)
    await impostor(name, (socket) => socket.end())
    const client = connect(name)
    client.send(snapshotCall)
    expect((await client.answer(1)).result.isError).toBe(true)
    expect(asked).toBe(0)
  })

  it('ends once its input ended and every call has its answer', async () => {
    const name = uniqueName()
    await listening(name, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return '{"late":true}'
    })
    const client = connect(name)
    client.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'snapshot' } })
    client.end()
    await client.done
    expect(client.messages).toHaveLength(1)
    expect(client.messages[0]!.result.content[0].text).toBe('{"late":true}')
  })
})

describe('the app socket', () => {
  it('is open to its user only, and is removed when it stops', async () => {
    const name = uniqueName()
    const { stop, path } = await listening(name, () => '{}')
    await expect.poll(() => statSync(path).mode & 0o777).toBe(0o600)
    expect(statSync(directoryOf(name)).mode & 0o777).toBe(0o700)
    expect(statSync(join(directoryOf(name), '..')).mode & 0o777).toBe(0o700)
    stop()
    expect(existsSync(path)).toBe(false)
  })

  it('skips and deletes the socket of an app that quit', async () => {
    const name = uniqueName()
    await listening(name, () => '{"alive":true}')
    // newer than the live socket, and left by a process that was killed
    const stale = join(directoryOf(name), '999999.sock')
    spawnSync(process.execPath, [
      '-e',
      `require('node:net').createServer().listen(${JSON.stringify(stale)}, () => process.kill(process.pid, 'SIGKILL'))`,
    ])
    expect(existsSync(stale)).toBe(true)
    const client = connect(name)
    client.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'snapshot' } })
    expect((await client.answer(1)).result.content[0].text).toBe('{"alive":true}')
    expect(readdirSync(directoryOf(name))).toEqual([`${process.pid}.sock`])
  })

  // root opens any socket
  it.skipIf(process.getuid?.() === 0)('keeps a socket it may not open', async () => {
    const name = uniqueName()
    const path = await impostor(name, (socket) => socket.end('{}\n'))
    chmodSync(path, 0o000)
    const client = connect(name)
    client.send(snapshotCall)
    expect((await client.answer(1)).result.content[0].text).toBe(notRunning(name))
    expect(existsSync(path)).toBe(true)
  })

  it.each([
    // longer than a socket path can be
    ['a socket it cannot listen on', 120],
    // longer than a file name can be
    ['a directory it cannot make', 300],
  ])('lets the app run with %s', async (_, length) => {
    const name = uniqueName().padEnd(length, 'x')
    const warned = warnings()
    const stop = listenForAgents(name, () => '{}')
    await expect.poll(warned).toMatch(/^\[vue-termui\] .*agents cannot reach/)
    expect(warned().split('\n')).toHaveLength(1)
    expect(() => stop()).not.toThrow()
    const client = connect(name)
    client.send(snapshotCall)
    expect((await client.answer(1)).result).toEqual({
      content: [{ type: 'text', text: notRunning(name) }],
      isError: true,
    })
    client.end()
    await client.done
  })
})

describe('agentServer', () => {
  it('is not the MCP server without the mcp argument', () => {
    expect(agentServer({ name: uniqueName(), allow: () => true }).serve()).toBe(false)
  })

  it('lets an agent use a mounted app through the MCP server, until the app exits', async () => {
    const name = uniqueName()
    const test = await createTestRenderer({ width: 20, height: 3 })
    const value = ref('')
    const app = createTuiApp(
      test.renderer,
      defineComponent(
        () => () =>
          h(Input, {
            id: 'search',
            label: 'Search',
            modelValue: value.value,
            'onUpdate:modelValue': (text: string) => (value.value = text),
          }),
      ),
      null,
      { agent: agentServer({ name, allow: (step) => step.action !== 'submit' }) },
    )
    cleanups.push(() => test.renderer.destroy())
    const path = join(directoryOf(name), `${process.pid}.sock`)
    expect(existsSync(path)).toBe(false)
    app.mount()
    await expect.poll(() => existsSync(path)).toBe(true)

    const client = connect(name)
    client.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'snapshot' } })
    const snapshot = JSON.parse((await client.answer(1)).result.content[0].text)
    expect(snapshot.components.map((c: { ref: string }) => c.ref)).toEqual(['search'])
    expect(snapshot.screen).toHaveLength(3)

    client.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'act',
        arguments: {
          steps: [
            { ref: 'Search', action: 'type', args: ['hey'] },
            { ref: 'Search', action: 'submit', args: [] },
          ],
        },
      },
    })
    const refused = (await client.answer(2)).result
    expect(refused.isError).toBe(true)
    const result = JSON.parse(refused.content[0].text)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('Search submit: refused')
    expect(result.changes.at(-1)).toEqual({ ref: 'search', key: 'value', value: 'hey' })
    expect(result.snapshot.screen[0]).toBe('hey')
    expect(value.value).toBe('hey')

    test.renderer.destroy()
    expect(existsSync(path)).toBe(false)
  })

  it('mounts the app when its socket cannot open', async () => {
    const warned = warnings()
    const test = await createTestRenderer({ width: 20, height: 3 })
    cleanups.push(() => test.renderer.destroy())
    const app = createTuiApp(test.renderer, () => h(Input, { id: 'search' }), null, {
      agent: agentServer({ name: uniqueName().padEnd(300, 'x'), allow: () => true }),
    })
    expect(() => app.mount()).not.toThrow()
    expect(warned()).toMatch(/agents cannot reach/)
    expect(() => test.renderer.destroy()).not.toThrow()
  })
})
