import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getWebSocketUrl } from './api';
export function useMatchSocket(matchId, onDelivery) {
    const [balls, setBalls] = useState([]);
    const [chatMessages, setChatMessages] = useState([]);
    const [connection, setConnection] = useState('offline');
    const [feedError, setFeedError] = useState(null);
    const latestSequence = useRef(0);
    const seenWickets = useRef(new Set());
    const onDeliveryRef = useRef(onDelivery);
    const addChatMessage = useCallback((message) => {
        setChatMessages((current) => current.some((item) => item.id === message.id)
            ? current
            : [...current, message].slice(-50));
    }, []);
    useEffect(() => {
        onDeliveryRef.current = onDelivery;
    }, [onDelivery]);
    useEffect(() => {
        setBalls([]);
        setChatMessages([]);
        latestSequence.current = 0;
        seenWickets.current.clear();
        setFeedError(null);
        if (!matchId) {
            setConnection('offline');
            return;
        }
        let active = true;
        let socket = null;
        let reconnectTimer;
        let retryCount = 0;
        const acceptBall = (seq, ball) => {
            if (!Number.isSafeInteger(seq) || seq <= latestSequence.current)
                return;
            latestSequence.current = seq;
            setBalls((current) => {
                if (current.some((item) => item.seq === seq))
                    return current;
                return [...current, { ...ball, seq }].slice(-100);
            });
            onDeliveryRef.current();
        };
        const handleMessage = (event) => {
            let message;
            try {
                message = JSON.parse(event.data);
            }
            catch {
                return;
            }
            if (message.type === 'ball') {
                acceptBall(message.seq, message.ball);
            }
            else if (message.type === 'commentary') {
                setBalls((current) => current.map((ball) => ball.seq === message.seq
                    ? { ...ball, commentary: message.commentary }
                    : ball));
            }
            else if (message.type === 'chat') {
                addChatMessage(message.message);
            }
            else if (message.type === 'wicket') {
                if (!Number.isSafeInteger(message.seq) || seenWickets.current.has(message.seq))
                    return;
                seenWickets.current.add(message.seq);
                window.dispatchEvent(new CustomEvent('krikbuzz:wicket', { detail: message }));
            }
        };
        const connect = () => {
            if (!active)
                return;
            setConnection(retryCount ? 'reconnecting' : 'connecting');
            socket = new WebSocket(getWebSocketUrl(matchId, latestSequence.current));
            socket.onopen = () => {
                retryCount = 0;
                setConnection('live');
            };
            socket.onmessage = handleMessage;
            socket.onerror = () => socket?.close();
            socket.onclose = () => {
                if (!active)
                    return;
                setConnection('reconnecting');
                const delay = Math.min(500 * 2 ** retryCount, 10_000);
                retryCount += 1;
                reconnectTimer = window.setTimeout(connect, delay);
            };
        };
        const loadHistory = async () => {
            try {
                const result = await api.balls(matchId);
                if (!active)
                    return;
                const history = result.balls.slice(-100);
                setBalls(history);
                latestSequence.current = result.balls.reduce((latest, ball) => Math.max(latest, ball.seq), 0);
            }
            catch (error) {
                if (active) {
                    setFeedError(error instanceof Error ? error.message : 'Unable to load deliveries');
                }
            }
            finally {
                if (active)
                    connect();
            }
        };
        void loadHistory();
        return () => {
            active = false;
            window.clearTimeout(reconnectTimer);
            socket?.close();
        };
    }, [matchId, addChatMessage]);
    return { balls, chatMessages, connection, feedError, latestSequence: latestSequence.current, addChatMessage };
}
