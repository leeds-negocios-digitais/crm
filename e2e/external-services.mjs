// Preloaded into the app server. Meta and OpenAI are answered here and every
// call is recorded for the tests; any other non-local host is refused.
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const outbox = process.env.E2E_OUTBOX;
mkdirSync(path.dirname(outbox), { recursive: true });

const realFetch = globalThis.fetch;
let sent = 0;

function openAi(body) {
  const hasFiles = JSON.stringify(body.messages).includes('[[FILE:1]]');
  const content = `Fazemos corrimão e escada em inox.${hasFiles ? ' [[FILE:1]]' : ''}`;
  return {
    choices: [{ message: { role: 'assistant', content } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { hostname, pathname } = new URL(request.url);
  if (hostname === '127.0.0.1' || hostname === 'localhost') return realFetch(input, init);

  const body = await request.json().catch(() => null);
  appendFileSync(outbox, `${JSON.stringify({ hostname, pathname, body })}\n`);
  if (hostname === 'graph.facebook.com') {
    return Response.json({ success: true, messages: [{ id: `wamid.e2e-${process.pid}-${++sent}` }] });
  }
  if (hostname === 'api.openai.com') return Response.json(openAi(body));
  throw new Error(`E2E: blocked request to ${hostname}`);
};
