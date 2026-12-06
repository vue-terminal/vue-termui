import { createApp } from 'vue-termui'
import { agentServer } from 'vue-termui/agent'
import App from './App.vue'

const app = await createApp(App, null, {
  exitOnCtrlC: true,
  consoleMode: 'disabled',
  // `lazyvue mcp` lets an AI agent use the app that runs. It may not quit it:
  // `q` quits everywhere but in the commit message input.
  agent: agentServer({
    name: 'lazyvue',
    allow: (step) => step.component === 'input' || !step.keys.some((key) => key.name === 'q'),
  }),
})

app.mount()
