/**
 * Crytonix AI Workshop - MCP with Claude (Node.js)
 * Instructor / Author: Keerthivasan
 *
 * client-demo.js - the MCP client WITHOUT any LLM.
 *
 * Proves the plumbing works before Claude gets involved:
 *   connect -> tools/list -> tools/call -> resources -> prompts -> close
 *
 * Run:  npm run client
 */

import { McpToolClient, contentToText } from './mcp-client.js';

const mcp = new McpToolClient();

try {
  console.log('\n1) CONNECT + tools/list');
  const tools = await mcp.connect();
  for (const t of tools) console.log(`   • ${t.name}: ${t.description.split('.')[0]}.`);

  console.log('\n2) tools/call get_order_status { order_id: "A1001" }');
  let r = await mcp.callTool('get_order_status', { order_id: 'A1001' });
  console.log('   isError:', Boolean(r.isError), '\n  ', contentToText(r));

  console.log('\n3) tools/call with a wrong ID (A9999) -> error the model can act on');
  r = await mcp.callTool('get_order_status', { order_id: 'A9999' });
  console.log('   isError:', Boolean(r.isError), '\n  ', contentToText(r));

  console.log('\n4) Invented argument: { order_id: "my last order" } -> rejected by the schema');
  r = await mcp.callTool('get_order_status', { order_id: 'my last order' });
  console.log('   isError:', Boolean(r.isError), '\n  ', contentToText(r).slice(0, 200));

  console.log('\n5) Phantom tool: refund_order -> rejected by the client guard');
  r = await mcp.callTool('refund_order', { order_id: 'A1001' });
  console.log('   isError:', Boolean(r.isError), '\n  ', contentToText(r));

  console.log('\n6) resources/list + resources/read policy://refund');
  const { resources } = await mcp.listResources();
  resources.forEach((res) => console.log(`   • ${res.uri}  (${res.name})`));
  const doc = await mcp.readResource('policy://refund');
  console.log('  ', doc.contents[0].text.replace(/\n/g, '\n   '));

  console.log('\n7) prompts/list + prompts/get refund-request');
  const { prompts } = await mcp.listPrompts();
  prompts.forEach((p) => console.log(`   • ${p.name}: ${p.description}`));
  const prompt = await mcp.getPrompt('refund-request', { order_id: 'A1001' });
  console.log('   ->', prompt.messages[0].content.text);
} finally {
  await mcp.close();
  console.log('\n8) CLOSE: server process stopped.\n');
}
