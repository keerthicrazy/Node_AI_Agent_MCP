/**
 * Crytonix AI Workshop - MCP with Claude (Node.js)
 * Instructor / Author: Keerthivasan
 *
 * agent.js - the AGENT (the host's brain): Claude + the ReAct loop.
 *
 * Same loop as the "AI Agent with Claude" class. ONE thing changed:
 *
 *   Before (tools.js)   tools were hard-coded inside the agent
 *   Now   (MCP)         tools are DISCOVERED from an MCP server at runtime
 *                       and every call travels over MCP (tools/call)
 *
 *     ┌──────────┐  messages+tools  ┌────────┐
 *     │  agent   │ ───────────────► │ Claude │
 *     │  (host)  │ ◄─────────────── │  LLM   │  tool_use
 *     └────┬─────┘                  └────────┘
 *          │ callTool()
 *     ┌────▼──────┐  JSON-RPC/stdio ┌───────────────┐
 *     │MCP client │ ──────────────► │ orders server │ ──► orders data
 *     └───────────┘ ◄────────────── └───────────────┘
 *
 * Usage:
 *   node agent.js "I want a refund for order A1001"   (command line)
 *   npm run ui                                         (web UI, see server.js)
 */

import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import { fileURLToPath } from 'node:url';
import { McpToolClient, contentToText } from './mcp-client.js';
import { mockClaude } from './mock-claude.js';

export const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
export const MOCK_LLM = (process.env.MOCK_LLM || 'false').toLowerCase() === 'true';
const MAX_STEPS = 8; // harness guardrail: an agent must always have a stop condition

const SYSTEM_PROMPT = `You are a friendly customer-support agent for Crytonix Store.
- Always check the order with get_order_status before answering about it.
- Check get_refund_policy before promising or refusing a refund.
- If the customer is eligible for a refund, create a support ticket and share the ticket ID.
- Only claim something happened if a tool result shows it. Never invent order IDs or ticket IDs.
- Amounts are in INR. Keep the final answer short and clear.`;

// ------------------------------------------------------------------
// One shared MCP connection for the whole process (connect once, reuse)
// ------------------------------------------------------------------
let mcp = null;
let claudeTools = [];

export async function getMcp() {
  if (!mcp) {
    mcp = new McpToolClient();
    await mcp.connect();                 // starts the server + tools/list
    claudeTools = mcp.toClaudeTools();   // MCP schema -> Claude tool format
    console.log("Schema Tools :: "+ JSON.stringify(claudeTools));
  }
  return mcp;
}

export async function closeMcp() {
  if (mcp) await mcp.close();
  mcp = null;
}

// One "think" step: ask Claude (or the offline mock) what to do next
async function callClaude(messages) {
  if (MOCK_LLM) return mockClaude(messages);

  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
  return client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: SYSTEM_PROMPT,
    tools: claudeTools, // <- came from the MCP server, not from our code
    messages,
  });
}

/**
 * Run the agent for one customer question.
 * onEvent(event) is called at every step so a CLI or the web UI can show progress:
 *   { type: 'mcp_tools', tools }                     tools discovered via tools/list
 *   { type: 'thinking', step }                       Claude is deciding
 *   { type: 'text', step, text }                     Claude's reasoning text
 *   { type: 'tool_call', step, name, input, rpc }    Claude asked for a tool; rpc = the MCP request
 *   { type: 'tool_result', step, name, text, isError } MCP server answered
 *   { type: 'final', step, answer }                  Claude is done
 *   { type: 'stopped', step }                        MAX_STEPS guardrail hit
 */
export async function runAgent(userQuestion, onEvent = () => {}) {
  const client = await getMcp();
  onEvent({ type: 'mcp_tools', tools: client.tools.map((t) => t.name) });

  // The conversation is the agent's memory for this task
  const messages = [{ role: 'user', content: userQuestion }];

  for (let step = 1; step <= MAX_STEPS; step++) {
    // 1. THINK - Claude decides: answer now, or use a tool?
    onEvent({ type: 'thinking', step });
    const response = await callClaude(messages);
    messages.push({ role: 'assistant', content: response.content });

    // 2. DONE? - no tool requested means Claude has its final answer
    if (response.stop_reason !== 'tool_use') {
      const answer = response.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      onEvent({ type: 'final', step, answer });
      return answer;
    }

    // 3. ACT - send every tool call to the MCP server
    const toolResults = [];
    for (const block of response.content) {
      if (block.type === 'text' && block.text.trim()) onEvent({ type: 'text', step, text: block.text.trim() });
      if (block.type !== 'tool_use') continue;

      const rpc = { jsonrpc: '2.0', method: 'tools/call', params: { name: block.name, arguments: block.input } };
      onEvent({ type: 'tool_call', step, name: block.name, input: block.input, rpc });

      const result = await client.callTool(block.name, block.input); // <- MCP tools/call
      console.log("Tool Result :: "+ JSON.stringify(result));
      const text = contentToText(result);
      console.log(" JSON to Text :: "+ JSON.stringify(text));
      onEvent({ type: 'tool_result', step, name: block.name, text, isError: Boolean(result.isError) });

      toolResults.push({
        type: 'tool_result',
        tool_use_id: block.id,                    // links the result to Claude's request
        content: [{ type: 'text', text }],
        is_error: Boolean(result.isError),        // errors go back as data, so Claude can recover
      });
    }

    // 4. OBSERVE - results go back to Claude; it decides the next step
    messages.push({ role: 'user', content: toolResults });
  }

  onEvent({ type: 'stopped', step: MAX_STEPS });
  return null;
}

// ------------------------------------------------------------------
// Command-line mode (only when you run `node agent.js`)
// ------------------------------------------------------------------
function printEvent(e) {
  if (e.type === 'mcp_tools') console.log(`🔌 MCP tools discovered: ${e.tools.join(', ')}\n`);
  if (e.type === 'text') console.log(`💭 Thinking: ${e.text}`);
  if (e.type === 'tool_call') console.log(`🔧 Step ${e.step}: tools/call ${e.name}(${JSON.stringify(e.input)})`);
  if (e.type === 'tool_result') console.log(`   ↳ ${e.isError ? '❌ ' : ''}${e.text}`);
  if (e.type === 'final') console.log(`\n🤖 Agent: ${e.answer}\n\n(finished in ${e.step} step${e.step > 1 ? 's' : ''})`);
  if (e.type === 'stopped') console.log(`⚠️  Stopped after ${e.step} steps without a final answer.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const question = process.argv.slice(2).join(' ') || 'Hi, I want a refund for order A1001. The mouse is not working after a month.';
  console.log(`\n👤 Customer: ${question}\n`);
  try {
    await runAgent(question, printEvent);
  } catch (err) {
    console.error('Agent failed:', err.message);
    process.exitCode = 1;
  } finally {
    await closeMcp(); // stop the MCP server process
  }
}
