import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomConnection } from '../src/net/connection.ts';
import { MemoryNetwork, MemoryTransport } from './helpers/memory.ts';

let network: MemoryNetwork;
const connections: RoomConnection[] = [];
beforeEach(() => {
  network = new MemoryNetwork();
  vi.useFakeTimers();
});
afterEach(() => {
  for (const c of connections.splice(0)) c.close();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

function peer(isHost = false) {
  const transport = new MemoryTransport(network);
  const connection = new RoomConnection({
    transport,
    isHost,
    name: isHost ? 'host' : 'guest',
  });
  connections.push(connection);
  const events = { joined: vi.fn(), failed: vi.fn(), roster: vi.fn(), chat: vi.fn() };
  return { transport, connection, events, start: () => connection.start('ABCDE', events) };
}

it('ignores a late join after cancellation and leaves the transport', async () => {
  const guest = peer();
  const join = guest.transport.join.bind(guest.transport);
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  guest.transport.join = async (code) => {
    await wait;
    await join(code);
  };
  const pending = guest.start();
  guest.connection.close();
  resume();
  await pending;
  expect(guest.transport.connected).toBe(false);
  expect(guest.events.joined).not.toHaveBeenCalled();
  expect(guest.events.failed).not.toHaveBeenCalled();
});

it('cancels the handshake deadline on leave', async () => {
  const guest = peer();
  await guest.start();
  guest.connection.close();
  vi.advanceTimersByTime(12000);
  expect(guest.events.failed).not.toHaveBeenCalled();
});

it('offers a retry after waiting for an empty room', async () => {
  const guest = peer();
  await guest.start();
  expect(guest.events.joined).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10000);
  expect(guest.events.failed).toHaveBeenCalledWith({
    title: "can't join",
    retryCode: 'ABCDE',
    message: expect.stringContaining('No one'),
  });
  expect(guest.transport.connected).toBe(false);
});

it('distinguishes an unanswered greeting from an empty room', async () => {
  const guest = peer();
  const silent = peer();
  await silent.transport.join('ABCDE');
  await guest.start();
  vi.advanceTimersByTime(10000);
  expect(guest.events.failed).toHaveBeenCalledWith(
    expect.objectContaining({ message: expect.stringContaining('reach the host') }),
  );
});

it('joins once, and stays in the room when the host leaves', async () => {
  const host = peer(true);
  const guest = peer();
  await host.start();
  await guest.start();
  vi.advanceTimersByTime(12000);
  expect(host.events.joined).toHaveBeenCalledTimes(1);
  expect(guest.events.joined).toHaveBeenCalledTimes(1);
  // The room would carry on without either of them, until one is alone.
  expect(host.connection.endsWithUs).toBe(false);
  expect(guest.connection.endsWithUs).toBe(false);
  host.connection.close();
  vi.advanceTimersByTime(12000);
  expect(guest.events.failed).not.toHaveBeenCalled();
  expect(guest.transport.connected).toBe(true);
  expect(guest.connection.endsWithUs).toBe(true);
});
