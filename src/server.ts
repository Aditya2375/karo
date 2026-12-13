import { createServer } from "node:http";
import { Agent } from "./agent.js";
import { attachSocket, buildApp } from "./app.js";
import { loadEnv, loadProfile } from "./config.js";
import { llmEnabled } from "./llm.js";

loadEnv();

const port = Number(process.env.PORT ?? 5173);
const headless = process.env.KARO_HEADLESS === "1";
const profile = loadProfile();

const agent = new Agent({
  baseUrl: `http://localhost:${port}`,
  headless,
  profile: profile.electricity,
});

const server = createServer(buildApp(agent, profile));
attachSocket(server, agent);

server.listen(port, () => {
  console.log(`Karo is up on http://localhost:${port}`);
  console.log(`planner: ${llmEnabled() ? "model" : "rules"}  browser: ${headless ? "headless" : "headed Chrome"}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await agent.close();
    process.exit(0);
  });
}
