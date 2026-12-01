/**
 * Crytonix AI Workshop - MCP with Claude (Node.js)
 * Instructor / Author: Keerthivasan
 *
 * mock-claude.js - an OFFLINE stand-in for Claude (MOCK_LLM=true).
 *
 * Returns responses in the same shape as the real Messages API
 * (content blocks + stop_reason), so agent.js runs unchanged without an
 * API key. The tool calls still go through the REAL MCP client and server,
 * so the MCP part of the demo is genuine even offline.
 */

let counter = 0;
const toolCall = (name, input) => ({
  stop_reason: 'tool_use',
  content: [{ type: 'tool_use', id: `mock_${++counter}`, name, input }],
});
const finalAnswer = (text) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });

export async function mockClaude(messages) {
  const question = messages[0].content;
  const orderId = (question.match(/\bA\d{4}\b/i) || [])[0]?.toUpperCase();
  const wantsRefund = /refund|return|money back/i.test(question);

  // Collect tool results received so far: { toolName: { data, error } }
  const seen = {};
  const nameById = {};
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === 'tool_use') nameById[b.id] = b.name;
      if (b.type === 'tool_result') {
        const text = b.content.map((c) => c.text).join('');
        seen[nameById[b.tool_use_id]] = b.is_error ? { error: text } : JSON.parse(text);
      }
    }
  }

  if (!orderId) return finalAnswer('Could you share your order ID (for example A1001) so I can check it?');
  if (!seen.get_order_status) return toolCall('get_order_status', { order_id: orderId });

  const order = seen.get_order_status;
  if (order.error) return finalAnswer(`I couldn't find order ${orderId}. Please double-check the ID.`);
  if (!wantsRefund) return finalAnswer(`Order ${orderId} (${order.item}) is currently: ${order.status}.`);
  if (!seen.get_refund_policy) return toolCall('get_refund_policy', {});

  const policy = seen.get_refund_policy;
  if (order.status !== 'delivered')
    return finalAnswer(`Order ${orderId} hasn't been delivered yet (ETA ${order.eta}), so you can cancel it instead of a refund.`);
  if (order.deliveredDaysAgo > policy.windowDays)
    return finalAnswer(
      `Sorry, order ${orderId} was delivered ${order.deliveredDaysAgo} days ago, outside our ${policy.windowDays}-day refund window.`
    );
  if (!seen.create_support_ticket)
    return toolCall('create_support_ticket', {
      order_id: orderId,
      reason: `Refund request for ${order.item}`,
      priority: 'medium',
    });

  const t = seen.create_support_ticket;
  if (t.error) return finalAnswer(`I couldn't raise a ticket right now: ${t.error}`);
  return finalAnswer(
    `Good news! Order ${orderId} (${order.item}, ₹${order.amount}) is within the ${policy.windowDays}-day window. ` +
      `I've raised ticket ${t.ticket_id}; our team will process your refund shortly.`
  );
}
