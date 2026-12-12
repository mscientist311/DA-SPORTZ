export type WhatsAppProvider = 'mock' | 'twilio' | 'meta'

export interface WhatsAppConfig {
  provider: WhatsAppProvider
  twilioAccountSid?: string
  twilioAuthToken?: string
  twilioFrom?: string
  metaPhoneNumberId?: string
  metaAccessToken?: string
  metaApiVersion?: string
}

export class WhatsAppService {
  constructor(private readonly config: WhatsAppConfig) {}

  async send(to: string, body: string): Promise<{ mock: boolean }> {
    if (this.config.provider === 'mock') {
      console.info(`[WhatsApp mock] To ${to}: ${body}`)
      return { mock: true }
    }
    if (this.config.provider === 'twilio') {
      await this.sendTwilio(to, body)
      return { mock: false }
    }
    await this.sendMeta(to, body)
    return { mock: false }
  }

  private async sendTwilio(to: string, body: string): Promise<void> {
    const { twilioAccountSid, twilioAuthToken, twilioFrom } = this.config
    if (!twilioAccountSid || !twilioAuthToken || !twilioFrom) {
      throw new Error('Twilio WhatsApp credentials are not configured.')
    }
    const auth = Buffer.from(`${twilioAccountSid}:${twilioAuthToken}`).toString('base64')
    const form = new URLSearchParams({ To: `whatsapp:${to}`, From: twilioFrom, Body: body })
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioAccountSid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    })
    if (!response.ok) throw new Error(`Twilio message failed with status ${response.status}.`)
  }

  private async sendMeta(to: string, body: string): Promise<void> {
    const { metaPhoneNumberId, metaAccessToken, metaApiVersion = 'v21.0' } = this.config
    if (!metaPhoneNumberId || !metaAccessToken) {
      throw new Error('Meta WhatsApp credentials are not configured.')
    }
    const response = await fetch(`https://graph.facebook.com/${metaApiVersion}/${metaPhoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${metaAccessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to.replace('+', ''),
        type: 'text',
        text: { body },
      }),
    })
    if (!response.ok) throw new Error(`Meta WhatsApp message failed with status ${response.status}.`)
  }
}