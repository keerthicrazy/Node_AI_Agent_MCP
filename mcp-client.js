/**
 * Crytonix AI Workshop - MCP with Claude (Node.js)
 * Instructor / Author: Keerthivasan
 *
 * mcp-client.js - the MCP CLIENT.
 *
 * Lives inside the host (our agent). One client = one connection to one server.
 * Its five jobs:
 *   1. Connect    start the server process (stdio) and open the pipe
 *   2. Discover   tools/list  -> cache names, descriptions, JSON schemas
 *   3. Translate  MCP tool schema -> Claude's tool format (3 lines!)
 *   4. Call       tools/call with the arguments Claude chose, return the result
 *   5. Guard      reject tool names the server never offered (phantom tools)
 *
 * The LLM never talks to the server. This client does, every time.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SERVER = path.join(HERE, 'mcp-server', 'orders-server.js');

export class McpToolClient {
  /**
   * @param {object} opts
   * @param {string} opts.command  program that starts the server (default: node)
   * @param {string[]} opts.args   arguments (default: our orders server)
   */
  constructor({ command = process.execPath, args = [DEFAULT_SERVER] } = {}) {
    this.client = new Client({ name: 'crytonix-agent', version: '1.0.0' });
    this.transport = new StdioClientTransport({ command, args, stderr: 'inherit' });
    this.tools = []; // cached result of tools/list
  }

  // 1. CONNECT + 2. DISCOVER
  async connect() {
    await this.client.connect(this.transport);
    const { tools } = await this.client.listTools();
    this.tools = tools;
    console.log(" Discover Tools :: "+ JSON.stringify(tools));
    return tools;
  }

  // 3. TRANSLATE: MCP tool -> Claude (Anthropic Messages API) tool
  //    Switch LLM provider? Only this mapping changes. The server stays the same.
  toClaudeTools() {
    return this.tools.map((t) => {
      const { $schema, ...input_schema } = t.inputSchema; // drop the JSON Schema dialect tag; Claude only needs the schema
      return { name: t.name, description: t.description, input_schema };
    });
  }

  // 4. CALL + 5. GUARD
  async callTool(name, args = {}) {
    // Guard against a hallucinated (phantom) tool: never forward an unknown name.
    if (!this.tools.some((t) => t.name === name)) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Unknown tool "${name}". Available tools: ${this.tools.map((t) => t.name).join(', ')}.`,
          },
        ],
      };
    }
    try {
      return await this.client.callTool({ name, arguments: args });
    } catch (err) {
      // Protocol-level failure (bad arguments, server crash...) -> give it back as data
      return { isError: true, content: [{ type: 'text', text: `Tool call failed: ${err.message}` }] };
    }
  }

  // Extras: the other two server primitives
  listResources() {
    return this.client.listResources();
  }
  readResource(uri) {
    return this.client.readResource({ uri });
  }
  listPrompts() {
    return this.client.listPrompts();
  }
  getPrompt(name, args) {
    return this.client.getPrompt({ name, arguments: args });
  }

  // Always close: otherwise the server child process keeps running
  async close() {
    await this.client.close();
  }
}

// Turn MCP content blocks into plain text (for logs, the UI, or the mock LLM)
export function contentToText(result) {
  return (result.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}
