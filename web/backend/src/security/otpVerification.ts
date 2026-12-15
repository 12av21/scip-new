import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import type { ScipStore } from '../db/store.js';
import { maskEmail, maskPhone, normalizeIndianMobile } from '../validation/schemas.js';

export type OtpChannel = 'email' | 'sms';

export interface OtpChallengeRecord {
  id: string;
  userId: string;
  channel: OtpChannel;
  targetMasked: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: string;
  resendAvailableAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface OtpProviderStatus {
  emailConfigured: boolean;
  smsConfigured: boolean;
  emailProvider: 'smtp' | 'not_configured';
  smsProvider: 'twilio' | 'webhook' | 'not_configured';
  otpTtlSeconds: number;
  resendCooldownSeconds: number;
  maxAttempts: number;
}

export interface OtpDeliveryResult {
  delivered: boolean;
  providerName: string;
  error?: string;
}

export interface OtpTransport {
  isChannelConfigured(channel: OtpChannel): boolean;
  getStatus(): Omit<OtpProviderStatus, 'otpTtlSeconds' | 'resendCooldownSeconds' | 'maxAttempts'>;
  sendCode(params: { channel: OtpChannel; destination: string; code: string; expiresMinutes: number }): Promise<OtpDeliveryResult>;
}

const OTP_TTL_SECONDS = 5 * 60;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_OTP_ATTEMPTS = 5;

function readSmtpLine(socket: net.Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i];
        if (/^\d{3}\s/.test(line)) {
          cleanup();
          resolve(line);
          return;
        }
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('SMTP connection closed unexpectedly.'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

async function sendSmtpCommand(socket: net.Socket, cmd: string, expectedPrefix: string): Promise<void> {
  socket.write(`${cmd}\r\n`);
  const resp = await readSmtpLine(socket);
  if (!resp.startsWith(expectedPrefix)) {
    throw new Error(`SMTP error on command (${resp.slice(0, 3)})`);
  }
}

export class EnvOtpTransport implements OtpTransport {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly fetchFn: typeof fetch = fetch) {}

  private hasSmtpConfig(): boolean {
    return Boolean(
      this.env.SCIP_OTP_EMAIL_HOST?.trim() &&
        this.env.SCIP_OTP_EMAIL_FROM?.trim() &&
        this.env.SCIP_OTP_EMAIL_USER?.trim() &&
        this.env.SCIP_OTP_EMAIL_PASS?.trim()
    );
  }

  private getSmsMode(): 'twilio' | 'webhook' | 'not_configured' {
    const provider = this.env.SCIP_OTP_SMS_PROVIDER?.trim().toLowerCase() || '';
    if (
      provider === 'twilio' &&
      this.env.SCIP_OTP_SMS_ACCOUNT_SID?.trim() &&
      this.env.SCIP_OTP_SMS_AUTH_TOKEN?.trim() &&
      this.env.SCIP_OTP_SMS_FROM?.trim()
    ) {
      return 'twilio';
    }
    if (
      provider === 'webhook' &&
      this.env.SCIP_OTP_SMS_WEBHOOK_URL?.trim() &&
      this.env.SCIP_OTP_SMS_AUTH_TOKEN?.trim()
    ) {
      return 'webhook';
    }
    return 'not_configured';
  }

  public isChannelConfigured(channel: OtpChannel): boolean {
    if (channel === 'email') return this.hasSmtpConfig();
    return this.getSmsMode() !== 'not_configured';
  }

  public getStatus(): Omit<OtpProviderStatus, 'otpTtlSeconds' | 'resendCooldownSeconds' | 'maxAttempts'> {
    const emailConfigured = this.hasSmtpConfig();
    const smsMode = this.getSmsMode();
    return {
      emailConfigured,
      smsConfigured: smsMode !== 'not_configured',
      emailProvider: emailConfigured ? 'smtp' : 'not_configured',
      smsProvider: smsMode,
    };
  }

  public async sendCode(params: {
    channel: OtpChannel;
    destination: string;
    code: string;
    expiresMinutes: number;
  }): Promise<OtpDeliveryResult> {
    if (params.channel === 'email') {
      if (!this.hasSmtpConfig()) {
        return { delivered: false, providerName: 'not_configured', error: 'Email OTP delivery provider is not configured.' };
      }
      const host = this.env.SCIP_OTP_EMAIL_HOST!.trim();
      const port = Number(this.env.SCIP_OTP_EMAIL_PORT?.trim() || '465');
      const user = this.env.SCIP_OTP_EMAIL_USER!.trim();
      const pass = this.env.SCIP_OTP_EMAIL_PASS!.trim();
      const from = this.env.SCIP_OTP_EMAIL_FROM!.trim();

      const socket = tls.connect({ host, port, rejectUnauthorized: true });
      socket.setTimeout(10_000);
      try {
        const greeting = await readSmtpLine(socket);
        if (!greeting.startsWith('220')) {
          throw new Error('SMTP server rejected initial greeting.');
        }
        await sendSmtpCommand(socket, `EHLO scip.local`, '250');
        const authPayload = Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64');
        await sendSmtpCommand(socket, `AUTH PLAIN ${authPayload}`, '235');
        await sendSmtpCommand(socket, `MAIL FROM:<${from}>`, '250');
        await sendSmtpCommand(socket, `RCPT TO:<${params.destination}>`, '250');
        await sendSmtpCommand(socket, 'DATA', '354');
        const message = [
          `From: <${from}>`,
          `To: <${params.destination}>`,
          `Subject: SCIP Verification Code`,
          `Content-Type: text/plain; charset=utf-8`,
          '',
          `Your SCIP verification code is ${params.code}. It expires in ${params.expiresMinutes} minutes.`,
          '.',
        ].join('\r\n');
        await sendSmtpCommand(socket, message, '250');
        socket.write('QUIT\r\n');
        return { delivered: true, providerName: 'smtp' };
      } catch (err) {
        return { delivered: false, providerName: 'smtp', error: (err as Error).message };
      } finally {
        socket.destroy();
      }
    }

    const smsMode = this.getSmsMode();
    if (smsMode === 'not_configured') {
      return { delivered: false, providerName: 'not_configured', error: 'SMS OTP delivery provider is not configured.' };
    }

    if (smsMode === 'twilio') {
      const sid = this.env.SCIP_OTP_SMS_ACCOUNT_SID!.trim();
      const token = this.env.SCIP_OTP_SMS_AUTH_TOKEN!.trim();
      const from = this.env.SCIP_OTP_SMS_FROM!.trim();
      const body = new URLSearchParams({
        To: normalizeIndianMobile(params.destination),
        From: from,
        Body: `Your SCIP verification code is ${params.code}. Valid for ${params.expiresMinutes} minutes.`,
      });
      const auth = Buffer.from(`${sid}:${token}`, 'utf8').toString('base64');
      const res = await this.fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });
      if (!res.ok) {
        return { delivered: false, providerName: 'twilio', error: `Twilio API rejected SMS (${res.status}).` };
      }
      return { delivered: true, providerName: 'twilio' };
    }

    const webhookUrl = this.env.SCIP_OTP_SMS_WEBHOOK_URL!.trim();
    const webhookToken = this.env.SCIP_OTP_SMS_AUTH_TOKEN!.trim();
    const res = await this.fetchFn(webhookUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${webhookToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: normalizeIndianMobile(params.destination),
        message: `Your SCIP verification code is ${params.code}. Valid for ${params.expiresMinutes} minutes.`,
      }),
    });
    if (!res.ok) {
      return { delivered: false, providerName: 'webhook', error: `SMS webhook failed (${res.status}).` };
    }
    return { delivered: true, providerName: 'webhook' };
  }
}

export class OtpVerificationService {
  private readonly hmacSecret: string;

  constructor(
    private readonly db: ScipStore,
    private readonly transport: OtpTransport = new EnvOtpTransport(),
    secret?: string
  ) {
    this.hmacSecret =
      secret ||
      process.env.SCIP_OTP_HMAC_SECRET?.trim() ||
      process.env.SCIP_TOKEN_SECRET?.trim() ||
      crypto.randomBytes(32).toString('hex');
  }

  public getStatus(): OtpProviderStatus {
    return {
      ...this.transport.getStatus(),
      otpTtlSeconds: OTP_TTL_SECONDS,
      resendCooldownSeconds: RESEND_COOLDOWN_SECONDS,
      maxAttempts: MAX_OTP_ATTEMPTS,
    };
  }

  public hashOtpCode(userId: string, channel: OtpChannel, target: string, code: string): string {
    return crypto
      .createHmac('sha256', this.hmacSecret)
      .update(`${userId}:${channel}:${target.trim().toLowerCase()}:${code}`)
      .digest('hex');
  }

  public async requestOtp(params: {
    userId: string;
    channel: OtpChannel;
    nowMs?: number;
  }): Promise<
    | { ok: true; channel: OtpChannel; maskedTarget: string; expiresAt: string; resendAvailableAt: string }
    | { ok: false; status: number; code: string; error: string; retryAfterSeconds?: number }
  > {
    if (!this.transport.isChannelConfigured(params.channel)) {
      return {
        ok: false,
        status: 503,
        code: 'not_configured',
        error: `${params.channel === 'email' ? 'Email' : 'SMS'} OTP verification provider is not configured on this server.`,
      };
    }

    const userRow = await this.db.getUserById(params.userId);
    if (!userRow) {
      return { ok: false, status: 404, code: 'user_not_found', error: 'User account not found.' };
    }

    const destination = params.channel === 'email' ? userRow.email : userRow.phone;
    if (!destination) {
      return {
        ok: false,
        status: 400,
        code: 'missing_target',
        error:
          params.channel === 'email'
            ? 'No email address is registered on this account.'
            : 'Add a valid Indian mobile number to your profile before requesting SMS verification.',
      };
    }

    const nowMs = params.nowMs ?? Date.now();
    const latest = await this.db.getLatestVerificationChallenge(userRow.id, params.channel);
    if (latest && !latest.consumedAt && Date.parse(latest.resendAvailableAt) > nowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((Date.parse(latest.resendAvailableAt) - nowMs) / 1000));
      return {
        ok: false,
        status: 429,
        code: 'resend_cooldown',
        retryAfterSeconds,
        error: `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
      };
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const maskedTarget = params.channel === 'email' ? maskEmail(destination) : maskPhone(destination);
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + OTP_TTL_SECONDS * 1000).toISOString();
    const resendAvailableAt = new Date(nowMs + RESEND_COOLDOWN_SECONDS * 1000).toISOString();
    const challenge: OtpChallengeRecord = {
      id: `OTP-${nowMs}-${crypto.randomInt(1000, 9999)}`,
      userId: userRow.id,
      channel: params.channel,
      targetMasked: maskedTarget,
      codeHash: this.hashOtpCode(userRow.id, params.channel, destination, code),
      attempts: 0,
      maxAttempts: MAX_OTP_ATTEMPTS,
      expiresAt,
      resendAvailableAt,
      consumedAt: null,
      createdAt,
    };

    const delivery = await this.transport.sendCode({
      channel: params.channel,
      destination,
      code,
      expiresMinutes: Math.round(OTP_TTL_SECONDS / 60),
    });

    if (!delivery.delivered) {
      await this.db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'OTP_DELIVERY_FAILED',
        module: 'verification',
        recordId: userRow.id,
        userId: userRow.id,
        userEmail: maskEmail(userRow.email),
        userRole: userRow.role,
        details: `OTP delivery failed for channel=${params.channel} target=${maskedTarget}`,
        timestamp: createdAt,
      });
      return {
        ok: false,
        status: 502,
        code: 'delivery_failed',
        error: delivery.error || 'Unable to deliver verification code through configured provider.',
      };
    }

    await this.db.withTransaction(async () => {
      await this.db.createVerificationChallenge(challenge);
      await this.db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'OTP_CHALLENGE_ISSUED',
        module: 'verification',
        recordId: challenge.id,
        userId: userRow.id,
        userEmail: maskEmail(userRow.email),
        userRole: userRow.role,
        details: `Issued ${params.channel} verification code to ${maskedTarget} via ${delivery.providerName}`,
        timestamp: createdAt,
      });
    });

    return {
      ok: true,
      channel: params.channel,
      maskedTarget,
      expiresAt,
      resendAvailableAt,
    };
  }

  public async confirmOtp(params: {
    userId: string;
    channel: OtpChannel;
    code: string;
    nowMs?: number;
  }): Promise<
    | { ok: true; channel: OtpChannel }
    | { ok: false; status: number; code: string; error: string }
  > {
    const userRow = await this.db.getUserById(params.userId);
    if (!userRow) {
      return { ok: false, status: 404, code: 'user_not_found', error: 'User account not found.' };
    }
    const target = params.channel === 'email' ? userRow.email : userRow.phone;
    if (!target) {
      return { ok: false, status: 400, code: 'missing_target', error: 'No target address registered for verification.' };
    }

    const nowMs = params.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const challenge = await this.db.getLatestVerificationChallenge(userRow.id, params.channel);
    if (!challenge || challenge.consumedAt) {
      return {
        ok: false,
        status: 400,
        code: 'no_active_challenge',
        error: 'No active verification challenge found. Request a new code first.',
      };
    }

    if (Date.parse(challenge.expiresAt) <= nowMs) {
      return {
        ok: false,
        status: 400,
        code: 'otp_expired',
        error: 'Verification code has expired. Please request a new code.',
      };
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      return {
        ok: false,
        status: 429,
        code: 'max_attempts_exceeded',
        error: 'Too many incorrect verification attempts. Request a new code.',
      };
    }

    const expectedHash = this.hashOtpCode(userRow.id, params.channel, target, params.code.trim());
    const expectedBuf = Buffer.from(challenge.codeHash, 'hex');
    const actualBuf = Buffer.from(expectedHash, 'hex');
    const matches = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!matches) {
      const nextAttempts = await this.db.incrementVerificationAttempt(challenge.id);
      const remaining = Math.max(0, challenge.maxAttempts - nextAttempts);
      await this.db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'OTP_VERIFICATION_FAILED',
        module: 'verification',
        recordId: challenge.id,
        userId: userRow.id,
        userEmail: maskEmail(userRow.email),
        userRole: userRow.role,
        details: `Invalid ${params.channel} OTP attempt (${nextAttempts}/${challenge.maxAttempts})`,
        timestamp: nowIso,
      });
      return {
        ok: false,
        status: remaining === 0 ? 429 : 400,
        code: remaining === 0 ? 'max_attempts_exceeded' : 'invalid_otp',
        error:
          remaining === 0
            ? 'Maximum verification attempts exceeded. Request a new code.'
            : `Incorrect verification code. ${remaining} attempt(s) remaining.`,
      };
    }

    await this.db.withTransaction(async () => {
      const consumed = await this.db.consumeVerificationChallenge(challenge.id, nowIso);
      if (!consumed) {
        throw new Error('OTP already consumed.');
      }
      const stripped = this.db.stripAuth(userRow);
      await this.db.upsertUser({
        ...stripped,
        emailVerified: params.channel === 'email' ? true : stripped.emailVerified,
        phoneVerified: params.channel === 'sms' ? true : stripped.phoneVerified,
        updatedAt: nowIso,
      });
      await this.db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'OTP_VERIFICATION_CONFIRMED',
        module: 'verification',
        recordId: challenge.id,
        userId: userRow.id,
        userEmail: maskEmail(userRow.email),
        userRole: userRow.role,
        details: `Verified ${params.channel} ownership for ${challenge.targetMasked}`,
        timestamp: nowIso,
      });
    });

    return { ok: true, channel: params.channel };
  }
}
