import { useEffect, useRef, useState } from 'react';

export function useMatchSocket(matchId = 'demo') {
  const [balls, setBalls] = useState([]);
  const [chat, setChat] = useState([]);
  const [connected, setConnected] = useState(false);
  const [leaderboardTick, setLeaderboardTick] = useState(0);
  const lastSeqRef = useRef(0);

  useEffect(() => {
    let ws;
    let timer;
    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${window.location.host}/ws?matchId=${matchId}&since=${lastSeqRef.current}`;
      ws = new WebSocket(url);

      ws.onopen = () => setConnected(true);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'ball') {
          if (msg.seq > lastSeqRef.current) lastSeqRef.current = msg.seq;
          setBalls((prev) => (prev.some((b) => b.seq === msg.seq) ? prev : [...prev, msg]));
        } else if (msg.type === 'commentary') {
          setBalls((prev) => prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b)));
        } else if (msg.type === 'chat') {
          setChat((prev) => [...prev.slice(-49), msg]);
        } else if (msg.type === 'leaderboard') {
          setLeaderboardTick((t) => t + 1);
        } else if (msg.type === 'reset') {
          lastSeqRef.current = 0;
          setBalls([]);
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!cancelled) timer = setTimeout(connect, 1500);
      };
    };

    connect();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (ws) ws.close();
    };
  }, [matchId]);

  return { balls, chat, connected, leaderboardTick };
}