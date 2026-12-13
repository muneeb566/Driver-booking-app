import type { Config } from '../config.ts';

export interface SmsSender {
  sendOtp(phone: string, code: string): Promise<void>;
}

export function createSmsSender(config: Config): SmsSender {
  if (config.sms.provider === 'msg91') {
    const { msg91AuthKey, msg91TemplateId } = config.sms;
    if (!msg91AuthKey || !msg91TemplateId) throw new Error('MSG91_AUTH_KEY and MSG91_TEMPLATE_ID are required');
    return {
      async sendOtp(phone, code) {
        // MSG91 Flow API. The DLT-approved template must contain an ##otp## variable.
        const res = await fetch('https://control.msg91.com/api/v5/flow', {
          method: 'POST',
          headers: { authkey: msg91AuthKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            template_id: msg91TemplateId,
            short_url: '0',
            recipients: [{ mobiles: phone.replace('+', ''), otp: code }],
          }),
        });
        if (!res.ok) throw new Error(`MSG91 send failed: ${res.status} ${await res.text()}`);
      },
    };
  }
  return {
    async sendOtp(phone, code) {
      console.log(`[sms:console] OTP for ${phone}: ${code}`);
    },
  };
}
