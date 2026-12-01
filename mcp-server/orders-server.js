#!/usr/bin/env node
/**
 * Crytonix AI Workshop - MCP with Claude (Node.js)
 * Instructor / Author: Keerthivasan
 *
 * mcp-server/orders-server.js - the MCP SERVER.
 *
 * It wraps one system (the Crytonix orders "database") and exposes it in
 * MCP's standard shape, so ANY MCP host can use it: our own agent,
 * Claude Desktop, Claude Code, VS Code, Cursor...
 *
 *   Tools      (model-controlled)       get_order_status, get_refund_policy, create_support_ticket
 *   Resource   (application-controlled) policy://refund
 *   Prompt     (user-controlled)        refund-request
 *
 * Transport: stdio. The host starts this file as a child process and talks
 * to it over stdin/stdout using JSON-RPC 2.0.
 *
 *   ⚠️  stdout is the protocol pipe. NEVER console.log() in an stdio server:
 *       it corrupts the JSON-RPC stream. Log to stderr (console.error) instead.
 *
 * Run on its own (for Claude Desktop / MCP Inspector):
 *   node mcp-server/orders-server.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { ORDERS, REFUND_POLICY } from './data.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TICKETS_FILE = path.join(HERE, '..', 'tickets.jsonl');
const log = (...args) => console.error('[orders-server]', ...args); // stderr only!

// Helpers: every tool returns MCP "content" blocks.
// isError: true tells the model the call failed, and the text tells it how to recover.
const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
const fail = (message) => ({ isError: true, content: [{ type: 'text', text: message }] });

function createServer() {
  const server = new McpServer({ name: 'crytonix-orders', version: '1.0.0' });

  // ----------------------------------------------------------------
  // TOOL 1 - get_order_status
  // The description is a PROMPT for the model: say what it does AND when to use it.
  // The schema is strict (regex), so a hallucinated ID like "my last order"
  // is rejected before our code even runs.
  // ----------------------------------------------------------------
  server.registerTool(
    'get_order_status',
    {
      title: 'Get order status',
      description:
        'Look up ONE order by its ID. Returns item, amount in INR, status and delivery info. ' +
        'Use this whenever the customer mentions an order ID. Do not guess IDs: ask the customer if none is given.',
      inputSchema: z.object({
        order_id: z
          .string()
          .regex(/^A\d{4}$/i, 'Order IDs look like A1001')
          .describe('Order ID, for example A1001'),
      }),
    },
    async ({ order_id }) => {
      const id = order_id.toUpperCase();
      log(`get_order_status(${id})`);
      const order = ORDERS[id];
      if (!order) return fail(`No order found with ID ${id}. Ask the customer to double-check the order ID.`);
      return ok({ order_id: id, ...order });
    }
  );

  // ----------------------------------------------------------------
  // TOOL 2 - get_refund_policy (no input)
  // ----------------------------------------------------------------
  server.registerTool(
    'get_refund_policy',
    {
      title: 'Get refund policy',
      description: 'Returns the store refund policy. Use this before telling a customer whether a refund is possible.',
      inputSchema: z.object({}),
    },
    async () => {
      log('get_refund_policy()');
      return ok(REFUND_POLICY);
    }
  );

  // ----------------------------------------------------------------
  // TOOL 3 - create_support_ticket (this one CHANGES something)
  // enum on priority = the model cannot invent "urgent!!!"
  // ----------------------------------------------------------------
  server.registerTool(
    'create_support_ticket',
    {
      title: 'Create support ticket',
      description:
        'Create a ticket for the human support team. Use this ONLY after you have checked the order and the ' +
        'refund policy, and the customer is eligible for a refund or needs human help.',
      inputSchema: z.object({
        order_id: z.string().regex(/^A\d{4}$/i).describe('Order ID, for example A1001'),
        reason: z.string().min(5).max(200).describe('One-line reason for the ticket'),
        priority: z.enum(['low', 'medium', 'high']),
      }),
    },
    async ({ order_id, reason, priority }) => {
      const id = order_id.toUpperCase();
      if (!ORDERS[id]) return fail(`Cannot create a ticket: order ${id} does not exist. Check the ID first with get_order_status.`);
      const ticket = {
        ticket_id: 'T' + Date.now().toString().slice(-6),
        order_id: id,
        reason,
        priority,
        created_at: new Date().toISOString(),
      };
      fs.appendFileSync(TICKETS_FILE, JSON.stringify(ticket) + '\n');
      log(`create_support_ticket -> ${ticket.ticket_id}`);
      return ok({ success: true, ...ticket });
    }
  );

  // ----------------------------------------------------------------
  // RESOURCE - read-only context, addressed by a URI.
  // The HOST app decides when to attach it (the model does not call it).
  // ----------------------------------------------------------------
  server.registerResource(
    'refund-policy',
    'policy://refund',
    { title: 'Crytonix refund policy', description: 'The refund policy as plain text', mimeType: 'text/plain' },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/plain',
          text: `Refund window: ${REFUND_POLICY.windowDays} days\n- ` + REFUND_POLICY.rules.join('\n- '),
        },
      ],
    })
  );

  // ----------------------------------------------------------------
  // PROMPT - a reusable template the USER picks (e.g. a slash command).
  // ----------------------------------------------------------------
  server.registerPrompt(
    'refund-request',
    {
      title: 'Refund request',
      description: 'Ask the agent to handle a refund for one order',
      argsSchema: z.object({ order_id: z.string().describe('Order ID, for example A1001') }),
    },
    async ({ order_id }) => ({
      messages: [
        {
          role: 'user',
          content: { type: 'text', text: `I want a refund for order ${order_id}. Please check if I am eligible.` },
        },
      ],
    })
  );

  return server;
}

// Start the server on stdio. serveStdio calls createServer() and wires stdin/stdout.
serveStdio(createServer);
log('ready on stdio');
