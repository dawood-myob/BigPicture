// A tiny OpenAI-compatible server for the end-to-end tests. It returns a recorded sketch
// reading, so the tests never need a real AI key and always see the same answer.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.env.FAKE_LLM_PORT ?? 4011);
const fixture = readFileSync(
  new URL('../apps/api/test/fixtures/login-flow.response.json', import.meta.url),
  'utf8',
);

createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET' && req.url?.endsWith('/v1/models')) {
      res.end(
        JSON.stringify({
          data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4o' }, { id: 'text-embedding-3-small' }],
        }),
      );
      return;
    }
    res.end(
      JSON.stringify({
        model: 'gpt-4o-mini',
        choices: [{ message: { content: fixture } }],
        usage: { prompt_tokens: 900, completion_tokens: 250 },
      }),
    );
  });
}).listen(port, '127.0.0.1', () => console.log(`fake LLM on ${port}`));
