// apps/api/src/lib/sse-bus.ts

import { EventEmitter } from 'node:events';

export type LiveEventName =
  | 'session.started'
  | 'session.closed'
  | 'gang.switched'
  | 'gangs.synced'
  | 'bridge.status'
  | 'exemption.updated'
  | 'playtime.reset';

export interface LiveEventMessage {
  event: LiveEventName;
  gangId?: string | null;
  serverId?: string | null;
  timestamp: string;
  payload: Record<string, unknown>;
}

class LiveEventBus extends EventEmitter {
  publish(msg: LiveEventMessage) {
    this.emit('live', msg);
  }

  subscribe(handler: (msg: LiveEventMessage) => void): () => void {
    this.on('live', handler);
    return () => this.off('live', handler);
  }
}

export const sseBus = new LiveEventBus();
sseBus.setMaxListeners(500);
