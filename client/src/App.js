import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthPage } from './AuthPage';
import { ApiError, api, getSavedToken, saveToken, } from './api';
import { useMatchSocket } from './useMatchSocket';
function statusLabel(status) {
    return status === 'simulating' ? 'Live now' : status;
}
function App() {
    const [user, setUser] = useState(null);
    const [checkingSession, setCheckingSession] = useState(Boolean(getSavedToken()));
    const [browseAsGuest, setBrowseAsGuest] = useState(false);
    const [matches, setMatches] = useState([]);
    const [matchesLoading, setMatchesLoading] = useState(true);
    const [matchError, setMatchError] = useState(null);
    const [selectedMatchId, setSelectedMatchId] = useState(null);
    const [leaderboard, setLeaderboard] = useState([]);
    const [leaderboardError, setLeaderboardError] = useState(null);
    const [predictionBucket, setPredictionBucket] = useState('6-10');
    const [submittedPrediction, setSubmittedPrediction] = useState(null);
    const [predictionError, setPredictionError] = useState(null);
    const [predictionNotice, setPredictionNotice] = useState(null);
    const [chatText, setChatText] = useState('');
    const [chatError, setChatError] = useState(null);
    const [question, setQuestion] = useState('');
    const [answer, setAnswer] = useState(null);
    const [askError, setAskError] = useState(null);
    const [askLoading, setAskLoading] = useState(false);
    const [simulationMessage, setSimulationMessage] = useState(null);
    const [simulationError, setSimulationError] = useState(null);
    const [simulationLoading, setSimulationLoading] = useState(false);
    const [authPanelOpen, setAuthPanelOpen] = useState(false);
    const selectedMatch = matches.find((match) => match.id === selectedMatchId) ?? null;
    useEffect(() => {
        window.dispatchEvent(new CustomEvent('kricbuzz:ask-context', {
            detail: {
                matchId: selectedMatchId,
                authenticated: Boolean(user),
            },
        }));
    }, [selectedMatchId, user]);
    const refreshMatches = useCallback(async () => {
        try {
            const result = await api.matches();
            setMatches(result.matches);
            setMatchError(null);
            setSelectedMatchId((current) => current && result.matches.some((match) => match.id === current)
                ? current
                : result.matches[0]?.id ?? null);
        }
        catch (error) {
            setMatchError(error instanceof Error ? error.message : 'Unable to load matches');
        }
        finally {
            setMatchesLoading(false);
        }
    }, []);
    useEffect(() => {
        if (!getSavedToken()) {
            setCheckingSession(false);
            return;
        }
        let active = true;
        void api.me().then(({ user: currentUser }) => {
            if (active)
                setUser(currentUser);
        }, () => {
            saveToken(null);
            if (active)
                setUser(null);
        }).finally(() => {
            if (active)
                setCheckingSession(false);
        });
        return () => { active = false; };
    }, []);
    useEffect(() => {
        void refreshMatches();
        const interval = window.setInterval(() => void refreshMatches(), 5000);
        return () => window.clearInterval(interval);
    }, [refreshMatches]);
    const onDelivery = useCallback(() => {
        void refreshMatches();
    }, [refreshMatches]);
    const live = useMatchSocket(selectedMatchId, onDelivery);
    useEffect(() => {
        if (!selectedMatchId) {
            setLeaderboard([]);
            return;
        }
        let active = true;
        const loadLeaderboard = () => {
            void api.leaderboard(selectedMatchId).then(({ leaderboard: entries }) => {
                if (active) {
                    setLeaderboard(entries);
                    setLeaderboardError(null);
                }
            }, (error) => {
                if (active) {
                    setLeaderboardError(error instanceof Error ? error.message : 'Unable to load leaderboard');
                }
            });
        };
        loadLeaderboard();
        const interval = window.setInterval(loadLeaderboard, 10_000);
        return () => {
            active = false;
            window.clearInterval(interval);
        };
    }, [selectedMatchId]);
    const targetOver = useMemo(() => {
        if (!selectedMatch?.scoreboard)
            return { innings: 1, over: 1 };
        const score = selectedMatch.scoreboard;
        if (score.completed)
            return { innings: Math.min(score.innings + 1, 2), over: 1 };
        return { innings: score.innings, over: Math.floor(score.legalBalls / 6) + 1 };
    }, [selectedMatch]);
    const targetOverStarted = live.balls.some((ball) => ball.innings === targetOver.innings && ball.over === targetOver.over);
    const predictionKey = selectedMatch
        ? `${selectedMatch.id}:${targetOver.innings}:${targetOver.over}`
        : '';
    const alreadyPredicted = submittedPrediction === predictionKey;
    const predictionAllowed = !!user &&
        user.role === 'fan' &&
        !!selectedMatch &&
        ['scheduled', 'simulating'].includes(selectedMatch.status) &&
        targetOver.innings <= 2 &&
        targetOver.over <= selectedMatch.oversLimit &&
        !targetOverStarted &&
        !alreadyPredicted;
    function authenticated(auth) {
        saveToken(auth.token);
        setUser(auth.user);
        setBrowseAsGuest(false);
        setAuthPanelOpen(false);
    }
    function signOut() {
        saveToken(null);
        setUser(null);
        setBrowseAsGuest(true);
    }
    async function submitPrediction(event) {
        event.preventDefault();
        if (!selectedMatch)
            return;
        setPredictionError(null);
        setPredictionNotice(null);
        try {
            await api.predict(selectedMatch.id, {
                ...targetOver,
                bucket: predictionBucket,
            });
            setSubmittedPrediction(predictionKey);
            setPredictionNotice(`Prediction saved for innings ${targetOver.innings}, over ${targetOver.over}.`);
        }
        catch (error) {
            setPredictionError(error instanceof Error ? error.message : 'Unable to submit prediction');
        }
    }
    async function submitChat(event) {
        event.preventDefault();
        if (!selectedMatch)
            return;
        setChatError(null);
        try {
            const result = await api.sendChat(selectedMatch.id, chatText);
            live.addChatMessage(result.message);
            setChatText('');
        }
        catch (error) {
            const prefix = error instanceof ApiError && error.status === 422
                ? 'Message rejected by moderation: '
                : error instanceof ApiError && error.status === 429
                    ? 'You are sending messages too quickly: '
                    : error instanceof ApiError && error.status === 503
                        ? 'Moderation is temporarily unavailable: '
                        : '';
            setChatError(`${prefix}${error instanceof Error ? error.message : 'Unable to send message'}`);
        }
    }
    async function submitQuestion(event) {
        event.preventDefault();
        if (!selectedMatch)
            return;
        setAskLoading(true);
        setAskError(null);
        setAnswer(null);
        try {
            const result = await api.ask(selectedMatch.id, question);
            setAnswer(result.answer);
        }
        catch (error) {
            setAskError(error instanceof Error ? error.message : 'Unable to answer question');
        }
        finally {
            setAskLoading(false);
        }
    }
    async function startSimulation() {
        if (!selectedMatch)
            return;
        setSimulationLoading(true);
        setSimulationError(null);
        setSimulationMessage(null);
        try {
            const result = await api.simulate(selectedMatch.id);
            setSimulationMessage(result.message);
            await refreshMatches();
        }
        catch (error) {
            setSimulationError(error instanceof Error ? error.message : 'Unable to start simulation');
        }
        finally {
            setSimulationLoading(false);
        }
    }
    if (checkingSession) {
        return _jsxs("main", { className: "screen-state", children: [_jsx("span", { className: "spinner" }), "Checking your session\u2026"] });
    }
    if (!user && !browseAsGuest) {
        return (_jsx(AuthPage, { onAuthenticated: authenticated, onBrowseAsGuest: () => setBrowseAsGuest(true) }));
    }
    return (_jsxs("div", { className: "app-shell", children: [_jsxs("header", { className: "topbar", children: [_jsxs("a", { className: "brand", href: "/", "aria-label": "Kricbuzz Live home", children: [_jsx("span", { className: "brand-mark", children: "K" }), _jsxs("span", { children: ["Kricbuzz", _jsx("span", { className: "brand-light", children: " Live" })] })] }), _jsx("div", { className: "topbar-right", children: user ? (_jsxs(_Fragment, { children: [_jsxs("span", { className: "welcome", children: ["Welcome, ", _jsx("strong", { children: user.name })] }), _jsx("span", { className: `role-chip ${user.role}`, children: user.role }), _jsx("button", { className: "text-button", type: "button", onClick: signOut, children: "Log out" })] })) : (_jsx("button", { className: "button button-quiet", type: "button", onClick: () => setAuthPanelOpen((open) => !open), children: "Sign in" })) })] }), !user && authPanelOpen && (_jsx("div", { className: "auth-overlay", children: _jsx(AuthPage, { onAuthenticated: authenticated, onBrowseAsGuest: () => setAuthPanelOpen(false) }) })), _jsxs("main", { className: "page-content", children: [_jsxs("section", { className: "page-heading", children: [_jsxs("div", { children: [_jsx("p", { className: "eyebrow", children: "CRICKET, CLOSER" }), _jsx("h1", { children: "Match centre" }), _jsx("p", { className: "muted", children: "Live scores, fan predictions and every moment in between." })] }), _jsxs("label", { className: "match-picker", children: [_jsx("span", { children: "Choose match" }), _jsxs("select", { "aria-label": "Choose a match", value: selectedMatchId ?? '', onChange: (event) => setSelectedMatchId(event.target.value || null), disabled: !matches.length, children: [!matches.length && _jsx("option", { value: "", children: "No matches available" }), matches.map((match) => (_jsxs("option", { value: match.id, children: [match.teamA, " vs ", match.teamB] }, match.id)))] })] })] }), matchesLoading && !matches.length ? (_jsxs("section", { className: "empty-panel", children: [_jsx("span", { className: "spinner" }), "Loading matches\u2026"] })) : matchError ? (_jsxs("section", { className: "empty-panel error-panel", role: "alert", children: [_jsx("h2", { children: "Couldn\u2019t load matches" }), _jsx("p", { children: matchError }), _jsx("button", { className: "button button-secondary", type: "button", onClick: () => void refreshMatches(), children: "Try again" })] })) : !selectedMatch ? (_jsxs("section", { className: "empty-panel", children: [_jsx("div", { className: "empty-icon", children: "\u25CE" }), _jsx("h2", { children: "No matches yet" }), _jsx("p", { children: "Matches will appear here when they are added to Kricbuzz Live." })] })) : (_jsxs(_Fragment, { children: [_jsxs("section", { className: "score-card", "aria-label": "Current match score", children: [_jsxs("div", { className: "score-card-top", children: [_jsxs("span", { className: "match-tag", children: ["MATCH ", selectedMatch.id] }), _jsxs("span", { className: `status-pill status-${selectedMatch.status}`, children: [selectedMatch.status === 'simulating' && _jsx("span", { className: "live-dot" }), statusLabel(selectedMatch.status)] })] }), _jsxs("div", { className: "teams-row", children: [_jsxs("div", { className: "team-name", children: [_jsx("span", { className: "team-initial", children: selectedMatch.teamA.slice(0, 1).toUpperCase() }), _jsx("span", { children: selectedMatch.teamA })] }), _jsx("span", { className: "versus", children: "VS" }), _jsxs("div", { className: "team-name", children: [_jsx("span", { className: "team-initial", children: selectedMatch.teamB.slice(0, 1).toUpperCase() }), _jsx("span", { children: selectedMatch.teamB })] })] }), selectedMatch.scoreboard ? (_jsxs(_Fragment, { children: [_jsxs("div", { className: "scoreline", children: [_jsxs("span", { className: "score-value", children: [selectedMatch.scoreboard.totalRuns, _jsx("span", { className: "score-slash", children: "/" }), selectedMatch.scoreboard.wickets] }), _jsxs("span", { className: "score-overs", children: [selectedMatch.scoreboard.overs, " overs"] })] }), _jsxs("div", { className: "score-details", children: [_jsxs("span", { children: ["Innings ", selectedMatch.scoreboard.innings, " \u00B7 ", selectedMatch.scoreboard.battingTeam, " batting"] }), _jsxs("span", { children: ["Run rate ", _jsx("strong", { children: selectedMatch.scoreboard.runRate.toFixed(2) })] }), _jsx("span", { children: selectedMatch.scoreboard.completed ? 'Innings complete' : `${selectedMatch.scoreboard.ballsRemaining} balls remaining` })] })] })) : (_jsxs("div", { className: "scheduled-score", children: ["Scheduled for ", selectedMatch.oversLimit, " overs per side"] })), user?.role === 'admin' && (_jsxs("div", { className: "simulation-controls", children: [_jsx("button", { className: "button button-light", type: "button", onClick: () => void startSimulation(), disabled: simulationLoading || selectedMatch.status !== 'scheduled', children: simulationLoading ? 'Starting…' : 'Start simulation' }), simulationMessage && _jsx("span", { className: "success-message", role: "status", children: simulationMessage }), simulationError && _jsx("span", { className: "form-error", role: "alert", children: simulationError }), selectedMatch.status === 'simulating' && _jsx("span", { className: "muted-light", children: "Simulation is running" })] }))] }), _jsxs("div", { className: "live-layout", children: [_jsxs("section", { className: "panel feed-panel", "aria-labelledby": "feed-title", children: [_jsxs("div", { className: "panel-heading", children: [_jsxs("div", { children: [_jsx("p", { className: "eyebrow", children: "THE ACTION" }), _jsx("h2", { id: "feed-title", children: "Ball-by-ball" })] }), _jsxs("span", { className: `connection-state ${live.connection}`, children: [_jsx("span", { className: "connection-dot" }), live.connection] })] }), live.feedError && _jsx("p", { className: "inline-error", role: "alert", children: live.feedError }), !live.balls.length ? (_jsxs("div", { className: "feed-empty", children: [_jsx("span", { className: "empty-icon", children: "\u25F7" }), _jsx("p", { children: "No deliveries yet" }), _jsx("span", { children: "The live feed will appear here when play begins." })] })) : (_jsx("ol", { className: "ball-list", "aria-live": "polite", children: [...live.balls].reverse().map((ball) => (_jsxs("li", { className: "ball-item", children: [_jsx("div", { className: "ball-marker", children: ball.totalRuns === 0 && !ball.wickets ? '·' : ball.wickets ? 'W' : ball.totalRuns }), _jsxs("div", { className: "ball-content", children: [_jsxs("div", { className: "ball-meta", children: [_jsxs("span", { children: ["Inn ", ball.innings, " \u00B7 ", ball.over, ".", ball.ball] }), _jsxs("span", { children: [ball.batter, " vs ", ball.bowler] })] }), _jsxs("p", { className: "ball-description", children: [ball.wickets ? 'Wicket' : `${ball.batterRuns} run${ball.batterRuns === 1 ? '' : 's'} off the bat`, ball.extras.runs > 0 && ` · ${ball.extras.runs} ${ball.extras.type ?? 'extra'}`, ball.totalRuns > ball.batterRuns && ` · ${ball.totalRuns} total`, !ball.isLegal && _jsx("span", { className: "extra-tag", children: "EXTRA BALL" })] }), ball.commentary && (_jsxs("p", { className: "commentary", children: [_jsx("span", { "aria-hidden": "true", children: "\u2726" }), " ", ball.commentary] }))] })] }, ball.seq))) }))] }), _jsxs("aside", { className: "side-column", children: [_jsxs("section", { className: "panel prediction-panel", "aria-labelledby": "prediction-title", children: [_jsxs("div", { className: "panel-heading", children: [_jsxs("div", { children: [_jsx("p", { className: "eyebrow", children: "MAKE YOUR CALL" }), _jsx("h2", { id: "prediction-title", children: "Next over" })] }), _jsxs("span", { className: "over-label", children: ["INN ", targetOver.innings, " \u00B7 OVER ", targetOver.over] })] }), !user ? (_jsx("p", { className: "muted", children: "Sign in to predict the next over." })) : user.role !== 'fan' ? (_jsx("p", { className: "muted", children: "Predictions are available to fans." })) : (_jsxs("form", { onSubmit: submitPrediction, children: [_jsxs("fieldset", { className: "bucket-options", disabled: !predictionAllowed, children: [_jsx("legend", { className: "visually-hidden", children: "Choose runs scored in this over" }), ['0-5', '6-10', '11+'].map((bucket) => (_jsxs("label", { className: `bucket-option ${predictionBucket === bucket ? 'active' : ''}`, children: [_jsx("input", { type: "radio", name: "prediction", value: bucket, checked: predictionBucket === bucket, onChange: () => setPredictionBucket(bucket) }), _jsx("span", { children: bucket })] }, bucket)))] }), _jsx("button", { className: "button button-primary full-width", disabled: !predictionAllowed, children: targetOverStarted
                                                                    ? 'Over started · locked'
                                                                    : alreadyPredicted
                                                                        ? 'Prediction submitted'
                                                                        : 'Submit prediction' }), !predictionAllowed && !targetOverStarted && (_jsx("p", { className: "muted small-copy", children: "Predictions are unavailable for this match state." })), predictionNotice && _jsx("p", { className: "success-message", role: "status", children: predictionNotice }), predictionError && _jsx("p", { className: "inline-error", role: "alert", children: predictionError })] })), _jsx("div", { className: "panel-divider" }), _jsx("h3", { className: "subheading", children: "Leaderboard" }), leaderboardError ? (_jsx("p", { className: "inline-error", role: "alert", children: leaderboardError })) : leaderboard.length ? (_jsx("ol", { className: "leaderboard-list", children: leaderboard.map((entry, index) => (_jsxs("li", { children: [_jsx("span", { className: "rank", children: String(index + 1).padStart(2, '0') }), _jsxs("span", { className: "leader-name", children: [entry.name, _jsxs("small", { children: [entry.predictionCount, " predictions"] })] }), _jsxs("strong", { children: [entry.totalPoints, _jsx("small", { children: " pts" })] })] }, `${entry.name}-${index}`))) })) : (_jsx("p", { className: "muted small-copy", children: "No predictions yet. Be the first." }))] }), _jsxs("section", { className: "panel chat-panel", "aria-labelledby": "chat-title", children: [_jsxs("div", { className: "panel-heading", children: [_jsxs("div", { children: [_jsx("p", { className: "eyebrow", children: "FAN ZONE" }), _jsx("h2", { id: "chat-title", children: "Match chat" })] }), _jsx("span", { className: "chat-live", children: live.connection === 'live' ? '● LIVE' : 'OFFLINE' })] }), _jsx("div", { className: "chat-messages", "aria-live": "polite", "aria-label": "Live match chat", children: live.chatMessages.length ? live.chatMessages.map((message) => (_jsxs("article", { className: "chat-message", children: [_jsx("strong", { children: message.user }), _jsx("p", { children: message.text }), _jsx("time", { dateTime: message.createdAt, children: new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })] }, message.id))) : (_jsx("p", { className: "chat-empty", children: "No messages yet. Start the conversation." })) }), !user ? (_jsx("p", { className: "muted small-copy", children: "Sign in as a fan to join the chat." })) : user.role !== 'fan' ? (_jsx("p", { className: "muted small-copy", children: "Chat is available to fans." })) : (_jsxs("form", { className: "chat-form", onSubmit: submitChat, children: [_jsx("label", { className: "visually-hidden", htmlFor: "chat-text", children: "Your message" }), _jsx("input", { id: "chat-text", value: chatText, onChange: (event) => setChatText(event.target.value), maxLength: 500, placeholder: "Say something nice\u2026", required: true }), _jsx("button", { className: "send-button", "aria-label": "Send message", disabled: !chatText.trim(), children: "\u2191" }), chatError && _jsx("p", { className: "inline-error chat-error", role: "alert", children: chatError })] }))] }), _jsxs("section", { className: "panel ask-panel", "aria-labelledby": "ask-title", children: [_jsxs("div", { className: "panel-heading", children: [_jsxs("div", { children: [_jsx("p", { className: "eyebrow", children: "MATCH KNOWLEDGE" }), _jsx("h2", { id: "ask-title", children: "Ask the match" })] }), _jsx("span", { className: "sparkle", "aria-hidden": "true", children: "\u2726" })] }), !user ? (_jsx("p", { className: "muted small-copy", children: "Sign in to ask questions about this match." })) : (_jsxs("form", { onSubmit: submitQuestion, children: [_jsx("label", { className: "visually-hidden", htmlFor: "match-question", children: "Ask a question about this match" }), _jsxs("div", { className: "ask-input-wrap", children: [_jsx("input", { id: "match-question", value: question, onChange: (event) => setQuestion(event.target.value), placeholder: "How many runs so far?", required: true }), _jsx("button", { className: "send-button", "aria-label": "Ask question", disabled: askLoading || !question.trim(), children: askLoading ? '…' : '↗' })] }), askError && _jsx("p", { className: "inline-error", role: "alert", children: askError }), answer && _jsxs("p", { className: "answer", role: "status", children: [_jsx("span", { children: "ANSWER" }), answer] })] }))] })] })] })] }))] }), _jsxs("footer", { className: "footer", children: [_jsx("span", { children: "KRICKBUZZ LIVE" }), _jsx("span", { children: "Stay in the moment." })] })] }));
}
export default App;
