import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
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

export class EnvOtpTransport implements OtpTransport {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly fetchFn: typeof fetch = fetch) {}

  private hasSmtpConfig(): boolean {
    const port = Number(this.env.SCIP_OTP_EMAIL_PORT?.trim() || '465');
    return Boolean(
      this.env.SCIP_OTP_EMAIL_HOST?.trim() &&
        this.env.SCIP_OTP_EMAIL_FROM?.trim() &&
        this.env.SCIP_OTP_EMAIL_USER?.trim() &&
        this.env.SCIP_OTP_EMAIL_PASS?.trim() &&
        Number.isInteger(port) &&
        port > 0 &&
        port <= 65535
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
    if (provider === 'webhook' && this.env.SCIP_OTP_SMS_AUTH_TOKEN?.trim()) {
      try {
        const webhook = new URL(this.env.SCIP_OTP_SMS_WEBHOOK_URL?.trim() || '');
        if (webhook.protocol === 'https:' && !webhook.username && !webhook.password) return 'webhook';
      } catch {
        return 'not_configured';
      }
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
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        auth: { user, pass },
        tls: { rejectUnauthorized: true },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 10_000,
      });
      try {
        const result = await transporter.sendMail({
          from,
          to: params.destination,
          subject: 'SCIP verification code',
          text: `Your SCIP verification code is ${params.code}. It expires in ${params.expiresMinutes} minutes.`,
        });
        if (!result.accepted.some((address) => String(address).toLowerCase() === params.destination.toLowerCase())) {
          return { delivered: false, providerName: 'smtp', error: 'SMTP provider did not accept the recipient.' };
        }
        return { delivered: true, providerName: 'smtp' };
      } catch (err) {
        return { delivered: false, providerName: 'smtp', error: err instanceof Error ? err.message : 'SMTP delivery failed.' };
      } finally {
        transporter.close();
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
      let res: Response;
      try {
        res = await this.fetchWithTimeout(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: body.toString(),
          }
        );
      } catch {
        return { delivered: false, providerName: 'twilio', error: 'Twilio delivery request failed.' };
      }
      if (!res.ok) {
        return { delivered: false, providerName: 'twilio', error: `Twilio API rejected SMS (${res.status}).` };
      }
      return { delivered: true, providerName: 'twilio' };
    }

    const webhookUrl = this.env.SCIP_OTP_SMS_WEBHOOK_URL!.trim();
    const webhookToken = this.env.SCIP_OTP_SMS_AUTH_TOKEN!.trim();
    let res: Response;
    try {
      res = await this.fetchWithTimeout(webhookUrl, {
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
    } catch {
      return { delivered: false, providerName: 'webhook', error: 'SMS webhook request failed.' };
    }
    if (!res.ok) {
      return { delivered: false, providerName: 'webhook', error: `SMS webhook failed (${res.status}).` };
    }
    return { delivered: true, providerName: 'webhook' };
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal, redirect: 'error' });
    } finally {
      clearTimeout(timeout);
    }
  }
}

export class OtpVerificationService {
  private readonly hmacSecret: string | null;

  constructor(
    private readonly db: ScipStore,
    private readonly transport: OtpTransport = new EnvOtpTransport(),
    secret?: string
  ) {
    const configuredSecret = (secret ?? process.env.SCIP_OTP_HMAC_SECRET)?.trim() ?? '';
    this.hmacSecret = Buffer.byteLength(configuredSecret, 'utf8') >= 32 ? configuredSecret : null;
  }

  public getStatus(): OtpProviderStatus {
    const providerStatus = this.transport.getStatus();
    const secretConfigured = this.hmacSecret !== null;
    return {
      emailConfigured: secretConfigured && providerStatus.emailConfigured,
      smsConfigured: secretConfigured && providerStatus.smsConfigured,
      emailProvider: secretConfigured ? providerStatus.emailProvider : 'not_configured',
      smsProvider: secretConfigured ? providerStatus.smsProvider : 'not_configured',
      otpTtlSeconds: OTP_TTL_SECONDS,
      resendCooldownSeconds: RESEND_COOLDOWN_SECONDS,
      maxAttempts: MAX_OTP_ATTEMPTS,
    };
  }

  public hashOtpCode(challengeId: string, userId: string, channel: OtpChannel, target: string, code: string): string {
    if (!this.hmacSecret) {
      throw new Error('SCIP_OTP_HMAC_SECRET must contain at least 32 bytes before OTP can be enabled.');
    }
    return crypto
      .createHmac('sha256', this.hmacSecret)
      .update(JSON.stringify([challengeId, userId, channel, target.trim().toLowerCase(), code]))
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
    if (!this.hmacSecret || !this.transport.isChannelConfigured(params.channel)) {
      return {
        ok: false,
        status: 503,
        code: 'not_configured',
        error: `${params.channel === 'email' ? 'Email' : 'SMS'} OTP verification is not configured on this server.`,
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
    const code = String(crypto.randomInt(100000, 1000000));
    const maskedTarget = params.channel === 'email' ? maskEmail(destination) : maskPhone(destination);
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + OTP_TTL_SECONDS * 1000).toISOString();
    const resendAvailableAt = new Date(nowMs + RESEND_COOLDOWN_SECONDS * 1000).toISOString();
    const challengeId = `OTP-${crypto.randomUUID()}`;
    const challenge: OtpChallengeRecord = {
      id: challengeId,
      userId: userRow.id,
      channel: params.channel,
      targetMasked: maskedTarget,
      codeHash: this.hashOtpCode(challengeId, userRow.id, params.channel, destination, code),
      attempts: 0,
      maxAttempts: MAX_OTP_ATTEMPTS,
      expiresAt,
      resendAvailableAt,
      consumedAt: null,
      createdAt,
    };

    const issueResult = await this.db.withTransaction(async () => {
      await this.db.lockUserForVerification(userRow.id);
      const currentUser = await this.db.getUserById(userRow.id);
      const currentDestination = currentUser
        ? params.channel === 'email'
          ? currentUser.email
          : currentUser.phone
        : null;
      if (!currentUser || currentDestination !== destination) {
        return { changed: true as const };
      }
      const issued = await this.db.issueVerificationChallenge(challenge, nowMs);
      if (!issued.created) return { cooldown: issued.retryAfterSeconds };
      await this.db.insertAuditLog({
        id: `AUD-${crypto.randomUUID()}`,
        action: 'OTP_CHALLENGE_CREATED',
        module: 'verification',
        recordId: challenge.id,
        userId: userRow.id,
        userEmail: maskEmail(userRow.email),
        userRole: userRow.role,
        details: `Created ${params.channel} verification challenge for ${maskedTarget}`,
        timestamp: createdAt,
      });
      return { issued: true as const };
    });

    if ('changed' in issueResult) {
      return { ok: false, status: 409, code: 'target_changed', error: 'Contact details changed. Refresh and try again.' };
    }
    if ('cooldown' in issueResult) {
      const retryAfterSeconds = issueResult.cooldown;
      return {
        ok: false,
        status: 429,
        code: 'resend_cooldown',
        retryAfterSeconds,
        error: `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
      };
    }

    let delivery: OtpDeliveryResult;
    try {
      delivery = await this.transport.sendCode({
        channel: params.channel,
        destination,
        code,
        expiresMinutes: Math.round(OTP_TTL_SECONDS / 60),
      });
    } catch (error) {
      delivery = {
        delivered: false,
        providerName: 'unknown',
        error: error instanceof Error ? error.message : 'Provider request failed.',
      };
    }

    if (!delivery.delivered) {
      await this.db.withTransaction(async () => {
        await this.db.lockUserForVerification(userRow.id);
        await this.db.consumeVerificationChallenge(challenge.id, createdAt, createdAt);
        await this.db.insertAuditLog({
          id: `AUD-${crypto.randomUUID()}`,
          action: 'OTP_DELIVERY_FAILED',
          module: 'verification',
          recordId: challenge.id,
          userId: userRow.id,
          userEmail: maskEmail(userRow.email),
          userRole: userRow.role,
          details: `OTP delivery failed for channel=${params.channel} target=${maskedTarget}`,
          timestamp: createdAt,
        });
      });
      return {
        ok: false,
        status: 502,
        code: 'delivery_failed',
        error: 'Unable to deliver verification code through the configured provider.',
      };
    }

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
    if (!this.hmacSecret) {
      return { ok: false, status: 503, code: 'not_configured', error: 'OTP verification is not configured on this server.' };
    }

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
    const outcome = await this.db.withTransaction(async () => {
      await this.db.lockUserForVerification(params.userId);
      const currentUser = await this.db.getUserById(params.userId);
      if (!currentUser) return { state: 'user_not_found' as const };
      const currentTarget = params.channel === 'email' ? currentUser.email : currentUser.phone;
      if (!currentTarget) return { state: 'missing_target' as const };

      const challenge = await this.db.getLatestVerificationChallenge(currentUser.id, params.channel);
      if (!challenge || challenge.consumedAt) return { state: 'inactive' as const };
      if (Date.parse(challenge.expiresAt) <= nowMs) return { state: 'expired' as const };
      if (challenge.attempts >= challenge.maxAttempts) return { state: 'locked' as const };

      const expectedHash = this.hashOtpCode(challenge.id, currentUser.id, params.channel, currentTarget, params.code.trim());
      const expectedBuf = Buffer.from(challenge.codeHash, 'hex');
      const actualBuf = Buffer.from(expectedHash, 'hex');
      const matches = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

      if (!matches) {
        const nextAttempts = await this.db.incrementVerificationAttempt(challenge.id, nowIso);
        if (nextAttempts === null) {
          const currentChallenge = await this.db.getLatestVerificationChallenge(currentUser.id, params.channel);
          if (!currentChallenge || currentChallenge.consumedAt) return { state: 'inactive' as const };
          if (Date.parse(currentChallenge.expiresAt) <= nowMs) return { state: 'expired' as const };
          return { state: 'locked' as const };
        }
        await this.db.insertAuditLog({
          id: `AUD-${crypto.randomUUID()}`,
          action: 'OTP_VERIFICATION_FAILED',
          module: 'verification',
          recordId: challenge.id,
          userId: currentUser.id,
          userEmail: maskEmail(currentUser.email),
          userRole: currentUser.role,
          details: `Invalid ${params.channel} OTP attempt (${nextAttempts}/${challenge.maxAttempts})`,
          timestamp: nowIso,
        });
        return { state: 'invalid' as const, remaining: Math.max(0, challenge.maxAttempts - nextAttempts) };
      }

      const consumed = await this.db.consumeVerificationChallenge(challenge.id, nowIso, nowIso);
      if (!consumed) return { state: 'inactive' as const };

      const stripped = this.db.stripAuth(currentUser);
      await this.db.upsertUser({
        ...stripped,
        emailVerified: params.channel === 'email' ? true : stripped.emailVerified,
        phoneVerified: params.channel === 'sms' ? true : stripped.phoneVerified,
        updatedAt: nowIso,
      });
      await this.db.insertAuditLog({
        id: `AUD-${crypto.randomUUID()}`,
        action: 'OTP_VERIFICATION_CONFIRMED',
        module: 'verification',
        recordId: challenge.id,
        userId: currentUser.id,
        userEmail: maskEmail(currentUser.email),
        userRole: currentUser.role,
        details: `Verified ${params.channel} ownership for ${challenge.targetMasked}`,
        timestamp: nowIso,
      });
      return { state: 'verified' as const };
    });

    if (outcome.state === 'verified') return { ok: true, channel: params.channel };
    if (outcome.state === 'user_not_found') {
      return { ok: false, status: 404, code: 'user_not_found', error: 'User account not found.' };
    }
    if (outcome.state === 'missing_target') {
      return { ok: false, status: 400, code: 'missing_target', error: 'No target address registered for verification.' };
    }
    if (outcome.state === 'expired') {
      return { ok: false, status: 400, code: 'otp_expired', error: 'Verification code has expired. Please request a new code.' };
    }
    if (outcome.state === 'locked') {
      return { ok: false, status: 429, code: 'max_attempts_exceeded', error: 'Too many incorrect verification attempts. Request a new code.' };
    }
    if (outcome.state === 'invalid') {
      return {
        ok: false,
        status: outcome.remaining === 0 ? 429 : 400,
        code: outcome.remaining === 0 ? 'max_attempts_exceeded' : 'invalid_otp',
        error:
          outcome.remaining === 0
            ? 'Maximum verification attempts exceeded. Request a new code.'
            : `Incorrect verification code. ${outcome.remaining} attempt(s) remaining.`,
      };
    }
    return {
      ok: false,
      status: 400,
      code: 'no_active_challenge',
      error: 'No active verification challenge found. Request a new code first.',
    };
  }
}
