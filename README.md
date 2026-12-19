# DSH Swarm MCP Server

**Local preview** for DeepSeek Harness Desktop 0.3.0-rc.4. Codex coordinates native agents through a dedicated bearer-authenticated MCP endpoint. The [tool contract](docs/27_MCP_TOOL_SPECIFICATIONS.md) defines 40 tools. Scope, feature gates and available services determine what a client can use. See the [team workflow](docs/36_COORDINATION.md) for delegation and review guidance.

## Coordinating workers in 0.2.0

Refresh MCP tool discovery after updating. Wait on all unfinished workers with `stop_on_input: true`. Handle `needs_input` using `dsh_list_requests` and `dsh_answer_request` before waiting again. Each wait target reports the active run and pending count. Send immediate corrections with `mode: "steer"` and later assignments with `mode: "queue"`. Neither submits a question response.

For ordinary worker questions, set `interaction.questionGraceMs` to 15000 to give the coordinator 15 seconds before the UI opens. The default is zero. Answered questions stay in history. See [settings and exceptions](docs/DETAIL.md).

Attach images with `images` on `dsh_spawn`, individual `dsh_batch` tasks, `dsh_send_message` or `dsh_prompt_conversation`. For example, send `{"worker_id":"…","message":"Keep the composition and fix the clipped title.","images":["renders/view.png"]}`. Use PNG or JPEG data URLs for personal chats. Worker paths are workspace-relative, require `filesystem:read` and reject hidden, redirected and linked files. Maximum four images and 8 MiB combined, subject to native limits and the HTTP body ceiling (4 MiB by default, including base64). Plain text referencing a file stays text.

## Install and operate

1. Use Node 24 and pnpm 11. Run `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm run build`. In Desktop Plugins, install this trusted local folder as a linked plugin. Keep the directory in place. The standalone CLI cannot manage the desktop profile.
2. Open Settings → MCP Server. Keep 127.0.0.1 and port 8765. Expand Authentication and create a token (all current scopes selected by default) (permanent unless timed) and store it once in the client credential store. Enable and start the listener. Choose automatic startup only if desired. Five is the initial active-turn limit. The host configuration supports up to 32. The gear expands network settings inline. Connected clients reports recent authenticated requests by label, with a five-minute activity window. Excess tasks queue.
3. For direct clients use Streamable HTTP at http://127.0.0.1:8765/mcp with a Bearer authorization header. Never put credentials in the URL. The optional Windows stdio adapter bin/dsh-swarm-stdio.mjs reads a user-bound DPAPI secure string from %LOCALAPPDATA%/DshSwarm/codex.dpapi. It only contacts the fixed loopback endpoint. After copying the new token in DSH, run ./scripts/save-token.ps1 under the same Windows account. This clears the matching clipboard value. Register with `codex mcp add dsh_swarm -- node <absolute-path-to-bin/dsh-swarm-stdio.mjs>`. Restart the adapter after rotation.
4. Discover scopes with dsh_get_capabilities. List models and projects, spawn a worker, send a message, poll dsh_result and inspect history. Workers default to workspace-write, never approval, denied subagents and disabled Team Mode. Treat the bearer as permission to run local work. Do not share it.
5. For 401 check expiry and rotation. For 403 check the exact host and origin. For a bind failure stop the conflicting service or change the configured port and client together. A missing tool can indicate a restricted scope. Do not enable provider administration or approval responses for ordinary work.
6. To remove, close managed jobs, disable automatic startup, stop the listener and revoke credentials. Remove the matching Codex MCP entry, remove the linked plugin in Desktop and restart. DSH transcripts and local worker metadata are retained independently.

## Verification and limits

Run pnpm test, pnpm run test:integration (isolated installed DSH), pnpm run check:links and pnpm pack --dry-run. The opt-in pnpm run test:e2e checks local discovery. The --game option uses a selected Flash model and can incur usage. Tests exclude the research clones.

Cost is unknown without validated pricing. Shared Git changes may include other writers. The broker keeps recent receipts in memory. Full contract parity, arbitrary provider discovery, sustained 30-way load, cross-client memory and all restart cases remain unverified. Keep LAN off.

## Native administration

Reload the linked bundle after updating the host. All Access permissions switches start enabled. New tokens can manage personal chats, settings, providers and other workers. Restrict scopes before sharing a token. File access stays at workspace. Existing tokens retain their saved scopes. In Authentication, expand the existing client's scopes, keep its current checks, add the scopes below and save. This preserves the token and expiry. Refresh client tool discovery.

| Feature | Switch | Additional scopes |
| --- | --- | --- |
| Remove a workspace registration, keeping files and logs | Remove workspaces | `projects:delete` |
| List and read personal chats | Existing conversations | `workers:read`, `conversations:read` |
| Rename, archive, restore and message personal chats | Existing conversations | Also `conversations:control` |
| Discover settings and inspect reviewed fields | Harness settings access | `harness:read` |
| Edit or reset reviewed fields | Also Change settings | Also `harness:manage` |

Use `dsh_list_sessions({scope:"all"})` then the returned session ID. Native chat prompts run with the user's existing chat permissions, which can include full filesystem access. Only use this scope with trusted clients. Read replies with `dsh_get_history`. Managed workers retain their separate ownership and policy checks.

Call `dsh_describe_harness_settings` without arguments for the live namespace list. Empty field lists mean protected or unavailable. Read a namespace before submitting set/unset operations with its revision. Credentials, built-in provider routes, MCP commands, computer control, unreviewed plugins and client-only preferences are outside the generic editor. Use the existing provider and server tools for their dedicated settings.

## Model discovery

For a configured custom pi-ai endpoint, call `dsh_list_models` with its provider ID and `refresh: true`. The native adapter uses the stored credential. Results are candidates only. Omit refresh for the configured catalog. Discovery needs provider management and read access.

For a backed-up custom route, `dsh_remove_provider` with `restore_after_remove: true` unregisters and immediately recreates the same route, retaining the original credential. This is a two-write operation. Avoid active requests, concurrent edits or shutting down Harness during it. A failure between writes may require recovery from backup.

## License

Licensed under the [Apache License 2.0](LICENSE). Dependencies retain their respective licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).

This independent project is not affiliated with DeepSeek or OpenAI.
