import nodemailer from 'npm:nodemailer@10.6.2';

type Delivery = {
  address: string;
  groupId: string;
  title: string;
  groupName: string;
  messageId: string;
};

type Reminder = Delivery & {
  eventId: string;
  startsAt: string;
  location: string;
};

type Communication = Delivery & {
  communicationId: string;
  authorName: string;
  body: string;
};

type ZanzaAward = Delivery & {
  roundId: string;
  phase: 'open' | 'closed';
  closesAt: string;
  isOpen: boolean;
  annual: boolean;
  outcome: 'won' | 'tie' | 'no-votes' | 'winner-left' | null;
  winnerName: string | null;
};

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function reminderMessage(payload: Reminder, url: URL) {
  url.hash = `/groups/${encodeURIComponent(payload.groupId)}/agenda/${encodeURIComponent(payload.eventId)}`;
  return {
    subject: `Lembrete: ${payload.title}`,
    text: [
      `Confirmaste presença em «${payload.title}», do grupo «${payload.groupName}».`,
      dateFormat.format(new Date(payload.startsAt)),
      payload.location,
      `Ver evento e alterar resposta: ${url.href}`,
    ].filter(Boolean).join('\n\n'),
  };
}

function communicationMessage(payload: Communication, url: URL) {
  url.hash = `/groups/${encodeURIComponent(payload.groupId)}/communications?${new URLSearchParams({ notice: payload.communicationId })}`;
  return {
    subject: `Comunicado de Estado · ${payload.groupName} · ${payload.title}`,
    text: [
      `Publicado por ${payload.authorName} no grupo «${payload.groupName}».`,
      payload.title,
      payload.body,
      `Ver comunicado na Tertúlia Zanza: ${url.href}`,
    ].join('\n\n'),
  };
}

function zanzaAwardMessage(payload: ZanzaAward, url: URL) {
  url.hash = `/groups/${encodeURIComponent(payload.groupId)}/zanza-award?${new URLSearchParams({ notice: payload.roundId })}`;
  if (payload.phase === 'open') {
    const deadline = dateFormat.format(new Date(payload.closesAt));
    return {
      subject: `Abriu a votação · ${payload.title} · ${payload.groupName}`,
      text: [
        `A votação do ${payload.title} abriu no grupo «${payload.groupName}».`,
        payload.isOpen && 'Todos os membros são chamados a votar. O teu voto é anónimo.',
        payload.isOpen && (payload.annual
          ? `Fecha quando todos os membros votarem ou até ${deadline} (hora de Lisboa).`
          : `Prazo de votação: ${deadline} (hora de Lisboa).`),
        `${payload.isOpen ? 'Abrir a votação' : 'Ver a edição'} na Tertúlia Zanza: ${url.href}`,
      ].filter(Boolean).join('\n\n'),
    };
  }
  const result = payload.winnerName ? `Vencedor: ${payload.winnerName}.`
    : payload.outcome === 'tie' ? 'A votação terminou empatada.'
      : payload.outcome === 'winner-left' ? 'O candidato mais votado saiu do grupo.'
        : 'A votação terminou sem votos.';
  return {
    subject: `Votação encerrada · ${payload.title} · ${payload.groupName}`,
    text: [
      `A votação do ${payload.title} terminou no grupo «${payload.groupName}».`,
      result,
      `Ver resultado na Tertúlia Zanza: ${url.href}`,
    ].join('\n\n'),
  };
}

const smtpErrorCodes = new Set([
  'EAUTH', 'ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'ETLS', 'EDNS', 'EPROTOCOL',
  'ECONNREFUSED', 'ECONNRESET', 'ENETUNREACH', 'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);
const smtpTimeoutTypes = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'SOCKET_TIMEOUT']);

function smtpDiagnostic(error: unknown) {
  const { code, responseCode, timeoutType } = (error && typeof error === 'object' ? error : {}) as {
    code?: unknown; responseCode?: unknown; timeoutType?: unknown;
  };
  // Nodemailer error messages can include SMTP server text and credential-related details.
  return {
    smtpReady: false,
    code: typeof code === 'string' && smtpErrorCodes.has(code) ? code : 'UNKNOWN',
    responseCode: typeof responseCode === 'number' && Number.isInteger(responseCode) && responseCode >= 400 && responseCode <= 599
      ? responseCode : undefined,
    timeoutType: typeof timeoutType === 'string' && smtpTimeoutTypes.has(timeoutType) ? timeoutType : undefined,
  };
}

async function authorized(request: Request, secret: string): Promise<boolean> {
  const header = request.headers.get('x-reminder-secret');
  if (!header || header.length !== secret.length) return false;
  const encoder = new TextEncoder();
  const [presented, expected] = await Promise.all(
    [header, secret].map((value) => crypto.subtle.digest('SHA-256', encoder.encode(value))),
  );
  const expectedBytes = new Uint8Array(expected);
  return new Uint8Array(presented).reduce((difference, byte, index) => difference | (byte ^ expectedBytes[index]), 0) === 0;
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const secret = Deno.env.get('EVENT_REMINDER_SECRET');
  if (!secret || secret.length < 32 || !await authorized(request, secret)) return new Response(null, { status: 401 });

  const projectUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const sender = Deno.env.get('EVENT_SMTP_USER')?.trim();
  const password = Deno.env.get('EVENT_SMTP_PASSWORD')?.replace(/\s/g, '');
  const appUrl = Deno.env.get('EVENT_APP_URL');
  if (!projectUrl || !serviceKey || !sender || !password || !appUrl) {
    return Response.json({ error: 'Group email configuration is incomplete.' }, { status: 503 });
  }
  const app = new URL(appUrl);
  if (app.protocol !== 'https:' || app.username || app.password) {
    return Response.json({ error: 'EVENT_APP_URL must be an HTTPS URL.' }, { status: 503 });
  }

  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: sender, pass: password },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  const input = await request.json().catch(() => null);
  if (input?.checkSmtp === true) {
    try {
      await transport.verify();
      return Response.json({ smtpReady: true });
    } catch (error) {
      return Response.json(smtpDiagnostic(error), { status: 502 });
    } finally {
      transport.close();
    }
  }

  async function rpc<T>(name: string, arguments_: Record<string, string> = {}): Promise<T> {
    const response = await fetch(new URL(`/rest/v1/rpc/${name}`, projectUrl), {
      method: 'POST',
      headers: { apikey: serviceKey!, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(arguments_),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Email queue database operation failed.');
    const body = await response.text();
    return (body ? JSON.parse(body) : undefined) as T;
  }

  async function dispatch<Payload extends Delivery>(
    claim: string, load: string, complete: string,
    format: (payload: Payload, url: URL) => { subject: string; text: string },
  ) {
    async function deliver(claimId: string) {
      const args = { p_claim_id: claimId };
      const payload = await rpc<Payload | null>(load, args);
      if (!payload) return false;
      await transport.sendMail({
        from: { name: 'Tertúlia Zanza', address: sender! },
        to: { name: '', address: payload.address },
        messageId: `<${payload.messageId}@${app.hostname}>`,
        ...format(payload, new URL(app)),
      });
      await rpc(complete, args);
      return true;
    }

    const claims = await rpc<string[]>(claim);
    let sent = 0;
    let failed = 0;
    for (let offset = 0; offset < claims.length; offset += 3) {
      const results = await Promise.allSettled(claims.slice(offset, offset + 3).map(deliver));
      for (const result of results) {
        if (result.status === 'rejected') failed += 1;
        else if (result.value) sent += 1;
      }
    }
    return { claimed: claims.length, sent, failed };
  }

  try {
    const [reminders, communications, awards] = await Promise.allSettled([
      dispatch('tz_claim_event_reminders', 'tz_load_event_reminder', 'tz_complete_event_reminder', reminderMessage),
      dispatch('tz_claim_communication_emails', 'tz_load_communication_email', 'tz_complete_communication_email', communicationMessage),
      dispatch('tz_claim_zanza_award_emails', 'tz_load_zanza_award_email', 'tz_complete_zanza_award_email', zanzaAwardMessage),
    ]);
    const reminderStats = reminders.status === 'fulfilled' ? reminders.value
      : { claimed: 0, sent: 0, failed: 0, error: 'Reminder queue is unavailable.' };
    const communicationStats = communications.status === 'fulfilled' ? communications.value
      : { claimed: 0, sent: 0, failed: 0, error: 'Communication email queue is unavailable.' };
    const awardStats = awards.status === 'fulfilled' ? awards.value
      : { claimed: 0, sent: 0, failed: 0, error: 'Zanza award email queue is unavailable.' };
    const unavailable = reminders.status === 'rejected' || communications.status === 'rejected' || awards.status === 'rejected';
    return Response.json({ ...reminderStats, communications: communicationStats, awards: awardStats }, {
      status: unavailable ? 503 : reminderStats.failed || communicationStats.failed || awardStats.failed ? 502 : 200,
    });
  } finally {
    transport.close();
  }
});
