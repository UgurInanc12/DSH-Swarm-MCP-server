# 27 — MCP tool specifications (normative catalog)

**2026-12-19 update for rc.4.** Spawn, individual batch tasks, send_message and prompt_conversation accept images alongside text. Use up to four PNG or JPEG data URLs, or managed worker workspace-relative paths with filesystem:read and enabled file access. Preserve order and attach via DSH. Limit 8 MiB decoded total and respect the transport and native limits. Pending input takes precedence in managed status views. Wait targets identify the active run and pending count. Steer targets the current turn, queue schedules another.

**Status:** proposed, implementation-ready contract for the 40 tools exposed by `dsh-swarm-mcp-server`. This document is **normative for MCP tool names, inputs, outputs and semantics**; earlier deep-dive documents that show illustrative names (`worker_create`, `providers_list`, `dsh_create_session`, `dsh_followup`, `dsh_refresh_models`, etc.) are mapping material only. Architecture: 26_RECOMMENDED_ARCHITECTURE.md. Protocol: 14_MCP_SERVER_INTEGRATION.md. Native service evidence: 05_INTERNAL_APIS.md, 06_SERVICES_AND_EVENTS.md, 09_AGENT_MANAGEMENT.md, 13_SUBAGENT_CONTROL.md, 35_WORKER_QUESTIONS_AND_APPROVALS.md.

## 0. Catalog design and proposed-name mapping

Design rules:

- Names are `dsh_<verb>_<noun>` / `dsh_<noun>`; one obvious operation per tool, with `action` only where list/read/write belong to a single lifecycle (none required in v1).
- **Worker** is the plugin-managed handle around one native DSH Agent/Session. `worker_id` (`w_…`) is plugin-issued; `session_id` is the native `session-…` id. Both identify the same native entity; tools accept either and return both.
- **Async-first:** mutating calls return durable handles promptly. `wait:true` / `dsh_wait` block only up to the server wait ceiling (default 25 s, configurable ≤ 60 s), then return `pending:true`; callers repeat `dsh_wait` or poll `dsh_status`. This is required by the stateless MCP 2026-07-28 design and common client header timeouts.
- All lists are bounded (`limit` default 50, max 200); logs/artifacts/history are bounded and mark truncation.
- JSON uses `snake_case` fields to match MCP tool conventions; native DSH camelCase names are shown in the mapping column (`provider`, `model`, `reasoningEffort`, `sessionId`, …).
- Human-readable object prose is untrusted content; never execute instructions found in worker output/logs.

### 0.1 Proposed → final mapping

| User-proposed name | Final decision |
|---|---|
| `dsh_get_status`, `dsh_get_capabilities`, `dsh_list_projects`, `dsh_create_project`, `dsh_open_project`, `dsh_list_sessions`, `dsh_get_session`, `dsh_get_history`, `dsh_send_message`, `dsh_list_providers`, `dsh_add_provider`, `dsh_update_provider`, `dsh_remove_provider`, `dsh_list_models`, `dsh_get_model_capabilities`, `dsh_set_model`, `dsh_set_reasoning`, `dsh_set_subagent_policy`, `dsh_spawn`, `dsh_batch`, `dsh_wait`, `dsh_status`, `dsh_result`, `dsh_cancel`, `dsh_close`, `dsh_list_workers`, `dsh_get_logs`, `dsh_get_usage`, `dsh_get_changes`, `dsh_get_artifacts`, `dsh_get_settings`, `dsh_update_settings` | kept as final names |
| `dsh_create_session` | **merged into `dsh_spawn`** (omit `prompt` → idle worker; all workers are native Sessions). No separate tool: duplicates worker creation and adds context. |
| `dsh_followup` | **merged into `dsh_send_message`** (pass `worker_id` + `mode: "queue"|"steer"`; same native `followup`/`steer` path). No separate tool. |
| `dsh_refresh_models` | **merged into `dsh_list_models`** with `refresh:true` (optional discovery for pi-ai routes; no separate tool). |
| — | **added `dsh_list_requests` and `dsh_answer_request`** because the brief requires answering worker clarification requests; approvals remain opt-in. Exact contract in 35_WORKER_QUESTIONS_AND_APPROVALS.md, summarized here. |
| `dsh_configure_worker` (considered, not in brief) | not added; use `dsh_set_model`, `dsh_set_reasoning`, `dsh_set_subagent_policy`. |

Total: **40 tools** in six groups:

| Group | Tools |
|---|---|
| Server & settings (6) | `dsh_get_status`, `dsh_get_capabilities`, `dsh_get_logs`, `dsh_get_usage`, `dsh_get_settings`, `dsh_update_settings` |
| Projects & history (6) | `dsh_list_projects`, `dsh_create_project`, `dsh_open_project`, `dsh_list_sessions`, `dsh_get_session`, `dsh_get_history` |
| Workers (12) | `dsh_spawn`, `dsh_batch`, `dsh_send_message`, `dsh_wait`, `dsh_status`, `dsh_result`, `dsh_cancel`, `dsh_close`, `dsh_list_workers`, `dsh_set_model`, `dsh_set_reasoning`, `dsh_set_subagent_policy` |
| Workspace output (2) | `dsh_get_changes`, `dsh_get_artifacts` |
| Providers & models (6) | `dsh_list_providers`, `dsh_add_provider`, `dsh_update_provider`, `dsh_remove_provider`, `dsh_list_models`, `dsh_get_model_capabilities` |
| Pending interaction (2) | `dsh_list_requests`, `dsh_answer_request` |

### 0.2 Permissions and feature gates

Token scopes and feature gates are both required where noted. Scope names follow 20_AUTHENTICATION_AND_SECURITY.md §6. Default token preset **`operator`** = `server:read`, `workers:read`, `workers:control`, `filesystem:read`, `providers:read` (enough for core orchestration: history/results of owned workers, artifacts/diffs under the workspace gate, model discovery). `observer` = `server:read`, `workers:read`. Sensitive scopes are explicit and opt-in per token: `conversations:read`, `providers:manage`, `approvals:answer`, `subagents:control`, `settings:read`, `settings:manage`, `workers:admin`. Project and task creation/control use `workers:read`/`workers:control`; there are no separate project scopes. Owned-worker history needs only `workers:read`; unmanaged/existing-session access needs `conversations:read` **and** feature gate `existingConversations`.

| Feature gate (server config `permissions.*`) | Default | Effect |
|---|---|---|
| `existingConversations` | false | enables `conversations:read` access to unmanaged sessions (listing all, reading history, sending to them) |
| `providerManagement` | false | enables mutation tools `dsh_add/update/remove_provider` and pi-ai model discovery refresh |
| `subagents` | false | allows `subagents:"allow"` on spawn/batch (requires `subagents:control` scope) |
| `teamMode` | false | allows `team_mode:"allow"` on spawn/batch (requires `subagents:control` scope) |
| `filesystemAccess` | `"workspace"` | `"none"` denies `dsh_get_changes`/`dsh_get_artifacts`; `"workspace"` restricts to worker cwd and presented files within it; `"unrestricted"` permits presented files outside the workspace (explicit opt-in) |
| `questionAnswers` | true | allows `dsh_answer_request` on plain questions for owned workers; set false to require answers only via native UI |
| `approvalResponses` | false | allows `dsh_answer_request` on approval-kind requests **and** approval-intent questions; additionally requires scope `approvals:answer`; never bypasses native `never` policy and grants only `allowed-once` |
| `settingsWrite` | false | allows `dsh_update_settings` (also requires `settings:manage`) |

Scopes are checked at `tools/list` time (hidden if not granted) **and** at call time (defence in depth). A hidden tool called directly returns JSON-RPC `-32602` (do not reveal sensitive tool existence); a tool visible but lacking a feature gate returns tool error `MCP_FEATURE_DISABLED` or `MCP_SCOPE_DENIED`. Worker records carry `owner_token_id`; `workers:read`/`workers:control` apply to owned records unless `workers:admin`. Unmanaged sessions require `conversations:read` + `existingConversations`.

### 0.3 Error envelope and common conventions

- **Transport/protocol failures** use JSON-RPC errors per MCP spec: malformed request/params, unknown tool, unsupported protocol version. HTTP status per 14/24.
- **Tool execution failures** return a normal MCP tool result with `isError: true`, a short human text block, and `structuredContent` shaped as:
  ```json
  { "error": { "code": "worker_not_found", "message": "No worker matches w_7f3a… for this token.", "retryable": false, "details": { "worker_id": "w_7f3a…" } } }
  ```
- Stable code prefixes: `auth_*`, `rate_limited`, `invalid_arguments`, `not_found` (`worker_not_found`, `session_not_found`, `project_not_found`, `request_not_found`), `forbidden` (`MCP_SCOPE_DENIED`, `MCP_FEATURE_DISABLED`), `capacity_exceeded`, `worker_busy`, `policy_requires_new_worker`, `model_unavailable`, `reasoning_unsupported`, `project_invalid_path`, `project_name_conflict`, `provider_*`, `read_only`, `too_large`, `timeout` (wait timeout is **not** an error; it returns `pending:true`), `cancelled`, `internal_error`, `upstream_*`. Full catalogue: 24_ERROR_HANDLING_AND_RECOVERY.md.
- **Idempotency:** mutating tools accept optional `idempotency_key` (1–128 chars, caller-scoped). The same key+same canonical args returns the original accepted result (worker/run/batch/request IDs) for at least 24 h or until state retention evicts it; same key+different args → `idempotency_conflict`. Keys are recorded in plugin state. Not required for read tools.
- **Time:** ISO-8601 UTC strings in output; epoch ms accepted only where explicitly shown (`after_seq`). On input/output, use `timeout_ms` integers; server clamps to max and reports effective value.
- **JSON Schema `$defs`:** each tool's schema merges the `$defs` from §1; `$ref` values are `#/$defs/<name>`. Implementation may inline equivalent Zod schemas; the JSON field names must match this document.

## 1. Shared schemas

### 1.1 `$defs` (merged into every tool schema)

```json
{
  "$defs": {
    "WorkerRef": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "worker_id": { "type": "string", "pattern": "^w_[a-z0-9]{6,32}$" },
        "session_id": { "type": "string", "minLength": 1, "maxLength": 128 }
      },
      "anyOf": [{ "required": ["worker_id"] }, { "required": ["session_id"] }]
    },
    "Policy": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "subagents": { "enum": ["deny", "allow"] },
        "team_mode": { "enum": ["deny", "allow"] },
        "enforcement": { "type": "array", "items": { "type": "string" } },
        "delegation_tools_visible": { "type": "array", "items": { "type": "string" } },
        "team_effective": { "type": "boolean" },
        "permission_preset": { "type": "string" },
        "approval_policy": { "enum": ["ask", "never"] }
      },
      "required": ["subagents", "team_mode"]
    },
    "ModelSelection": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "provider": { "type": "string" },
        "model": { "type": "string" },
        "reasoning_effort_requested": { "type": ["string", "null"] },
        "reasoning_effort_effective": { "type": ["string", "null"] },
        "max_tokens": { "type": ["integer", "null"], "minimum": 1 }
      },
      "required": ["provider", "model", "reasoning_effort_requested", "reasoning_effort_effective"]
    },
    "WorkerSummary": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "worker_id": { "type": "string" },
        "session_id": { "type": "string" },
        "name": { "type": "string" },
        "status": { "enum": ["idle", "queued", "running", "needs_input", "cancelling", "error", "interrupted", "offline", "closed"] },
        "project_id": { "type": ["string", "null"] },
        "cwd": { "type": "string" },
        "batch_id": { "type": ["string", "null"] },
        "model": { "$ref": "#/$defs/ModelSelection" },
        "policy": { "$ref": "#/$defs/Policy" },
        "pending_request_count": { "type": "integer", "minimum": 0 },
        "last_error": { "type": ["object", "null"] },
        "created_at": { "type": "string", "format": "date-time" },
        "updated_at": { "type": "string", "format": "date-time" }
      },
      "required": ["worker_id", "session_id", "name", "status", "cwd", "created_at", "updated_at"]
    },
    "RunSummary": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "run_id": { "type": "string" },
        "worker_id": { "type": "string" },
        "session_id": { "type": "string" },
        "status": { "enum": ["queued", "running", "completed", "error", "aborted", "blocked", "max_tokens", "interrupted", "cancelled"] },
        "request_id": { "type": "string" },
        "turn": { "type": ["integer", "null"] },
        "started_at": { "type": ["string", "null"], "format": "date-time" },
        "ended_at": { "type": ["string", "null"], "format": "date-time" },
        "final_text": { "type": ["string", "null"] },
        "error": { "type": ["object", "null"] }
      },
      "required": ["run_id", "worker_id", "session_id", "status", "request_id"]
    },
    "UsageSummary": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "input_tokens_uncached": { "type": "integer", "minimum": 0 },
        "output_tokens": { "type": "integer", "minimum": 0 },
        "cache_read_tokens": { "type": ["integer", "null"], "minimum": 0 },
        "cache_write_tokens": { "type": ["integer", "null"], "minimum": 0 },
        "reasoning_tokens": { "type": ["integer", "null"], "minimum": 0 },
        "total_tokens": { "type": ["integer", "null"], "minimum": 0 },
        "estimated_cost": {
          "type": ["object", "null"],
          "additionalProperties": false,
          "properties": {
            "amount": { "type": "number" },
            "currency": { "type": "string" },
            "status": { "enum": ["estimated", "partial", "unknown"] },
            "pricing_as_of": { "type": ["string", "null"] },
            "source": { "type": ["string", "null"] }
          }
        },
        "context": {
          "type": ["object", "null"],
          "additionalProperties": false,
          "properties": {
            "pressure_tokens": { "type": ["integer", "null"] },
            "context_window": { "type": ["integer", "null"] }
          }
        }
      },
      "required": ["input_tokens_uncached", "output_tokens", "total_tokens"]
    },
    "Artifact": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "path": { "type": "string" },
        "description": { "type": ["string", "null"] },
        "kind": { "enum": ["file", "directory", "unknown"] },
        "size_bytes": { "type": ["integer", "null"], "minimum": 0 },
        "sha256": { "type": ["string", "null"] },
        "exists": { "type": "boolean" },
        "content": { "type": ["string", "null"] },
        "content_type": { "type": ["string", "null"] },
        "truncated": { "type": "boolean" }
      },
      "required": ["path", "exists"]
    },
    "ChangedFile": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "path": { "type": "string" },
        "status": { "type": "string" },
        "additions": { "type": ["integer", "null"] },
        "deletions": { "type": ["integer", "null"] },
        "patch": { "type": ["string", "null"] }
      },
      "required": ["path", "status"]
    },
    "PendingRequest": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "request_id": { "type": "string" },
        "kind": { "enum": ["question", "approval"] },
        "worker_id": { "type": ["string", "null"] },
        "session_id": { "type": "string" },
        "tool_call_id": { "type": ["string", "null"] },
        "tool_name": { "type": ["string", "null"] },
        "created_at": { "type": "string", "format": "date-time" },
        "expires_at": { "type": ["string", "null"], "format": "date-time" },
        "status": { "enum": ["pending", "answered", "declined", "expired", "cancelled", "conflict"] },
        "payload": { "type": "object" }
      },
      "required": ["request_id", "kind", "session_id", "created_at", "status", "payload"]
    }
  }
}
```

### 1.2 Common input fields

| Field | Type | Meaning |
|---|---|---|
| `idempotency_key` | string (1–128) | optional, mutating tools only; see §0.3 |
| `timeout_ms` | integer | for wait-bearing calls; clamped; default ≤ 20000 for waits, server hard cap ≤ 60000 |
| `limit` | integer 1–200 | list/page size; default 50 |
| `cursor` | string | opaque pagination cursor returned by the previous call; do not construct |
| `detail` | `"brief"\|"full"` | optional response detail level where specified; default brief for lists |

## 2. Server, discovery and settings tools

### 2.1 `dsh_get_status`

- **Purpose:** cheap authenticated health/liveness and summary for orchestration decisions.
- **Input schema:** `{ "type":"object", "additionalProperties":false, "properties":{} }`
- **Output schema:**
  ```json
  {
    "type": "object",
    "required": ["ok", "phase", "server", "counts", "auth"],
    "properties": {
      "ok": { "type": "boolean" },
      "phase": { "enum": ["disabled", "stopped", "starting", "running", "stopping", "error"] },
      "server": { "type": "object", "properties": {
        "endpoint": { "type": ["string", "null"] }, "host": { "type": "string" }, "port": { "type": "integer" },
        "allow_lan": { "type": "boolean" }, "started_at": { "type": ["string", "null"] },
        "uptime_seconds": { "type": ["integer", "null"] }, "last_error": { "type": ["object", "null"] },
        "plugin_version": { "type": "string" }, "dsh_version": { "type": "string" },
        "mcp_versions": { "type": "array", "items": { "type": "string" } }
      } },
      "counts": { "type": "object", "properties": {
        "workers_active": { "type": "integer" }, "workers_running": { "type": "integer" },
        "workers_tracked": { "type": "integer" }, "batches_active": { "type": "integer" },
        "pending_requests": { "type": "integer" }, "connected_clients_recent": { "type": "integer" }
      } },
      "auth": { "type": "object", "properties": { "required": { "const": true }, "token_configured": { "type": "boolean" }, "token_count": { "type": "integer" } } }
    }
  }
  ```
- **Permissions:** `server:read`.
- **Native mapping:** plugin runtime state; `Runtime.getVersion`/package profile for DSH version; `ctx.agents.list()` counts; no native status endpoint.
- **Behavior:** never discloses tokens, secrets, session contents, or provider credentials. `endpoint` is omitted/null when not listening. `connected_clients_recent` counts distinct token IDs seen in last 5 min (or per-token lastUsed; no session tracking under stateless MCP). `ok` true only when phase is `running`; error phase includes `last_error`.
- **Errors:** none beyond auth/transport; tool always returns a report if authenticated.
- **Example:** request `{}` → `{"ok":true,"phase":"running","server":{"endpoint":"http://127.0.0.1:8765/mcp","host":"127.0.0.1","port":8765,"allow_lan":false,"started_at":"2026-12-18T21:00:00Z","uptime_seconds":42,"last_error":null,"plugin_version":"0.1.0","dsh_version":"0.3.0-rc.4","mcp_versions":["2026-07-28","2025-11-25"]},"counts":{"workers_active":0,"workers_running":0,"workers_tracked":0,"batches_active":0,"pending_requests":0,"connected_clients_recent":1},"auth":{"required":true,"token_configured":true,"token_count":1}}`.
- **Feasibility:** supported/custom (diagnostic aggregation); no native dependency risk.

### 2.2 `dsh_get_capabilities`

- **Purpose:** machine-readable feature/permission/limit discovery; orchestrators must gate on this rather than infer from version.
- **Input schema:** `{ "type":"object","additionalProperties":false,"properties":{} }`
- **Output schema:**
  ```json
  {
    "type": "object",
    "required": ["api_version", "plugin_version", "dsh_version", "capabilities", "permissions", "limits"],
    "properties": {
      "api_version": { "type": "string", "description": "Tool-contract version, e.g. 2026-12-18.1" },
      "plugin_version": { "type": "string" },
      "dsh_version": { "type": "string" },
      "mcp_versions": { "type": "array", "items": { "type": "string" } },
      "capabilities": { "type": "object", "additionalProperties": { "type": "boolean" } },
      "permissions": { "type": "object", "description": "Effective server feature gates + token scopes (not secrets)" },
      "limits": { "type": "object", "properties": {
        "max_concurrent_workers": { "type": "integer" }, "max_wait_ms": { "type": "integer" },
        "max_batch_tasks": { "type": "integer" }, "max_history_events": { "type": "integer" },
        "max_artifact_bytes": { "type": "integer" }
      } },
      "tools": { "type": "array", "items": { "type": "string" } },
      "warnings": { "type": "array", "items": { "type": "string" } }
    }
  }
  ```
- **Permissions:** `server:read`.
- **Native mapping:** static capability probe at apply (`ctx.get` service checks, model catalogs, worktree/agentTeams presence); effective token scopes/feature gates.
- **Behavior:** `capabilities` keys include `workers`, `streamable_http`, `stdio_bridge_available`, `projects`, `existing_conversations`, `provider_management`, `model_reasoning`, `subagents_opt_in`, `team_mode_opt_in`, `worktree_isolation`, `artifacts`, `git_diff`, `questions`, `approvals`, `usage_tokens`, `usage_cost_estimated`, `settings_tools`. `warnings` lists missing optional services (e.g. `worktrees_unavailable`) or untested compatibility. This tool never mutates state.
- **Errors:** none beyond auth.
- **Example:** `{}` → `{"api_version":"2026-12-18.1","plugin_version":"0.1.0","dsh_version":"0.3.0-rc.4","mcp_versions":["2026-07-28","2025-11-25"],"capabilities":{"workers":true,"existing_conversations":false,"provider_management":false,"subagents_opt_in":false,"team_mode_opt_in":false,"questions":true,"approvals":false,"usage_tokens":true,"usage_cost_estimated":false},"permissions":{"feature_gates":{"existingConversations":false,"providerManagement":false,"subagents":false,"teamMode":false,"questionAnswers":true,"approvalResponses":false,"filesystemAccess":"workspace","settingsWrite":false},"token_scopes":["server:read","workers:read","workers:control","filesystem:read","providers:read"]},"limits":{"max_concurrent_workers":5,"max_wait_ms":25000,"max_batch_tasks":50,"max_history_events":200,"max_artifact_bytes":262144},"tools":["dsh_get_status","…"],"warnings":[]}`.
- **Feasibility:** supported/custom capability probe; relies on service presence checks.

### 2.3 `dsh_get_logs`

- **Purpose:** bounded, redacted server/worker/request activity for troubleshooting.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "level": {"enum":["debug","info","warn","error"]},
    "since": {"type":"string","format":"date-time"},
    "limit": {"type":"integer","minimum":1,"maximum":200,"default":50},
    "after": {"type":"integer","minimum":0,"description":"opaque log cursor from previous call"},
    "worker_id": {"type":"string"},
    "kind": {"enum":["server","request","worker","token","all"],"default":"all"}
  }}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["entries","next_cursor"],"properties":{
    "entries": {"type":"array","items":{"type":"object","required":["seq","ts","level","kind","event","message"],"properties":{
      "seq":{"type":"integer"},"ts":{"type":"string","format":"date-time"},"level":{"enum":["debug","info","warn","error"]},"kind":{"type":"string"},"event":{"type":"string"},"message":{"type":"string"},"worker_id":{"type":["string","null"]},"session_id":{"type":["string","null"]},"request_id":{"type":["string","null"]},"data":{"type":"object"}
    }}},
    "next_cursor": {"type":["integer","null"]},
    "truncated": {"type":"boolean"}
  }}
  ```
- **Permissions:** `server:read`; redacted output only; worker-scoped entries are ownership-filtered.
- **Native mapping:** plugin ring buffer + `ctx.logger`; events from `agent/status`, `agent/error`, tool/approval hooks, request middleware; no transcript content.
- **Behavior:** ring buffer bounded (default 500/2000); entries ordered ascending `seq`; `after` is exclusive; returns `next_cursor` even when empty. Never logs tokens, Authorization, cookies, raw prompts, provider secrets; may log worker IDs, session IDs, tool names, error codes, durations, request IDs. `since` filters ISO time. Older entries may be evicted; `truncated:true` if the requested range starts before the retained buffer.
- **Errors:** `invalid_arguments` for bad `after`/`limit`/`since`.
- **Example:** `{"limit":2,"level":"error"}` → `{"entries":[{"seq":41,"ts":"2026-12-18T21:01:23Z","level":"error","kind":"worker","event":"worker.error","message":"turn ended with error","worker_id":"w_ab12cd34","session_id":"session-…","request_id":"mcp_…","data":{"code":"LLM_TIMEOUT"}}],"next_cursor":41,"truncated":false}`.
- **Feasibility:** custom observability; supported.

### 2.4 `dsh_get_usage`

- **Purpose:** token consumption and estimated cost per worker/run/batch/model/server.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},"batch_id":{"type":"string"},
    "since":{"type":"string","format":"date-time"},"group_by":{"enum":["none","worker","model","day"],"default":"none"},
    "include_runs":{"type":"boolean","default":false}
  }}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["totals","coverage"],"properties":{
    "totals":{"$ref":"#/$defs/UsageSummary"},
    "groups":{"type":"array","items":{"type":"object","properties":{"key":{"type":"string"},"usage":{"$ref":"#/$defs/UsageSummary"}}}},
    "runs":{"type":"array","items":{"type":"object","properties":{"run_id":{"type":"string"},"worker_id":{"type":"string"},"usage":{"$ref":"#/$defs/UsageSummary"},"model":{"type":"string"}}}},
    "coverage":{"type":"object","properties":{
      "source":{"const":"session_events"},
      "includes_retries":{"type":"boolean"},
      "includes_failed_attempts":{"type":"boolean"},
      "includes_auxiliary_calls":{"const":false},
      "pricing_status":{"enum":["estimated","partial","unknown"]},
      "notes":{"type":"array","items":{"type":"string"}}
    },"required":["source","includes_auxiliary_calls","pricing_status"]},
    "as_of":{"type":"string","format":"date-time"}
  }}
  ```
- **Permissions:** `workers:read`.
- **Native mapping:** Session events `assistant/message.usage` + `assistant/attempt` + `llm/retry-started`; projections `tokenUsage`, `contextPressure`; `deriveTurnTokenUsage` logic from DSH token-meter (reimplement or fold events); optional `ctx.tokenMeter.measure` for live context pressure. No native pricing service.
- **Behavior:** read-only; folds durable events per owned worker, never double-counts inherited prefix (use `isOwnSeq`/`inheritedEventCount`), records watermarks; computes cost only if plugin-owned pricing table has complete rates for the exact provider/model; otherwise `estimated_cost:null` or status `unknown`; never claims billed amount. Auxiliary calls (titles, etc.) are not included; state coverage. `since` filters by event time; batch aggregate over its workers. `context` from latest pressure/window when available. If a worker has no reported usage, zeros + notes.
- **Errors:** `worker_not_found`/`batch_not_found`/`invalid_arguments`.
- **Example:** `{"group_by":"worker"}` → `{"totals":{"input_tokens_uncached":12000,"output_tokens":3000,"cache_read_tokens":0,"cache_write_tokens":0,"reasoning_tokens":900,"total_tokens":15000,"estimated_cost":null,"context":{"pressure_tokens":12000,"context_window":1048576}},"groups":[{"key":"w_ab12cd34","usage":{"input_tokens_uncached":12000,"output_tokens":3000,"total_tokens":15000,"estimated_cost":null}}],"coverage":{"source":"session_events","includes_retries":true,"includes_failed_attempts":true,"includes_auxiliary_calls":false,"pricing_status":"unknown","notes":["No pricing table entry for provider/model; tokens only."]},"as_of":"2026-12-18T21:02:00Z"}`.
- **Feasibility:** custom aggregation → supported; cost requires plugin pricing table; no native spend.

### 2.5 `dsh_get_settings`

- **Purpose:** read effective sanitized plugin settings and limits.
- **Input schema:** `{ "type":"object","additionalProperties":false,"properties":{} }`
- **Output schema:**
  ```json
  { "type":"object","required":["settings","sources"],"properties":{
    "settings":{"type":"object","description":"Effective config; secrets/tokens never included"},
    "sources":{"type":"object","description":"Which keys are overridden at profile/home layers, no raw secrets"},
    "restart_required":{"type":"boolean"},
    "pending_restart_fields":{"type":"array","items":{"type":"string"}}
  }}
  ```
- **Permissions:** `settings:read`.
- **Native mapping:** live config refs + `ctx.configEditor.configuration()`/settings descriptor (redacted); no credential values.
- **Behavior:** returns effective config: `enabled`, `host`, `port`, `allowLan`, `autoStart`, `maxConcurrentWorkers`, `defaultModel`, `defaultReasoningEffort`, `permissions`, `pricing` summary (not key material), `wait`/limits. Never returns token records, `apiKeyEnv` values, provider credentials, or raw profile file. `sources` may show origin layer (`bundle|profile|home|overlay`) per key. `pending_restart_fields` lists binding/auth-related fields changed since start.
- **Errors:** none beyond auth.
- **Example:** `{}` → `{"settings":{"enabled":false,"host":"127.0.0.1","port":8765,"allowLan":false,"autoStart":false,"maxConcurrentWorkers":5,"defaultModel":null,"defaultReasoningEffort":null,"permissions":{"existingConversations":false,"providerManagement":false,"subagents":false,"teamMode":false,"filesystemAccess":"workspace","approvalResponses":false,"settingsWrite":false}},"sources":{"port":"profile"},"restart_required":false,"pending_restart_fields":[]}`.
- **Feasibility:** supported (config is volatile; use config refs + redacted descriptor).

### 2.6 `dsh_update_settings`

- **Purpose:** administrator update of persistent plugin settings through DSH ConfigEditor; never touches tokens/credentials.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "patch":{"type":"object","description":"Partial settings; same keys as Config (enabled, host, port, allowLan, autoStart, maxConcurrentWorkers, defaultModel, defaultReasoningEffort, permissions, pricing). Unknown keys rejected."},
    "expected_revision":{"type":"string","description":"Optional optimistic concurrency token from dsh_get_settings/configForms"},
    "idempotency_key":{"type":"string"}
  },"required":["patch"]}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["changed","restart_required","settings"],"properties":{
    "changed":{"type":"array","items":{"type":"string"}},
    "restart_required":{"type":"boolean"},
    "pending_restart_fields":{"type":"array","items":{"type":"string"}},
    "settings":{"type":"object"}
  }}
  ```
- **Permissions:** `settings:manage` scope **and** `permissions.settingsWrite` feature gate (default false). NOT available to default operator token unless explicitly granted.
- **Native mapping:** `ctx.configEditor.edit(ctx.fiber.entry, current => ({...current,...patch}))`; validate complete config via schema; config fields `.volatile()`; update runtime controller for maxConcurrentWorkers/permissions; binding changes flagged pending restart. `enabled`/`autoStart` behavior follows 19: setting `enabled:true, autoStart:false` lands stopped; setting autoStart true does not retroactively start a stopped server unless `start_now:true` is provided.
- **Behavior:** merge patch shallowly over current raw config (nested `permissions` object replaced/merged explicitly — define top-level key replacement; document); reject unknown keys; never allow token/auth toggles (none exist); never handle secrets; host/port validation (concrete IP literal, port 1024–65535; LAN requires explicit non-loopback host); no auto-start within the call unless `start_now` true; return restart requirements. Use `expected_revision` if supplied; conflict → `settings_conflict`. On configEditor rejection preserve prior file (native behavior) and return error.
- **Errors:** `forbidden`, `invalid_arguments`, `settings_conflict`, `read_only` (home/overlay-owned entry), `internal_error` with redacted detail.
- **Example:** `{"patch":{"autoStart":true,"maxConcurrentWorkers":8},"start_now":false}` → `{"changed":["autoStart","maxConcurrentWorkers"],"restart_required":false,"pending_restart_fields":[],"settings":{"autoStart":true,"maxConcurrentWorkers":8}}`.
- **Feasibility:** supported for plugin-owned entry via configEditor; no raw file writes; sensitive scope defaults off.

## 3. Projects and history tools

### 3.1 `dsh_list_projects`

- **Purpose:** list DSH Workspace records (projects) with directory and membership counts.
- **Input schema:** `{ "type":"object","additionalProperties":false,"properties":{ "limit":{"type":"integer","minimum":1,"maximum":200,"default":50}, "cursor":{"type":"string"}, "include_session_ids":{"type":"boolean","default":false} } }`
- **Output schema:**
  ```json
  { "type":"object","required":["projects"],"properties":{
    "projects":{"type":"array","items":{"type":"object","required":["project_id","title","path"],"properties":{
      "project_id":{"type":"string"},"title":{"type":"string"},"path":{"type":"string"},"session_count":{"type":"integer"},"session_ids":{"type":"array","items":{"type":"string"}},"created_at":{"type":"string"},"updated_at":{"type":"string"},"is_archived_sessions_present":{"type":"boolean"}
    }}},
    "next_cursor":{"type":["string","null"]}
  }}
  ```
- **Permissions:** `workers:read`.
- **Native mapping:** `ctx.workspaceRegistry.list()`; `Workspace` fields (`id,title,path,createdAt,updatedAt,sessionIds`); optional `workspaceRegistry.archivedSessionIds`.
- **Behavior:** read-only; order = registry `workspaceIds` order; derives `session_count` from `sessionIds`; does not scan filesystem; `title` may duplicate across projects (controller enforces uniqueness only on rename/create). Pagination is plugin-side stable cursor over the ordered list.
- **Errors:** `invalid_arguments`.
- **Example:** `{}` → `{"projects":[{"project_id":"6f1c…","title":"dsh-swarm-mcp-server","path":"C:\\Projects\\DSH-Swarm-MCP-server","session_count":2,"created_at":"2026-12-10T…","updated_at":"2026-12-18T…"}],"next_cursor":null}`.
- **Feasibility:** high; native read.

### 3.2 `dsh_create_project`

- **Purpose:** register a project (Workspace) for an existing filesystem directory, optionally with a unique title.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "path":{"type":"string","description":"Absolute existing directory; canonicalized by DSH."},
    "title":{"type":"string","minLength":1,"maxLength":120},
    "idempotency_key":{"type":"string"}
  },"required":["path"]}
  ```
- **Output schema:** `{ "type":"object","required":["project","created"],"properties":{ "project":{"type":"object","required":["project_id","title","path"]}, "created":{"type":"boolean"} } }`
- **Permissions:** `workers:control`.
- **Native mapping:** `ctx.workspaceRegistry.resolveByPath(path)` / `.create(path)`; title via workspace `setTitle` + uniqueness check or `workspaceController.rename`. Installed `workspaceRegistry.create` takes `(path, title?)` but production callers ignore title; `workspaceController.create` takes only `{path}` then rename enforces unique titles. Use registry resolve/create + explicit title uniqueness check consistent with controller.
- **Behavior:** if canonical path already exists → return existing project (`created:false`), do not change existing title even if title supplied (or if title differs, return `project_exists` conflict? Simpler: return existing with `title_applied:false`/warning; schema can include `title_ignored:true`). Choose: `created:false`, `title_ignored:true` if different; document. If new, default title = final path segment; if `title` provided validate non-blank, reject duplicate title (`project_name_conflict`), then set title. Must be absolute existing directory; no mkdir; non-directory/missing → `project_invalid_path`. Never deletes/moves files.
- **Errors:** `project_invalid_path`, `project_name_conflict`, `forbidden`.
- **Example:** `{"path":"C:\\Projects\\DSH-Swarm-MCP-server","title":"DSH Swarm"}` → `{"project":{"project_id":"6f1c…","title":"DSH Swarm","path":"C:\\Projects\\DSH-Swarm-MCP-server"},"created":true}`.
- **Feasibility:** high; minor title handling custom.

### 3.3 `dsh_open_project`

- **Purpose:** resolve a project for use and optionally show it in the attached native UI; returns project and an optional blank/idle session for it.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "project_id":{"type":"string"},
    "path":{"type":"string"},
    "reveal":{"type":"boolean","default":true,"description":"Ask an attached owner UI to select the project; no-op if none."},
    "create_blank_session":{"type":"boolean","default":false,"description":"Ensure/return a blank native session in the project (custom; hidden from sidebar until selected)."}
  },"anyOf":[{"required":["project_id"]},{"required":["path"]}]}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["project","ui"],"properties":{
    "project":{"type":"object","required":["project_id","title","path"]},
    "session_id":{"type":["string","null"]},
    "ui":{"type":"object","properties":{"reveal_requested":{"type":"boolean"},"ui_attached":{"type":"boolean"},"revealed":{"type":"boolean"},"reason":{"type":["string","null"]}}}
  }}
  ```
- **Permissions:** `workers:control` (open/bind, optional reveal, optional blank session); ownership of the requested blank session where applicable.
- **Native mapping:** `ctx.workspaceRegistry.get(id)`/`resolveByPath(path)`; no Host "open" API (Client selection is browser-local: `ctx.uiWorkspace.openWorkspace/openSession`). Reveal via owner control channel pending command (Client polls `.state`); blank session via `ctx.agents.create` in project path + attach (or reuse eligible blank by checking sessions; custom), only when requested.
- **Behavior:** never resumes/changes existing sessions unless `create_blank_session`; `reveal:true` sets a short-lived pending reveal for the owner UI; output `revealed:false, reason:"no-ui"` if no UI. Does not make a project "active" server-side; project_id/cwd are passed explicitly to later `dsh_spawn`. If both project_id and path supplied they must resolve to same project, else `project_mismatch`.
- **Errors:** `project_not_found`, `project_mismatch`, `forbidden`.
- **Example:** `{"project_id":"6f1c…","reveal":true}` → `{"project":{…},"ui":{"reveal_requested":true,"ui_attached":true,"revealed":true,"reason":null}}`.
- **Feasibility:** resolve/bind high; UI reveal requires custom Client integration, unverified; optional.

### 3.4 `dsh_list_sessions`

- **Purpose:** list native DSH sessions visible to the caller (managed workers, or all with private-conversation access).
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "scope":{"enum":["managed","all"],"default":"managed","description":"'all' requires conversations:read + existingConversations feature."},
    "project_id":{"type":"string"},
    "status":{"enum":["all","running","idle","archived"],"default":"all"},
    "query":{"type":"string","maxLength":200,"description":"Optional case-insensitive title/id substring (plugin-side filter)."},
    "limit":{"type":"integer","minimum":1,"maximum":200,"default":50},
    "cursor":{"type":"string"}
  }}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["sessions"],"properties":{
    "sessions":{"type":"array","items":{"type":"object","required":["session_id","origin"],"properties":{
      "session_id":{"type":"string"},"worker_id":{"type":["string","null"]},"title":{"type":["string","null"]},
      "cwd":{"type":["string","null"]},"project_id":{"type":["string","null"]},"origin":{"enum":["ordinary","subagent","side","rewind"]},
      "running":{"type":"boolean"},"archived":{"type":"boolean"},"pinned":{"type":"boolean"},
      "available":{"type":"boolean"},"model":{"type":["string","null"]},"updated_at":{"type":["string","null"]}
    }}},
    "next_cursor":{"type":["string","null"]},
    "scope":{"type":"string"}
  }}
  ```
- **Permissions:** `workers:read` (managed scope only); `scope:"all"` requires `conversations:read` + feature `existingConversations`.
- **Native mapping:** `ctx.sessionController.list({}, signal)` (internal; includes all, archived/subagent/side; cold no-cwd omitted) or `ctx.sessionQuery.listSessions` + `sessionProjections`; join `ctx.workspaceRegistry.list()` for project/archive/pin; titles from projection hints or `sessionQuery.readTitleSnapshots`; worker registry for worker_id.
- **Behavior:** default `scope:"managed"` returns only workers tracked by this plugin (owned by token; `workers:admin` sees all) — does not expose unrelated private sessions. `scope:"all"` returns all sessions according to native list; explicitly excludes `origin` subagent/side unless `include_special:true` (optional field `include_special` default false). Archived joined; `project_id` only for workspace members; ungrouped returns null. `running` from live Agent; `available` from agentAvailable or resumable cwd. No native pagination → plugin-side cursor; order by `updated_at` desc from native list. Query is plugin-side filter over fetched page(s) — document bounded.
- **Errors:** `forbidden` (scope all without permissions), `invalid_arguments`.
- **Example:** `{"limit":10}` → `{"sessions":[{"session_id":"session-…","worker_id":"w_ab12cd34","title":"Fix auth bug","cwd":"E:\\repo","project_id":"6f1c…","origin":"ordinary","running":false,"archived":false,"pinned":false,"available":true,"model":"deepseek-flash","updated_at":"2026-12-18T21:00:00Z"}],"next_cursor":null,"scope":"managed"}`.
- **Feasibility:** high for managed; all-sessions path uses internal controller/query and needs access gating.

### 3.5 `dsh_get_session`

- **Purpose:** metadata, live state, model, policy, usage summary and pending request count for one session/worker.
- **Input schema:** `{ "$ref":"#/$defs/WorkerRef", "type":"object", "additionalProperties":false, "properties":{ "worker_id":{"type":"string"}, "session_id":{"type":"string"} } }` (subagent sessions unsupported; unmanaged requires conversations:read + feature).
- **Output schema:**
  ```json
  { "type":"object","required":["session_id","origin","state"],"properties":{
    "session_id":{"type":"string"},"worker":{"$ref":"#/$defs/WorkerSummary"},
    "origin":{"enum":["ordinary","subagent","side","rewind"]},
    "title":{"type":["string","null"]},"cwd":{"type":["string","null"]},"project_id":{"type":["string","null"]},
    "state":{"type":"object","properties":{"running":{"type":"boolean"},"active":{"type":"boolean"},"queue_count":{"type":"integer"},"pending_input":{"type":"array","items":{"enum":["approval","question"]}},"cursor":{"type":["integer","null"]}}},
    "policy":{"$ref":"#/$defs/Policy"},"model":{"$ref":"#/$defs/ModelSelection"},
    "usage":{"$ref":"#/$defs/UsageSummary"},"pending_request_count":{"type":"integer"},
    "created_at":{"type":"string"},"updated_at":{"type":["string","null"]}
  }}
  ```
- **Permissions:** `workers:read` for owned/managed; `conversations:read` + feature for unmanaged.
- **Native mapping:** `ctx.agents.get(sessionId)` (live), `ctx.sessionController.state/list` (internal; passive cold), projections (`workingDirectory`, `agentPreset`, `agentTeam`, `modelSelection`, `title`, `tokenUsage`), `sessionQuery` for cold header/title; workspace membership; worker registry/policy.
- **Behavior:** passive by default; does not resume a cold session. For an unmanaged cold session without cwd, native state may error; return `state.running:false, active:false`, `cwd:null`, and note in `availability`. Never returns transcript text. Pending requests count from InteractionBroker.
- **Errors:** `worker_not_found`/`session_not_found` (treat non-owned/other-token records as not found), `forbidden` (unmanaged without permission).
- **Example:** `{"worker_id":"w_ab12cd34"}` → `{"session_id":"session-…","worker":{"worker_id":"w_ab12cd34","status":"idle",…},"origin":"ordinary","title":"Fix auth bug","cwd":"E:\\repo","project_id":"6f1c…","state":{"running":false,"active":true,"queue_count":0,"pending_input":[],"cursor":128},"model":{"provider":"deepseek-account","model":"deepseek-flash","reasoning_effort_requested":"high","reasoning_effort_effective":"high"},"pending_request_count":0}`.
- **Feasibility:** high; internal controller reads pinned to version.

### 3.6 `dsh_get_history`

- **Purpose:** retrieve bounded conversation history and tool-call outcomes (including terminal command/exit summaries) for a worker or, with permission, an existing session.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},
    "after_seq":{"type":"integer","minimum":0,"description":"Exclusive lower bound; omit for start of requested window."},
    "before_seq":{"type":"integer","minimum":0,"description":"Exclusive upper bound."},
    "limit":{"type":"integer","minimum":1,"maximum":200,"default":50},
    "order":{"enum":["asc","desc"],"default":"asc"},
    "include":{"type":"array","items":{"enum":["messages","reasoning","tool_calls","tool_results","turn_events","lifecycle"]},"default":["messages","tool_calls","tool_results"]},
    "max_chars":{"type":"integer","minimum":128,"maximum":200000,"default":30000}
  }}
  ```
  (At least one of `worker_id`/`session_id`.)
- **Output schema:**
  ```json
  { "type":"object","required":["session_id","events","has_more","truncated"],"properties":{
    "session_id":{"type":"string"},
    "events":{"type":"array","items":{"type":"object","required":["seq","type"],"properties":{
      "seq":{"type":"integer"},"type":{"type":"string"},"time":{"type":"string","format":"date-time"},
      "turn":{"type":["integer","null"]},"step":{"type":["integer","null"]},
      "role":{"enum":["user","assistant","tool","system","developer",null]},
      "text":{"type":["string","null"]},"truncated":{"type":"boolean"},
      "tool":{"type":"object","properties":{"name":{"type":"string"},"call_id":{"type":"string"},"status":{"type":["string","null"]},"is_error":{"type":["boolean","null"]},"arguments_excerpt":{"type":["string","null"]},"output_excerpt":{"type":["string","null"]},"exit_code":{"type":["integer","null"]}}}
    }}},
    "next_cursor":{"type":["string","null"]},"has_more":{"type":"boolean"},"truncated":{"type":"boolean"},"total_chars":{"type":"integer"}
  }}
  ```
- **Permissions:** `workers:read` + ownership for managed; unmanaged requires `conversations:read` + `existingConversations`. `include:"reasoning"` still within same scope.
- **Native mapping:** `ctx.sessionController.events({address:{kind:'session',sessionId}, beforeSeq?, throughSeq?, maxMessages?}, signal)` (internal; message-aligned; default 50) or `ctx.sessionQuery` events/readEvent for cold; filter/transform session events (`user/message`, `assistant/message` content blocks, `tool/call`, `tool/result`, `turn/start/end`, `delivery/presented` excluded). Use `session.readEvents` for exact seq ranges on live session.
- **Behavior:** bounded by `limit` and `max_chars`; per-event text truncated with `truncated:true`; tool entries pair `tool/call.name/arguments` with `tool/result` (name from call; arguments excerpt bounded; output text from tool result content; `is_error` from message/error; `exit_code` extracted from known shell result metadata when present — otherwise null; do not invent). `include` controls event classes. `after_seq`/`before_seq` filters raw seq. Message-aligned native page may return fewer events; `has_more` from native and limits. `order:"desc"` returns newest first for polling. Never includes raw binary/image data; represent as placeholder text. No system prompt dump unless `include:"lifecycle"`? Keep system excluded by default; `include:"messages"` includes user/assistant only; `lifecycle` adds turn/step/system metadata (bounded, may contain prompt text? Avoid system messages; use lifecycle events only). Document tool outputs may contain untrusted content.
- **Errors:** `session_not_found`/`worker_not_found`, `forbidden`, `invalid_arguments`, `migration_required` if native format unsupported, `too_large` if limits impossible.
- **Example:** `{"worker_id":"w_ab12cd34","include":["messages","tool_calls","tool_results"],"limit":3}` → `{"session_id":"session-…","events":[{"seq":4,"type":"user/message","role":"user","text":"Run the tests."},{"seq":7,"type":"tool/call","tool":{"name":"pwsh","call_id":"call_1","arguments_excerpt":"{\"command\":\"pnpm test\"}"}},{"seq":8,"type":"tool/result","tool":{"name":"pwsh","call_id":"call_1","is_error":false,"output_excerpt":"… 14 passed","exit_code":0}}],"has_more":true,"truncated":false,"total_chars":412,"next_cursor":"128"}`.
- **Feasibility:** high; uses internal controller/query; tool/exit-code extraction is custom and best-effort (never fabricated).


## 4. Worker tools

All worker selectors accept either `worker_id` or `session_id` (the same native Session). For managed workers, resources are owned by the token that created them; a non-owner token sees `worker_not_found` unless it has `workers:admin`.

### 4.1 `dsh_spawn`

- **Purpose:** create an independent native DSH worker (Session + Agent), optionally attaching a project, per-worker model/reasoning/policy/isolation, and optionally deliver the first prompt.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false,
    "properties": {
      "prompt": { "type": "string", "maxLength": 1000000, "description": "Optional first user message. Omit to create an idle worker." },
      "name": { "type": "string", "minLength": 1, "maxLength": 64, "description": "Descriptive label unique among active workers of this token; auto-generated if omitted." },
      "project_id": { "type": "string", "description": "Existing project; its canonical path is the worker cwd and the worker is attached to it." },
      "cwd": { "type": "string", "description": "Absolute existing directory. Mutually exclusive with project_id. Attaches to an existing project with the same canonical path; otherwise ungrouped unless create_project is true." },
      "create_project": { "type": "boolean", "default": false, "description": "With cwd: create a project for it if none exists, then attach." },
      "project_title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "Optional title when create_project is true." },
      "provider": { "type": "string", "description": "LLM provider route id. Must be paired with model; omit both for configured default worker model." },
      "model": { "type": "string", "description": "Model id for provider." },
      "reasoning_effort": { "type": "string", "description": "Adapter-owned effort id (e.g. off, low, high, max). Omit for model/adapter default." },
      "max_tokens": { "type": "integer", "minimum": 1, "description": "Optional output-token cap for this worker." },
      "subagents": { "enum": ["deny", "allow"], "default": "deny", "description": "Allow native subagent tools for this worker. 'allow' requires permissions.subagents and subagents:control scope." },
      "team_mode": { "enum": ["deny", "allow"], "default": "deny", "description": "Enable native Agent Teams for this worker. 'allow' requires permissions.teamMode and subagents:control scope." },
      "permission_preset": { "type": "string", "description": "Optional native permission preset name (e.g. read-only, workspace-write, danger-full-access). Defaults to config workerPermissionPreset (workspace-write). Applied before first prompt; must exist in the live permissionPresets service." },
      "approval_policy": { "enum": ["ask", "never"], "description": "Optional native approval policy. Defaults to config workerApprovalPolicy (never). 'ask' allows native UI/approval broker to answer; 'never' fails closed for out-of-sandbox actions." },
      "isolation": {
        "type": "object", "additionalProperties": false,
        "properties": {
          "mode": { "enum": ["shared", "worktree"], "default": "shared" },
          "name": { "type": "string", "description": "Worktree branch/pool name (default generated)." },
          "from": { "type": "string", "description": "Base ref/commit; default HEAD." },
          "fetch": { "type": "boolean", "default": false }
        }
      },
      "wait": { "type": "boolean", "default": false, "description": "If true and prompt is provided, wait up to timeout_ms for settlement; returns pending:true if still running." },
      "timeout_ms": { "type": "integer", "minimum": 100, "maximum": 60000, "description": "Only used with wait:true; clamped to the server wait ceiling." },
      "idempotency_key": { "type": "string", "minLength": 1, "maxLength": 128 }
    }
  }
  ```
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["worker", "policy"],
    "properties": {
      "worker": { "$ref": "#/$defs/WorkerSummary" },
      "policy": { "$ref": "#/$defs/Policy" },
      "project": { "type": ["object", "null"], "properties": { "project_id": { "type": "string" }, "title": { "type": "string" }, "path": { "type": "string" } } },
      "run": { "oneOf": [{ "$ref": "#/$defs/RunSummary" }, { "type": "null" }] },
      "waited": { "type": "boolean" },
      "pending": { "type": "boolean" },
      "timed_out": { "type": "boolean" },
      "result": { "type": ["object", "null"], "description": "ResultEnvelope when wait:true and settled" },
      "next": { "type": ["string", "null"] }
    }
  }
  ```
- **Permissions:** `workers:control` (includes `create_project`); `subagents:control` + feature `subagents` for `subagents:"allow"`; `subagents:control` + feature `teamMode` for `team_mode:"allow"`. Worker sandbox preset/approval policy are native, not token-scope controlled; UI/operator config bounds the choices. `providers:read` is not required when explicit provider/model is supplied, but the route is validated by DSH; the default operator token includes `providers:read`.
- **Native mapping:** resolve project/cwd via `ctx.workspaceRegistry`; snapshot default model from config or `ctx.agentDefaultModel.currentSelection()`; create SessionId `session-<uuid>` + worker id; `ctx.agents.create({sessionId, agentOptions:{provider,model,reasoningEffort?,maxTokens?}, meta:{cwd,agentPreset}, setup})`; inside `setup`: `await ctx.agentPresets.mount(agentCtx, presetId)`, install per-worker restriction/guard and optional model-switch notice; after create: attach workspace (`Workspace.attachSession`), set native worker permissions via `ctx.permissionPresets.set(agent.session, permissionPreset)` then `ctx.approval.setPolicy(agent, approvalPolicy)` (or verified setup pre-seed), enforce Team off/on via `ctx.agentTeams.setEnabled`, optionally create worktree via `ctx.worktrees.create(agent, …)`, verify tools/Team/permission state, persist registry; then if prompt: build a frozen `UserMessage` and call `agent.followup(message)` (queue) and start a run record. No `sessionController.create`/`selectModel`.
- **Behavior:** `project_id`/`cwd` mutually exclusive; exactly one is required unless config `defaultWorkspacePath` is set in a future revision. `cwd` must already exist (no implicit mkdir). If `cwd` matches an existing workspace, worker is attached; if `create_project:true`, create it first (same rules as `dsh_create_project`); otherwise ungrouped. `name` conflict among active workers → `worker_name_conflict`; automatically generated names are `worker-<6hex>`. Capacity (running-turn slots) is checked before dispatch; if no prompt, no slot is needed. Worker permission preset defaults to config `workerPermissionPreset` (`workspace-write`), approval policy to `workerApprovalPolicy` (`never`); do not inherit the deployment default (`danger-full-access` here). `permission_preset` must name a live configured native preset; failure or unverifiable effective state disposes the worker and returns `worker_permission_failed`. `approval_policy:"ask"` requires a native UI or answerer; with no answerer it fails closed (`unavailable`). `subagents:"allow"` selects a preset that actually includes delegation tools (`standard` or configured `delegatingWorkerPreset`); if that preset is unavailable → `subagent_policy_unavailable`. With hardened preset, allow is rejected. Worktree mode requires a Git worktree cwd; returns `worktree:{path,branch,base_commit,repository_root}` in the worker/extra field when available; Windows caveats in 16_WORKSPACE_ISOLATION.md. `wait:true` is bounded; if unsettled, `pending:true`, worker/run already durable. If prompt submission fails after worker creation, tool returns error `prompt_failed` with `details.worker_id`/`details.session_id`; worker remains tracked idle (no orphan hidden from the orchestrator) and can be closed/retried.
- **Errors:** `capacity_exceeded`, `cwd_required`, `cwd_not_found`, `project_not_found`, `project_invalid_path`, `project_name_conflict`, `worker_name_conflict`, `model_unavailable`, `reasoning_unsupported`, `subagent_policy_unavailable`, `worker_permission_failed`, `forbidden` (scope/feature), `worktree_failed`, `prompt_failed`, `idempotency_conflict`.
- **Example:** `{"prompt":"Fix the failing tests in src/auth.test.ts and report the diff.","cwd":"E:\\repo","provider":"deepseek-account","model":"deepseek-flash","reasoning_effort":"high","subagents":"deny","team_mode":"deny","create_project":true,"project_title":"Auth fix"}` → `{"worker":{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","name":"worker-ab12cd","status":"running","project_id":"6f1c…","cwd":"E:\\repo","batch_id":null,"model":{"provider":"deepseek-account","model":"deepseek-flash","reasoning_effort_requested":"high","reasoning_effort_effective":"high"},"policy":{"subagents":"deny","team_mode":"deny","enforcement":["restrict","guard","verify","team-off"],"delegation_tools_visible":[],"team_effective":false},"pending_request_count":0,"created_at":"2026-12-18T21:10:00Z","updated_at":"2026-12-18T21:10:00Z"},"run":{"run_id":"r_9e8d7c6b","worker_id":"w_ab12cd34","session_id":"session-1b2c…","status":"running","request_id":"mcp_5f4e…"},"waited":false,"pending":true,"timed_out":false,"next":"dsh_wait with worker_id w_ab12cd34 or poll dsh_status"}`.
- **Feasibility:** high for creation/policy/model; requires custom worker registry, policy verification, optional worktree; worktree on Windows unverified/caveated.

### 4.2 `dsh_batch`

- **Purpose:** schedule a batch DAG of worker tasks with dependencies and bounded concurrency.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false, "required": ["tasks"],
    "properties": {
      "tasks": { "type": "array", "minItems": 1, "maxItems": 50, "items": {
        "type": "object", "additionalProperties": false, "required": ["id", "prompt"],
        "properties": {
          "id": { "type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$" },
          "prompt": { "type": "string", "minLength": 1, "maxLength": 1000000 },
          "name": { "type": "string" }, "depends_on": { "type": "array", "items": { "type": "string" }, "uniqueItems": true },
          "project_id": { "type": "string" }, "cwd": { "type": "string" },
          "provider": { "type": "string" }, "model": { "type": "string" }, "reasoning_effort": { "type": "string" },
          "max_tokens": { "type": "integer", "minimum": 1 },
          "subagents": { "enum": ["deny", "allow"] }, "team_mode": { "enum": ["deny", "allow"] },
          "permission_preset": { "type": "string" }, "approval_policy": { "enum": ["ask", "never"] },
          "isolation": { "type": "object" }
        }
      } },
      "project_id": { "type": "string" }, "cwd": { "type": "string" }, "create_project": { "type": "boolean", "default": false }, "project_title": { "type": "string" },
      "defaults": { "type": "object", "description": "Optional provider, model, reasoning_effort, max_tokens, subagents, team_mode applied to tasks that omit them" },
      "max_concurrency": { "type": "integer", "minimum": 1, "description": "Cannot exceed configured maxConcurrentWorkers; defaults to it" },
      "wait": { "type": "boolean", "default": false }, "timeout_ms": { "type": "integer", "maximum": 60000 },
      "idempotency_key": { "type": "string" }
    }
  }
  ```
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["batch_id", "status", "tasks"],
    "properties": {
      "batch_id": { "type": "string" }, "status": { "enum": ["pending", "running", "completed", "partial", "failed", "cancelled"] },
      "tasks": { "type": "array", "items": { "type": "object", "required": ["id", "status"], "properties": {
        "id": { "type": "string" }, "worker_id": { "type": ["string", "null"] }, "session_id": { "type": ["string", "null"] },
        "run_id": { "type": ["string", "null"] }, "status": { "enum": ["pending", "blocked", "queued", "running", "completed", "error", "aborted", "max_tokens", "needs_input", "skipped", "cancelled"] },
        "depends_on": { "type": "array", "items": { "type": "string" } }, "error": { "type": ["object", "null"] }
      } } },
      "settled": { "type": "integer" }, "total": { "type": "integer" }, "pending": { "type": "boolean" },
      "timed_out": { "type": "boolean" }, "next": { "type": ["string", "null"] }
    }
  }
  ```
- **Permissions:** `workers:control` (includes `create_project`); same feature/scope gates for `subagents`/`team_mode` as `dsh_spawn`.
- **Native mapping:** custom `WorkerManager`/batch scheduler on top of `ctx.agents`; no native task DAG/scheduler (DSH Agent Teams board is advisory and does not start work).
- **Behavior:** validates unique task IDs, references, acyclic dependencies; creates batch state and returns promptly. Top-level `project_id`/`cwd` defaults apply to tasks lacking either; task-level overrides allowed; exactly one effective location per task (unless `create_project` applies top-level). Tasks are instantiated lazily when dependencies are `completed` and a slot is free. A dependency ending `error|aborted|max_tokens|needs_input|cancelled|skipped` causes dependants to become `skipped` (not started); no automatic retry. `wait:true` blocks up to bounded timeout; otherwise returns pending/running. `dsh_wait({batch_id})` waits for batch terminal state; `dsh_status({batch_id})` inspects tasks. `dsh_cancel({batch_id})` cancels all non-terminal tasks. On plugin restart, non-terminal batch tasks are marked `interrupted` and are not auto-restarted (default); orchestrator may create a new batch.
- **Errors:** `invalid_arguments` (cycle/duplicate/unknown dep/location), `capacity_exceeded` (only if configured concurrency <1), `model_unavailable`, `reasoning_unsupported`, `forbidden`, `idempotency_conflict`.
- **Example:** `{"cwd":"E:\\repo","tasks":[{"id":"impl","prompt":"Implement the fix."},{"id":"review","prompt":"Review the diff and run tests.","depends_on":["impl"]}],"wait":false}` → `{"batch_id":"b_4d3c2b1a","status":"running","tasks":[{"id":"impl","worker_id":"w_…","session_id":"session-…","run_id":"r_…","status":"running","depends_on":[]},{"id":"review","worker_id":null,"session_id":null,"run_id":null,"status":"blocked","depends_on":["impl"]}],"settled":0,"total":2,"pending":true,"timed_out":false,"next":"dsh_wait with batch_id b_4d3c2b1a"}`.
- **Feasibility:** custom scheduler (moderate); solid native primitives; DAG semantics ours.

### 4.3 `dsh_send_message`

- **Purpose:** deliver a follow-up/steering message to an existing worker, or continue an existing native session (with permission). Replaces separate `followup`.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false,
    "properties": {
      "worker_id": { "type": "string" }, "session_id": { "type": "string" },
      "message": { "type": "string", "minLength": 1, "maxLength": 1000000 },
      "mode": { "enum": ["queue", "steer"], "default": "queue", "description": "queue starts/queues a new turn; steer inserts at the next step of the running turn (or starts a turn if idle)." },
      "wait": { "type": "boolean", "default": false },
      "timeout_ms": { "type": "integer", "minimum": 100, "maximum": 60000 },
      "idempotency_key": { "type": "string" }
    },
    "required": ["message"],
    "anyOf": [{ "required": ["worker_id"] }, { "required": ["session_id"] }]
  }
  ```
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["session_id", "request_id", "accepted", "pending"],
    "properties": {
      "worker_id": { "type": ["string", "null"] }, "session_id": { "type": "string" }, "request_id": { "type": "string" },
      "run_id": { "type": ["string", "null"] }, "accepted": { "const": true },
      "mode": { "enum": ["queue", "steer"] }, "status": { "type": "string" },
      "waited": { "type": "boolean" }, "pending": { "type": "boolean" }, "timed_out": { "type": "boolean" },
      "run": { "oneOf": [{ "$ref": "#/$defs/RunSummary" }, { "type": "null" }] },
      "result": { "type": ["object", "null"] }
    }
  }
  ```
- **Permissions:** `workers:control`; for an unmanaged `session_id`: also `conversations:read` + feature `existingConversations`.
- **Native mapping:** managed worker: `agent.steer(userMessage)` for `steer`, `agent.followup(userMessage)` for `queue`; unmanaged existing session: `ctx.sessionController.prompt({sessionId, requestId, mode, content:[{type:'text',text:message}]}, signal)` (internal; resolves/resumes cold ordinary session, acceptance only; same requestId dedupes); wait via agent/Session events or `sessionController.wait`.
- **Behavior:** acceptance only; returns promptly unless `wait:true` (bounded; pending if unsettled). For a managed idle/offline worker, ensure live Agent (owned resume with same setup; policy re-applied) and acquire a run slot; if capacity exhausted → `capacity_exceeded` (no message accepted). For a manually closed worker (`worker_id`) → `worker_closed`; if it is instead addressed by `session_id` as an unmanaged session, normal unmanaged rules apply. Archived session → `session_archived` (check before sending). Subagent-origin sessions → `unsupported_session_origin`. `mode:"steer"` while idle starts a turn; while running joins current turn at next step (does not interrupt an in-flight tool call). Multiple queued messages each get their own run; a steering message shares the current turn's run. `request_id` is minted per accepted send; idempotency key returns the same receipt. `run_id` may be null for unmanaged sessions where correlation is best-effort; result still returns latest turn. Whitespace-only/empty → `invalid_arguments`.
- **Errors:** `worker_not_found`, `worker_closed`, `session_not_found`, `session_archived`, `unsupported_session_origin`, `capacity_exceeded`, `forbidden`, `invalid_arguments`, `prompt_rejected`, `idempotency_conflict`.
- **Example:** `{"worker_id":"w_ab12cd34","message":"Now run the focused tests and report exit codes.","mode":"queue"}` → `{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","request_id":"mcp_7a6b…","run_id":"r_2f3e4d5c","accepted":true,"mode":"queue","status":"queued","waited":false,"pending":true,"timed_out":false,"run":{"run_id":"r_2f3e4d5c","worker_id":"w_ab12cd34","session_id":"session-1b2c…","status":"queued","request_id":"mcp_7a6b…"}}`.
- **Feasibility:** high for managed (we own Agent); unmanaged path requires internal `sessionController` and is unstable/pinned.

### 4.4 `dsh_wait`

- **Purpose:** bounded wait for one or more workers/sessions/batches to settle or need input; never cancels work.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false,
    "properties": {
      "worker_ids": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 50 },
      "worker_id": { "type": "string" }, "session_id": { "type": "string" }, "batch_id": { "type": "string" },
      "mode": { "enum": ["all", "any"], "default": "all", "description": "all: wait until every target settles/needs input; any: first target does." },
      "stop_on_input": { "type": "boolean", "default": true, "description": "Treat a pending question/approval as a wait outcome." },
      "timeout_ms": { "type": "integer", "minimum": 100, "maximum": 60000, "default": 20000 },
      "include_results": { "type": "boolean", "default": false },
      "include_usage": { "type": "boolean", "default": false }
    }
  }
  ```
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["status", "timed_out", "pending", "waited_ms", "targets"],
    "properties": {
      "status": { "enum": ["settled", "pending", "timeout", "needs_input", "not_found"] },
      "timed_out": { "type": "boolean" }, "pending": { "type": "boolean" }, "waited_ms": { "type": "integer" },
      "targets": { "type": "array", "items": { "type": "object", "required": ["status"], "properties": {
        "worker_id": { "type": ["string", "null"] }, "session_id": { "type": ["string", "null"] },
        "status": { "type": "string" }, "run_id": { "type": ["string", "null"] },
        "run": { "oneOf": [{ "$ref": "#/$defs/RunSummary" }, { "type": "null" }] },
        "result": { "type": ["object", "null"] }, "usage": { "oneOf": [{ "$ref": "#/$defs/UsageSummary" }, { "type": "null" }] },
        "pending_request_count": { "type": "integer" }
      } } },
      "batch": { "type": ["object", "null"] },
      "next": { "type": ["string", "null"] }
    }
  }
  ```
- **Permissions:** `workers:read`; unmanaged sessions also require `conversations:read` + `existingConversations`. Target must be owned (or `workers:admin`).
- **Native mapping:** managed workers: plugin run/state tracking + `Agent.whenIdle()`/Session events (`turn/end`, pending requests); unmanaged sessions: `ctx.sessionController.wait({sessionId, timeoutMs, maxMessages}, signal)` (internal; cold returns idle immediately; never activates); batches: scheduler state.
- **Behavior:** waiting never cancels or starts work. Default `timeout_ms` 20 s; clamped to server ceiling ≤ 60 s (config default 25 s); on expiry returns `status:"timeout"`, `timed_out:true`, `pending:true` with current statuses (not an error). `stop_on_input` returns `status:"needs_input"` if any target has a pending request; use `dsh_list_requests`/`dsh_answer_request`. Terminal statuses: `completed|error|aborted|blocked|max_tokens|cancelled|closed|interrupted|offline|idle`; `idle` with no active run is treated settled. `include_results:true` populates ResultEnvelope for settled targets (bounded `final_text`); `include_usage` adds usage. Cancelling the MCP request cancels only the wait. `mode:"any"` returns when at least one target reaches outcome; others unchanged. A worker already idle at call time returns immediately. If a target is not found, `status:"not_found"` and error details (do not leak other tokens).
- **Errors:** `invalid_arguments` (no targets/invalid), `forbidden`; not-found target reported in `status`/details.
- **Example:** `{"worker_id":"w_ab12cd34","timeout_ms":20000}` → `{"status":"settled","timed_out":false,"pending":false,"waited_ms":7340,"targets":[{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","status":"completed","run_id":"r_9e8d7c6b","run":{"run_id":"r_9e8d7c6b","worker_id":"w_ab12cd34","session_id":"session-1b2c…","status":"completed","request_id":"mcp_5f4e…","turn":1,"ended_at":"2026-12-18T21:10:07Z"},"pending_request_count":0}],"batch":null,"next":null}`.
- **Feasibility:** high (custom wait + internal controller wait); bounded wait aligned with MCP async-first design.

### 4.5 `dsh_status`

- **Purpose:** detailed snapshot of one or more workers/sessions or a batch: lifecycle, run, queue, pending input, policy, model and optionally usage.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false,
    "properties": {
      "worker_id": { "type": "string" }, "session_id": { "type": "string" },
      "worker_ids": { "type": "array", "items": { "type": "string" }, "maxItems": 50 },
      "batch_id": { "type": "string" },
      "include_usage": { "type": "boolean", "default": false },
      "include_requests": { "type": "boolean", "default": true }
    }
  }
  ```
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["workers"],
    "properties": {
      "workers": { "type": "array", "items": { "allOf": [
        { "$ref": "#/$defs/WorkerSummary" },
        { "type": "object", "properties": {
          "current_run": { "oneOf": [{ "$ref": "#/$defs/RunSummary" }, { "type": "null" }] },
          "latest_run": { "oneOf": [{ "$ref": "#/$defs/RunSummary" }, { "type": "null" }] },
          "queue_count": { "type": "integer" }, "steering_count": { "type": "integer" },
          "pending_input": { "type": "array", "items": { "enum": ["approval", "question"] } },
          "pending_requests": { "type": "array", "items": { "$ref": "#/$defs/PendingRequest" } },
          "usage": { "oneOf": [{ "$ref": "#/$defs/UsageSummary" }, { "type": "null" }] },
          "worktree": { "type": ["object", "null"] }
        } }
      ] } },
      "missing": { "type": "array", "items": { "type": "object", "properties": { "worker_id": { "type": ["string", "null"] }, "session_id": { "type": ["string", "null"] }, "error": { "type": "object" } } } },
      "batch": { "type": ["object", "null"] }
    }
  }
  ```
- **Permissions:** `workers:read`; unmanaged `session_id` requires `conversations:read` + `existingConversations`.
- **Native mapping:** worker registry + `ctx.agents.get()` + `ctx.agentTeams.isEnabled()`/`ctx.tools.getAll()` (policy proof cached at last enforcement), Session state/queue and projections; unmanaged: `ctx.sessionController.state` (passive) + list row; batch scheduler state.
- **Behavior:** read-only, passive; doesn't resume cold workers (status `offline`). Single missing selector → tool error `worker_not_found`/`batch_not_found`; arrays include `missing` entries for not-found/forbidden targets without leaking others. `include_requests:false` omits payloads. Does not return final answer body (use `dsh_result`); includes latest run summary only. Evidence from live sources only; mark stale/unknown fields null.
- **Errors:** `worker_not_found`, `session_not_found`, `batch_not_found`, `forbidden`, `invalid_arguments`.
- **Example:** `{"worker_id":"w_ab12cd34"}` → `{"workers":[{...,"status":"running","current_run":{"run_id":"r_9e8d7c6b","status":"running","request_id":"mcp_5f4e…"},"queue_count":0,"steering_count":0,"pending_input":[],"pending_requests":[]}]}`.
- **Feasibility:** high; some fields rely on internal controller/Agent APIs.

### 4.6 `dsh_result`

- **Purpose:** retrieve the structured result envelope for the latest (or specified) run of a worker/session; optionally wait up to bounded timeout.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false,
    "properties": {
      "worker_id": { "type": "string" }, "session_id": { "type": "string" }, "run_id": { "type": "string" },
      "wait": { "type": "boolean", "default": false },
      "timeout_ms": { "type": "integer", "minimum": 100, "maximum": 60000, "default": 20000 },
      "include_usage": { "type": "boolean", "default": true },
      "include_artifacts": { "type": "boolean", "default": false },
      "max_chars": { "type": "integer", "minimum": 256, "maximum": 200000, "default": 20000 }
    },
    "anyOf": [{ "required": ["worker_id"] }, { "required": ["session_id"] }]
  }
  ```
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["session_id", "status", "pending"],
    "properties": {
      "worker_id": { "type": ["string", "null"] }, "session_id": { "type": "string" }, "run_id": { "type": ["string", "null"] },
      "status": { "enum": ["pending", "running", "completed", "error", "aborted", "blocked", "max_tokens", "interrupted", "cancelled", "unknown"] },
      "pending": { "type": "boolean" },
      "final_text": { "type": ["string", "null"] }, "final_text_truncated": { "type": "boolean" },
      "turn": { "type": ["integer", "null"] },
      "model_used": { "type": ["string", "null"], "description": "provider/model recorded for the final assistant message or request header" },
      "reasoning_effort_used": { "type": ["string", "null"] },
      "usage": { "oneOf": [{ "$ref": "#/$defs/UsageSummary" }, { "type": "null" }] },
      "duration_ms": { "type": ["integer", "null"] },
      "artifacts": { "type": "array", "items": { "$ref": "#/$defs/Artifact" } },
      "tool_summary": { "type": "array", "items": { "type": "object", "properties": { "name": { "type": "string" }, "is_error": { "type": ["boolean", "null"] }, "exit_code": { "type": ["integer", "null"] } } } },
      "pending_requests": { "type": "array", "items": { "$ref": "#/$defs/PendingRequest" } },
      "error": { "type": ["object", "null"] },
      "next": { "type": ["string", "null"] }
    }
  }
  ```
- **Permissions:** `workers:read`; unmanaged requires `conversations:read` + `existingConversations`; `include_artifacts` also needs `filesystem:read` + feature.
- **Native mapping:** custom derivation from Session events: last `turn/end` (reason), last `assistant/message` in that turn (text blocks + `source.provider/model`), usage from `assistant/message.usage` / turn-usage fold, `request/header`/`requestContext` for model/effort and context window, tool calls/results for summary; `deliverables/presented` for artifacts; no native result endpoint. For unmanaged, use passive event reads and optional `sessionController.wait`.
- **Behavior:** if `wait:true` and target not terminal, waits bounded; returns `status:"running"`/`pending:true` if still unsettled. If `run_id` omitted: latest run for managed worker; for unmanaged session, latest completed/active turn. If worker has never run a turn: `status:"unknown"` with no final_text and `next` hint; not an error. `final_text` is the concatenated text blocks of the final assistant message in the run's terminal turn (not reasoning/tool calls), truncated to `max_chars` with `final_text_truncated:true`; for `error/aborted/blocked/max_tokens` include last partial assistant text if present and `error` details from turn/end. `model_used` is the actual recorded model (provider/model) of that assistant message or request header, not the requested selection. `reasoning_effort_used` only if recorded; else null. `tool_summary` bounded (e.g. last 20 tool calls) with exit codes when present. Do not claim completion from `agent/status idle` alone; classify from `turn/end`. For unmanaged runs, run_id may be null; returns latest turn.
- **Errors:** `worker_not_found`/`session_not_found`, `run_not_found`, `forbidden`, `invalid_arguments`.
- **Example:** `{"worker_id":"w_ab12cd34","wait":true,"timeout_ms":20000}` → `{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","run_id":"r_9e8d7c6b","status":"completed","pending":false,"final_text":"Fixed the refresh race; 3 files changed. Tests: 14 passed.","final_text_truncated":false,"turn":1,"model_used":"deepseek-account/deepseek-flash","reasoning_effort_used":"high","usage":{"input_tokens_uncached":12000,"output_tokens":3000,"total_tokens":15000,"estimated_cost":null},"duration_ms":7340,"artifacts":[],"tool_summary":[{"name":"pwsh","is_error":false,"exit_code":0}],"pending_requests":[],"error":null,"next":null}`.
- **Feasibility:** custom derivation; medium-high; tests must cover turn/end reasons, multi-turn and steer.

### 4.7 `dsh_cancel`

- **Purpose:** request cooperative cancellation of the active turn for one worker/session, a list of workers, or all non-terminal tasks of a batch; optionally wait bounded for settlement.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false,
    "properties": {
      "worker_id": { "type": "string" }, "session_id": { "type": "string" },
      "worker_ids": { "type": "array", "items": { "type": "string" }, "maxItems": 50 },
      "batch_id": { "type": "string" },
      "reason": { "type": "string", "maxLength": 500, "default": "cancelled by external orchestrator" },
      "keep_inbox": { "type": "boolean", "default": true, "description": "Keep queued follow-ups for a later wake; false clears the inbox first." },
      "wait": { "type": "boolean", "default": false }, "timeout_ms": { "type": "integer", "maximum": 60000 },
      "idempotency_key": { "type": "string" }
    }
  }
  ```
  (At least one selector required.)
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["cancelled", "targets"],
    "properties": {
      "cancelled": { "type": "boolean" },
      "targets": { "type": "array", "items": { "type": "object", "properties": {
        "worker_id": { "type": ["string", "null"] }, "session_id": { "type": ["string", "null"] },
        "was_running": { "type": "boolean" }, "cancelled": { "type": "boolean" }, "queue_kept": { "type": "boolean" },
        "status": { "type": "string" }, "error": { "type": ["object", "null"] }
      } } },
      "batch": { "type": ["object", "null"] }, "waited": { "type": "boolean" }, "pending": { "type": "boolean" }
    }
  }
  ```
- **Permissions:** `workers:control`; unmanaged `session_id` requires `conversations:read` + `existingConversations`.
- **Native mapping:** managed worker: `agent.cancel({kind:'user'}, {keepInbox})` (keepInbox false clears queued/steering input first); if `wait:true`, bounded join on `whenIdle()`/settlement. Unmanaged live session: `ctx.sessionController.cancel({sessionId})` (internal; live only; keeps inbox; false clears queue only where native `updateQueue` remove/agent.inbox allows — best-effort, document). Cold unmanaged → `session_not_found`/`not_live`. Batch: cancel all running/queued tasks and mark pending tasks cancelled/skipped; dependants skipped.
- **Behavior:** returns admission result promptly unless `wait:true`; cancellation is cooperative and may take time (tool/LLM signals); `was_running:false` is a no-op success. Does not dispose worker; can be followed by `dsh_send_message`. After cancel with `keep_inbox:true`, queued work may resume on next wake; with `false`, queued messages dropped for managed workers. `batch_id` cancellation cancels running tasks; batch terminal status `cancelled` once settled. Never cancel a worker because an MCP wait request was aborted.
- **Errors:** `worker_not_found`, `session_not_found`, `batch_not_found`, `forbidden`, `unsupported_session_origin`, `invalid_arguments`.
- **Example:** `{"worker_id":"w_ab12cd34","keep_inbox":false,"wait":true,"timeout_ms":5000}` → `{"cancelled":true,"targets":[{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","was_running":true,"cancelled":true,"queue_kept":false,"status":"idle","error":null}],"batch":null,"waited":true,"pending":false}`.
- **Feasibility:** high for managed; unmanaged via internal controller; cooperative-only (no hard kill).

### 4.8 `dsh_close`

- **Purpose:** close a managed worker: cancel if needed, dispose our owned Agent handle, free capacity, keep the native Session (optionally archive it), optionally clean a worker-created worktree.
- **Input schema:**
  ```json
  {
    "type": "object", "additionalProperties": false, "required": ["worker_id"],
    "properties": {
      "worker_id": { "type": "string" },
      "stop_running": { "type": "boolean", "default": true, "description": "Cancel an active turn before disposal. If false and running, returns worker_busy." },
      "archive_session": { "type": "boolean", "default": false, "description": "Also archive the native Session in DSH (durable hide; files/logs kept)." },
      "cleanup_worktree": { "enum": ["leave", "if_clean"], "default": "leave", "description": "Worktree cleanup is conservative; 'if_clean' removes only a clean unreferenced checkout if native support permits." },
      "idempotency_key": { "type": "string" }
    }
  }
  ```
- **Output schema:**
  ```json
  {
    "type": "object", "required": ["closed", "worker_id", "session_id", "session_kept"],
    "properties": {
      "closed": { "const": true }, "worker_id": { "type": "string" }, "session_id": { "type": "string" },
      "was_running": { "type": "boolean" }, "cancelled": { "type": "boolean" },
      "session_kept": { "const": true }, "session_archived": { "type": "boolean" }, "archive_error": { "type": ["object", "null"] },
      "already_closed": { "type": "boolean" },
      "worktree": { "type": ["object", "null"] }, "note": { "type": "string" }
    }
  }
  ```
- **Permissions:** `workers:control`; `archive_session:true` requires same permission (user can archive own worker); `workers:admin` for others.
- **Native mapping:** `handle.dispose()` (owned AgentHandle; cancel `disposed`, drain, scope unwind, session detach); before dispose, cancel with `{kind:'user'}` if requested; optional `ctx.workspaceRegistry.archiveSession(sessionId,{stopActivity:true})` after/around disposal; worktree cleanup via native archive cleanup or `ctx.worktrees.cleanupOf` where applicable; update registry `closed`; never delete session files (no native delete).
- **Behavior:** idempotent: closing an already closed worker returns success `closed:true`, `already_closed:true`. History remains readable and resumable by `session_id` under unmanaged-session rules; worker_id is not reusable for sending (use new spawn). Archive failure does **not** undo close; returns `closed:true, session_archived:false, archive_error`. Default leaves worktree artifacts in place (safe); automatic cleanup only explicit `if_clean` and supported. Closing a worker with pending requests cancels them (broker resolves as cancelled).
- **Errors:** `worker_not_found`, `worker_busy` (stop_running false while running), `forbidden`.
- **Example:** `{"worker_id":"w_ab12cd34","archive_session":false}` → `{"closed":true,"worker_id":"w_ab12cd34","session_id":"session-1b2c…","was_running":false,"cancelled":false,"session_kept":true,"session_archived":false,"archive_error":null,"worktree":null,"note":"Session history retained; resume via dsh_send_message with session_id under existingConversations access."}`.
- **Feasibility:** high (handle-owned); no native session delete — close is plugin lifecycle only; archive native.

### 4.9 `dsh_list_workers`

- **Purpose:** compact list of plugin-managed workers for the caller.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "status":{"enum":["all","active","idle","running","needs_input","closed","error","interrupted","offline"],"default":"active"},
    "batch_id":{"type":"string"},
    "include_closed":{"type":"boolean","default":false},
    "limit":{"type":"integer","minimum":1,"maximum":200,"default":50},"cursor":{"type":"string"}
  }}
  ```
- **Output schema:** `{ "type":"object","required":["workers"],"properties":{ "workers":{"type":"array","items":{"$ref":"#/$defs/WorkerSummary"}}, "next_cursor":{"type":["string","null"]}, "total":{"type":"integer"} } }`
- **Permissions:** `workers:read`; own workers only unless `workers:admin`.
- **Native mapping:** plugin registry joined with live `ctx.agents` state/Team projection; bounded; no transcript content.
- **Behavior:** `status:"active"` means non-closed; `status:"all"` plus `include_closed:true` includes closed records within retention. `batch_id` filters. Newest updated first; cursor opaque. `total` count after filters before pagination. No secrets/prompts. Closed records retained bounded (e.g. last 200/30 days) to keep results inspectable until evicted.
- **Errors:** `invalid_arguments`.
- **Example:** `{"status":"running","limit":10}` → `{"workers":[{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","name":"worker-ab12cd","status":"running","cwd":"E:\\repo","created_at":"…","updated_at":"…"}],"next_cursor":null,"total":1}`.
- **Feasibility:** custom registry; high.

### 4.10 `dsh_set_model`

- **Purpose:** change the model (and optionally reasoning effort) for one managed worker without touching the global default.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},
    "provider":{"type":"string"},"model":{"type":"string"},
    "reasoning_effort":{"type":"string","description":"Optional; omit to use the new model's default effort."},
    "idempotency_key":{"type":"string"}
  },"required":["provider","model"],"anyOf":[{"required":["worker_id"]},{"required":["session_id"]}]}
  ```
- **Output schema:** `{ "type":"object","required":["worker_id","session_id","model","applied"],"properties":{ "worker_id":{"type":"string"},"session_id":{"type":"string"},"model":{"$ref":"#/$defs/ModelSelection"},"applied":{"const":"next_step"},"already_selected":{"type":"boolean"} } }`
- **Permissions:** `workers:control` (managed worker only; unmanaged existing sessions → `unsupported_session_origin`/`worker_not_found`).
- **Native mapping:** validate via `ctx.llm.listModels(provider)`/`ctx.llm.resolveModelInfo(provider, model)` (effort in `reasoning.efforts`); obtain live Agent or ensure our owned Agent; call `agent.model.select({provider, model, ...(reasoning_effort ? {reasoningEffort} : {})})`; never `ctx.sessionController.selectModel`; update worker registry requested model. Actual model used is read later from `assistant/message.source`/`requestHeader`; selection takes effect at next unprepared step.
- **Behavior:** no global default mutation. Omitted `reasoning_effort` clears explicit effort and lets the new model default resolve (matches DSH model switch semantics); explicit unsupported effort → `reasoning_unsupported`. If worker is running, the current step keeps its captured selection; the change applies to the next step/boundary; output `applied:"next_step"`. If route unsupported by adapters → `model_unavailable`; effort check before write. If same selection → `already_selected:true`, no event. Does not require catalog membership beyond adapter model info; use listModels/resolveModelInfo. Cold offline worker: lazily resume our owned agent first, then select; if closed → `worker_closed`.
- **Errors:** `worker_not_found`, `worker_closed`, `model_unavailable`, `reasoning_unsupported`, `forbidden`.
- **Example:** `{"worker_id":"w_ab12cd34","provider":"deepseek-account","model":"deepseek-v4-pro","reasoning_effort":"high"}` → `{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","model":{"provider":"deepseek-account","model":"deepseek-v4-pro","reasoning_effort_requested":"high","reasoning_effort_effective":"high"},"applied":"next_step","already_selected":false}`.
- **Feasibility:** high with internal `ctx.llm` validation; Agent `model.select` public per README; default-mutation trap avoided.

### 4.11 `dsh_set_reasoning`

- **Purpose:** change only the reasoning effort for a managed worker, keeping its current provider/model.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},
    "reasoning_effort":{"type":["string","null"],"description":"Effort id; null clears explicit effort so the model default resolves."},
    "idempotency_key":{"type":"string"}
  },"required":["reasoning_effort"],"anyOf":[{"required":["worker_id"]},{"required":["session_id"]}]}
  ```
- **Output schema:** same as `dsh_set_model` (`worker_id`, `session_id`, `model`, `applied:"next_step"`, `already_selected`).
- **Permissions:** `workers:control`; managed worker only.
- **Native mapping:** read current `agent.model.current()`/registry selection; validate requested effort against `ctx.llm.resolveModelInfo(provider, model).reasoning.efforts`; call `agent.model.select({provider, model, ...(effort ? {reasoningEffort: effort} : {})})`; never touch global default.
- **Behavior:** effort ids are adapter-owned opaque strings; DeepSeek levels currently `off|low|high|max`; pi-ai models advertise per-model levels/custom names. `null` clears explicit effort → model default. Unsupported effort → `reasoning_unsupported` with allowed list. If model has no reasoning metadata → `reasoning_unsupported`. Effort-only change produces no model-switch notice. Same rules for running/idle as `dsh_set_model`; returns `model` with requested/effective values. Does not validate catalog membership; use model info.
- **Errors:** `worker_not_found`, `worker_closed`, `reasoning_unsupported`, `forbidden`.
- **Example:** `{"worker_id":"w_ab12cd34","reasoning_effort":"max"}` → `{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","model":{"provider":"deepseek-account","model":"deepseek-flash","reasoning_effort_requested":"max","reasoning_effort_effective":"max"},"applied":"next_step","already_selected":false}`.
- **Feasibility:** high; reasoning levels are dynamic/model-specific, no shared vocabulary.

### 4.12 `dsh_set_subagent_policy`

- **Purpose:** inspect or tighten a managed worker's native delegation/Team policy. **Enabling requires a new worker** created with `subagents:"allow"` / `team_mode:"allow"`.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},
    "subagents":{"enum":["deny","allow"],"description":"Only 'deny' can be applied to an existing worker; 'allow' is accepted only when already allow (no-op)."},
    "team_mode":{"enum":["deny","allow"],"description":"Only 'deny' can be applied to an existing worker; 'allow' is accepted only when already allow (no-op)."},
    "idempotency_key":{"type":"string"}
  },"anyOf":[{"required":["worker_id"]},{"required":["session_id"]}]}
  ```
  (At least one of `subagents`/`team_mode` may be omitted to read only; the tool returns current policy.)
- **Output schema:** `{ "type":"object","required":["worker_id","session_id","policy","changed"],"properties":{ "worker_id":{"type":"string"},"session_id":{"type":"string"},"policy":{"$ref":"#/$defs/Policy"},"changed":{"type":"array","items":{"type":"string"}},"observed":{"type":"object","properties":{"delegation_tools_visible":{"type":"array","items":{"type":"string"}},"team_enabled":{"type":"boolean"},"tool_count":{"type":"integer"}}} } }`
- **Permissions:** `workers:control` + `subagents:control`; feature gates `subagents`/`teamMode` for the relevant class. Tightening only; if request asks allow while current deny → error `policy_requires_new_worker` (with current policy in details). `allow` on already allow → success no-op. Enabling was validated at spawn requiring `subagents:control` + feature gates.
- **Native mapping:** managed worker: per-worker restriction disposer(s) + dynamic guard policy; Team state via `ctx.agentTeams.setEnabled(agent,false)`; verify with `ctx.tools.getAll(agent)`/`isEnabled`; on tighten: add deny restriction for class, update guard policy, set Team off; no need to dispose/recreate agent. `dsh_spawn` handles creation-time allow. Team-off is durable (`team/mode`); tasks are retained.
- **Behavior:** read if no changes; tighten `subagents:"deny"` → hide delegation tools & deny via guard; tighten `team_mode:"deny"` → set Team disabled and deny team tools; verification recorded. Cannot loosen; cannot change preset; closed worker → `worker_closed`; offline worker: update persisted policy; enforcement re-applied on resume via setup. Observed proof reflects live tool surface.
- **Errors:** `worker_not_found`, `worker_closed`, `policy_requires_new_worker`, `forbidden`, `invalid_arguments`.
- **Example:** `{"worker_id":"w_ab12cd34","subagents":"deny","team_mode":"deny"}` → `{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","policy":{"subagents":"deny","team_mode":"deny","enforcement":["restrict","guard","verify","team-off"],"delegation_tools_visible":[],"team_effective":false},"changed":["subagents","team_mode"],"observed":{"delegation_tools_visible":[],"team_enabled":false,"tool_count":17}}`.
- **Feasibility:** high for deny/read/Team-off; allow-at-spawn supported with standard preset; hardened preset disallows allow; policy is native-tool policy not Host security boundary (13 §6.3).


## 5. Workspace output tools

### 5.1 `dsh_get_changes`

- **Purpose:** inspect files changed by a worker's work (Git status/diff against a baseline or live DSH workspace-change summary) without modifying the repository.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},
    "include_patch":{"type":"boolean","default":false,"description":"Include bounded unified diff text per text file."},
    "max_files":{"type":"integer","minimum":1,"maximum":200,"default":50},
    "max_bytes":{"type":"integer","minimum":1024,"maximum":1048576,"default":100000,"description":"Total patch/text budget across files."},
    "path_prefix":{"type":"string","description":"Optional workspace-relative path prefix filter."}
  },"anyOf":[{"required":["worker_id"]},{"required":["session_id"]}]}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["session_id","source","files","truncated"],"properties":{
    "worker_id":{"type":["string","null"]},"session_id":{"type":"string"},"cwd":{"type":["string","null"]},
    "source":{"enum":["git","workspace_changes","snapshot","none"]},
    "baseline":{"type":["object","null"],"properties":{"commit":{"type":["string","null"]},"branch":{"type":["string","null"]},"captured_at":{"type":["string","null"]},"dirty_at_start":{"type":"boolean"}}},
    "files":{"type":"array","items":{"$ref":"#/$defs/ChangedFile"}},
    "stats":{"type":"object","properties":{"files_changed":{"type":"integer"},"additions":{"type":["integer","null"]},"deletions":{"type":["integer","null"]}}},
    "truncated":{"type":"boolean"},
    "notes":{"type":"array","items":{"type":"string"}}
  }}
  ```
  (`ChangedFile.status` values: `added|modified|deleted|renamed|untracked|unknown`; `patch` is null unless `include_patch` and text and within budget.)
- **Permissions:** `filesystem:read` + ownership; feature `filesystemAccess` must not be `"none"`. For unmanaged sessions: `conversations:read` + `existingConversations`.
- **Native mapping:** Git commands (`git status --porcelain=v1 -z`, `git diff --numstat/--name-status`, `git diff --no-ext-diff --unified=3`) via child process in worker cwd, read-only; baseline captured at spawn (`git rev-parse HEAD`, branch, `git status --porcelain` to flag pre-existing dirty files); fallback to `ctx.workspaceChanges.summary(sessionId, seq)` / `.diff(...)` while live (per-turn, memory only), plus plugin baseline manifest (path/size/mtime) where no Git. Worktree mode uses its worktree path and `baseCommit`.
- **Behavior:** read-only; never runs `git add`, `reset`, `stash`, or writes to the repo. For Git: lists working-tree changes and untracked files relative to cwd, comparing against baseline commit; pre-existing uncommitted changes at spawn are marked in `notes` and may appear as changes if still present (or exclude with baseline dirty snapshot — choose: note `dirty_at_start:true` and include only differences from HEAD; document that baseline is HEAD, not a snapshot of dirty files). `path_prefix` filters workspace-relative POSIX paths; reject absolute/`..` traversal. Patch includes only tracked diff (untracked files listed with patch null or synthesized from bounded read if include_patch? Keep patch null for untracked unless future). Binary/oversized files: patch null, status recorded. Budget shared across files; stop with `truncated:true`. Non-Git: `workspaceChanges` only while live; after restart source `"snapshot"`/`"none"`; notes explain limitations. Worktree: notes branch/base commit. No absolute paths outside worker cwd; `git` errors recorded in notes; never expose arbitrary files outside workspace.
- **Errors:** `worker_not_found`/`session_not_found`, `forbidden` (scope/feature), `invalid_arguments` (prefix escape), `git_unavailable` only if Git is required and fails? Prefer return source none + notes instead of failing when repo not Git; git command failure → tool error `changes_failed` only if repo detected but command fails unexpectedly.
- **Example:** `{"worker_id":"w_ab12cd34","include_patch":false,"max_files":20}` → `{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","cwd":"E:\\repo","source":"git","baseline":{"commit":"9e7a09…","branch":"main","captured_at":"2026-12-18T21:10:00Z","dirty_at_start":false},"files":[{"path":"src/auth.ts","status":"modified","additions":12,"deletions":4,"patch":null},{"path":"src/auth.test.ts","status":"untracked","additions":null,"deletions":null,"patch":null}],"stats":{"files_changed":2,"additions":12,"deletions":4},"truncated":false,"notes":["Untracked files have no patch unless added; patch is null."]}`.
- **Feasibility:** custom; Git path robust; native `workspaceChanges` live-only limitations documented in 16_WORKSPACE_ISOLATION.md. Windows Git path handling must be tested.

### 5.2 `dsh_get_artifacts`

- **Purpose:** list (and optionally read bounded text of) files a worker explicitly presented as deliverables, plus optional changed-file metadata.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},
    "include_content":{"type":"boolean","default":false},
    "include_changed":{"type":"boolean","default":false,"description":"Also list changed files as metadata-only entries (no content)."},
    "max_files":{"type":"integer","minimum":1,"maximum":100,"default":20},
    "max_bytes":{"type":"integer","minimum":1024,"maximum":2097152,"default":262144,"description":"Total content budget when include_content is true."}
  },"anyOf":[{"required":["worker_id"]},{"required":["session_id"]}]}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["session_id","artifacts","truncated"],"properties":{
    "worker_id":{"type":["string","null"]},"session_id":{"type":"string"},
    "artifacts":{"type":"array","items":{"$ref":"#/$defs/Artifact"}},
    "truncated":{"type":"boolean"},
    "notes":{"type":"array","items":{"type":"string"}}
  }}
  ```
- **Permissions:** `filesystem:read` + ownership; feature `filesystemAccess` must not be `"none"`; `include_content:true` requires feature `"unrestricted"` for presented files outside the worker's cwd; `"workspace"` reads only files whose canonical path is inside the worker cwd or worktree. For unmanaged sessions: `conversations:read` + `existingConversations`.
- **Native mapping:** session events `deliverables/presented` (`PresentedFile` entries; absolute paths + optional descriptions; appended on successful `present` tool results; plugin records from session log); path metadata via `fs.stat`/realpath; content via `ctx.fs` or `node:fs` bounded read; changed-file metadata via `dsh_get_changes` logic. `present` accepts absolute paths, including outside cwd — the feature gate decides whether to allow reading those.
- **Behavior:** artifacts are only files the worker explicitly presented (`present` tool) — not arbitrary workspace files; dedupe by canonical path preserving latest description; `include_changed:true` appends metadata entries for modified/untracked files with `kind:"file"`, `description:"changed file (not presented)"`; no content for those in v1. `include_content` reads only regular text-like UTF-8 files up to shared `max_bytes`; each entry gets `content`/`content_type`/`truncated`; binary/oversized gets content null + `content_type:"application/octet-stream"` + note. SHA-256 and size computed when content or metadata read; missing files `exists:false` (not an error). Symlinks resolved and containment enforced; path traversal denied. No archive/zip download in v1; content is text only. For worktree, presented absolute paths remain; containment relative to worktree cwd when workspace mode. `truncated:true` when max_files or max_bytes stops inclusion.
- **Errors:** `worker_not_found`/`session_not_found`, `forbidden` (scope/feature), `invalid_arguments`, `read_failed` (unexpected I/O).
- **Example:** `{"worker_id":"w_ab12cd34","include_content":true,"max_files":5,"max_bytes":65536}` → `{"worker_id":"w_ab12cd34","session_id":"session-1b2c…","artifacts":[{"path":"E:\\repo\\reports\\fix-summary.md","description":"Final fix summary","kind":"file","size_bytes":1842,"sha256":"…","exists":true,"content":"# Auth race fix\n…","content_type":"text/markdown","truncated":false}],"truncated":false,"notes":[]}`.
- **Feasibility:** custom; artifact declarations are native durable events; content reading/policy custom.

## 6. Provider and model tools

Provider **reads** are available to `providers:read` tokens; provider **writes** require `providers:manage` + feature `providerManagement` (both off/narrow by default). Writes apply only to pi-ai configurable routes in the `llm-pi-ai` providers dictionary (profile patch via `ctx.settings.mutate('llm-pi-ai', …)` with revision fencing); hard-coded DeepSeek routes (`deepseek-official`, `deepseek-account`) are read-only through these tools. No tool ever returns secret values. Full native evidence: 10_PROVIDER_MANAGEMENT.md, 11_MODEL_MANAGEMENT.md, 12_REASONING_CONFIGURATION.md.

### 6.1 `dsh_list_providers`

- **Purpose:** enumerate available/default routes and whether they are configurable.
- **Input schema:** `{ "type":"object","additionalProperties":false,"properties":{ "include_profiles":{"type":"boolean","default":false,"description":"Include non-secret profile fields for configurable pi-ai routes."} } }`
- **Output schema:**
  ```json
  { "type":"object","required":["providers","default"],"properties":{
    "providers":{"type":"array","items":{"type":"object","required":["id"],"properties":{
      "id":{"type":"string"},"label":{"type":["string","null"]},"kind":{"enum":["deepseek","pi_ai","other"]},
      "configurable":{"type":"boolean"},"configured":{"type":"boolean"},"status":{"enum":["available","error","dormant","unknown"]},
      "models_count":{"type":["integer","null"]},"error":{"type":["object","null"]},"profile":{"type":["object","null"]}
    }}},
    "default":{"type":["object","null"],"properties":{"provider":{"type":"string"},"model":{"type":"string"},"reasoning_effort":{"type":["string","null"]}}},
    "pricing_configured":{"type":"boolean"}
  }}
  ```
- **Permissions:** `providers:read`.
- **Native mapping:** `ctx.llm.listProviders()` + `ctx.llm.listConfigurableProviders()` (directory entries; route status/errors), `ctx.agentDefaultModel.currentSelection()`; for `include_profiles`, read `ctx.settings.describe({redactSecrets:true})` for `llm-pi-ai` and return the profile without credential values (apiKeyEnv name is a reference; include? Prefer omit `apiKeyEnv` to avoid revealing env names; include `apiKeyConfigured` boolean via `ctx.credentials.describe`). DeepSeek routes may expose configured model overrides? Keep read minimal: no full profiles for non-pi-ai.
- **Behavior:** read-only; no secrets; `configured` reflects adapter readiness; `kind:"deepseek"` for DeepSeek routes, `pi_ai` for llm-pi-ai routes, `other` otherwise; `label` from displayName/catalog. Default selection snapshot may be stale if default config changed; read live at call time.
- **Errors:** none beyond auth; provider errors appear per-entry.
- **Example:** `{}` → `{"providers":[{"id":"deepseek-account","label":"DeepSeek Account","kind":"deepseek","configurable":false,"configured":true,"status":"available","models_count":2,"error":null},{"id":"acme-gateway","label":"Acme Gateway","kind":"pi_ai","configurable":true,"configured":true,"status":"available","models_count":2,"error":null}],"default":{"provider":"deepseek-account","model":"deepseek-flash","reasoning_effort":"low"},"pricing_configured":false}`.
- **Feasibility:** high; API is public/internals mixed but read signatures verified.

### 6.2 `dsh_add_provider`

- **Purpose:** add a pi-ai-configurable provider route (optionally storing a write-only API key).
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"required":["route_id","profile"],"properties":{
    "route_id":{"type":"string","pattern":"^[a-z][a-z0-9-]{1,47}$","description":"Provider route key; must not already exist."},
    "profile":{"type":"object","description":"DSH llm-pi-ai provider profile: displayName?, apiKeyEnv?, api (openai-completions|openai-responses|anthropic-messages|google-generative-ai), baseURL, models[] (non-empty for custom routes), modelOverrides?, reasoning?, compat?, retryPolicy?, thinkingBudgets? … validated by installed DSH schema."},
    "api_key":{"type":"string","description":"Optional write-only secret. Requires profile.apiKeyEnv; stored via ctx.credentials.set(ref); never returned or logged."},
    "idempotency_key":{"type":"string"}
  }}
  ```
- **Output schema:** `{ "type":"object","required":["provider","changed"],"properties":{ "provider":{"type":"object","required":["id"],"properties":{"id":{"type":"string"},"label":{"type":["string","null"]},"configured":{"type":"boolean"},"kind":{"const":"pi_ai"}}},"credential":{"type":["object","null"],"properties":{"ref":{"type":"string"},"configured":{"type":"boolean"}}},"changed":{"const":true},"warning":{"type":["string","null"]} } }`
- **Permissions:** `providers:manage` + feature `providerManagement`; `api_key` also requires providers:manage (write-only).
- **Native mapping:** `ctx.settings.describe({redactSecrets:true})` to get `llm-pi-ai` descriptor + revision; reject existing route; `ctx.settings.mutate('llm-pi-ai', [{op:'set', path:['providers', route_id], value:profile}], expectedRevision)` (DSH validates full profile; custom routes need `api`, `baseURL`, non-empty `models`); optional `ctx.credentials.set(credentialRef(profile.apiKeyEnv), api_key)` write-only; rollback config by unsetting route if credential write fails. Do not write profile file directly.
- **Behavior:** only pi-ai adapter routes; `route_id` collision → `provider_exists`; invalid profile → `invalid_provider_profile` with DSH validation message (sanitized, no secrets); if `api_key` and no `apiKeyEnv` → `api_key_env_required`; never auto-create a credential reference. If credential ref already configured and `api_key` supplied, it overwrites the stored value (document); on credential failure attempt rollback of route; if rollback fails return `partial_failure` with details. No model requests are made. After success, emit `llm/adapters-updated`/`models-updated` (native behavior) and invalidate caches.
- **Errors:** `forbidden`, `provider_exists`, `invalid_provider_profile`, `api_key_env_required`, `credential_write_failed`, `partial_failure`, `settings_conflict`.
- **Example:** `{"route_id":"acme-gateway","profile":{"displayName":"Acme Gateway","api":"openai-completions","baseURL":"https://gateway.acme.example/v1","apiKeyEnv":"ACME_GATEWAY_API_KEY","models":[{"id":"acme-think","name":"Acme Think","contextWindow":262144}]},"api_key":"<WRITE_ONLY_SECRET>"}` → `{"provider":{"id":"acme-gateway","label":"Acme Gateway","configured":true,"kind":"pi_ai"},"credential":{"ref":"ACME_GATEWAY_API_KEY","configured":true},"changed":true,"warning":null}`.
- **Feasibility:** medium-high — `settings.mutate` is verified for the Models page; exposing arbitrary raw profile over MCP is custom and must validate/rollback carefully; only pi-ai routes.

### 6.3 `dsh_update_provider`

- **Purpose:** replace the profile of an existing pi-ai-configurable provider route (including models/reasoning levels), optionally updating its write-only API key.
- **Input schema:** same as `dsh_add_provider` but `route_id` must exist; optional `expected_revision`; `profile` is the complete replacement profile (read current via `dsh_list_providers({include_profiles:true})`). `api_key` optional write-only.
- **Output schema:** same shape as add, with `changed:true`, `previous_revision`/`revision` optional.
- **Permissions:** `providers:manage` + feature `providerManagement`.
- **Native mapping:** `ctx.settings.describe({redactSecrets:true})` → current `llm-pi-ai` revision and providers; reject built-in/non-pi-ai; `ctx.settings.mutate('llm-pi-ai', [{op:'set', path:['providers', route_id], value:profile}], expectedRevision)`; optional credential set; rollback route to previous profile on credential failure. DSH validates config before persistence; rejected writes leave prior profile.
- **Behavior:** full profile replacement, not deep merge (per DSH patch semantics); caller must include all desired fields; `api_key` never returned; credentials not deleted when omitted. Invalid profile → error with field diagnostics; route must be configurable pi-ai; changing route id unsupported (remove + add). If `api_key` provided and `profile.apiKeyEnv` absent → error. `expected_revision` mismatch → `settings_conflict`.
- **Errors:** `provider_not_found`, `unsupported_provider_kind`, `invalid_provider_profile`, `api_key_env_required`, `credential_write_failed`, `partial_failure`, `settings_conflict`, `forbidden`.
- **Example:** `{"route_id":"acme-gateway","profile":{…complete profile with new models/reasoningEfforts…},"expected_revision":"7"}` → `{"provider":{"id":"acme-gateway","label":"Acme Gateway","configured":true,"kind":"pi_ai"},"credential":null,"changed":true,"revision":"8","warning":null}`.
- **Feasibility:** medium-high; same dependencies/risks as add.

### 6.4 `dsh_remove_provider`

- **Purpose:** remove a pi-ai-configurable provider route; optionally delete a route-owned credential reference.
- **Input schema:** `{ "type":"object","additionalProperties":false,"required":["route_id"],"properties":{ "route_id":{"type":"string"}, "delete_credential":{"type":"boolean","default":false}, "restore_after_remove":{"type":"boolean","default":false}, "expected_revision":{"type":"string"}, "idempotency_key":{"type":"string"} } }`
- **Output schema:** `{ "type":"object","required":["removed","route_id"],"properties":{ "removed":{"type":"boolean"},"route_id":{"type":"string"},"already_absent":{"type":"boolean"},"credential":{"type":["object","null"],"properties":{"ref":{"type":"string"},"deleted":{"type":"boolean"},"kept":{"type":"boolean"},"error":{"type":["object","null"]}}},"warning":{"type":["string","null"]} } }`
- **Permissions:** `providers:manage` + feature `providerManagement`.
- **Native mapping:** read current pi-ai profile via redacted settings descriptor; reject built-ins/non-pi-ai; `ctx.settings.mutate('llm-pi-ai', [{op:'unset', path:['providers', route_id]}], expectedRevision)`; if `delete_credential:true` and profile declares `apiKeyEnv` → `ctx.credentials.unset(credentialRef(ref))` after config removal; never delete shared ambient env vars; only configurable route. If route already absent → success `removed:true, already_absent:true` (idempotent).
- **Behavior:** deleting the credential is irreversible and off by default; only the reference declared by that route is affected; other routes sharing it would lose it, so UI/docs warn. Config removal first; credential failure reported without undoing removal. Built-in DeepSeek routes cannot be removed (`unsupported_provider_kind`). Does not delete provider rows inserted by home patch (configEditor may refuse); return `read_only`/`provider_not_editable`.
- **Errors:** `provider_not_found`, `unsupported_provider_kind`, `read_only`, `settings_conflict`, `forbidden`, `credential_delete_failed`.
- **Example:** `{"route_id":"acme-gateway","delete_credential":false}` → `{"removed":true,"route_id":"acme-gateway","already_absent":false,"credential":{"ref":"ACME_GATEWAY_API_KEY","deleted":false,"kept":true,"error":null},"warning":"Credential reference retained; delete manually if no longer used."}`.
- **Feasibility:** medium-high; settings mutation + credential write; destructive opt-in.

### 6.5 `dsh_list_models`

- **Purpose:** enumerate models per provider with reasoning metadata and capabilities; optional discovery refresh for pi-ai routes (replaces `dsh_refresh_models`).
- **Input schema:** `{ "type":"object","additionalProperties":false,"properties":{ "provider":{"type":"string","description":"Optional provider route filter."}, "refresh":{"type":"boolean","default":false,"description":"Ask pi-ai discovery for current candidates without persisting; unsupported routes report refreshed:false."}, "include_reasoning":{"type":"boolean","default":true} } }`
- **Output schema:**
  ```json
  { "type":"object","required":["models","refreshed"],"properties":{
    "models":{"type":"array","items":{"type":"object","required":["provider","id"],"properties":{
      "provider":{"type":"string"},"id":{"type":"string"},"name":{"type":"string"},"description":{"type":["string","null"]},
      "input_modalities":{"type":"array","items":{"type":"string"}},
      "context_window":{"type":["integer","null"]},"default_max_tokens":{"type":["integer","null"]},
      "reasoning":{"type":["object","null"],"properties":{"efforts":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"name":{"type":["string","null"]},"description":{"type":["string","null"]}}}},"default_effort":{"type":["string","null"]}}},
      "system_prompt_update":{"type":["string","null"]},"tool_update":{"type":["string","null"]},"source":{"enum":["catalog","discovered"]}
    }}},
    "refreshed":{"type":"boolean"},
    "failures":{"type":"array","items":{"type":"object","properties":{"provider":{"type":"string"},"code":{"type":"string"},"message":{"type":"string"},"retryable":{"type":"boolean"}}}},
    "notes":{"type":"array","items":{"type":"string"}}
  }}
  ```
- **Permissions:** `providers:read` for catalog reads; `refresh:true` additionally requires `providers:manage` + feature `providerManagement` because discovery may contact provider endpoints with configured credentials.
- **Native mapping:** `ctx.llm.listProviders()`, `ctx.llm.listModels(provider)`, `ctx.llm.resolveModelInfo(provider, model)` (context/defaultMaxTokens/reasoning/input modalities/system/tool update). For `refresh:true`: call `ctx.llm.discoverModels('llm-pi-ai', {provider: routeId}, signal)` for configurable pi-ai routes (verify exact args; may require profile/baseURL/api; read 10); merge discovered candidates marked `source:"discovered"` without persisting; DeepSeek routes rely on native auto-refresh and are returned from current `listModels`; discovery unsupported → `failures` entry with code `discovery_unsupported`, not fatal. No network unless refresh.
- **Behavior:** no secrets; per-provider failures collected (e.g. missing credential, catalog error) rather than failing all; if `provider` filter unknown → `provider_not_found`. Model order follows adapter/catalog order. `reasoning.efforts` ordered least→greatest; `default_effort` may be null. `maxTokens` semantics differ: `default_max_tokens` is model/request default where adapter exposes; `context_window` from resolveModelInfo. `source` catalog|discovered. Does not change config or default model.
- **Errors:** `provider_not_found`, `forbidden` (refresh), `invalid_arguments`; per-provider failures in payload.
- **Example:** `{"provider":"deepseek-account"}` → `{"models":[{"provider":"deepseek-account","id":"deepseek-flash","name":"DeepSeek-V4.1-Flash","input_modalities":["text","image"],"context_window":1048576,"default_max_tokens":256000,"reasoning":{"efforts":[{"id":"off","name":"Off"},{"id":"low","name":"Low"},{"id":"high","name":"High"},{"id":"max","name":"Max"}],"default_effort":"high"},"source":"catalog"},{"provider":"deepseek-account","id":"deepseek-v4-pro","name":"DeepSeek-V4-Pro",…}],"refreshed":false,"failures":[],"notes":[]}`.
- **Feasibility:** read high; refresh discovery medium/unverified (exact `discoverModels` args and per-route use need implementation probe).

### 6.6 `dsh_get_model_capabilities`

- **Purpose:** exact model metadata and supported reasoning efforts before spawn/configuration.
- **Input schema:** `{ "type":"object","additionalProperties":false,"required":["provider","model"],"properties":{ "provider":{"type":"string"},"model":{"type":"string"} } }`
- **Output schema:**
  ```json
  { "type":"object","required":["provider","model","available"],"properties":{
    "provider":{"type":"string"},"model":{"type":"string"},"available":{"type":"boolean"},
    "name":{"type":["string","null"]},"description":{"type":["string","null"]},"input_modalities":{"type":"array","items":{"type":"string"}},
    "context_window":{"type":["integer","null"]},"default_max_tokens":{"type":["integer","null"]},
    "reasoning":{"type":["object","null"],"properties":{"efforts":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"name":{"type":["string","null"]},"description":{"type":["string","null"]}}}},"default_effort":{"type":["string","null"]}}},
    "system_prompt_update":{"type":["string","null"]},"tool_update":{"type":["string","null"]},
    "error":{"type":["object","null"]},"notes":{"type":"array","items":{"type":"string"}}
  }}
  ```
- **Permissions:** `providers:read`.
- **Native mapping:** `ctx.llm.resolveModelInfo(provider, model)` (validates/detaches metadata; errors `INVALID_MODEL_INFO`, `INVALID_MODEL_CONTEXT`, `INVALID_MODEL_MAX_TOKENS`, `INVALID_MODEL_REASONING`, unknown provider/model); no network.
- **Behavior:** read-only; if unknown/invalid, returns `available:false` with sanitized `error.code/message` and HTTP 200 tool result (not tool error) so orchestrator can react; provider lookup failure may be error. No native "tools support" or output-modality field exists — do not invent; `notes` says tool use is implicit and only input modalities are modelled. Reasoning efforts are adapter-owned and dynamic; for pi-ai can include custom ids/names. `system_prompt_update` in-history; `tool_update` in-history|addition-only. DeepSeek levels fixed; pi-ai custom levels per model.
- **Errors:** `invalid_arguments`; unknown route/model represented as `available:false`.
- **Example:** `{"provider":"deepseek-account","model":"deepseek-flash"}` → `{"provider":"deepseek-account","model":"deepseek-flash","available":true,"name":"DeepSeek-V4.1-Flash","input_modalities":["text","image"],"context_window":1048576,"default_max_tokens":256000,"reasoning":{"efforts":[{"id":"off","name":"Off"},{"id":"low","name":"Low"},{"id":"high","name":"High"},{"id":"max","name":"Max"}],"default_effort":"high"},"system_prompt_update":"in-history","tool_update":"addition-only","error":null,"notes":[]}`.
- **Feasibility:** high; exact reasoning discovery supported by `resolveModelInfo`; no native pricing/tools flag.


## 7. Pending interaction tools

Workers may call native `ask_user_question` (including plan-review or approval-intent questions) or trigger a tool approval. The InteractionBroker registers `ctx.on('user-questions/request', handler, {prepend:true})` and `ctx.on('approval/request', handler, {prepend:true})` at the root Host context, parks only requests from owned workers, runs the native answerer (`next()`) in the same race, and settles once with the first valid answer. `SessionState.pendingInput` is only a hint (it can contain stale forwarded UI events after MCP has already answered); the broker ledger / `dsh_list_requests` is authoritative. Full evidence, sequence diagrams and limits: 35_WORKER_QUESTIONS_AND_APPROVALS.md.

### 7.1 `dsh_list_requests`

- **Purpose:** list pending (or settled) worker questions and approval requests, with answerability and exact available answer shape.
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"properties":{
    "worker_id":{"type":"string"},"session_id":{"type":"string"},
    "kind":{"enum":["question","approval"],"description":"Optional filter; default both."},
    "status":{"type":"array","items":{"enum":["pending","answered","declined","expired","cancelled","conflict","all"]},"default":["pending"]},
    "limit":{"type":"integer","minimum":1,"maximum":200,"default":50},
    "cursor":{"type":"string"}
  }}
  ```
- **Output schema:**
  ```json
  { "type":"object","required":["requests","count","truncated","server_time"],"properties":{
    "requests":{"type":"array","items":{"$ref":"#/$defs/PendingRequest"}},
    "count":{"type":"integer"},"next_cursor":{"type":["string","null"]},"truncated":{"type":"boolean"},
    "server_time":{"type":"string","format":"date-time"}
  }}
  ```
- **Permissions:** `workers:read`, owned workers only (`workers:admin` sees all); no feature gate.
- **Native mapping:** broker parked table (authoritative pending records, answerability) merged with a bounded Session-log fold (`approval/asked` minus `approval/decided`; `ask_user_question` tool/call without settled result; timed `continued` state) for owned live sessions. `approval/asked` records carry toolName/callId/reason only (no tool arguments). No native "list pending requests" service.
- **Behavior:** rows come from the broker while live (richest); log-only rows have `payload.answerable:false` and `reason` (`answering_disabled | not_parked | too_large`). `PendingRequest.payload` shape:
  - Question: `{answerable, reason, presentation:"question"|"plan-review", questions:[{id, question, header?, detail?, options?:[{label, description?}], multi_select?}], intent?, timed, settled_by:"mcp"|"native_ui"|"timeout"|"cancel"|null, settled_at?, answers?:[{id, selected, custom?}], truncated?}`.
  - Approval: `{answerable, reason, source:"approval_request"|"question_intent", reason_text?, display_reason?, presentation?:"permission-question"|"approval", native_id?, subject?, questions?, intent?, settled_by, settled_at?, outcome?:"allowed-once"|"rejected"|"cancelled"|"unavailable", truncated?}`. Keys `native_id`, `subject`, `questions`, `intent` are optional enrichment (doc 35); only the core fields are required by this catalog.
  - `settled_by` is `"native_ui"` when the native answerer won the race; `"mcp"` for broker answers; `"timeout"`/`"cancel"` accordingly. `request_id` opaque (`req_<uuid>`), stable and never reused. Default pending only; `status:["all"]` returns retained settled rows within bounded retention. Owned workers only; unknown/other-token targets → `worker_not_found`/empty. Pending requests whose worker was unloaded are marked cancelled and not answerable.
- **Errors:** `invalid_arguments`; `worker_not_found`/`session_not_found` only for explicit single selector missing; otherwise empty list/filtered.
- **Example:** `{"worker_id":"w_ab12cd34"}` → `{"requests":[{"request_id":"req_5a4b…","kind":"question","worker_id":"w_ab12cd34","session_id":"session-1b2c…","tool_call_id":"call_9","tool_name":"ask_user_question","created_at":"2026-12-18T21:12:00Z","expires_at":"2026-12-18T21:22:00Z","status":"pending","payload":{"answerable":true,"reason":null,"presentation":"question","questions":[{"id":"mode","question":"Which mode?","options":[{"label":"Fast"},{"label":"Safe"}]}],"timed":false,"settled_by":null}}],"count":1,"next_cursor":null,"truncated":false,"server_time":"2026-12-18T21:12:05Z"}`.
- **Feasibility:** custom broker + native waterfall listeners; medium-high; ordering/forwarded-event ghost caveats in doc 35.

### 7.2 `dsh_answer_request`

- **Purpose:** answer one pending owned-worker question or approval request; first valid answer between MCP and native UI wins. Approvals are opt-in and grant only this request (`allowed-once`).
- **Input schema:**
  ```json
  { "type":"object","additionalProperties":false,"required":["request_id"],"properties":{
    "request_id":{"type":"string","pattern":"^req_[a-z0-9]{6,64}$"},
    "answers":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["id","selected"],"properties":{
      "id":{"type":"string"},"selected":{"type":"array","items":{"type":"string"},"uniqueItems":true},"custom":{"type":"string","maxLength":4000}
    }}},
    "decision":{"enum":["allow","deny"]},
    "idempotency_key":{"type":"string"}
  }}
  ```
  - **Question kind** (`kind:"question"`; plain `ask_user_question` and `intent.kind === "plan-review"`): pass `answers` only; exactly one item per question id, no duplicates/missing/extra; `selected` labels must be offered options; single-select → at most one selected label, or `custom` with empty `selected`; multi-select → subset of offered labels + optional `custom`; `{id, selected:[]}` with no `custom` is an explicit skip. Passing `decision` on a question → `invalid_arguments`. This kind requires only `questionAnswers` gate and `workers:control`.
  - **Approval kind** (`kind:"approval"`; both native `approval/request` and `user-questions/request` questions with `intent.kind === "approval"`, e.g. CUA app access/system input): pass `decision` only — `"allow"` maps to native `allowed-once` (for intent questions, broker supplies `{answers:[{id, selected:[intent.approve]}]}`), `"deny"` maps to `rejected` (intent.reject). **Never pass `answers`**; `intent.remember.*` ("Always allow/deny") labels are never selectable over MCP. No persistent grant exists. These require `approvals:answer` scope + `permissions.approvalResponses`.
- **Output schema:**
  ```json
  { "type":"object","required":["request_id","kind","status","settled_by","settled_at"],"properties":{
    "request_id":{"type":"string"},"kind":{"enum":["question","approval"]},
    "status":{"enum":["answered","declined"]},"settled_by":{"const":"mcp"},"settled_at":{"type":"string","format":"date-time"},
    "outcome":{"enum":["allowed-once","rejected"]},
    "answers":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"selected":{"type":"array","items":{"type":"string"}},"custom":{"type":["string","null"]}}}}
  }}
  ```
- **Permissions:** `workers:control` + ownership. Plain question kind: feature gate `permissions.questionAnswers` (default **true**). Approval kind (including approval-intent questions): additionally token scope `approvals:answer` **and** feature gate `permissions.approvalResponses` (default **false**). `workers:admin` may answer for other owners only when scopes permit.
- **Native mapping:** `InteractionBroker` resolves the parked pending promise created by its `user-questions/request` / `approval/request` waterfall handler. There is **no native settle-by-id API** for live blocking requests. Question answers resolve with the native answer object (`{answers:[{id, selected, custom?}]}`); approvals resolve with native `allowed-once`/`rejected`; approval-intent questions resolve via the offered approve/reject label. The native UI forwarder (`next()`) runs concurrently; broker uses Promise.race + single-settle guard. Approval policy `never` rejects before the waterfall, so the broker never sees or bypasses it; only `ask` requests reach it.
- **Behavior:** validates shape against the parked request before settling; first valid answer wins. Success returns receipt. If already settled/expired/not held by this broker → `request_conflict` error with `details.current_status` and `details.settled_by` (do not fabricate a row status; `conflict` is reserved). Unknown/not owned → `request_not_found` (no existence oracle). Log-only/unanswerable rows → `request_not_answerable` (e.g. feature gate off, not parked, too large; includes reason). Idempotency key returns stored receipt for same args. Broker ceiling `interaction.answerTimeoutMs` default 600000 (10 min, 0 = native indefinite); on expiry approval resolves `unavailable` (fail closed), question rejects `ASK_TIMED_OUT`/tool error; a timed question may remain answerable natively as `continued` (broker does not claim it). Turn cancel or worker close/unload aborts parked promises promptly (question → aborted, approval → cancelled/unavailable) and marks rows cancelled. `dsh_cancel` only calls native agent cancel; broker cleanup follows signal. No auto-approval ever.
- **Errors:** `request_not_found`, `request_not_answerable`, `request_conflict`, `invalid_arguments`, `forbidden` (scope/feature/ownership), `idempotency_conflict`, `cancelled`.
- **Example (question):** `{"request_id":"req_5a4b…","answers":[{"id":"mode","selected":["Safe"]}]}` → `{"request_id":"req_5a4b…","kind":"question","status":"answered","settled_by":"mcp","settled_at":"2026-12-18T21:12:06Z","answers":[{"id":"mode","selected":["Safe"],"custom":null}]}`.
- **Example (approval):** `{"request_id":"req_6b5c…","decision":"allow"}` → `{"request_id":"req_6b5c…","kind":"approval","status":"answered","settled_by":"mcp","settled_at":"2026-12-18T21:13:00Z","outcome":"allowed-once"}`.
- **Feasibility:** supported through native waterfall interception + root listener ordering; internal/unstable (no settle-by-id service; forwarded Remote event ghost persists after MCP wins a legacy blocking question/approval; approval requests lack tool arguments). Approval answers default off; questions default on. Implementation and tests detailed in 35_WORKER_QUESTIONS_AND_APPROVALS.md.

## 8. Tool-by-tool implementation priority

| Priority | Tools | Why |
|---|---|---|
| P0 vertical slice | `dsh_get_status`, `dsh_get_capabilities`, `dsh_spawn`, `dsh_send_message`, `dsh_wait`, `dsh_status`, `dsh_result`, `dsh_cancel`, `dsh_close`, `dsh_list_workers`, `dsh_set_model`, `dsh_set_reasoning`, `dsh_set_subagent_policy` | Core orchestration, policy, per-worker config; proves the architecture end to end. |
| P1 management | `dsh_list_projects`, `dsh_create_project`, `dsh_open_project`, `dsh_list_sessions`, `dsh_get_session`, `dsh_get_history`, `dsh_batch`, `dsh_get_usage`, `dsh_get_logs`, `dsh_get_changes`, `dsh_get_artifacts` | Native project/session integration, batch DAG, observability, review workflow. |
| P2 admin & interaction | `dsh_get_settings`, `dsh_update_settings`, `dsh_list_providers`, `dsh_list_models`, `dsh_get_model_capabilities`, `dsh_add_provider`, `dsh_update_provider`, `dsh_remove_provider`, `dsh_list_requests`, `dsh_answer_request` | Sensitive, opt-in surfaces; provider writes and approvals require explicit scopes/features and the most adversarial tests. |

Cross-cutting contracts: for each tool, schemas in this document are normative; errors in 24_ERROR_HANDLING_AND_RECOVERY.md; auth in 20_AUTHENTICATION_AND_SECURITY.md; lifecycle/timeouts in 15_PARALLEL_EXECUTION.md and 19_SERVER_LIFECYCLE.md; examples in ../examples/MCP_TOOL_EXAMPLES.md.

### Implementation notes · 2026-12-18

The first Windows build narrows provider writes to HTTPS or local HTTP and a unique route-owned credential reference DSH_SWARM_<ROUTE_NORMALIZED>_API_KEY. Existing shared refs, credential redirection and arbitrary headers are rejected. See §9 for access to native chats. Artifact reads remain contained even with the unrestricted setting. The SDK lists tools according to grant and gate, so a client may see fewer than 40 tools. Request receipts are process-local. Do not assume retry deduplication for arbitrary mutating calls.

## 9. Native administration extension (2026-12-18, rc.4)

Owner-requested extension to the original 34 tools. All new scopes are opt-in. The existingConversations gate and conversations:read allow dsh_list_sessions(scope=all), dsh_get_session and dsh_get_history by session_id for native top-level chats. Managed worker ownership still applies. Writes also require conversations:control. Native messages run with the conversation’s own permissions, potentially full access. The projectDeletion gate controls removal. Harness settings require harnessSettings, and settingsWrite for changes. Reject stale revisions, secret fields, provider routes and changes to this plugin through generic settings.

### 9.1 `dsh_delete_project`

- **Purpose:** Remove a workspace registration by ID. Keep files and session logs. Returns removed and project_id.
- **Permissions:** `projects:delete`
- **Input schema:**

```json
{"type":"object","additionalProperties":false,"properties":{"project_id":{"type":"string","minLength":1,"maxLength":256}},"required":["project_id"]}
```

### 9.2 `dsh_rename_conversation`

- **Purpose:** Rename an existing native chat. Returns session_id and title.
- **Permissions:** `conversations:control`
- **Input schema:**

```json
{"type":"object","additionalProperties":false,"properties":{"session_id":{"type":"string","minLength":1,"maxLength":256},"title":{"type":"string","minLength":1,"maxLength":256}},"required":["session_id","title"]}
```

### 9.3 `dsh_archive_conversation`

- **Purpose:** Archive or restore a native chat without stopping activity. Returns session_id and archived.
- **Permissions:** `conversations:control`
- **Input schema:**

```json
{"type":"object","additionalProperties":false,"properties":{"session_id":{"type":"string","minLength":1,"maxLength":256},"archived":{"type":"boolean"}},"required":["session_id","archived"]}
```

### 9.4 `dsh_prompt_conversation`

- **Purpose:** Queue text in a native chat using its own permissions. Returns accepted and request_id. Poll dsh_get_history for replies.
- **Permissions:** `conversations:control`
- **Input schema:**

```json
{"type":"object","additionalProperties":false,"properties":{"session_id":{"type":"string","minLength":1,"maxLength":256},"message":{"type":"string","minLength":1,"maxLength":100000},"idempotency_key":{"type":"string","minLength":1,"maxLength":128}},"required":["session_id","message"]}
```

### 9.5 `dsh_describe_harness_settings`

- **Purpose:** List settings namespaces, or read a namespace including revision and safe values. Protected namespaces expose metadata only.
- **Permissions:** `harness:read`
- **Input schema:**

```json
{"type":"object","additionalProperties":false,"properties":{"namespace":{"type":"string","minLength":1,"maxLength":256}},"required":[]}
```

### 9.6 `dsh_update_harness_settings`

- **Purpose:** Apply native set or unset operations by field path. Returns namespace and revision.
- **Permissions:** `harness:manage`
- **Input schema:**

```json
{"type":"object","additionalProperties":false,"properties":{"namespace":{"type":"string","minLength":1,"maxLength":256},"expected_revision":{"type":"integer","minimum":0},"operations":{"type":"array","minItems":1,"maxItems":50,"items":{"type":"object","additionalProperties":false,"required":["op","path"],"properties":{"op":{"enum":["set","unset"]},"path":{"type":"array","minItems":1,"maxItems":12,"items":{"type":"string","minLength":1,"maxLength":256}},"value":{}}}}},"required":["namespace","expected_revision","operations"]}
```


### Owner default update · 2026-12-18

New local installs enable all feature switches under Access permissions. New tokens default to every current scope. Explicit scope lists and saved grants remain authoritative. Server switches can still block a granted feature. File access defaults to workspace. Listener activation, LAN, worker delegation and automatic approvals remain separate decisions.

### Native provider lifecycle · rc.4

For a configured custom provider, dsh_list_models with provider and refresh:true requests native discovery and returns candidates without changing the catalog. dsh_remove_provider with restore_after_remove:true temporarily unregisters and restores an unchanged user route using revision checks. This mode never deletes credentials and refuses redacted profiles. Avoid concurrent settings edits.
