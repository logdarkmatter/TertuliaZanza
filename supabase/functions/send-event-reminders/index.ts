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
  model: 'assembly' | 'monarchy' | 'presidential';
  electorate: 'members' | 'councilors';
  outcome: 'won' | 'tie' | 'no-votes' | 'winner-left' | null;
  winnerName: string | null;
  publishedByName: string | null;
};

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

type EmailMessage = { subject: string; text: string; html?: string };
type BrandedMessage = {
  subject: string;
  category: string;
  title: string;
  preheader: string;
  paragraphs: string[];
  detail?: string;
  formattedBody?: string;
  action: string;
  url: URL;
  footer: string;
  gold?: boolean;
};

const htmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

function inlineFormatting(text: string, html: boolean): string {
  const marks = /(?<![\\*])(\*{1,3})([^*\s](?:[^*\n]*?[^*\s])?)\1(?!\*)/g;
  const escape = html ? escapeHtml : (value: string) => value;
  let output = '';
  let previous = 0;
  for (const match of text.matchAll(marks)) {
    const [token, delimiters, value] = match;
    output += escape(text.slice(previous, match.index));
    const content = escape(value);
    if (!html) output += content;
    else if (delimiters.length === 3) output += `<strong><em>${content}</em></strong>`;
    else if (delimiters.length === 2) output += `<strong>${content}</strong>`;
    else output += `<em>${content}</em>`;
    previous = match.index + token.length;
  }
  return output + escape(text.slice(previous));
}

function renderCommunication(text: string, html: boolean) {
  return text.trim().split(/\r?\n/).map((line) => {
    const heading = /^#{1,6}[ \t]+(.+)$/.exec(line);
    if (heading) {
      const content = inlineFormatting(heading[1], html);
      return html ? `<strong>${content}</strong>` : content;
    }
    const list = /^([ \t]*)(?:[-+*]|(\d+)\.)[ \t]+(.+)$/.exec(line);
    if (list) {
      const indentation = Math.min(12, list[1].replace(/\t/g, '    ').length);
      const marker = list[2] ? `${list[2]}. ` : '• ';
      return (html ? '&nbsp;' : ' ').repeat(indentation) + marker + inlineFormatting(list[3], html);
    }
    return inlineFormatting(line, html);
  }).join(html ? '<br>' : '\n');
}

function brandedEmail(message: BrandedMessage): EmailMessage {
  const { subject, category, title, preheader, paragraphs, detail, formattedBody, action, url, footer, gold } = message;
  const emailSubject = subject.replace(/[\r\n]+/g, ' ');
  const background = gold ? '#fff3d4' : '#e8efe2';
  const accent = gold ? '#72501a' : '#24543a';
  const paragraph = (value: string) => `<p style="margin:0 0 14px;overflow-wrap:anywhere">${escapeHtml(value)}</p>`;
  const formatted = formattedBody ? `<div style="padding:14px 16px;margin:0 0 18px;border-left:3px solid #9aab92;background:#f3f6ef;overflow-wrap:anywhere">${renderCommunication(formattedBody, true)}</div>` : '';
  const highlight = detail ? `<p style="margin:0 0 18px;padding:12px 16px;background:${background};color:${accent};border-radius:8px;font-weight:bold;overflow-wrap:anywhere">${escapeHtml(detail)}</p>` : '';
  const html = `<!doctype html>
<html lang="pt-PT">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(emailSubject)}</title></head>
<body style="margin:0;padding:0;background:#f5f5ee;color:#26352b;font-family:Arial,Helvetica,sans-serif">
<span style="display:none;visibility:hidden;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5ee">
  <tr><td align="center" style="padding:22px 12px">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#fffefa;border:1px solid #e0e5d9;border-radius:16px">
      <tr><td style="padding:18px 24px;border-bottom:1px solid #e0e5d9;color:#24543a;font-size:21px;font-weight:bold">tertúlia zanza<span style="color:#966109">.</span></td></tr>
      <tr><td style="padding:24px;color:#26352b;font-size:16px;line-height:1.55">
        <p style="margin:0 0 8px;color:${accent};font-size:13px;font-weight:bold">${escapeHtml(category)}</p>
        <h1 style="margin:0 0 14px;color:#203a2b;font-size:27px;line-height:1.18;overflow-wrap:anywhere">${escapeHtml(title)}</h1>
        ${paragraphs.map(paragraph).join('\n        ')}
        ${highlight}
        ${formatted}
        <a href="${escapeHtml(url.href)}" style="display:inline-block;padding:12px 18px;background:#24543a;color:#fffefa;border-radius:8px;font-size:15px;line-height:1.35;font-weight:bold;text-decoration:none">${escapeHtml(action)}</a>
      </td></tr>
      <tr><td style="padding:14px 24px 18px;border-top:1px solid #e0e5d9;color:#526052;font-size:13px;line-height:1.5">${escapeHtml(footer)}</td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
  const text = [
    'Tertúlia Zanza',
    category,
    title,
    ...paragraphs,
    detail,
    formattedBody && renderCommunication(formattedBody, false),
    `${action}: ${url.href}`,
    footer,
  ].filter(Boolean).join('\n\n');
  return { subject: emailSubject, html, text };
}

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
  return brandedEmail({
    subject: `${payload.title} · ${payload.groupName}`,
    category: 'Comunicado de Estado',
    title: payload.title,
    preheader: `${payload.authorName} publicou um comunicado em «${payload.groupName}».`,
    paragraphs: [`Publicado por ${payload.authorName} no grupo «${payload.groupName}».`],
    formattedBody: payload.body,
    action: 'Ler no grupo',
    url,
    footer: `Recebes este e-mail por fazeres parte de «${payload.groupName}».`,
  });
}

function zanzaAwardMessage(payload: ZanzaAward, url: URL) {
  url.hash = `/groups/${encodeURIComponent(payload.groupId)}/zanza-award?${new URLSearchParams({ notice: payload.roundId })}`;
  const footer = `Recebes este e-mail por fazeres parte de «${payload.groupName}».`;
  if (payload.phase === 'open') {
    const paragraphs = [`A votação do grupo «${payload.groupName}» abriu.`];
    if (payload.isOpen) paragraphs.push(payload.annual
      ? payload.electorate === 'councilors'
        ? 'Os conselheiros são chamados a votar. O teu voto é anónimo. Depois do fecho, o rei escolhe o vencedor; se não decidir até 31 de janeiro, o resultado da votação é publicado a 1 de fevereiro.'
        : payload.model === 'monarchy'
          ? 'Todos os membros são chamados a votar. O teu voto é anónimo. Depois do fecho, o rei escolhe o vencedor; se não decidir até 31 de janeiro, o resultado da votação é publicado a 1 de fevereiro.'
          : payload.model === 'presidential'
            ? 'Todos os membros são chamados a votar. O teu voto é anónimo. O presidente divulga o resultado depois do fecho, até 31 de janeiro; se não o fizer, é publicado a 1 de fevereiro.'
            : 'Todos os membros são chamados a votar. O teu voto é anónimo. O resultado é publicado a 1 de janeiro.'
      : 'Cada membro elegível tem um voto anónimo.');
    return brandedEmail({
      subject: `${payload.title} · votação aberta · ${payload.groupName}`,
      category: payload.title,
      title: payload.isOpen ? 'O ouro está a votos.' : 'A edição já está no grupo.',
      preheader: payload.isOpen ? 'Escolhe quem mais se destacou no grupo.' : 'Consulta o estado da edição na Tertúlia Zanza.',
      paragraphs,
      detail: payload.isOpen ? `Prazo: ${dateFormat.format(new Date(payload.closesAt))} (Lisboa).` : undefined,
      action: payload.isOpen ? 'Abrir votação' : 'Ver a edição',
      url,
      footer,
      gold: true,
    });
  }
  const result = payload.winnerName ? `Vencedor: ${payload.winnerName}`
    : payload.outcome === 'tie' ? 'A votação terminou empatada.'
      : payload.outcome === 'winner-left' ? 'O resultado ficou sem atribuição.'
        : payload.outcome === 'won' ? 'O resultado foi publicado.'
          : 'A votação terminou sem votos.';
  return brandedEmail({
    subject: `${payload.title} · resultado · ${payload.groupName}`,
    category: payload.title,
    title: payload.winnerName ? 'O ouro já tem nome.' : 'A votação terminou.',
    preheader: result,
    paragraphs: [
      `O resultado do Zanza de Ouro do grupo «${payload.groupName}» foi publicado.`,
      payload.publishedByName
        ? `Divulgado por ${payload.publishedByName}.`
        : 'Publicado automaticamente.',
    ],
    detail: result,
    action: 'Ver resultado',
    url,
    footer,
    gold: true,
  });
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
    format: (payload: Payload, url: URL) => EmailMessage,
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
