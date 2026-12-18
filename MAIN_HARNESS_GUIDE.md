# Optional AGENTS.md guidance for your main harness

If you often tell your assistant when to delegate to DeepSeek Harness, consider saving that preference in your main harness’s instructions. A short note can help your assistant choose a model, divide work and check results consistently across sessions.

Your **main harness** is the assistant you give the original task to, such as Codex. That’s where this recommendation belongs. The plugin works without it.

## Where to put it

For Codex, you can append the example below to a project’s `AGENTS.md` to try it in one repository. If you like the workflow across projects, you can use `~/.codex/AGENTS.md` instead. Other harnesses may use a different instructions file. Keep your existing instructions and adapt the example to your tools, budget and preferences.

## Example you can copy

```markdown
## Working with DeepSeek Harness

- For nonvisual work such as coding, tests and review, prefer DeepSeek Harness
  through MCP when delegation would help. Keep simple tasks local.
- Check dsh_get_capabilities and dsh_list_models before assigning work.
  Prefer deepseek-flash on deepseek-account. If unavailable, tell me before
  switching models. Choose reasoning effort based on the task and budget.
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
