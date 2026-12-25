function computeScorecard(balls, match) {
  const inningsData = { 1: initInnings(match?.team_a || 'Team A'), 2: initInnings(match?.team_b || 'Team B') };
  let currentInnings = 1;

  for (const b of balls) {
    const inn = inningsData[b.innings] || initInnings('Team');
    currentInnings = b.innings;

    const totalBallRuns = (b.runs || 0) + (b.extras || 0);
    inn.runs += totalBallRuns;
    if (b.is_legal) inn.legalBalls += 1;
    if (b.is_wicket) inn.wickets += 1;

    // Batter stats
    if (!inn.batters[b.batter]) {
      inn.batters[b.batter] = { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    }
    const bat = inn.batters[b.batter];
    bat.runs += b.runs || 0;
    if (b.is_legal) bat.balls += 1;
    if (b.runs === 4) bat.fours += 1;
    if (b.runs === 6) bat.sixes += 1;
    if (b.is_wicket) bat.out = true;

    // Bowler stats
    if (!inn.bowlers[b.bowler]) {
      inn.bowlers[b.bowler] = { name: b.bowler, runs: 0, wickets: 0, legalBalls: 0 };
    }
    const bowl = inn.bowlers[b.bowler];
    bowl.runs += totalBallRuns;
    if (b.is_legal) bowl.legalBalls += 1;
    if (b.is_wicket) bowl.wickets += 1;
  }

  const formatInnings = (inn) => {
    const overs = `${Math.floor(inn.legalBalls / 6)}.${inn.legalBalls % 6}`;
    const runRate = inn.legalBalls > 0 ? ((inn.runs / inn.legalBalls) * 6).toFixed(2) : '0.00';
    const battersList = Object.values(inn.batters).sort((a, b) => b.runs - a.runs);
    const bowlersList = Object.values(inn.bowlers).sort((a, b) => b.wickets - a.wickets);
    return {
      team: inn.team,
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs,
      runRate,
      topScorer: battersList[0] || null,
      batters: battersList,
      bowlers: bowlersList,
    };
  };

  return {
    currentInnings,
    innings1: formatInnings(inningsData[1]),
    innings2: formatInnings(inningsData[2]),
    totalBallsRecorded: balls.length,
    lastSeq: balls.length ? balls[balls.length - 1].seq : 0,
  };
}

function initInnings(team) {
  return { team, runs: 0, wickets: 0, legalBalls: 0, batters: {}, bowlers: {} };
}

module.exports = { computeScorecard };