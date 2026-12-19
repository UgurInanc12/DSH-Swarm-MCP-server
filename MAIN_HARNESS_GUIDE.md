# Optional AGENTS.md guidance for your main harness

If you often tell your assistant when to delegate to DeepSeek Harness, consider saving that preference in your main harness’s instructions. A short note can help your assistant choose a model, divide work and check results consistently across sessions.

Your **main harness** is the assistant you give the original task to, such as Codex. That’s where this recommendation belongs. The plugin works without it.

## Where to put it

For Codex, you can append the example below to a project’s `AGENTS.md` to try it in one repository. If you like the workflow across projects, you can use `~/.codex/AGENTS.md` instead. Other harnesses may use a different instructions file. Keep your existing instructions and adapt the example to your tools, budget and preferences.

## Example for Codex

This optional policy assumes access to GPT-6.3 Astra at medium effort and the official DeepSeek Flash provider. It applies to delegated work. Your main Codex session keeps its own reasoning setting.

```markdown
## Working with DeepSeek Harness

- When I ask for Codex subagents, use native Codex subagents exclusively unless I explicitly ask for a mixed team. Every native Codex subagent must use model `gpt-6.3-astra` with reasoning effort `medium` exactly. Start a fresh context (`fork_turns="none"`) with both settings explicit. Pass the necessary context in the assignment. Reuse only workers known to match both settings. If unavailable, report the limitation and keep the work with the coordinator. Never silently substitute a model, effort or service.
- Otherwise, route extremely complex tasks to Codex. Use Astra for difficult design decisions, tightly coupled changes and complex debugging. Prefer DeepSeek Flash through Harness MCP for simpler, well-defined nonvisual work, especially when speed matters. Keep trivial work local.
- For mixed work, give the hardest part to Astra and independent implementation, research, tests or review to Flash. Use as many matching Astra workers as independent tasks and available capacity justify. Keep image interpretation and final visual verification in Codex.
- Before assigning Harness work, check `dsh_get_capabilities` and `dsh_list_models`.
  Use only `deepseek-account` with `deepseek-flash`. If unavailable, report it and work locally.
- Give each worker a clear goal, the files it owns and a way to verify success.
  Run independent tasks in parallel within the available capacity. Keep one
  writer per file and reserve visual checks for a vision-capable assistant.
- Review the changes, run the relevant tests and report what remains unverified.
  Use an independent reviewer for changes with significant risk.
```

## Try it on a small task

After connecting the MCP server, start a new session and try this prompt.

> Review the search feature. Have one worker check empty queries and another check keyboard navigation in the code. Keep the review read-only. Verify their findings and tell me which cases need a browser check.

You can check the worker sessions in DeepSeek Harness to see how the work was divided. If the assistant cannot see a tool or model, check the MCP connection and its permissions. Instructions alone grant no access. Keep API keys and tokens out of instruction files.

For more detail, see the [coordination guide](docs/36_COORDINATION.md).
