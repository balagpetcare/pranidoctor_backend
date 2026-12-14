import { describe, expect, it } from 'vitest';

import { buildFcmChatMessage, buildFcmDataMessage, buildFcmMessage, readFcmConfig } from './fcm.service.js';

describe('readFcmConfig', () => {
  it('returns null when anything is missing', () => {
    expect(readFcmConfig({ FCM_PROJECT_ID: 'p' } as NodeJS.ProcessEnv)).toBeNull();
  });
  it('restores newlines in the private key', () => {
    const c = readFcmConfig({ FCM_PROJECT_ID: 'p', FCM_CLIENT_EMAIL: 'a@b.c', FCM_PRIVATE_KEY: 'A\\nB' } as NodeJS.ProcessEnv);
    expect(c?.privateKey).toBe('A\nB');
  });
});

describe('buildFcmMessage', () => {
  it('builds a notification with optional data', () => {
    const m = buildFcmMessage('tok', { title: 't', body: 'b', data: { id: '1' } });
    expect(m.message.token).toBe('tok');
    expect(m.message.notification).toEqual({ title: 't', body: 'b' });
    expect(m.message.data).toEqual({ id: '1' });
  });
});

describe('call and chat messages', () => {
  it('a call alert is data only, high priority and expires with the ring time', () => {
    const m = buildFcmDataMessage('tok', { type: 'incoming_call', callId: 'c1' }, 45);
    expect(m.message).not.toHaveProperty('notification');
    expect(m.message.data.type).toBe('incoming_call');
    expect(m.message.android).toEqual({ priority: 'HIGH', ttl: '45s' });
  });
  it('a chat alert shows a notification that a newer one in the same chat replaces', () => {
    const m = buildFcmChatMessage('tok', { title: 'ডাক্তার', body: 'হ্যালো' }, 'chat_1');
    expect(m.message.notification).toEqual({ title: 'ডাক্তার', body: 'হ্যালো' });
    expect(m.message.android.notification.tag).toBe('chat_1');
  });
});
