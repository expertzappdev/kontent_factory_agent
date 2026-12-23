import crypto from 'node:crypto';

export const PHONE_ID = '1000000000001';
export const APP_SECRET = 'test-app-secret';
export const LEAD = '919876543210';

export const sign = (body, secret = APP_SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;

export const textMessage = (id, body, from = LEAD, extra = {}) => ({ id, from, timestamp: '1797940000', type: 'text', text: { body }, ...extra });

export function payload(messages, { phoneId = PHONE_ID, name = 'Asha', statuses } = {}) {
    return {
        object: 'whatsapp_business_account',
        entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: phoneId },
            contacts: [...new Set(messages.map((message) => message.from))].map((waId) => ({ wa_id: waId, profile: { name } })),
            messages,
            statuses,
        } }] }],
    };
}
