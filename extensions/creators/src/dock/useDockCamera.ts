import { useEffect, useRef, useState } from 'react';
import type { DockActionResult } from './useCaptureLink';

export type CameraState = 'off' | 'starting' | 'live' | 'blocked' | 'missing' | 'busy' | 'lost';

type Action = (name: string, extra?: Record<string, unknown>) => Promise<DockActionResult>;
type Listen = (listener: (message: unknown) => void) => () => void;

const CLOSED = new Set(['failed', 'closed', 'disconnected']);
// A frame asks again every two seconds until it has the picture. A link it still asks about
// after this long is stuck, and waiting for it to time out would leave the bubble dark.
const STALE_MS = 4000;

/** Every candidate travels inside the one offer, so nothing has to follow it. */
function gathered(connection: RTCPeerConnection): Promise<void> {
  if (connection.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      connection.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (connection.iceGatheringState === 'complete') done();
    };
    connection.addEventListener('icegatheringstatechange', check);
    window.setTimeout(done, 1500);
  });
}

/** The bubble is small and the link is local: keep the picture sharp instead of saving data. */
function sharpen(sender: RTCRtpSender) {
  try {
    const parameters = sender.getParameters();
    parameters.degradationPreference = 'maintain-resolution';
    for (const encoding of parameters.encodings ?? []) encoding.maxBitrate = 2_500_000;
    void sender.setParameters(parameters).catch(() => {});
  } catch {
    // The defaults still give a picture.
  }
}

/**
 * The camera behind the bubble on the recorded page. The dock opens it, so Chrome asks in the
 * extension's own name and the website never gets the camera. The picture goes to the bubble's
 * frame over a local connection; the service worker only passes the offer and the answer.
 */
export function useDockCamera({
  on,
  action,
  listen,
}: {
  on: boolean;
  action: Action;
  listen: Listen;
}): CameraState {
  const [state, setState] = useState<CameraState>('off');
  const actionRef = useRef(action);
  actionRef.current = action;

  useEffect(() => {
    if (!on) {
      setState('off');
      return undefined;
    }
    let disposed = false;
    let stream: MediaStream | null = null;
    const links = new Map<string, { connection: RTCPeerConnection; since: number }>();
    const close = (peer: string) => {
      links.get(peer)?.connection.close();
      links.delete(peer);
    };
    const holds = (peer: string, connection: RTCPeerConnection) =>
      links.get(peer)?.connection === connection;

    const offer = async (peer: string) => {
      const current = links.get(peer);
      if (!stream) return;
      if (
        current &&
        !CLOSED.has(current.connection.connectionState) &&
        Date.now() - current.since < STALE_MS
      )
        return;
      close(peer);
      const connection = new RTCPeerConnection();
      links.set(peer, { connection, since: Date.now() });
      connection.addEventListener('connectionstatechange', () => {
        if (CLOSED.has(connection.connectionState) && holds(peer, connection)) close(peer);
      });
      try {
        for (const track of stream.getTracks()) sharpen(connection.addTrack(track, stream));
        await connection.setLocalDescription(await connection.createOffer());
        await gathered(connection);
        const reply = await actionRef.current('kit:camera-offer', {
          peer,
          sdp: connection.localDescription?.sdp,
        });
        if (!holds(peer, connection)) return;
        if (reply.ok !== true || typeof reply.sdp !== 'string') throw new Error('No answer.');
        await connection.setRemoteDescription({ type: 'answer', sdp: reply.sdp });
      } catch {
        if (holds(peer, connection)) close(peer);
      }
    };

    const stopListening = listen((message) => {
      const wanted = message as { type?: unknown; op?: unknown; peer?: unknown };
      if (wanted?.type === 'camera' && wanted.op === 'want' && typeof wanted.peer === 'string')
        void offer(wanted.peer);
    });

    setState('starting');
    const media = navigator.mediaDevices;
    void (
      media
        ? media.getUserMedia({
            audio: false,
            video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' },
          })
        : Promise.reject(new DOMException('No camera here.', 'NotFoundError'))
    ).then(
      (opened) => {
        if (disposed) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
        setState('live');
        // Unplugged, or taken away in Chrome: the bubble would stay on its last picture.
        for (const track of opened.getTracks())
          track.addEventListener(
            'ended',
            () => {
              if (disposed || stream !== opened) return;
              setState('lost');
              void actionRef.current('kit:camera-fault', { fault: 'lost' });
            },
            { once: true },
          );
      },
      (error: unknown) => {
        if (disposed) return;
        const name = (error as { name?: string })?.name;
        const fault =
          name === 'NotAllowedError' || name === 'SecurityError'
            ? 'blocked'
            : name === 'NotReadableError' || name === 'AbortError'
              ? 'busy'
              : 'missing';
        setState(fault);
        void actionRef.current('kit:camera-fault', { fault });
      },
    );

    return () => {
      disposed = true;
      stopListening();
      for (const peer of [...links.keys()]) close(peer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };
  }, [on, listen]);

  return state;
}
