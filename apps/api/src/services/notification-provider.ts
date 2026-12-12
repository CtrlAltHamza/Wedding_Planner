import { z } from 'zod';
import type { AppConfig } from '../config.js';

export interface NotificationInput {
  jobId: string;
  phone: string;
  guestName: string;
  eventName: string;
  when: string;
  venue: string;
  templateName: string;
  templateLanguage: string;
  templateVersion: string;
}
export interface NotificationProvider {
  readonly name: 'mock' | 'meta';
  send(input: NotificationInput): Promise<{ messageId: string }>;
}
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
  }
}
export class MockProvider implements NotificationProvider {
  readonly name = 'mock' as const;
  async send(input: NotificationInput) {
    return { messageId: 'mock:' + input.jobId };
  }
}
export class MetaCloudProvider implements NotificationProvider {
  readonly name = 'meta' as const;
  constructor(
    private readonly config: AppConfig,
    private readonly request: typeof fetch = fetch,
  ) {
    if (!config.metaAccessToken || !config.metaPhoneNumberId || !config.metaGraphVersion)
      throw new Error('Meta messaging is not configured');
  }
  async send(input: NotificationInput) {
    let response: Response;
    try {
      response = await this.request(
        'https://graph.facebook.com/' +
          this.config.metaGraphVersion +
          '/' +
          this.config.metaPhoneNumberId +
          '/messages',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: {
            Authorization: 'Bearer ' + this.config.metaAccessToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: input.phone.slice(1),
            type: 'template',
            biz_opaque_callback_data: input.jobId,
            template: {
              name: input.templateName,
              language: { code: input.templateLanguage },
              components: [
                {
                  type: 'body',
                  parameters: [
                    input.guestName,
                    input.eventName,
                    input.when,
                    input.venue || 'Venue to be confirmed',
                  ].map((text) => ({ type: 'text', text })),
                },
              ],
            },
          }),
        },
      );
    } catch {
      throw new ProviderError('META_NETWORK', true);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderError(
        'META_HTTP_' + response.status,
        response.status === 429 || response.status >= 500,
      );
    }
    let body: unknown;
    try {
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Empty response');
      const chunks: Uint8Array[] = [];
      let length = 0;
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        length += item.value.byteLength;
        if (length > 65536) {
          await reader.cancel();
          throw new Error('Oversized response');
        }
        chunks.push(item.value);
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new ProviderError('META_RESPONSE', true);
    }
    const result = z
      .object({
        messages: z
          .array(z.object({ id: z.string().min(1).max(240) }))
          .min(1)
          .max(10),
      })
      .safeParse(body);
    if (!result.success) throw new ProviderError('META_RESPONSE', true);
    return { messageId: result.data.messages[0]!.id };
  }
}
export function createNotificationProvider(config: AppConfig): NotificationProvider {
  return config.notificationProvider === 'meta'
    ? new MetaCloudProvider(config)
    : new MockProvider();
}
