import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import type { Game } from '../game/controller';
import {
  computeSetupAdvice,
  isAdvisorEnabled,
  onAdvisorChange,
  toggleAdvisor,
  type SetupAdvice,
} from '../game/advisor';
import {
  formatDailyShareText,
  getDailyChallenge,
  getDailyRecord,
  scenarioDisplayName,
  type DailyChallengeSpec,
} from '../game/daily';
import { account } from '../net/account';
import { scenarioTitle, t } from '../i18n';
import {
  fetchDailyLeaderboard,
  onDailyLeaderboardUpdate,
  type DailyLeaderboard,
  type DailyScoreEntry,
} from '../net/daily-api';
import { Verified } from './Account';
import { Modal } from './bits';

const SCENARIO_BADGES: Record<string, { icon: string; fallbackName: string }> = {
  Classic: { icon: '🏝️', fallbackName: '经典本岛' },
  Archipelago: { icon: '⛵', fallbackName: '蔚蓝群岛' },
  FogIslands: { icon: '🌫️', fallbackName: '迷雾群岛' },
  FourIslands: { icon: '🧭', fallbackName: '四岛海疆' },
  Citadels: { icon: '🏰', fallbackName: '铁卫城邦' },
  Fishermen: { icon: '🐟', fallbackName: '丰饶渔港' },
  Caravans: { icon: '🐪', fallbackName: '骆驼商队' },
  Explorers: { icon: '🏴‍☠️', fallbackName: '远洋征途' },
};

function formatScenarioBadge(scenario: string): string {
  const display = scenarioDisplayName(scenario);
  const meta = SCENARIO_BADGES[scenario];
  const label = t(display !== scenario ? display : (meta?.fallbackName ?? display), scenarioTitle(scenario));
  return meta ? `${meta.icon} ${t('剧本 · ', '')}${label}` : label;
}

function formatRankMedal(rank: number): string {
  if (rank === 1) return '🥇 #1';
  if (rank === 2) return '🥈 #2';
  if (rank === 3) return '🥉 #3';
  return `#${rank}`;
}

function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackExecCopy(text));
  }
  return Promise.resolve(fallbackExecCopy(text));
}

function fallbackExecCopy(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function DailyChallengeModal(props: {
  embedded?: boolean;
  onClose: () => void;
  onStartDaily: (spec: DailyChallengeSpec) => void;
}) {
  const spec = createMemo(() => getDailyChallenge());
  const record = createMemo(() => getDailyRecord(spec().dateKey));
  const [copied, setCopied] = createSignal(false);
  const [leaderboard, setLeaderboard] = createSignal<DailyLeaderboard | null>(null);
  const [loadingBoard, setLoadingBoard] = createSignal(false);
  const [offlineBoard, setOfflineBoard] = createSignal(false);
  let copyTimer: number | undefined;
  let fetchSeq = 0;

  const loadLeaderboard = async (dateKey: string) => {
    if (props.embedded) return;
    const seq = ++fetchSeq;
    setLoadingBoard(true);
    const board = await fetchDailyLeaderboard(dateKey);
    if (seq !== fetchSeq) return;
    setLoadingBoard(false);
    if (board === null) {
      setLeaderboard(null);
      setOfflineBoard(true);
    } else {
      setLeaderboard(board);
      setOfflineBoard(false);
    }
  };

  createEffect(() => {
    const key = spec().dateKey;
    if (!props.embedded) {
      void loadLeaderboard(key);
    }
  });

  onCleanup(
    onDailyLeaderboardUpdate((board) => {
      if (!props.embedded && board.dateKey === spec().dateKey) {
        setLeaderboard(board);
        setOfflineBoard(false);
        setLoadingBoard(false);
      }
    }),
  );

  onCleanup(() => {
    fetchSeq++;
    window.clearTimeout(copyTimer);
  });

  const handleCopyShare = () => {
    const rec = record();
    if (!rec) return;
    const card = formatDailyShareText(spec(), rec);
    void copyTextSafe(card).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const isSignedInEntry = (entry: DailyScoreEntry): boolean => {
    const me = account()?.username;
    return Boolean(me && entry.registered && entry.playerName === me);
  };

  return (
    <Modal title={t('每日同图挑战赛', 'Daily Seed Challenge')} onClose={props.onClose} wide={!props.embedded}>
      <div
        style={{
          display: 'flex',
          'flex-direction': 'column',
          gap: '10px',
          padding: '12px 14px',
          'border-radius': '10px',
          background: 'linear-gradient(145deg, rgba(240, 180, 41, 0.14), rgba(255, 255, 255, 0.04))',
          border: '1px solid rgba(240, 180, 41, 0.32)',
        }}
      >
        <div class="row" style={{ 'justify-content': 'space-between', 'align-items': 'center' }}>
          <span class="mode-tag ranked" style={{ 'font-weight': 600 }}>
            📅 {spec().dateKey}
          </span>
          <span class="seed" style={{ 'font-size': '13px', color: 'var(--accent)' }}>
            {t('种子', 'Seed')} #{spec().seed}
          </span>
        </div>

        <div>
          <div style={{ 'font-size': '18px', 'font-weight': 700, 'letter-spacing': '0.02em' }}>
            {t(spec().title, `Daily Challenge · ${scenarioTitle(spec().scenario)}`)}
          </div>
          <p class="muted small" style={{ 'margin-top': '4px' }}>
            {t(
              spec().subtitle,
              `Same-seed global speedrun · ${spec().bot === 'mcts' ? 'Hard MCTS AI' : 'Normal Greedy AI'} · ${spec().victoryPoints} VP to win`,
            )}
          </p>
        </div>

        <div class="row" style={{ gap: '6px', 'margin-top': '2px' }}>
          <span class="badge">{formatScenarioBadge(spec().scenario)}</span>
          <span class="badge">{t(`${spec().players} 人同图`, `${spec().players}P Same-Seed`)}</span>
          <span class="badge">
            AI · {spec().bot === 'mcts' ? t('困难 MCTS', 'Hard MCTS') : t('普通贪心', 'Normal')}
          </span>
          <Show when={spec().friendlyRobber}>
            <span class="badge">{t('友好强盗', 'Friendly Robber')}</span>
          </Show>
          <span class="badge">{t(`${spec().victoryPoints} 分获胜`, `${spec().victoryPoints} VP`)}</span>
        </div>
      </div>

      <Show
        when={record()}
        fallback={
          <div class="profile-card" style={{ gap: '4px' }}>
            <div style={{ 'font-weight': 600 }}>{t('今日战绩 · 尚未出征', 'Today’s Record · Not Played Yet')}</div>
            <p class="muted small">
              {t(
                '所有玩家在今日共享完全相同的岛屿地形、数字圆片与起始港口。',
                'Every player shares the exact same hex layout, number tokens, and harbors today. ',
              )}
              {props.embedded
                ? t('本局记录在当前会话内即时可分享。', 'Shareable spoiler-free result card available after completion.')
                : t('通关后将自动记录最佳回合数并上传全服验算榜！', 'Your best turn count is automatically verified and ranked globally!')}
            </p>
          </div>
        }
      >
        {(rec) => (
          <div
            class="profile-card"
            style={{
              border: rec().won
                ? '1px solid rgba(35, 130, 61, 0.45)'
                : '1px solid var(--divider-line)',
              background: rec().won ? 'rgba(35, 130, 61, 0.1)' : 'var(--surface-subtle)',
            }}
          >
            <div class="row" style={{ 'justify-content': 'space-between' }}>
              <span style={{ 'font-weight': 700, color: rec().won ? 'var(--ok)' : 'var(--text)' }}>
                {rec().won ? t('🏆 今日已获胜！', '🏆 Completed Today!') : t('⚔️ 今日最佳记录', '⚔️ Best Attempt Today')}
              </span>
              <span class="muted small">{t(`已挑战 ${rec().attempts} 次`, `${rec().attempts} attempt(s)`)}</span>
            </div>
            <div class="row" style={{ gap: '14px', 'font-size': '13px' }}>
              <span>
                {t('最佳用时：', 'Best: ')}
                <b>{rec().bestTurns !== null ? t(`${rec().bestTurns} 回合`, `${rec().bestTurns} turns`) : t('待通关', 'Pending')}</b>
              </span>
              <span>
                {t('最高得分：', 'Best VP: ')}
                <b>{t(`${rec().points} 分`, `${rec().points} VP`)}</b>
              </span>
              <span class="muted small">{t(`最近一局 ${rec().turns} 回合`, `Last run: ${rec().turns} turns`)}</span>
            </div>
            <pre
              style={{
                margin: '4px 0 0',
                padding: '8px 10px',
                'border-radius': '8px',
                background: 'var(--surface-sunken)',
                'font-family': 'inherit',
                'font-size': '12px',
                'white-space': 'pre-wrap',
                color: 'var(--muted)',
              }}
            >
              {formatDailyShareText(spec(), rec())}
            </pre>
          </div>
        )}
      </Show>

      <Show when={!props.embedded}>
        <div
          class="profile-card"
          style={{
            gap: '8px',
            border: '1px solid var(--divider-line)',
          }}
        >
          <div class="row" style={{ 'justify-content': 'space-between', 'align-items': 'center' }}>
            <div class="row" style={{ gap: '6px', 'align-items': 'center' }}>
              <span style={{ 'font-weight': 700, 'font-size': '14px' }}>{t('🏁 全服竞速排行榜', '🏁 Global Speedrun Leaderboard')}</span>
              <span class="badge" style={{ 'font-size': '10.5px' }}>
                {t('录像防作弊验算', 'Replay Verified')}
              </span>
            </div>
            <button
              type="button"
              class="small"
              disabled={loadingBoard()}
              onClick={() => void loadLeaderboard(spec().dateKey)}
            >
              {t('刷新', 'Refresh')}
            </button>
          </div>

          <Show
            when={!offlineBoard()}
            fallback={
              <div
                style={{
                  padding: '10px 12px',
                  'border-radius': '8px',
                  background: 'var(--surface-sunken)',
                  border: '1px dashed var(--panel-border)',
                  'text-align': 'center',
                }}
              >
                <div style={{ 'font-weight': 600, 'font-size': '13px', color: 'var(--muted)' }}>
                  {t('离线单机模式', 'Offline Solo Mode')}
                </div>
                <p class="muted small" style={{ 'margin-top': '2px' }}>
                  {t(
                    '当前未连接全服服务器，本机每日战绩与分享卡仍可正常使用。',
                    'Server unreachable — local daily records and share cards remain available.',
                  )}
                </p>
              </div>
            }
          >
            <Show
              when={leaderboard()}
              fallback={
                <p class="muted small" style={{ padding: '8px 0', 'text-align': 'center' }}>
                  {t('加载全服榜单中…', 'Loading leaderboard…')}
                </p>
              }
            >
              {(board) => (
                <Show
                  when={board().entries.length > 0}
                  fallback={
                    <div
                      style={{
                        padding: '12px',
                        'border-radius': '8px',
                        background: 'var(--surface-sunken)',
                        border: '1px dashed rgba(201, 131, 18, 0.35)',
                        'text-align': 'center',
                      }}
                    >
                      <span class="muted small">{t('暂无上榜记录，抢先拿今日首胜！', 'No runs submitted yet — claim #1 today!')}</span>
                    </div>
                  }
                >
                  <div
                    style={{
                      'max-height': '210px',
                      'overflow-y': 'auto',
                      'border-radius': '8px',
                      border: '1px solid var(--divider-line)',
                      background: 'var(--input-bg)',
                    }}
                  >
                    <table
                      style={{
                        width: '100%',
                        'border-collapse': 'collapse',
                        'font-size': '12.5px',
                      }}
                    >
                      <thead>
                        <tr
                          style={{
                            position: 'sticky',
                            top: 0,
                            background: 'var(--panel-solid)',
                            'z-index': 1,
                          }}
                        >
                          <th
                            style={{
                              'text-align': 'left',
                              'font-weight': 600,
                              color: 'var(--muted)',
                              padding: '5px 8px',
                              'white-space': 'nowrap',
                            }}
                          >
                            {t('名次', 'Rank')}
                          </th>
                          <th
                            style={{
                              'text-align': 'left',
                              'font-weight': 600,
                              color: 'var(--muted)',
                              padding: '5px 8px',
                            }}
                          >
                            {t('玩家', 'Player')}
                          </th>
                          <th
                            style={{
                              'text-align': 'center',
                              'font-weight': 600,
                              color: 'var(--muted)',
                              padding: '5px 6px',
                              'white-space': 'nowrap',
                            }}
                          >
                            {t('结果', 'Result')}
                          </th>
                          <th
                            style={{
                              'text-align': 'right',
                              'font-weight': 600,
                              color: 'var(--muted)',
                              padding: '5px 8px',
                              'white-space': 'nowrap',
                            }}
                          >
                            {t('回合数', 'Turns')}
                          </th>
                          <th
                            style={{
                              'text-align': 'right',
                              'font-weight': 600,
                              color: 'var(--muted)',
                              padding: '5px 8px',
                              'white-space': 'nowrap',
                            }}
                          >
                            {t('得分', 'VP')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={board().entries}>
                          {(entry) => (
                            <tr
                              style={{
                                background: isSignedInEntry(entry)
                                  ? 'rgba(240, 180, 41, 0.1)'
                                  : 'transparent',
                              }}
                            >
                              <td
                                style={{
                                  padding: '5px 8px',
                                  'border-top': '1px solid rgba(255, 255, 255, 0.06)',
                                  'font-weight': entry.rank <= 3 ? 700 : 500,
                                  color: entry.rank === 1 ? 'var(--accent)' : 'var(--text)',
                                  'white-space': 'nowrap',
                                  'font-variant-numeric': 'tabular-nums',
                                }}
                              >
                                {formatRankMedal(entry.rank)}
                              </td>
                              <td
                                style={{
                                  padding: '5px 8px',
                                  'border-top': '1px solid rgba(255, 255, 255, 0.06)',
                                  'overflow-wrap': 'anywhere',
                                }}
                              >
                                <span style={{ 'font-weight': 600 }}>{entry.playerName}</span>
                                <Show when={entry.registered}>
                                  <Verified />
                                </Show>
                              </td>
                              <td
                                style={{
                                  padding: '5px 6px',
                                  'border-top': '1px solid rgba(255, 255, 255, 0.06)',
                                  'text-align': 'center',
                                  'white-space': 'nowrap',
                                }}
                              >
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '1px 7px',
                                    'border-radius': '999px',
                                    'font-size': '11.5px',
                                    'font-weight': 600,
                                    background: entry.won
                                      ? 'rgba(35, 130, 61, 0.14)'
                                      : 'var(--surface-sunken)',
                                    color: entry.won ? 'var(--ok)' : 'var(--muted)',
                                  }}
                                >
                                  {entry.won ? t('获胜', 'Won') : t('惜败', 'Lost')}
                                </span>
                              </td>
                              <td
                                style={{
                                  padding: '5px 8px',
                                  'border-top': '1px solid rgba(255, 255, 255, 0.06)',
                                  'text-align': 'right',
                                  'white-space': 'nowrap',
                                  'font-variant-numeric': 'tabular-nums',
                                }}
                              >
                                <b>{entry.turns}</b>
                                <span class="muted small"> {t('回合', 'T')}</span>
                              </td>
                              <td
                                style={{
                                  padding: '5px 8px',
                                  'border-top': '1px solid rgba(255, 255, 255, 0.06)',
                                  'text-align': 'right',
                                  'white-space': 'nowrap',
                                  'font-variant-numeric': 'tabular-nums',
                                }}
                              >
                                <b>{entry.points}</b>
                                <span class="muted small"> {t('分', 'VP')}</span>
                              </td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </Show>
              )}
            </Show>
          </Show>
        </div>
      </Show>

      <footer>
        <button
          disabled={!record()}
          title={record() ? t('复制无剧透战绩分享文本', 'Copy spoiler-free result card') : t('完成一场今日挑战后可复制分享卡', 'Finish today’s challenge to share')}
          onClick={handleCopyShare}
        >
          {copied() ? t('已复制！', 'Copied!') : t('复制战绩分享卡', 'Copy Share Card')}
        </button>
        <button class="primary" onClick={() => props.onStartDaily(spec())}>
          {t('开始今日挑战', 'Start Daily Challenge')}
        </button>
      </footer>
    </Modal>
  );
}

const TIER_STYLE: Record<SetupAdvice['tier'], { bg: string; fg: string; border: string; glow: string }> = {
  S: {
    bg: 'linear-gradient(135deg, #f7c948, #e09f18)',
    fg: '#1b1608',
    border: '#ffe28a',
    glow: '0 3px 12px rgba(240, 180, 41, 0.55)',
  },
  A: {
    bg: 'linear-gradient(135deg, #38bdf8, #1d8ab8)',
    fg: '#061824',
    border: '#93e2ff',
    glow: '0 3px 10px rgba(56, 189, 248, 0.4)',
  },
  B: {
    bg: 'linear-gradient(135deg, #94a3b8, #64748b)',
    fg: '#0f172a',
    border: '#cbd5e1',
    glow: '0 2px 8px rgba(15, 23, 42, 0.45)',
  },
};

export function SetupAdvisorOverlay(props: {
  game: Game;
  project: (kind: 'vertex' | 'edge' | 'tile', id: number) => { x: number; y: number };
}) {
  const [enabled, setEnabled] = createSignal(isAdvisorEnabled());
  const [coords, setCoords] = createSignal<Record<number, { x: number; y: number }>>({});

  onCleanup(onAdvisorChange((on) => setEnabled(on)));

  const active = createMemo(() => {
    const g = props.game;
    const v = g.view();
    return (
      Boolean(v) &&
      !g.online &&
      !g.replay &&
      v.phase.type === 'SetupSettlement' &&
      g.me !== null &&
      v.toMove === g.me
    );
  });

  const legalVertices = createMemo(() => {
    if (!active()) return [];
    return props.game
      .legal()
      .actions.flatMap((a) => (a.type === 'BuildSettlement' ? [a.value] : []));
  });

  const advice = createMemo<SetupAdvice[]>(() => {
    if (!active() || !enabled()) return [];
    const verts = legalVertices();
    if (!verts.length) return [];
    return computeSetupAdvice(
      props.game.board,
      props.game.topology,
      props.game.view(),
      verts,
      props.game.config.scenario,
    );
  });

  // Project top-3 3D vertices into screen space via requestAnimationFrame on camera/window events.
  createEffect(() => {
    const list = advice();
    if (!active() || !enabled() || !list.length) {
      setCoords({});
      return;
    }

    let rafId = 0;
    let settleUntil = 0;

    const updatePositions = () => {
      rafId = 0;
      const next: Record<number, { x: number; y: number }> = {};
      for (const item of list) {
        try {
          const p = props.project('vertex', item.vertex);
          if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
            next[item.vertex] = p;
          }
        } catch {
          // Ignore transient projection calls before renderer layout settles.
        }
      }
      setCoords(next);
      if (performance.now() < settleUntil) {
        rafId = requestAnimationFrame(updatePositions);
      }
    };

    const scheduleSync = (dampingMs = 0) => {
      if (dampingMs > 0) {
        settleUntil = Math.max(settleUntil, performance.now() + dampingMs);
      }
      if (!rafId) {
        rafId = requestAnimationFrame(updatePositions);
      }
    };

    // Initial sync + short window to catch ResizeObserver `setInsets` camera fit.
    scheduleSync(650);

    const onResize = () => scheduleSync(450);
    const onWheel = () => scheduleSync(650);
    const onPointerMove = (ev: PointerEvent) => scheduleSync(ev.buttons !== 0 ? 550 : 0);
    const onTouchMove = () => scheduleSync(650);

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });

    onCleanup(() => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('touchmove', onTouchMove);
    });
  });

  return (
    <Show when={active()}>
      <>
        {/* Floating non-blocking 3D vertex rank/tier pins */}
        <Show when={enabled()}>
          <div
            aria-hidden="true"
            style={{
              position: 'fixed',
              inset: 0,
              'pointer-events': 'none',
              overflow: 'hidden',
              'z-index': 16,
            }}
          >
            <For each={advice()}>
              {(item) => {
                const pos = () => coords()[item.vertex];
                const theme = TIER_STYLE[item.tier];
                return (
                  <Show when={pos()}>
                    {(p) => (
                      <div
                        style={{
                          position: 'absolute',
                          left: `${p().x}px`,
                          top: `${p().y}px`,
                          transform: 'translate(-50%, calc(-100% - 11px))',
                          'pointer-events': 'none',
                          display: 'flex',
                          'flex-direction': 'column',
                          'align-items': 'center',
                          'user-select': 'none',
                        }}
                      >
                        <div
                          style={{
                            display: 'inline-flex',
                            'align-items': 'center',
                            gap: '4px',
                            padding: '2px 8px',
                            'border-radius': '999px',
                            background: theme.bg,
                            color: theme.fg,
                            border: `1.5px solid ${theme.border}`,
                            'box-shadow': theme.glow,
                            'font-size': '11.5px',
                            'font-weight': 800,
                            'line-height': '16px',
                            'white-space': 'nowrap',
                          }}
                        >
                          <span>#{item.rank}</span>
                          <span>{item.tier}</span>
                        </div>
                        <span
                          style={{
                            width: 0,
                            height: 0,
                            'border-left': '5px solid transparent',
                            'border-right': '5px solid transparent',
                            'border-top': `6px solid ${theme.border}`,
                          }}
                        />
                      </div>
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>

        {/* Top-center toggle pill + compact 3-item summary legend card */}
        <div class="advisor-overlay">
          <button
            type="button"
            classList={{ on: enabled() }}
            onClick={() => toggleAdvisor()}
            title="开启或关闭开局落村 AI 选点推荐"
            style={{
              'pointer-events': 'auto',
              'border-radius': '999px',
              padding: '5px 13px',
              'font-size': '12.5px',
              'font-weight': 600,
              background: enabled() ? 'rgba(234, 176, 52, 0.24)' : 'var(--panel-solid)',
              'backdrop-filter': 'blur(8px)',
              'box-shadow': '0 4px 14px rgba(42, 30, 16, 0.14)',
            }}
          >
            🧭 选点参谋{enabled() ? ' · 已开启' : ''}
          </button>

          <Show when={enabled() && advice().length > 0}>
            <div
              class="panel"
              role="region"
              aria-label="选点参谋推荐"
              style={{
                padding: '8px 10px',
                display: 'flex',
                'flex-direction': 'column',
                gap: '5px',
                width: 'min(360px, calc(100vw - 24px))',
                'pointer-events': 'none',
                'box-shadow': '0 8px 24px rgba(42, 30, 16, 0.16)',
              }}
            >
              <For each={advice()}>
                {(item) => {
                  const theme = TIER_STYLE[item.tier];
                  return (
                    <div
                      style={{
                        display: 'flex',
                        'flex-wrap': 'wrap',
                        'align-items': 'center',
                        gap: '6px',
                        'font-size': '12px',
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          'align-items': 'center',
                          gap: '3px',
                          padding: '1px 6px',
                          'border-radius': '999px',
                          background: theme.bg,
                          color: theme.fg,
                          'font-weight': 800,
                          'font-size': '11px',
                          'line-height': '15px',
                        }}
                      >
                        #{item.rank} {item.tier}
                      </span>
                      <span style={{ 'font-weight': 600 }}>{item.summary}</span>
                      <span
                        style={{
                          'margin-left': 'auto',
                          display: 'inline-flex',
                          gap: '4px',
                          'flex-wrap': 'wrap',
                        }}
                      >
                        <For each={item.tags.slice(0, 2)}>
                          {(tag) => (
                            <span
                              class="badge"
                              style={{ 'font-size': '10.5px', padding: '0 6px', 'line-height': '16px' }}
                            >
                              {tag}
                            </span>
                          )}
                        </For>
                      </span>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>
      </>
    </Show>
  );
}
