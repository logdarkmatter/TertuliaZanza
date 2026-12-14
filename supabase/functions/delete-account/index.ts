type AuthUser = { id?: string };

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
};

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

async function readError(response: Response) {
  const body = await response.text().catch(() => '');
  try {
    const parsed = JSON.parse(body) as { message?: string; error_description?: string; error?: string };
    return parsed.message ?? parsed.error_description ?? parsed.error ?? '';
  } catch {
    return body;
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: corsHeaders });

  const projectUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY');
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  if (!projectUrl || !serviceKey || !publicKey) {
    return json({ error: 'A eliminação de conta ainda não está configurada.' }, 503);
  }

  const authorization = request.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) {
    return json({ error: 'Inicia sessão para eliminares a conta.' }, 401);
  }
  const token = authorization.slice('Bearer '.length).trim();
  if (!token) return json({ error: 'Inicia sessão para eliminares a conta.' }, 401);

  const userResponse = await fetch(new URL('/auth/v1/user', projectUrl), {
    headers: { apikey: publicKey, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  }).catch(() => undefined);
  if (!userResponse?.ok) {
    return json({ error: 'A sessão expirou. Volta a iniciar sessão e tenta novamente.' }, 401);
  }
  const user = await userResponse.json().catch(() => ({})) as AuthUser;
  if (!user.id) return json({ error: 'A sessão expirou. Volta a iniciar sessão e tenta novamente.' }, 401);

  const adminHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  // The database function anonymizes the profile and removes operational data.
  // The edge function validates the JWT above, then uses the service role so the
  // RPC cannot be invoked directly by browser clients.
  const anonymize = await fetch(new URL('/rest/v1/rpc/tz_delete_account', projectUrl), {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ p_user_id: user.id }),
    signal: AbortSignal.timeout(30000),
  }).catch(() => undefined);
  if (!anonymize?.ok) {
    const message = anonymize ? await readError(anonymize) : '';
    return json({
      error: message || 'Não foi possível eliminar a conta. Tenta novamente.',
    }, anonymize?.status === 400 ? 400 : 500);
  }

  // Removing the avatar is best effort; the profile is already anonymized.
  await fetch(new URL(`/storage/v1/object/tz-avatars/${user.id}/avatar`, projectUrl), {
    method: 'DELETE',
    headers: adminHeaders,
    signal: AbortSignal.timeout(10000),
  }).catch(() => undefined);

  const blocked = await fetch(new URL(`/auth/v1/admin/users/${user.id}`, projectUrl), {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      email: `eliminado+${user.id}@deleted.tertuliazanza.invalid`,
      email_confirm: true,
      user_metadata: { tz_deleted: true },
      ban_duration: '876000h',
    }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => undefined);

  if (!blocked?.ok) {
    const message = blocked ? await readError(blocked) : '';
    return json({
      error: message || 'A conta foi anonimizada, mas o acesso ainda não foi bloqueado. Tenta novamente.',
    }, 502);
  }

  return json({ deleted: true });
});
