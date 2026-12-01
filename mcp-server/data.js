/**
 * Crytonix AI Workshop - MCP with Claude (Node.js)
 * Instructor / Author: Keerthivasan
 *
 * mcp-server/data.js - fake data for the Orders MCP server.
 * In a real project this would be your database or internal API.
 * Same orders as the "AI Agent with Claude" example, so students can compare.
 */

export const ORDERS = {
  A1001: { item: 'Wireless Mouse', amount: 1299, status: 'delivered', deliveredDaysAgo: 35 },
  A1002: { item: 'Mechanical Keyboard', amount: 5499, status: 'shipped', eta: '2 days' },
  A1003: { item: 'USB-C Hub', amount: 2199, status: 'delivered', deliveredDaysAgo: 40 },
};

export const REFUND_POLICY = {
  windowDays: 30,
  rules: [
    'Refunds allowed within 30 days of delivery.',
    'Item must be unused and in original packaging.',
    'Orders not yet delivered can be cancelled instead of refunded.',
  ],
};
