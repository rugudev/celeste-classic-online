import { Session, type SessionOptions, type ChatEvent, type PeerView } from './session.ts';
import type { Unsubscribe } from './transport.ts';

const JOIN_TIMEOUT_MS = 10_000;

export interface ConnectionError {
  title: "can't join" | 'disconnected';
  message: string;
  retryCode?: string | undefined;
}

interface RoomEvents {
  joined(session: Session): void;
  failed(detail: ConnectionError): void;
  roster(players: PeerView[]): void;
  chat(event: ChatEvent): void;
}

/** One connection attempt owns its transport, subscriptions and handshake deadline. */
export class RoomConnection {
  private closed = false;
  private session?: Session;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly unsubscribes: Unsubscribe[] = [];
  private readonly options: SessionOptions;

  constructor(options: SessionOptions) {
    this.options = options;
  }

  /** Whether the room ends when we leave it, rather than passing to another host. */
  get endsWithUs(): boolean {
    if (!this.session?.isJoined) return this.options.isHost;
    return this.session.roster().length === 1;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    for (const off of this.unsubscribes) off();
    this.session?.stop();
    void this.options.transport.leave();
  }

  async start(code: string, events: RoomEvents): Promise<void> {
    const { transport, isHost } = this.options;
    const retryCode = isHost ? undefined : code;
    const fail = (detail: ConnectionError) => {
      if (this.closed) return;
      this.close();
      events.failed(detail);
    };
    let sawPeer = transport.peers.length > 0;
    this.unsubscribes.push(
      transport.onPeerJoin(() => {
        sawPeer = true;
      }),
      transport.onError((err) => {
        // Peer discovery retries transient failures until the handshake deadline.
        if (err.code === 'internal' || err.code === 'peer-connect-failed') {
          console.warn('transport notice:', err);
          return;
        }
        fail({
          title: this.session?.isJoined ? 'disconnected' : "can't join",
          message: err.message,
          retryCode,
        });
      }),
    );
    try {
      await transport.join(code);
    } catch (err) {
      fail({
        title: "can't join",
        message: err instanceof Error ? err.message : String(err),
        retryCode,
      });
      return;
    }
    if (this.closed) {
      if (transport.connected) void transport.leave();
      return;
    }
    const session = (this.session = new Session(this.options));
    this.unsubscribes.push(
      session.onJoined(() => {
        clearTimeout(this.timer);
        events.joined(session);
      }),
      session.onRefused((message) => fail({ title: "can't join", message })),
      session.onRosterChange(() => {
        if (session.isJoined) events.roster(session.roster());
      }),
      session.onChat((event) => {
        if (session.isJoined) events.chat(event);
      }),
    );
    // Only the host's welcome confirms the room exists. A relay connection is insufficient.
    if (!isHost)
      this.timer = setTimeout(
        () =>
          fail({
            title: "can't join",
            retryCode: code,
            message: sawPeer
              ? `Couldn't reach the host in room ${code}. Your networks may not let you connect directly.`
              : `No one is in room ${code}. The code may be wrong, or the host may have closed their tab.`,
          }),
        JOIN_TIMEOUT_MS,
      );
    session.start();
  }
}
