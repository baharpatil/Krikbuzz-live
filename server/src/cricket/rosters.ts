import { ExtraType } from '../types.js';

export interface TeamRoster {
  name: string;
  shortName: string;
  color: string;
  batters: string[];
  bowlers: string[];
  fielders: string[];
}

export const TEAMS: Record<'MUM' | 'CHE' | 'IND' | 'AUS' | 'RCB' | 'KKR', TeamRoster> = {
  MUM: {
    name: 'Mumbai Mavericks',
    shortName: 'MUM',
    color: '#38bdf8',
    batters: [
      'Rohit Sharma',
      'Ishan Kishan',
      'Suryakumar Yadav',
      'Tilak Varma',
      'Hardik Pandya',
      'Tim David',
      'Nehal Wadhera',
      'Piyush Chawla',
      'Gerald Coetzee',
      'Jasprit Bumrah',
      'Akash Madhwal',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Gerald Coetzee',
      'Hardik Pandya',
      'Piyush Chawla',
      'Akash Madhwal',
    ],
    fielders: ['Suryakumar Yadav', 'Tilak Varma', 'Ishan Kishan', 'Hardik Pandya', 'Tim David'],
  },
  CHE: {
    name: 'Chennai Challengers',
    shortName: 'CHE',
    color: '#f59e0b',
    batters: [
      'Ruturaj Gaikwad',
      'Devon Conway',
      'Ajinkya Rahane',
      'Shivam Dube',
      'Ravindra Jadeja',
      'MS Dhoni',
      'Moeen Ali',
      'Deepak Chahar',
      'Matheesha Pathirana',
      'Maheesh Theekshana',
      'Tushar Deshpande',
    ],
    bowlers: [
      'Deepak Chahar',
      'Matheesha Pathirana',
      'Ravindra Jadeja',
      'Maheesh Theekshana',
      'Tushar Deshpande',
    ],
    fielders: ['Ravindra Jadeja', 'MS Dhoni', 'Ruturaj Gaikwad', 'Ajinkya Rahane', 'Moeen Ali'],
  },
  IND: {
    name: 'India Royal XI',
    shortName: 'IND',
    color: '#38bdf8',
    batters: [
      'Yashasvi Jaiswal',
      'Rohit Sharma',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Hardik Pandya',
      'Kuldeep Yadav',
      'Axar Patel',
    ],
    fielders: ['Virat Kohli', 'Ravindra Jadeja', 'Rishabh Pant', 'Suryakumar Yadav', 'Yashasvi Jaiswal'],
  },
  AUS: {
    name: 'Australia Strikers',
    shortName: 'AUS',
    color: '#fbbf24',
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
      'Nathan Ellis',
    ],
    bowlers: [
      'Mitchell Starc',
      'Pat Cummins',
      'Josh Hazlewood',
      'Adam Zampa',
      'Marcus Stoinis',
    ],
    fielders: ['Glenn Maxwell', 'Mitchell Marsh', 'Matthew Wade', 'Pat Cummins', 'Travis Head'],
  },
  RCB: {
    name: 'Bengaluru Blasters',
    shortName: 'BLR',
    color: '#ef4444',
    batters: [
      'Virat Kohli',
      'Faf du Plessis',
      'Rajat Patidar',
      'Glenn Maxwell',
      'Cameron Green',
      'Dinesh Karthik',
      'Mahipal Lomror',
      'Karn Sharma',
      'Mohammed Siraj',
      'Yash Dayal',
      'Lockie Ferguson',
    ],
    bowlers: [
      'Mohammed Siraj',
      'Lockie Ferguson',
      'Yash Dayal',
      'Glenn Maxwell',
      'Karn Sharma',
    ],
    fielders: ['Virat Kohli', 'Faf du Plessis', 'Glenn Maxwell', 'Rajat Patidar', 'Dinesh Karthik'],
  },
  KKR: {
    name: 'Kolkata Knights',
    shortName: 'KOL',
    color: '#a855f7',
    batters: [
      'Phil Salt',
      'Sunil Narine',
      'Venkatesh Iyer',
      'Shreyas Iyer',
      'Nitish Rana',
      'Andre Russell',
      'Rinku Singh',
      'Ramandeep Singh',
      'Mitchell Starc',
      'Harshit Rana',
      'Varun Chakravarthy',
    ],
    bowlers: [
      'Mitchell Starc',
      'Harshit Rana',
      'Sunil Narine',
      'Varun Chakravarthy',
      'Andre Russell',
    ],
    fielders: ['Rinku Singh', 'Shreyas Iyer', 'Andre Russell', 'Phil Salt', 'Venkatesh Iyer'],
  },
};

export interface SimulatedDeliveryInput {
  extraType?: ExtraType;
  batterRuns?: number;
  isWicket?: boolean;
  wicketType?: string | null;
  shotType?: string;
  ballSpeedKph?: number;
}

const SHOTS_BY_RUNS: Record<number, string[]> = {
  0: ['solid forward defense', 'clean leave outside off', 'back-foot punch straight to cover', 'beaten on the outside edge'],
  1: ['crisply driven to long-off', 'nudged into the mid-wicket gap', 'glided down to third man', 'tapped towards point for a quick single'],
  2: ['driven firmly through extra cover', 'worked away wide of deep square leg', 'clipped past mid-wicket for a brace'],
  3: ['timed sweetly through the covers, great running', 'lofted over mid-off, pulled up inside the rope'],
  4: ['piercing cover drive racing to the fence', 'cracking pull shot through square leg', 'cheeky scoop past fine leg', 'imperious straight drive'],
  6: ['towering slog sweep over deep mid-wicket', 'monstrous lofted drive over long-on', 'upper-cut soaring over third man', 'clean whip over deep square leg'],
};

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught behind', 'run out'];

export function getRosterForTeam(teamName: string): TeamRoster {
  const found = Object.values(TEAMS).find(
    (t) => t.name.toLowerCase() === teamName.toLowerCase() || t.shortName.toLowerCase() === teamName.toLowerCase(),
  );
  if (found) return found;

  // Deterministic custom roster for user-created teams
  const short = teamName
    .replace(/[^A-Za-z ]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 3)
    .toUpperCase() || 'XI';

  return {
    name: teamName,
    shortName: short,
    color: '#10b981',
    batters: [
      `${teamName.split(' ')[0]} Opener 1`,
      `${teamName.split(' ')[0]} Opener 2`,
      'A. Sharma',
      'R. Verma',
      'K. Patel',
      'M. Nair',
      'S. Iyer',
      'D. Kulkarni',
      'P. Singh',
      'V. Kumar',
      'N. Rao',
    ],
    bowlers: ['V. Kumar', 'P. Singh', 'N. Rao', 'D. Kulkarni', 'M. Nair'],
    fielders: ['A. Sharma', 'R. Verma', 'K. Patel', 'S. Iyer', 'M. Nair'],
  };
}

export function generateRandomDelivery(oversRemaining: number, wicketsDown: number): Required<SimulatedDeliveryInput> {
  const roll = Math.random();
  const deathBoost = oversRemaining <= 2 ? 0.08 : 0;
  const wicketDampen = wicketsDown >= 7 ? -0.02 : 0;

  if (roll < 0.05) {
    return {
      extraType: 'wide',
      batterRuns: 0,
      isWicket: false,
      wicketType: null,
      shotType: 'wide down the leg side',
      ballSpeedKph: 132 + Math.floor(Math.random() * 14),
    };
  }
  if (roll < 0.075) {
    const nbRuns = Math.random() < 0.4 ? 4 : Math.random() < 0.7 ? 1 : 0;
    return {
      extraType: 'noball',
      batterRuns: nbRuns,
      isWicket: false,
      wicketType: null,
      shotType: nbRuns === 4 ? 'free-swing boundary off an overstepped no-ball' : 'no-ball, whipped away',
      ballSpeedKph: 138 + Math.floor(Math.random() * 12),
    };
  }

  const wicketProb = Math.max(0.03, 0.065 + deathBoost * 0.35 + wicketDampen);
  if (roll < 0.075 + wicketProb) {
    const wType = WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
    return {
      extraType: null,
      batterRuns: 0,
      isWicket: true,
      wicketType: wType,
      shotType: wType === 'bowled' ? 'played down the wrong line' : 'mistimed lofted stroke',
      ballSpeedKph: 135 + Math.floor(Math.random() * 14),
    };
  }

  const r = Math.random();
  let batterRuns = 0;
  if (r < 0.25 - deathBoost * 0.5) batterRuns = 0;
  else if (r < 0.62) batterRuns = 1;
  else if (r < 0.74) batterRuns = 2;
  else if (r < 0.76) batterRuns = 3;
  else if (r < 0.90) batterRuns = 4;
  else batterRuns = 6;

  const shotList = SHOTS_BY_RUNS[batterRuns] ?? SHOTS_BY_RUNS[1];
  const shotType = shotList[Math.floor(Math.random() * shotList.length)];
  return {
    extraType: null,
    batterRuns,
    isWicket: false,
    wicketType: null,
    shotType,
    ballSpeedKph: 118 + Math.floor(Math.random() * 30),
  };
}
