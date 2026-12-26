const runOptions = [0, 1, 2, 3, 4, 5, 6];

export function createInningsState(innings, oversLimit) {
  return {
    innings,
    oversLimit,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    overs: 0,
    currentRunRate: 0,
    completed: false,
  };
}

function chooseBatterRuns(random) {
  return runOptions[Math.floor(random() * runOptions.length)];
}

export function createDelivery(state, random = Math.random, teams) {
  const roll = random();
  const overNumber = Math.floor(state.legalBalls / 6) + 1;
  const ballNumber = (state.legalBalls % 6) + 1;
  const batter = `${teams?.batting ?? 'Team'} Batter ${Math.min(state.wickets + 1, 11)}`;
  const bowler = `${teams?.bowling ?? 'Team'} Bowler ${((overNumber - 1) % 5) + 1}`;

  let batterRuns = 0;
  let extras = { type: null, runs: 0 };
  let wickets = 0;
  let isLegal = true;

  if (roll >= 0.28 && roll < 0.85) {
    const outcome = (roll - 0.28) / 0.57;
    const runIndex = Math.min(Math.floor(outcome * runOptions.length), runOptions.length - 1);
    batterRuns = runOptions[runIndex];
  } else if (roll < 0.90 && roll >= 0.85) {
    isLegal = false;
    extras = { type: 'wide', runs: 1 + Math.floor(random() * 3) };
  } else if (roll < 0.94 && roll >= 0.90) {
    isLegal = false;
    batterRuns = chooseBatterRuns(random);
    extras = { type: 'no-ball', runs: 1 };
  } else if (roll < 0.97 && roll >= 0.94) {
    extras = { type: 'bye', runs: 1 + Math.floor(random() * 4) };
  } else if (roll >= 0.97) {
    wickets = 1;
  }

  return {
    innings: state.innings,
    overNumber,
    ballNumber,
    batter,
    bowler,
    batterRuns,
    extras,
    totalRuns: batterRuns + extras.runs,
    wickets,
    isLegal,
  };
}

export function applyDelivery(state, delivery) {
  state.totalRuns += delivery.totalRuns;
  state.wickets = Math.min(10, state.wickets + delivery.wickets);
  if (delivery.isLegal) state.legalBalls += 1;

  const completedOvers = Math.floor(state.legalBalls / 6);
  const ballsInOver = state.legalBalls % 6;
  state.overs = Number(`${completedOvers}.${ballsInOver}`);
  state.currentRunRate = state.legalBalls === 0
    ? 0
    : Number((state.totalRuns / (state.legalBalls / 6)).toFixed(2));
  state.completed = state.wickets >= 10 || state.legalBalls >= state.oversLimit * 6;
  return state;
}

export async function simulateInnings({
  innings,
  overs,
  teams,
  random = Math.random,
  onDelivery = async () => {},
}) {
  const state = createInningsState(innings, overs);
  while (!state.completed) {
    const delivery = createDelivery(state, random, teams);
    applyDelivery(state, delivery);
    await onDelivery(delivery, { ...state });
  }
  return state;
}
