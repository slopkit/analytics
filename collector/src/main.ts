import { runOnce } from "./once";
import { startCollector } from "./serve";

if (import.meta.main) {
  if (process.argv.includes("--once")) {
    const stdin = await new Response(Bun.stdin.stream()).text();
    await runOnce({ stdin, env: process.env });
  } else {
    await startCollector();
  }
}
