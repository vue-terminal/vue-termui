import { createApp } from 'vue-termui'
import { agentServer } from 'vue-termui/agent'
import App from './App.vue'

const app = await createApp(App, null, {
  exitOnCtrlC: true,
  consoleMode: 'disabled',
  // `lazyvue mcp` lets an AI agent use the app that runs. It may not quit it.
  agent: agentServer({
    name: 'lazyvue',
    allow: (step) => !(step.action === 'press' && step.args.includes('q')),
  }),
})

app.mount()
