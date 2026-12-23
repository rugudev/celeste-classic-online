import { describe, it, expect } from 'vitest';
import {
  isProtocolMessage,
  MAX_CHAT_LENGTH,
  MAX_NAME_LENGTH,
  PROTOCOL_VERSION,
  sanitiseChat,
  sanitiseName,
  versionMismatchReason,
} from '../src/net/protocol.ts';
import { makeRoomCode, normaliseRoomCode } from '../src/net/transport.ts';
import { inviteFromHash, roomCodeFromHash } from '../src/ui/landing.ts';

describe('isProtocolMessage', () => {
  it('accepts every valid message variant', () => {
    const valid = [
      {
        t: 'hello',
        version: PROTOCOL_VERSION,
        name: 'madeline',
        colour: 0,
        device: 'touch',
        away: false,
      },
      {
        t: 'welcome',
        hostId: 'p1',
        players: [{ id: 'p1', name: 'host', colour: 0, device: 'desktop', away: true }],
      },
      { t: 'lobby', hostId: 'p1', players: [] },
      { t: 'course', course: { id: 'classic', hash: 'abc' } },
      { t: 'course', course: { id: 'my-x', hash: 'abc' }, courseData: { levels: [] } },
      { t: 'refused', reason: 'version mismatch', version: 1 },
      { t: 'ping', id: 1, t0: 1234.5 },
      { t: 'pong', id: 1, t0: 1234.5, t1: 1240.0 },
      { t: 'chat', text: 'glhf!' },
      { t: 'bye' },
    ];
    for (const msg of valid) expect(isProtocolMessage(msg)).toBe(true);
  });

  it('lets a hello from another version through on its version alone, so it can be refused', () => {
    expect(isProtocolMessage({ t: 'hello', version: PROTOCOL_VERSION + 1 })).toBe(true);
    expect(isProtocolMessage({ t: 'hello', version: PROTOCOL_VERSION - 1, nick: 'a' })).toBe(true);
  });

  it('rejects non-objects, unknown kinds, missing fields, and non-finite numbers', () => {
    const hostile: unknown[] = [
      null,
      undefined,
      'hello',
      42,
      [],
      {},
      { t: 'unknown' },
      { t: 'hello', version: '1', name: 'a', colour: 0 },
      { t: 'hello', version: Number.NaN, name: 'a', colour: 0 },
      { t: 'hello', version: Infinity, name: 'a', colour: 0 },
      { t: 'hello', version: PROTOCOL_VERSION, name: 123, colour: 0 },
      { t: 'hello', version: PROTOCOL_VERSION },
      { t: 'hello', version: PROTOCOL_VERSION, name: 'a', colour: 0 },
      {
        t: 'hello',
        version: PROTOCOL_VERSION,
        name: 'a',
        colour: 0,
        device: 'fridge',
        away: false,
      },
      { t: 'hello', version: PROTOCOL_VERSION, name: 'a', colour: 0, device: 'touch' },
      { t: 'hello', version: PROTOCOL_VERSION, name: 'a', colour: 0, device: 'touch', away: 1 },
      { t: 'lobby', hostId: 'h', players: [{ id: 'p1', name: 'a', colour: 0, device: 'touch' }] },
      { t: 'lobby', hostId: 'h', players: [{ id: 'p1', name: 'a', colour: 0 }] },
      { t: 'welcome', hostId: 'h', players: 'not-an-array' },
      { t: 'welcome', hostId: 'h', players: [{ id: 'p1', name: 'a', colour: Number.NaN }] },
      { t: 'lobby', hostId: 123, players: [] },
      { t: 'refused', reason: 'no', version: '1' },
      { t: 'ping', id: 1 },
      { t: 'pong', id: 1, t0: 0, t1: -Infinity },
      { t: 'chat' },
      { t: 'chat', text: 123 },
      { t: 'course' },
      { t: 'course', course: { id: 'classic' } },
      { t: 'course', course: { id: 'x'.repeat(65), hash: 'abc' } },
    ];
    for (const payload of hostile) expect(isProtocolMessage(payload)).toBe(false);
  });
});

describe('versionMismatchReason', () => {
  it('returns null when versions match', () => {
    expect(versionMismatchReason(PROTOCOL_VERSION)).toBeNull();
  });

  it('explains older and newer protocol versions clearly', () => {
    const older = versionMismatchReason(PROTOCOL_VERSION - 1);
    expect(older).toContain('older');
    expect(older).toContain(String(PROTOCOL_VERSION - 1));
    expect(older).toContain(String(PROTOCOL_VERSION));

    const newer = versionMismatchReason(PROTOCOL_VERSION + 1);
    expect(newer).toContain('newer');
    expect(newer).toContain(String(PROTOCOL_VERSION + 1));
  });
});

describe('sanitiseName', () => {
  it('trims whitespace, strips control characters, and caps length', () => {
    expect(sanitiseName('  badeline \n\t ')).toBe('badeline');
    expect(sanitiseName('a\u0000b\u001fc\u007fd')).toBe('abcd');
    expect(sanitiseName('abcdefghijklmno')).toHaveLength(MAX_NAME_LENGTH);
  });
});

describe('sanitiseChat', () => {
  it('collapses newlines/tabs, strips control bytes, trims, and bounds length', () => {
    expect(sanitiseChat('  hello\n\tworld  ')).toBe('hello world');
    expect(sanitiseChat('hi\u0000there\u0007!')).toBe('hithere!');
    expect(sanitiseChat('   \n\t  ')).toBe('');
    expect(sanitiseChat('x'.repeat(MAX_CHAT_LENGTH + 40))).toHaveLength(MAX_CHAT_LENGTH);
  });
});

describe('room codes', () => {
  it('generates 5-character codes that round-trip through normaliseRoomCode', () => {
    for (let i = 0; i < 20; i++) {
      const code = makeRoomCode();
      expect(code).toHaveLength(5);
      expect(normaliseRoomCode(code)).toBe(code);
    }
  });

  it('accepts lowercase, spaces and dashes, and rejects ambiguous characters or bad lengths', () => {
    expect(normaliseRoomCode('ab-23 c')).toBe('AB23C');
    expect(normaliseRoomCode('AB23')).toBeNull();
    expect(normaliseRoomCode('AB23CD')).toBeNull();
    // I, O, 0, 1 are deliberately excluded from the alphabet.
    expect(normaliseRoomCode('ABCDI')).toBeNull();
    expect(normaliseRoomCode('ABCDO')).toBeNull();
    expect(normaliseRoomCode('ABCD0')).toBeNull();
    expect(normaliseRoomCode('ABCD1')).toBeNull();
  });

  it('parses #room=CODE from a URL hash', () => {
    expect(roomCodeFromHash('#room=ab23c')).toBe('AB23C');
    expect(roomCodeFromHash('#foo=1&room=XY%20789&bar=2')).toBe('XY789');
    expect(roomCodeFromHash('#room=INVALID1')).toBeNull();
    expect(roomCodeFromHash('#room=%E0%A4%A')).toBeNull();
    expect(roomCodeFromHash('')).toBeNull();
  });

  it('reads who sent a share link, so an invitation can name them', () => {
    expect(inviteFromHash('#room=ab23c&from=rugu')).toEqual({ code: 'AB23C', from: 'rugu' });
    // Order should not matter: the hash is not a format we control.
    expect(inviteFromHash('#from=rugu&room=AB23C')).toEqual({ code: 'AB23C', from: 'rugu' });
    expect(inviteFromHash('#room=AB23C&from=two%20words')).toEqual({
      code: 'AB23C',
      from: 'two words',
    });
  });

  it('treats the name in a share link as untrusted text', () => {
    // Anyone can edit a URL, so it is cleaned up like a name off the wire.
    expect(inviteFromHash('#room=AB23C&from=%20%20padded%20%20')?.from).toBe('padded');
    expect(inviteFromHash('#room=AB23C&from=ru%00gu')?.from).toBe('rugu');
    expect(inviteFromHash(`#room=AB23C&from=${'x'.repeat(100)}`)?.from).toHaveLength(
      MAX_NAME_LENGTH,
    );
    // A broken escape costs the name, not the invitation.
    expect(inviteFromHash('#room=AB23C&from=%E0%A4%A')).toEqual({ code: 'AB23C', from: '' });
  });

  it('is not an invitation without a room, and needs no name to be one', () => {
    expect(inviteFromHash('#from=rugu')).toBeNull();
    expect(inviteFromHash('#room=INVALID1&from=rugu')).toBeNull();
    expect(inviteFromHash('')).toBeNull();
    expect(inviteFromHash('#room=AB23C')).toEqual({ code: 'AB23C', from: '' });
  });
});
