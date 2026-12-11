# AI Agents

Give `createApp` an `agent` and people can let an AI agent use the app while it runs in their terminal:

```ts
import { createApp } from 'vue-termui'
import { agentServer } from 'vue-termui/agent'
import App from './App.vue'

const app = await createApp(App, null, {
  agent: agentServer({ name: 'files', allow: (step) => step.action !== 'submit' }),
})
app.mount()
```

`files mcp` (the same program, with the `mcp` argument) is then an [MCP](https://modelcontextprotocol.io) server for the app. Add it to Claude Code, or any agent that takes MCP servers, the way you add any other tool's:

```sh
claude mcp add files -- files mcp
```

The MCP server never takes the terminal: `createApp` does not return in that process, so nothing after it runs. It talks to the app that runs in the other terminal, over a socket in a directory only you can open. When the app isn't running, a call says to start it.

## The two tools

`snapshot` lists every component on screen that reports to agents, with its state, its items, and the actions it takes, along with the screen as text:

```json
{
  "components": [
    {
      "ref": "search",
      "component": "input",
      "label": "Search",
      "state": { "value": "", "placeholder": "Filter" },
      "items": [],
      "actions": ["setValue", "submit"],
      "focused": true
    }
  ],
  "screen": ["Filter", " ▶ README.md"]
}
```

`act` runs steps in order, like `{ "ref": "Search", "action": "type", "args": ["read"] }`, and returns the changes and a new snapshot. A step names a component by its `ref` or its `label`. Every component takes `focus`, `press` (shortcuts like `enter`, `down`, `ctrl+k`) and `type` (text), plus its own actions. A step with an empty `ref` presses or types into whatever has the focus. Keys go the way a person's keys go: `onKeyDown` handlers first, then the focused element. `act` stops at the first step that fails, and says why.

## What components tell agents

Give a component an `id` and a `label`: the `id` is its `ref`, and the `label` is a name an agent can read.

```vue-html
<Input id="search" label="Search" v-model="query" />
```

| Component     | Reports as  | Actions                         |
| ------------- | ----------- | ------------------------------- |
| `<Input>`     | `input`     | `setValue`, `submit` (as Enter) |
| `<Textarea>`  | `textarea`  | `setValue`, `submit`            |
| `<Select>`    | `select`    | `select`, `highlight`           |
| `<TabSelect>` | `tabs`      | `select`, `highlight`           |
| `<ScrollBox>` | `scrollbox` | `scrollTo`, `scrollBy`          |

`select` and `highlight` take an item's `value`: the option's `value` when it is text or a number, else its `name`.

### Your own components

`useAgentComponent` makes a component of your own known to agents, the same way. Give it the element that is the component on screen:

```vue
<script setup lang="ts">
import { Box, Text, ref, useAgentComponent, useTemplateRef } from 'vue-termui'

const open = ref(false)

const { changed } = useAgentComponent(useTemplateRef('dialog'), {
  component: 'dialog',
  label: 'Confirm',
  state: () => ({ open: open.value }),
  actions: {
    close: () => {
      if (!open.value) return 'it is closed'
      open.value = false
      changed('open', false)
    },
  },
})
</script>

<template>
  <Box ref="dialog" id="confirm" border>
    <Text v-if="open">Delete the file?</Text>
  </Box>
</template>
```

An action returns why it did not run, or nothing when it did. `changed` adds to the changes that `act` returns.

## Who made the change

`isAgentChange()` is `true` while an agent's step runs. Read it in a change callback to tell an agent's change from a person's:

```ts
import { isAgentChange } from 'vue-termui'

function onQuery(value: string) {
  query.value = value
  editedBy.value = isAgentChange() ? 'agent' : 'you'
}
```

## What an agent may do and see

`allow` decides each step before it runs. It gets `{ ref, component, label, action, args, keys }`. `keys` has the keys a `press` or `type` step sends, each as an `onKeyDown` handler gets it: `{ name, ctrl, shift, meta, option }`. For other actions it is empty. For `press` and `type` it also decides for the component that receives each key, because the focus can move in the middle of a step. A step that `allow` refuses fails with `refused`, and the focus goes back to where it was.

Two values of the `agent` prop limit what an agent reads:

```vue-html
<Input id="token" agent="secret" v-model="token" />
<Input id="pin" agent="hidden" v-model="pin" />
```

- `agent="secret"`: the component is listed, but its values and changes read `"[redacted]"`, and it has no items.
- `agent="hidden"`: the component is not listed. If it gets the focus, it takes an agent's keys only when `allow` permits its `ref`.

Both values also apply to the components inside. When a component is inside a secret one and a hidden one, hidden wins.

In the snapshot's screen text, the cells a secret component covers read as `#`, and the cells a hidden one covers are blank. The real screen does not change. To keep other text from agents, such as a `<Text>` with a balance, wrap it in a `<Box>` and call `useAgentComponent(box, { component: 'balance', agent: 'hidden' })`.

::: warning
`onKeyDown` handlers get every key an agent presses, whatever has the focus. `allow` cannot see what your handlers do with a key, so refuse the keys an agent must not send: `allow: (step) => !step.keys.some((key) => key.name === 'q')`. Read `keys`, not `args`: `press` with `q`, `Q` or `shift+q` and `type` with `q` all send a key with the name `q`. This policy also refuses text that contains `q`. The agent can use `setValue` for that text.
:::

## In your own code

`vue-termui/agent` has the same `snapshot` and `act` for code of your own, and for tests. `createAgent(app)` takes what `createApp` or `createTuiApp` returns, and `agentTools` describes the two as tools for a model:

```ts
import { agentTools, createAgent } from 'vue-termui/agent'

const agent = createAgent(app, { allow: (step) => step.component !== 'dialog' })

const { components, screen } = await agent.snapshot()
const result = await agent.act({
  steps: [{ ref: 'Search', action: 'type', args: ['read'] }],
})
```

Only an app that imports `vue-termui/agent` carries its code.
