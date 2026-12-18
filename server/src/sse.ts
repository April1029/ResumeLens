// Server-sent events for long calls. The client asks with `Accept: text/event-stream` and gets
// `progress` events, a ping comment every 10 s (keeps proxies from closing an idle connection),
// then one `result` or `error` event.
import type { Request, Response } from 'express';
import { toErrorBody } from './errors';

export const wantsStream = (req: Request) => /\btext\/event-stream\b/.test(req.headers.accept ?? '');

export async function stream<T>(req: Request, res: Response, run: (progress: (stage: string) => void) => Promise<T>) {
  res.status(200).set({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  let open = true;
  // res, not req: req 'close' fires as soon as the request body has been read.
  res.on('close', () => { open = false; });
  const send = (event: string, data: unknown) => { if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const ping = setInterval(() => { if (open) res.write(': ping\n\n'); }, 10_000);
  try {
    send('result', await run((stage) => send('progress', { stage })));
  } catch (e) {
    const { status, body } = toErrorBody(e, req, res);
    send('error', { status, ...body });
  } finally {
    clearInterval(ping);
    res.end();
  }
}
