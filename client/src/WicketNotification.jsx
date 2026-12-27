import { useEffect, useState } from 'react';

export default function WicketNotification() {
  const [wicket, setWicket] = useState(null);

  useEffect(() => {
    const handleWicket = (event) => setWicket(event.detail);
    window.addEventListener('krikbuzz:wicket', handleWicket);
    return () => window.removeEventListener('krikbuzz:wicket', handleWicket);
  }, []);

  if (!wicket) return null;

  return (
    <section className="wicket-notification" role="alert" aria-live="assertive">
      <span className="wicket-icon" aria-hidden="true">W</span>
      <div className="wicket-details">
        <p className="wicket-kicker">WICKET · INNINGS {wicket.innings}</p>
        <h2>{wicket.batter}</h2>
        <p>{wicket.bowler} bowling · Over {wicket.over}.{wicket.ball}</p>
        <strong>
          {wicket.score.runs}/{wicket.score.wickets}
          <span> ({wicket.score.overs} overs)</span>
        </strong>
      </div>
      <button
        className="wicket-dismiss"
        type="button"
        aria-label="Dismiss wicket notification"
        onClick={() => setWicket(null)}
      >
        ×
      </button>
    </section>
  );
}
