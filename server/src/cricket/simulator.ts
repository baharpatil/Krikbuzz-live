import crypto from 'node:crypto';
import { BallCommentaryService } from '../ai/commentary.js';
import { InningsSummaryService } from '../ai/summary.js';
import { AppConfig } from '../config.js';
import { StorageAdapter } from '../db/adapter.js';
import { PubSubBus } from '../pubsub/bus.js';
import { DiagnosticsService } from '../services/diagnostics.js';
import { PredictionService } from '../services/predictions.js';
import { PushNotificationService } from '../services/push.js';
import { BallRecord, MatchRecord } from '../types.js';
import { applyDelivery, createInitialScorecard } from './engine.js';
import { SimulatedDeliveryInput } from './rosters.js';

export class MatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private isTickRunning = false;

  constructor(
    private db: StorageAdapter,
    private pubsub: PubSubBus,
    private predictions: PredictionService,
    private commentary: BallCommentaryService,
    private summaryService: InningsSummaryService,
    private pushService: PushNotificationService,
    private config: AppConfig,
    private diagnostics?: DiagnosticsService,
  ) {}

  async ensureDemoMatchSeeded(): Promise<MatchRecord> {
    let existing = await this.db.getMatch('demo');
    if (!existing) {
      const now = new Date().toISOString();
      const teamA = 'Mumbai Mavericks';
      const teamB = 'Chennai Challengers';
      const match: MatchRecord = {
        id: 'demo',
        title: `${teamA} vs ${teamB} · T${this.config.demoMatchOvers} Blast`,
        format: `T${this.config.demoMatchOvers}`,
        status: 'live',
        teamA,
        teamB,
        venue: 'Wankhede Stadium, Mumbai',
        maxOvers: this.config.demoMatchOvers,
        currentRound: 1,
        currentInnings: 1,
        latestSeq: 0,
        simulatorRunning: true,
        scheduledAt: null,
        scorecard: createInitialScorecard(teamA, teamB, this.config.demoMatchOvers),
        createdAt: now,
        updatedAt: now,
      };
      await this.db.upsertMatch(match);
      existing = match;
    }

    // Pre-warm with 4 opening deliveries on empty DB so scoreboard, balls, and Ask AI work at t=0
    if (existing.latestSeq === 0) {
      for (let i = 0; i < 4; i++) {
        const res = await this.simulateNextBall('demo');
        existing = res.match;
      }
    }

    // Seed secondary live showcase match
    const secondary = await this.db.getMatch('ind-vs-aus');
    if (!secondary) {
      const now = new Date().toISOString();
      const ind = 'India Royal XI';
      const aus = 'Australia Strikers';
      const match2: MatchRecord = {
        id: 'ind-vs-aus',
        title: `${ind} vs ${aus} · T20 Showcase`,
        format: 'T20',
        status: 'live',
        teamA: ind,
        teamB: aus,
        venue: 'Melbourne Cricket Ground',
        maxOvers: 20,
        currentRound: 1,
        currentInnings: 1,
        latestSeq: 0,
        simulatorRunning: false,
        scheduledAt: null,
        scorecard: createInitialScorecard(ind, aus, 20),
        createdAt: now,
        updatedAt: now,
      };
      await this.db.upsertMatch(match2);
      for (let i = 0; i < 6; i++) {
        await this.simulateNextBall('ind-vs-aus');
      }
    }

    // Seed an upcoming fixture so fans & evaluators can see pre-match & "Start Match" states
    const upcoming = await this.db.getMatch('rcb-vs-kkr');
    if (!upcoming) {
      const now = new Date();
      const scheduled = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
      const rcb = 'Bengaluru Blasters';
      const kkr = 'Kolkata Knights';
      const match3: MatchRecord = {
        id: 'rcb-vs-kkr',
        title: `${rcb} vs ${kkr} · Floodlight Derby`,
        format: 'T20',
        status: 'upcoming',
        teamA: rcb,
        teamB: kkr,
        venue: 'M. Chinnaswamy Stadium, Bengaluru',
        maxOvers: 20,
        currentRound: 1,
        currentInnings: 1,
        latestSeq: 0,
        simulatorRunning: false,
        scheduledAt: scheduled,
        scorecard: createInitialScorecard(rcb, kkr, 20),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      await this.db.upsertMatch(match3);
    }

    return existing;
  }

  async createMatch(params: {
    id?: string;
    teamA: string;
    teamB: string;
    venue: string;
    maxOvers: number;
    status: 'live' | 'upcoming';
    simulatorRunning?: boolean;
  }): Promise<MatchRecord> {
    const slugBase = `${params.teamA}-vs-${params.teamB}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28);
    const id = params.id?.trim() || `${slugBase}-${crypto.randomUUID().slice(0, 4)}`;
    const now = new Date();
    const isLive = params.status === 'live';
    const match: MatchRecord = {
      id,
      title: `${params.teamA} vs ${params.teamB} · T${params.maxOvers}`,
      format: `T${params.maxOvers}`,
      status: params.status,
      teamA: params.teamA,
      teamB: params.teamB,
      venue: params.venue || 'International Cricket Stadium',
      maxOvers: params.maxOvers,
      currentRound: 1,
      currentInnings: 1,
      latestSeq: 0,
      simulatorRunning: Boolean(isLive && (params.simulatorRunning ?? true)),
      scheduledAt: isLive ? null : new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      scorecard: createInitialScorecard(params.teamA, params.teamB, params.maxOvers),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    await this.db.upsertMatch(match);
    await this.pubsub.publish({
      type: 'match_created',
      matchId: match.id,
      match,
    });
    return match;
  }

  start(): void {
    if (!this.config.simulatorEnabled || this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.config.simulatorIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (this.isTickRunning) return;
    this.isTickRunning = true;
    try {
      // In Redis multi-instance mode, lease lock ensures only 1 node simulates balls
      if (this.pubsub.tryAcquireLeaderLock) {
        const ttl = Math.max(5000, this.config.simulatorIntervalMs * 2 + 1000);
        const isLeader = await this.pubsub.tryAcquireLeaderLock(
          'krikbuzz:sim:leader',
          this.config.instanceId,
          ttl,
        );
        if (!isLeader) return;
      }

      this.diagnostics?.markSimulatorTick();
      const matches = await this.db.listMatches();
      for (const m of matches) {
        if (!m.simulatorRunning || m.status === 'upcoming') continue;
        // Non-demo matches stop auto-simulating once completed; demo loops forever!
        if (m.status === 'completed' && m.id !== 'demo') {
          await this.db.updateMatchState(m.id, { simulatorRunning: false });
          continue;
        }
        await this.simulateNextBall(m.id);
      }
    } catch (err) {
      this.diagnostics?.recordError({
        category: 'simulator',
        message: 'Ball simulator tick encountered an error',
        error: err,
      });
    } finally {
      this.isTickRunning = false;
    }
  }

  async simulateNextBall(
    matchId: string,
    input?: SimulatedDeliveryInput,
  ): Promise<{ ball: BallRecord; match: MatchRecord }> {
    let outcomeMeta!: ReturnType<typeof applyDelivery>;

    const { ball, match } = await this.db.appendBallAndUpdateMatch(
      matchId,
      (nextSeq, currentMatch) => {
        outcomeMeta = applyDelivery(currentMatch, nextSeq, input);
        return {
          ball: outcomeMeta.ball,
          status: outcomeMeta.status,
          currentRound: outcomeMeta.currentRound,
          currentInnings: outcomeMeta.currentInnings,
          scorecard: outcomeMeta.scorecard,
        };
      },
    );

    if (outcomeMeta.startedNewRound) {
      await this.pubsub.publish({
        type: 'match_reset',
        matchId,
        round: match.currentRound,
        match,
      });
    }

    // Immediate WS fan-out (zero AI blocking!)
    await this.pubsub.publish({
      type: 'ball',
      matchId,
      seq: ball.seq,
      ball,
      scorecard: match.scorecard,
      round: match.currentRound,
    });

    // Non-blocking AI commentary enrichment
    this.commentary.scheduleCommentaryEnrichment(ball);

    // Score completed over predictions & broadcast leaderboard
    if (outcomeMeta.completedOver) {
      await this.predictions.scoreCompletedOver({
        matchId,
        round: match.currentRound,
        innings: outcomeMeta.completedOver.innings,
        over: outcomeMeta.completedOver.over,
        actualRuns: outcomeMeta.completedOver.actualRuns,
      });
    }

    // Generate G2 AI Innings Summary with 3 highlights when an innings concludes
    if (outcomeMeta.completedInnings) {
      const completedInnings = outcomeMeta.completedInnings;
      void (async () => {
        const roundBalls = await this.db.getBallsByRound(matchId, match.currentRound);
        const summary = await this.summaryService.generateSummary(match, completedInnings, roundBalls);
        await this.db.saveInningsSummary(summary);
        await this.pubsub.publish({
          type: 'innings_summary',
          matchId,
          summary,
        });
      })().catch((err) => {
        this.diagnostics?.recordError({
          severity: 'warn',
          category: 'ai',
          message: 'Failed generating innings summary',
          error: err,
          sourceFile: 'server/src/ai/summary.ts',
        });
      });
    }

    // Bonus: Web Push notification when a wicket falls
    if (ball.isWicket) {
      void this.pushService.notifyWicket(matchId, ball).catch((err) => {
        this.diagnostics?.recordError({
          severity: 'warn',
          category: 'push',
          message: 'Web Push wicket alert failed',
          error: err,
          sourceFile: 'server/src/services/push.ts',
        });
      });
    }

    return { ball, match };
  }

  async resetMatchRound(matchId: string): Promise<MatchRecord> {
    const match = await this.db.getMatch(matchId);
    if (!match) throw new Error(`Match ${matchId} not found`);
    const nextRound = match.currentRound + 1;
    const updated = await this.db.updateMatchState(matchId, {
      status: 'live',
      currentRound: nextRound,
      currentInnings: 1,
      scorecard: createInitialScorecard(match.teamA, match.teamB, match.maxOvers),
    });
    await this.pubsub.publish({
      type: 'match_reset',
      matchId,
      round: nextRound,
      match: updated,
    });
    return updated;
  }
}
