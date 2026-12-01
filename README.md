# MCP with Claude (Node.js): Agent + MCP Client + MCP Server

**Crytonix AI Workshop** · Instructor / Author: **Keerthivasan**

The customer-support agent from the *AI Agent with Claude* class, rebuilt on the
**Model Context Protocol (MCP)**. The tools no longer live inside the agent: they live in a
separate **MCP server**, and the agent reaches them through an **MCP client**.

![Architecture](architecture.png)

---

## What changed from the AI Agent class

| | AI Agent class (`tools.js`) | This example (MCP) |
|---|---|---|
| Where tools live | Inside the agent's code | In a separate MCP server process |
| How the agent learns the tools | Hard-coded array | `tools/list` at runtime |
| How a tool is called | `runTool()` function call | `tools/call` over JSON-RPC (stdio) |
| Who else can use the tools | Nobody | Any MCP host: Claude Desktop, Claude Code, VS Code… |
| The agent loop | Think → Act → Observe | **Exactly the same** |

## The three pieces

| Piece | File | Job |
|---|---|---|
| **MCP server** | `mcp-server/orders-server.js` | Wraps the orders "database". Exposes 3 tools, 1 resource, 1 prompt |
| **MCP client** | `mcp-client.js` | Connects, discovers tools, translates them for Claude, calls them, blocks unknown tool names |
| **Agent** | `agent.js` | Claude + the ReAct loop. Gets its tools from the MCP client |

### What the server exposes

| Type | Name | Controlled by | Notes |
|---|---|---|---|
| Tool | `get_order_status` | Model | `order_id` must match `A` + 4 digits (zod regex) |
| Tool | `get_refund_policy` | Model | No input |
| Tool | `create_support_ticket` | Model | `priority` is an enum; writes to `tickets.jsonl` |
| Resource | `policy://refund` | Application | Read-only policy text |
| Prompt | `refund-request` | User | Template: "I want a refund for order …" |

## Files

| File | What it shows |
|---|---|
| `mcp-server/orders-server.js` | MCP server: `McpServer`, `registerTool`, `registerResource`, `registerPrompt`, `serveStdio` |
| `mcp-server/data.js` | Fake orders + refund policy (same data as the AI Agent class) |
| `mcp-client.js` | `McpToolClient`: `connect()`, `toClaudeTools()`, `callTool()` with a guard against unknown tools, `close()` |
| `client-demo.js` | The client **without any LLM**: proves the plumbing works |
| `agent.js` | Agent loop with Claude, tools discovered over MCP |
| `mock-claude.js` | Offline stand-in for Claude (`MOCK_LLM=true`). MCP still runs for real |
| `server.js` + `public/index.html` | Web UI: chat on the left, live MCP requests/results on the right |
| `.mcp.json` | Project config so **Claude Code** can use the same server |
| `mcp-config.example.json` | Snippet for **Claude Desktop**'s `claude_desktop_config.json` |

## Run it

Requires **Node.js 20+**.

```bash
npm install
cp .env.example .env        # Windows: copy .env.example .env
# add your ANTHROPIC_API_KEY in .env  (or set MOCK_LLM=true to run offline)

npm run client                              # 1. MCP client only, no LLM
npm start                                   # 2. agent, default question (terminal)
node agent.js "Can I return order A1003?"   #    your own question
npm run demo                                #    3 questions, 3 different paths
npm run ui                                  # 3. web UI → http://localhost:3000
npm run inspect                             # 4. MCP Inspector (official debugging UI)
```

### Suggested teaching order

1. **`npm run client`**: no AI at all. Students see `tools/list`, a successful `tools/call`,
   an `isError` result, a schema rejection, a blocked unknown tool, a resource and a prompt.
2. **`npm start`**: the same loop as the Agents class, but every tool call goes over MCP.
3. **`npm run ui`**: the right panel shows the actual JSON-RPC request for each call.
4. **Claude Desktop / Claude Code**: plug the *same* server into another host. Nothing changes in the server.

### Sample output: `npm run client`

```
1) CONNECT + tools/list
   • get_order_status: Look up ONE order by its ID.
   • get_refund_policy: Returns the store refund policy.
   • create_support_ticket: Create a ticket for the human support team.

3) tools/call with a wrong ID (A9999) -> error the model can act on
   isError: true
   No order found with ID A9999. Ask the customer to double-check the order ID.

4) Invented argument: { order_id: "my last order" } -> rejected by the schema
   isError: true
   Input validation error: Invalid arguments for tool get_order_status: order_id: Order IDs look like A1001

5) Phantom tool: refund_order -> rejected by the client guard
   isError: true
   Unknown tool "refund_order". Available tools: get_order_status, get_refund_policy, create_support_ticket.
```

### Sample output: `npm start`

```
👤 Customer: Refund please for order A1001

🔌 MCP tools discovered: get_order_status, get_refund_policy, create_support_ticket

🔧 Step 1: tools/call get_order_status({"order_id":"A1001"})
   ↳ {"order_id":"A1001","item":"Wireless Mouse","amount":1299,"status":"delivered","deliveredDaysAgo":3}
🔧 Step 2: tools/call get_refund_policy({})
   ↳ {"windowDays":30,"rules":[...]}
🔧 Step 3: tools/call create_support_ticket({"order_id":"A1001","reason":"Refund request for Wireless Mouse","priority":"medium"})
   ↳ {"success":true,"ticket_id":"T486452", ...}

🤖 Agent: Good news! Order A1001 (Wireless Mouse, ₹1299) is within the 30-day window. I've raised ticket T486452 ...
```

Lines starting with `[orders-server]` are the server's own logs. They go to **stderr**,
because in a stdio server **stdout is the protocol pipe**.

### Web UI

![UI](ui_screenshot.png)

- **Think** (purple): Claude decides and returns `tool_use`
- **MCP request** (orange): the JSON-RPC `tools/call` the client sends to the server
- **MCP result** (green): the server's answer, passed back to Claude as `tool_result`
- **isError** (red): the server or the client guard rejected the call, and Claude sees why

## Use the same server from other hosts

**Claude Code:** open a terminal in this folder and run `claude`. It reads `.mcp.json` and asks
you to approve the `crytonix-orders` server. Then ask: *"What's the status of order A1002?"*

**Claude Desktop:** Settings → Developer → Edit Config. Copy the `mcpServers` block from
`mcp-config.example.json` into `claude_desktop_config.json`, fix the absolute path, and restart Claude Desktop.

**MCP Inspector:** `npm run inspect` opens a browser UI where you can call each tool by hand.

## How the agent talks to MCP (the key code)

```js
// mcp-client.js - translate MCP tools into Claude's format (3 lines)
const { $schema, ...input_schema } = t.inputSchema;
return { name: t.name, description: t.description, input_schema };

// agent.js - inside the loop, every tool_use becomes an MCP tools/call
const result = await client.callTool(block.name, block.input);
toolResults.push({ type: 'tool_result', tool_use_id: block.id,
                   content: [{ type: 'text', text }], is_error: Boolean(result.isError) });
```

## Defences against tool hallucinations in this project

| Failure | Defence | Where |
|---|---|---|
| Phantom tool (`refund_order`) | Client refuses names not in `tools/list` and replies with the real list | `mcp-client.js` |
| Invented arguments (`"my last order"`) | zod regex / enum / min-max, checked before the handler runs | `orders-server.js` |
| Unknown order | `isError: true` + a hint on what to do next | `orders-server.js` |
| Ticket for a non-existent order | Server re-checks the order before writing | `orders-server.js` |
| Fake result ("refund issued!") | System prompt: only claim what a tool result shows | `agent.js` |
| Runaway loop | `MAX_STEPS = 8` | `agent.js` |

## Key points to remember

1. **The LLM never talks to the MCP server.** Claude returns `tool_use`; the MCP client sends `tools/call`.
2. **One client per server.** Add a second server = add a second `McpToolClient`.
3. **Never `console.log` in a stdio server.** stdout carries JSON-RPC; log with `console.error`.
4. **Tool descriptions and schemas are prompts.** Strict schemas stop invented arguments.
5. **Errors are data** (`isError: true`), so Claude can recover instead of guessing.
6. **Always `close()` the client**, or the server child process keeps running.

## Try it (class exercises)

1. Add a `cancel_order` tool to the **server only**. Restart and ask "Cancel order A1002".
   The agent picks it up via `tools/list` with **no change** to `agent.js`.
2. Ask "Refund my last order please" (no ID). Does Claude ask for the ID or invent one?
3. Make the description of `get_order_status` vague ("Gets data"). What changes?
4. Connect the server to Claude Desktop or Claude Code and ask the same questions there.
5. Stretch: serve the same tools over **Streamable HTTP** with Express so a whole team can share one server.

## SDK version note

This project uses the MCP TypeScript SDK **v2** (`@modelcontextprotocol/server`,
`@modelcontextprotocol/client`), which implements the **2026-07-28** MCP spec.
Older tutorials use v1 (`@modelcontextprotocol/sdk`). The concepts (`McpServer`, `registerTool`,
`Client`, `listTools`, `callTool`) are the same; only the package names and imports differ.

---
*Crytonix AI Workshop · Instructor / Author: Keerthivasan*
