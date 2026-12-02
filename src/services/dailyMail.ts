import { isValidAppsScriptUrl } from './googleSheets';

export interface DailyMailSchedulePayload {
  uid: string;
  name: string;
  email: string;
  time: string; // HH:mm
  companies: string[];
  allowedUtilities: string[];
}


function sanitizeHeaderEmail(raw: string): string {
  return raw.replace(/[\r\n<>]/g, '').trim();
}

export function isValidEmailAddress(email: string): boolean {
  const clean = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && clean.length <= 150;
}


export async function sendReportViaAppsScript(params: {
  webhookUrl: string;
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
}): Promise<void> {
  const trimmed = params.webhookUrl.trim();
  if (!isValidAppsScriptUrl(trimmed)) {
    throw new Error(
      'Invalid Google Apps Script Web App URL. It must end with /exec.'
    );
  }

  const cleanTo = sanitizeHeaderEmail(params.to);
  if (!isValidEmailAddress(cleanTo)) {
    throw new Error('Please provide a valid recipient email address.');
  }

  const res = await fetch(trimmed, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({
      action: 'sendDailyReport',
      to: cleanTo,
      subject: params.subject,
      htmlBody: params.htmlBody,
      textBody: params.textBody,
    }),
  });

  if (!res.ok) {
    throw new Error(
      `Apps Script email dispatch failed (${res.status}). Ensure latest script is deployed.`
    );
  }

  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
  } | null;

  if (payload && payload.ok === false) {
    throw new Error(payload.error || 'Apps Script returned an error while sending mail.');
  }
}

export async function syncMailSchedulesViaAppsScript(params: {
  webhookUrl: string;
  schedules: DailyMailSchedulePayload[];
}): Promise<void> {
  const trimmed = params.webhookUrl.trim();
  if (!isValidAppsScriptUrl(trimmed)) {
    throw new Error(
      'Invalid Google Apps Script Web App URL. It must end with /exec.'
    );
  }

  const res = await fetch(trimmed, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({
      action: 'saveMailSchedules',
      schedules: params.schedules,
    }),
  });

  if (!res.ok) {
    throw new Error(
      `Failed to sync mail schedules (${res.status}). Redeploy Apps Script Web App as a New version.`
    );
  }

  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
  } | null;

  if (payload && payload.ok === false) {
    throw new Error(payload.error || 'Apps Script failed to save mail schedules.');
  }
}

export const STANDALONE_MAIL_APPS_SCRIPT_TEMPLATE = `function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, service: 'UtilityHubMailRelay', version: 1 }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');

  if (data.action === 'ping') {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, service: 'UtilityHubMailRelay', version: 1 }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (data.action === 'sendDailyReport') {
    var recipient = String(data.to || '').trim();
    var subject = String(data.subject || 'Utility Hub Daily Report');
    var htmlBody = String(data.htmlBody || '');
    var textBody = String(data.textBody || 'Please open this report in an HTML-capable email client.');
    if (!recipient) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: 'Recipient email is required.' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    MailApp.sendEmail({
      to: recipient,
      subject: subject,
      body: textBody,
      htmlBody: htmlBody
    });
    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, sentTo: recipient }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (data.action === 'saveMailSchedules') {
    var schedules = Array.isArray(data.schedules) ? data.schedules : [];
    PropertiesService.getScriptProperties().setProperty('DAILY_MAIL_SCHEDULES', JSON.stringify(schedules));
    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, saved: schedules.length }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService
    .createTextOutput(JSON.stringify({ ok: false, error: 'Unknown action.' }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

export async function testMailRelayWebhook(webhookUrl: string): Promise<void> {
  const trimmed = webhookUrl.trim();
  if (!isValidAppsScriptUrl(trimmed)) {
    throw new Error(
      'Invalid Google Apps Script Web App URL. It must start with https://script.google.com/macros/s/ and end with /exec.'
    );
  }

  const res = await fetch(trimmed, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({ action: 'ping' }),
  });

  if (!res.ok) {
    throw new Error(
      `Mail relay responded with HTTP ${res.status}. Make sure Web App access is set to "Anyone".`
    );
  }

  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
  } | null;

  if (payload && payload.ok === false) {
    throw new Error(payload.error || 'Apps Script mail relay returned an error.');
  }
}

