import {
  handleNazirRequest,
  type NazirRequestBody,
} from '../../server/nazirHandler.ts';

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: SECURITY_HEADERS });
  }

  let body: NazirRequestBody | undefined;
  if (req.method === 'POST') {
    try {
      body = (await req.json()) as NazirRequestBody;
    } catch {
      return new Response(
        JSON.stringify({ ok: false, error: 'صيغة الطلب غير صالحة (JSON).' }),
        { status: 400, headers: SECURITY_HEADERS }
      );
    }
  }

  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : null;

  const result = await handleNazirRequest({
    method: req.method,
    bearerToken,
    body,
  });

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: SECURITY_HEADERS,
  });
}
