# DSH Swarm MCP Server

**Local preview** for DeepSeek Harness Desktop 0.3.0-rc.4. Codex coordinates native agents through a dedicated bearer-authenticated MCP endpoint. The [tool contract](docs/27_MCP_TOOL_SPECIFICATIONS.md) defines 34 tools. Scope, feature gates and available services determine what a client can use. See the [team workflow](docs/36_COORDINATION.md) for delegation and review guidance.

## Install and operate

1. Use Node 24 and pnpm 11. Run `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm run build`. In Desktop Plugins, install this trusted local folder as a linked plugin. Keep the directory in place. The standalone CLI cannot manage the desktop profile.
2. Open Settings → MCP Server. Keep 127.0.0.1 and port 8765. Expand Authentication and create an operator token (permanent unless timed) and store it once in the client credential store. Enable and start the listener. Choose automatic startup only if desired. Five is the initial active-turn limit. The host configuration supports up to 32. The gear expands network settings inline. Connected clients reports recent authenticated requests by label, with a five-minute activity window. Excess tasks queue.
3. For direct clients use Streamable HTTP at http://127.0.0.1:8765/mcp with a Bearer authorization header. Never put credentials in the URL. The optional Windows stdio adapter bin/dsh-swarm-stdio.mjs reads a user-bound DPAPI secure string from %LOCALAPPDATA%/DshSwarm/codex.dpapi. It only contacts the fixed loopback endpoint. After copying the new token in DSH, run ./scripts/save-token.ps1 under the same Windows account. This clears the matching clipboard value. Register with `codex mcp add dsh_swarm -- node <absolute-path-to-bin/dsh-swarm-stdio.mjs>`. Restart the adapter after rotation.
4. Discover scopes with dsh_get_capabilities. List models and projects, spawn a worker, send a message, poll dsh_result and inspect history. Workers default to workspace-write, never approval, denied subagents and disabled Team Mode. Treat the bearer as permission to run local work. Do not share it.
5. For 401 check expiry and rotation. For 403 check the exact host and origin. For a bind failure stop the conflicting service or change the configured port and client together. A missing tool can indicate a restricted scope. Do not enable provider administration or approval responses for ordinary work.
6. To remove, close managed jobs, disable automatic startup, stop the listener and revoke credentials. Remove the matching Codex MCP entry, remove the linked plugin in Desktop and restart. DSH transcripts and local worker metadata are retained independently.

## Verification and limits

Run pnpm test, pnpm run test:integration (isolated installed DSH), pnpm run check:links and pnpm pack --dry-run. The opt-in pnpm run test:e2e checks local discovery. The --game option uses a selected Flash model and can incur usage. Tests exclude the research clones.

Managed workers only. Cost is unknown without validated pricing. Shared Git changes may include other writers. The broker keeps recent receipts in memory. Full contract parity, arbitrary provider discovery, sustained 30-way load, cross-client memory and all restart cases remain unverified. Keep LAN off.

## License

Licensed under the [Apache License 2.0](LICENSE). Dependencies retain their respective licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).

This independent project is not affiliated with DeepSeek or OpenAI.
