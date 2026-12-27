import { useEffect, useRef, useState } from 'react';
import { api, getSavedToken } from './api.js';

const CONTEXT_EVENT = 'kricbuzz:ask-context';

function speechRecognitionConstructor() {
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

function recognitionErrorMessage(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was denied. Allow access in your browser settings or type your question.';
    case 'audio-capture':
      return 'No microphone was found. Connect a microphone or type your question.';
    case 'no-speech':
      return 'No speech was detected. Try again or type your question.';
    case 'network':
      return 'Speech recognition is unavailable right now. You can still type your question.';
    case 'aborted':
      return '';
    default:
      return 'Speech recognition failed. Try again or type your question.';
  }
}

function MicrophoneIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-4 0h8" />
    </svg>
  );
}

function SpeakerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10v4h4l5 4V6l-5 4H4Z" />
      <path d="M16 9a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12" />
    </svg>
  );
}

export default function AskMatchVoice() {
  const [context, setContext] = useState({
    matchId: null,
    authenticated: Boolean(getSavedToken()),
  });
  const [open, setOpen] = useState(false);
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const recognitionRef = useRef(null);
  const synthRef = useRef(null);

  useEffect(() => {
    setSupported(Boolean(speechRecognitionConstructor()));
    synthRef.current = window.speechSynthesis ?? null;
    const select = document.querySelector('.match-picker select');
    if (select?.value) {
      setContext((current) => ({ ...current, matchId: select.value }));
    }

    const updateContext = (event) => {
      setContext({
        matchId: event.detail?.matchId ?? null,
        authenticated: Boolean(event.detail?.authenticated),
      });
    };
    window.addEventListener(CONTEXT_EVENT, updateContext);
    return () => {
      window.removeEventListener(CONTEXT_EVENT, updateContext);
      recognitionRef.current?.abort();
      synthRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (!context.authenticated || !context.matchId) {
      setOpen(false);
      recognitionRef.current?.abort();
      synthRef.current?.cancel();
      setListening(false);
      setSpeaking(false);
    }
  }, [context]);

  async function ask(questionText) {
    const cleanQuestion = questionText.trim();
    if (!cleanQuestion || !context.matchId || busy) return;

    setBusy(true);
    setError('');
    setAnswer('');
    synthRef.current?.cancel();
    setSpeaking(false);
    try {
      const result = await api.ask(context.matchId, cleanQuestion);
      setAnswer(result.answer);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to answer this question');
    } finally {
      setBusy(false);
    }
  }

  function startRecognition() {
    const Recognition = speechRecognitionConstructor();
    if (!Recognition) {
      setError('Speech recognition is not supported here. Type your question instead.');
      return;
    }

    setError('');
    const recognition = new Recognition();
    recognitionRef.current = recognition;
    recognition.lang = navigator.language || 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
      if (!transcript) {
        setError('No speech was detected. Try again or type your question.');
        return;
      }
      setQuestion(transcript);
      void ask(transcript);
    };
    recognition.onerror = (event) => {
      const message = recognitionErrorMessage(event.error);
      if (message) setError(message);
      setListening(false);
    };
    recognition.onend = () => setListening(false);

    try {
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
      setError('Could not start the microphone. Check its permission or type your question.');
    }
  }

  function stopRecognition() {
    recognitionRef.current?.stop();
    setListening(false);
  }

  function playAnswer() {
    if (!answer || !synthRef.current || !window.SpeechSynthesisUtterance) {
      setError('Speech playback is not supported in this browser.');
      return;
    }
    if (speaking) {
      synthRef.current.cancel();
      setSpeaking(false);
      return;
    }

    synthRef.current.cancel();
    const utterance = new window.SpeechSynthesisUtterance(answer);
    utterance.lang = navigator.language || 'en-US';
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => {
      setSpeaking(false);
      setError('Could not play the spoken answer.');
    };
    setError('');
    setSpeaking(true);
    synthRef.current.speak(utterance);
  }

  if (!context.authenticated || !context.matchId) return null;

  return (
    <div className="ask-voice-widget">
      {open && (
        <section
          className="ask-voice-panel"
          id="ask-voice-panel"
          aria-labelledby="ask-voice-title"
        >
          <header className="ask-voice-header">
            <div className="ask-voice-brand">
              <span className="ask-voice-spark" aria-hidden="true">✦</span>
              <div>
                <p>LIVE MATCH ASSISTANT</p>
                <h2 id="ask-voice-title">Ask the match</h2>
              </div>
            </div>
            <button
              className="ask-voice-close"
              type="button"
              aria-label="Close Ask the Match"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </header>

          <p className="ask-voice-intro">Ask about the score, players, or a moment in the game.</p>
          <form
            className="ask-voice-form"
            onSubmit={(event) => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <label className="visually-hidden" htmlFor="ask-voice-question">
              Your match question
            </label>
            <input
              id="ask-voice-question"
              autoComplete="off"
              maxLength={1000}
              placeholder="e.g. Who scored the most runs?"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              disabled={busy || listening}
            />
            <button
              className={`ask-voice-mic ${listening ? 'listening' : ''}`}
              type="button"
              aria-label={listening ? 'Stop listening' : supported ? 'Ask by voice' : 'Voice input unavailable'}
              aria-pressed={listening}
              disabled={!supported || busy}
              onClick={listening ? stopRecognition : startRecognition}
            >
              <MicrophoneIcon />
            </button>
            <button
              className="ask-voice-send"
              type="submit"
              aria-label="Send question"
              disabled={!question.trim() || busy || listening}
            >
              {busy ? <span className="ask-voice-spinner" /> : '↗'}
            </button>
          </form>

          <p className="ask-voice-hint" aria-live="polite">
            {listening
              ? 'Listening… speak your question'
              : supported
                ? 'Tap the microphone to speak, or type your question.'
                : 'Voice input is not supported here. Type your question instead.'}
          </p>
          {error && <p className="ask-voice-error" role="alert">{error}</p>}

          {answer && (
            <div className="ask-voice-answer" aria-live="polite">
              <div className="ask-voice-answer-label">
                <span>ANSWER</span>
                {synthRef.current && window.SpeechSynthesisUtterance && (
                  <button
                    className="ask-voice-play"
                    type="button"
                    onClick={playAnswer}
                    aria-label={speaking ? 'Stop answer playback' : 'Play answer aloud'}
                  >
                    <SpeakerIcon />
                    {speaking ? 'Stop' : 'Listen'}
                  </button>
                )}
              </div>
              <p>{answer}</p>
            </div>
          )}
        </section>
      )}

      <button
        className={`ask-voice-launch ${open ? 'open' : ''}`}
        type="button"
        aria-expanded={open}
        aria-controls="ask-voice-panel"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="ask-voice-launch-star" aria-hidden="true">✦</span>
        <span>{open ? 'Close assistant' : 'Ask the match'}</span>
      </button>
    </div>
  );
}
