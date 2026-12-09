import { createEffect, createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { CITY_FLAG, EMPTY } from '../engine';
import type { Game } from '../game/controller';
import { t } from '../i18n';

/** Curated 3-minute beginner tutorial match preset (`humanSeat = 0`, `friendlyRobber = true`, `eventDeck = true`). */
export const TUTORIAL_PRESET = {
  players: 3,
  seed: 20261128,
  scenario: 'Classic' as const,
  victoryPoints: 8,
};

interface StepSpec {
  step: 1 | 2 | 3 | 4 | 5 | 6;
  titleZh: string;
  titleEn: string;
  bodyZh: string;
  bodyEn: string;
  tipZh: string;
  tipEn: string;
}

const STEPS: readonly StepSpec[] = [
  {
    step: 1,
    titleZh: '第 1/6 步 · 建立首座村庄',
    titleEn: 'Step 1/6 · Build Your 1st Settlement',
    bodyZh: '点击棋盘上发光的交叉点建立第一座村庄。优先挑选同时毗邻砖（丘陵）、木（森林）与麦/矿的 6、8、5、9 高产交叉点！',
    bodyEn: 'Click a glowing intersection to place your first Settlement. Aim for 3-hex junctions with 6, 8, 5, or 9 tokens covering Brick, Wood, Grain & Ore!',
    tipZh: '红字 6 与 8 掷出概率最高（各 5/36）；注意两座房子之间至少要隔开 2 条边（隔一格距离规则）。',
    tipEn: 'Red 6 & 8 roll most often (5/36 each). Remember the Distance Rule: buildings must be at least 2 edges apart.',
  },
  {
    step: 2,
    titleZh: '第 2/6 步 · 铺设起始道路',
    titleEn: 'Step 2/6 · Place Your 1st Road',
    bodyZh: '点击刚才村庄旁发光的边铺设第一条道路。后续新村庄必须沿着己方道路向外延伸。',
    bodyEn: 'Click a glowing edge touching your Settlement to build a free Road. Future settlements must connect to your road network.',
    tipZh: '朝内陆高产交叉点或海边 3:1 / 2:1 贸易港口方向铺路，能为扩张抢占先机。',
    tipEn: 'Point roads toward rich inland junctions or coastal 3:1 / 2:1 trade harbors.',
  },
  {
    step: 3,
    titleZh: '第 3/6 步 · 二轮落村拿起始牌',
    titleEn: 'Step 3/6 · 2nd Settlement & Starting Hand',
    bodyZh: '开局采用「1→2→3→3→2→1」蛇形顺位！放完第二座村庄与相连道路后，你将立即获得第二座村庄相邻地形各 1 张起始资源牌！',
    bodyEn: 'Setup follows snake order (1→2→3→3→2→1)! Your 2nd Settlement immediately grants 1 resource card from each adjacent producing hex!',
    tipZh: '第二座村庄尽量补齐首村缺少的资源种类（森林=木、丘陵=砖、牧场=羊、农田=麦、山脉=矿）。',
    tipEn: 'Cover missing resources with your 2nd spot (Forest=Wood, Hills=Brick, Pasture=Wool, Fields=Grain, Mountains=Ore).',
  },
  {
    step: 4,
    titleZh: '第 4/6 步 · 掷骰产出与防 7 爆牌',
    titleEn: 'Step 4/6 · Roll Dice & Watch Out for 7',
    bodyZh: '轮到你时点击右下角【掷骰子】（或按空格键）。等于骰子点数的地块会向全桌相邻村庄发 1 张牌、城市发 2 张牌！',
    bodyEn: 'Click [Roll Dice] (or press Space). Every hex matching the dice sum pays 1 card per Settlement and 2 per City to all adjacent players!',
    tipZh: '重要规则：一旦有人掷出 7 点，手牌超过 7 张的玩家必须立刻弃掉一半，且掷骰者可移动强盗堵死一块地并抢 1 张牌！',
    tipEn: 'Key rule: Rolling a 7 forces anyone holding >7 cards to discard half, then moves the Robber to block a hex and steal 1 card!',
  },
  {
    step: 5,
    titleZh: '第 5/6 步 · 贸易换牌与修路建村',
    titleEn: 'Step 5/6 · Trade & Expand',
    bodyZh: '主阶段手牌凑不齐时点击【交易】（可用银行 4:1、港口 3:1/2:1 换所缺资源，或向 AI 报价），再点【道路】或【村庄】扩张版图。',
    bodyEn: 'Short on a resource? Click [Trade] (4:1 with Bank, 3:1 or 2:1 at Harbors, or offer AI players), then click [Road] or [Settlement] to expand.',
    tipZh: '修路花费 1砖+1木，建村花费 1砖+1木+1羊+1麦（每座村庄计 1 分）。别长期囤超 7 张牌以防爆牌！',
    tipEn: 'Road costs 1 Brick + 1 Wood; Settlement costs Brick + Wood + Wool + Grain (+1 VP). Spend cards before exceeding 7!',
  },
  {
    step: 6,
    titleZh: '第 6/6 步 · 升城买卡冲刺 8 分获胜',
    titleEn: 'Step 6/6 · Cities, Dev Cards & Win at 8 VP',
    bodyZh: '花 2麦+3矿将村庄升级为【城市】（共值 2 分且双倍产牌）！连路 ≥5 段夺【最长道路 +2 分】，出 ≥3 张骑士夺【最大骑士 +2 分】，先到 8 分获胜！',
    bodyEn: 'Spend 2 Grain + 3 Ore to upgrade a Settlement into a City (2 VP & double yield)! Claim Longest Road (5+, +2 VP) or Largest Army (3+ Knights, +2 VP) — first to 8 VP wins!',
    tipZh: '发展卡规则：刚买的发展卡需等到你的下一回合才能打出（每回合限打 1 张；暗分卡买到即自动 +1 分）。',
    tipEn: 'Dev Card rule: Newly bought Dev Cards can only be played starting next turn (max 1 played per turn; VP cards count immediately).',
  },
];

export function TutorialCoach(props: { game: Game; onExitTutorial: () => void }) {
  const [minStep, setMinStep] = createSignal(1);
  const [manualStep, setManualStep] = createSignal<number | null>(null);
  const [seenRoll, setSeenRoll] = createSignal(false);

  createEffect(() => {
    const v = props.game.view();
    if (!v) return;
    const mySeat = props.game.me ?? 0;
    if (
      (v.current === mySeat &&
        v.phase.type !== 'SetupSettlement' &&
        v.phase.type !== 'SetupRoad' &&
        v.phase.type !== 'PreRoll') ||
      v.turn > 0
    ) {
      setSeenRoll(true);
    }
  });

  const progress = createMemo(() => {
    const v = props.game.view();
    if (!v) {
      return {
        detected: 1,
        myTurn: false,
        phaseType: 'SetupSettlement',
        hasTraded: false,
        vp: 0,
        targetVp: props.game.config.victoryPoints || TUTORIAL_PRESET.victoryPoints,
      };
    }

    const mySeat = props.game.me ?? 0;
    let myBuildings = 0;
    let myCities = 0;
    for (let i = 0; i < v.buildings.length; i++) {
      const b = v.buildings[i];
      if (b !== undefined && b !== EMPTY && (b & ~CITY_FLAG) === mySeat) {
        myBuildings++;
        if ((b & CITY_FLAG) !== 0) myCities++;
      }
    }

    let myRoads = 0;
    for (let i = 0; i < v.roads.length; i++) {
      if (v.roads[i] === mySeat) myRoads++;
    }
    for (let i = 0; i < v.ships.length; i++) {
      if (v.ships[i] === mySeat) myRoads++;
    }

    const pub = v.players[mySeat];
    const devTotal =
      (pub?.devCardCount ?? 0) + (pub ? pub.playedDevCards.reduce((a, b) => a + b, 0) : 0);

    const hasRolled =
      seenRoll() ||
      (v.current === mySeat &&
        v.phase.type !== 'SetupSettlement' &&
        v.phase.type !== 'SetupRoad' &&
        v.phase.type !== 'PreRoll') ||
      v.turn > v.players.length;

    const hasTraded = props.game.everTraded();
    const hasExpanded = myRoads > 2 || myBuildings > 2 || myCities > 0 || devTotal > 0;

    let detected = 1;
    if (myBuildings === 0) {
      detected = 1;
    } else if (myBuildings === 1 && myRoads === 0) {
      detected = 2;
    } else if (myBuildings < 2 || myRoads < 2) {
      detected = 3;
    } else if (!hasRolled) {
      detected = 4;
    } else if (!hasExpanded) {
      detected = 5;
    } else {
      detected = 6;
    }

    const vp = v.me?.victoryPoints ?? pub?.publicVictoryPoints ?? 0;
    return {
      detected,
      myTurn: v.toMove === mySeat,
      phaseType: v.phase.type,
      hasTraded,
      vp,
      targetVp: props.game.config.victoryPoints || TUTORIAL_PRESET.victoryPoints,
    };
  });

  // Monotonically advance `minStep` and return to live tracking whenever a new game milestone is reached.
  let prevDetected = 1;
  createEffect(() => {
    const d = progress().detected;
    if (d > prevDetected) {
      prevDetected = d;
      setMinStep((prev) => Math.max(prev, d));
      setManualStep(null);
    }
  });

  const currentStep = createMemo(() => {
    const m = manualStep();
    if (m !== null) return m;
    return Math.min(6, Math.max(minStep(), progress().detected));
  });

  const spec = createMemo(() => STEPS[currentStep() - 1] ?? STEPS[0]);

  const liveStatus = createMemo<string | null>(() => {
    const p = progress();
    const s = currentStep();
    if (p.phaseType === 'Discard' && p.myTurn) {
      return t(
        '⚠️ 掷出了 7 点且手牌 > 7 张！请在弹窗中选择弃掉一半手牌。',
        '⚠️ Rolled a 7 with >7 cards! Choose half your hand to discard in the modal.',
      );
    }
    if (p.phaseType === 'MoveRobber' && p.myTurn) {
      return t(
        '🕵️ 请点击一块对手有建筑的高产地块移动强盗，封锁其产出并顺走 1 张牌！',
        '🕵️ Click a rival’s productive hex to move the Robber, block its yield, and steal 1 card!',
      );
    }
    if (s === 3 && !p.myTurn) {
      return t(
        '⏳ AI 正在按蛇形顺位落子，稍候即轮到你连放第 2 村与道路…',
        '⏳ AI players are placing in snake order — your 2nd Settlement & Road are right up…',
      );
    }
    if (s === 3 && p.myTurn && p.phaseType === 'SetupRoad') {
      return t(
        '✨ 第 2 座村庄已就位！再点选相邻发光边铺路即可领取起始资源牌。',
        '✨ 2nd Settlement placed! Click an adjacent glowing edge to build your road & collect starting cards.',
      );
    }
    if (s === 4 && !p.myTurn) {
      return t(
        '⏳ 等待前序玩家回合结束，轮到你时点击【掷骰子】或按空格键。',
        '⏳ Waiting for other players — click [Roll Dice] or press Space on your turn.',
      );
    }
    if (s === 5 && p.hasTraded) {
      return t(
        '✓ 已体验交易！现在可点击底部【道路】或【村庄】继续扩张版图。',
        '✓ Trade complete! Click [Road] or [Settlement] below to expand your network.',
      );
    }
    if (s === 6) {
      return t(
        `🏆 当前得分：${p.vp} / ${p.targetVp} 分（只能在自己的回合获胜）`,
        `🏆 Current Score: ${p.vp} / ${p.targetVp} VP (win on your own turn)`,
      );
    }
    return null;
  });

  const skipStep = () => {
    const cur = currentStep();
    if (cur >= 6) {
      props.onExitTutorial();
      return;
    }
    const next = cur + 1;
    setManualStep(null);
    setMinStep((prev) => Math.max(prev, next));
  };

  const topOffset = createMemo(() => {
    const mobileOrTablet = typeof window !== 'undefined' && window.innerWidth <= 1120;
    if (mobileOrTablet) {
      if (props.game.dice()) return 'calc(var(--hud-top-safe, 208px) + 46px)';
      return 'var(--hud-top-safe, 208px)';
    }
    if (props.game.dice()) return '76px';
    if (progress().phaseType === 'SetupSettlement') return '48px';
    return '14px';
  });

  const cardStyle = (): JSX.CSSProperties => ({
    position: 'absolute',
    top: topOffset(),
    left: '50%',
    transform: 'translateX(-50%)',
    'z-index': 19,
    width: 'min(520px, calc(100vw - 24px))',
    padding: '11px 14px',
    display: 'flex',
    'flex-direction': 'column',
    gap: '8px',
    border: '1px solid rgba(201, 131, 18, 0.5)',
    background: 'var(--panel-solid)',
    'box-shadow': '0 10px 28px rgba(0, 0, 0, 0.24)',
    transition: 'top 0.2s ease',
    'pointer-events': 'auto',
  });

  return (
    <Show when={props.game.view()?.winner === null}>
      <section class="panel" style={cardStyle()} role="region" aria-label={t('新手互动教学引导', 'Interactive Beginner Tutorial')}>
        <div class="row" style={{ 'justify-content': 'space-between', 'align-items': 'center', gap: '8px' }}>
          <div class="row" style={{ gap: '8px', 'align-items': 'center' }}>
            <span
              class="badge"
              style={{
                background: 'rgba(240, 180, 41, 0.22)',
                color: 'var(--accent)',
                'font-weight': 700,
                padding: '2px 8px',
              }}
            >
              🎓 {t('新手引导', 'Tutorial')}
            </span>
            <strong style={{ 'font-size': '14px', color: 'var(--text)' }}>{t(spec().titleZh, spec().titleEn)}</strong>
          </div>

          <div class="row" style={{ gap: '5px', 'align-items': 'center' }} role="tablist" aria-label={t('教学步骤进度', 'Tutorial steps')}>
            <For each={[1, 2, 3, 4, 5, 6] as const}>
              {(n) => {
                const active = () => currentStep() === n;
                const done = () => n < Math.max(minStep(), progress().detected);
                return (
                  <button
                    type="button"
                    aria-label={t(`第 ${n} 步`, `Step ${n}`)}
                    aria-current={active() ? 'step' : undefined}
                    title={t(`查看第 ${n}/6 步`, `View Step ${n}/6`)}
                    onClick={() => setManualStep(n)}
                    style={{
                      width: active() ? '20px' : '9px',
                      height: '9px',
                      padding: 0,
                      'border-radius': '999px',
                      border: 'none',
                      background: active()
                        ? 'var(--accent-fill)'
                        : done()
                          ? 'var(--ok)'
                          : 'var(--divider-line)',
                      transition: 'width 0.18s ease, background 0.18s ease',
                    }}
                  />
                );
              }}
            </For>
          </div>
        </div>

        <p style={{ margin: 0, 'font-size': '13px', 'line-height': 1.48, color: 'var(--text)' }}>{t(spec().bodyZh, spec().bodyEn)}</p>

        <div class="muted small" style={{ 'line-height': 1.4 }}>
          💡 {t(spec().tipZh, spec().tipEn)}
        </div>

        <Show when={liveStatus()}>
          {(msg) => (
            <div
              class="small"
              style={{
                padding: '4px 9px',
                'border-radius': '7px',
                background: 'rgba(234, 176, 52, 0.16)',
                color: 'var(--accent)',
                'font-weight': 600,
              }}
            >
              {msg()}
            </div>
          )}
        </Show>

        <div class="row" style={{ 'justify-content': 'flex-end', gap: '8px', 'margin-top': '2px' }}>
          <Show
            when={currentStep() < 6}
            fallback={
              <>
                <button type="button" class="ghost small" onClick={props.onExitTutorial}>
                  {t('退出教学', 'Close')}
                </button>
                <button type="button" class="primary small" onClick={props.onExitTutorial}>
                  {t('已掌握，关闭引导继续畅玩', 'Got it — keep playing')}
                </button>
              </>
            }
          >
            <button type="button" class="ghost small" onClick={props.onExitTutorial}>
              {t('退出教学', 'Exit Guide')}
            </button>
            <button type="button" class="small" onClick={skipStep}>
              {t('跳过本步', 'Next Tip')}
            </button>
          </Show>
        </div>
      </section>
    </Show>
  );
}
