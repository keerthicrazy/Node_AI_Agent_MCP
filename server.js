/**
 * Crytonix AI Workshop - MCP with Claude (Node.js)
 * Instructor / Author: Keerthivasan
 *
 * server.js - web UI for the MCP-powered agent.
 *
 *   Browser (public/index.html)
 *        │  POST /api/chat  { question }
 *        ▼
 *   Express  ──►  runAgent(question, onEvent)  ──►  MCP client  ──►  orders MCP server
 *        │
 *        └── streams every step back as one JSON line (NDJSON) so the page can show
 *            Think → MCP tools/call → MCP result live.
 *
 * Run:  npm run ui   then open http://localhost:3000
 */

import express from 'express';
import { runAgent, getMcp, closeMcp, MODEL, MOCK_LLM } from './agent.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static('public'));

// Model name + the tools discovered from the MCP server (for the header and side panel)
app.get('/api/info', async (req, res) => {
  try {
    const mcp = await getMcp();
    res.json({
      model: MOCK_LLM ? 'mock-claude (offline)' : MODEL,
      server: 'crytonix-orders (stdio)',
      tools: mcp.tools.map((t) => ({ name: t.name, description: t.description })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/chat', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'Please type a question.' });

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  const send = (event) => res.write(JSON.stringify(event) + '\n');

  try {
    await runAgent(question, send);
  } catch (err) {
    send({ type: 'error', message: err.message });
  }
  res.end();
});

const httpServer = app.listen(PORT, async () => {
  await getMcp(); // connect to the MCP server once at startup
  console.log(`Crytonix MCP agent UI running at http://localhost:${PORT}`);
  console.log(`Model: ${MOCK_LLM ? 'mock-claude (offline)' : MODEL}`);
});

// Ctrl+C: close the MCP connection so the server child process stops too
process.on('SIGINT', async () => {
  await closeMcp();
  httpServer.close(() => process.exit(0));
});
