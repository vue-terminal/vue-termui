# LazyVue

A lazilygit-inspired terminal UI built with Vue 3 and `vue-termui`. It is an
interactive, in-memory repository demo: stage files, switch branches, create a
commit, push, pull, and inspect the command log without modifying the real
working tree.

Requires Node.js 26.3 or newer.

```bash
pnpm --filter @vue-termui/example-lazygit dev
```

Build and run it with:

```bash
pnpm --filter @vue-termui/example-lazygit play
```

Press `?` in the app for the complete keyboard map.

## AI agents

The app lets an AI agent use it over MCP while it runs. Start the app in one
terminal, then add its MCP server (the same program with the `mcp` argument) to
an agent:

```bash
claude mcp add lazyvue -- node --experimental-ffi /absolute/path/to/examples/lazygit/dist/main.js mcp
```

The panels report as lists (`useAgentComponent` in `src/components/Panel.vue`),
and the policy in `src/main.ts` refuses the `q` key, so an agent cannot quit
the app.
