import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { isMuted, onMuteChange, toggleMute } from '../audio/sound';
import type { BoardBackdrop, BoardRenderer, BoardTheme } from '../board/BoardRenderer';
import {
  commodityLabel,
  commodityShortLabel,
  resourceLabel,
  resourceShortLabel,
  t,
  terrainLabel,
} from '../i18n';
import { Verified } from './Account';
import type { BuildMode, Game } from '../game/controller';
import { EMBEDDED } from '../embed';
import type { ReplayControls } from '../game/source';
import {
  botLevelText,
  CITY_TRACKS,
  COMMODITIES,
  COMMODITY_CSS,
  COSTS,
  DEV_CARDS,
  devHelpText,
  devNameText,
  RESOURCES,
  RESOURCE_CSS,
  trackText,
} from '../game/text';
import type { DevCard } from '../generated/proto';
import { CommIcon, Die, ResIcon, SeatDot, SetView } from './bits';

/** Islands in a bonus mask. */
const islandCount = (mask: number) => [...mask.toString(2)].filter((b) => b === '1').length;

export function PlayerList(props: { game: Game }) {
  const g = props.game;
  const activeStrength = (seat: number) =>
    (g.view().citadels?.knights ?? []).filter((k) => k.owner === seat && k.active).reduce((a, k) => a + k.level, 0);
  const totalDefense = () =>
    (g.view().citadels?.knights ?? []).filter((k) => k.active).reduce((a, k) => a + k.level, 0);
  const totalVulnCities = () => {
    const c = g.view().citadels;
    if (!c) return 0;
    const metros = new Set(c.metropolises.filter((v): v is number => v !== null));
    return g.view().buildings.filter((b, v) => b !== 255 && (b & 0x80) !== 0 && !metros.has(v)).length;
  };
  const metrosOf = (seat: number) =>
    CITY_TRACKS.filter((_, i) => g.view().citadels?.metropolisOwners[i] === seat);
  const camelVertices = createMemo(() => {
    const set = new Set<number>();
    if (!g.caravans) return set;
    for (const e of g.view().camels) {
      const va = g.topology.edgeVertices[2 * e];
      const vb = g.topology.edgeVertices[2 * e + 1];
      if (va !== undefined) set.add(va);
      if (vb !== undefined) set.add(vb);
    }
    return set;
  });
  const camelBonusOf = (seat: number) => {
    if (!g.caravans) return 0;
    const cv = camelVertices();
    if (cv.size === 0) return 0;
    let bonus = 0;
    const buildings = g.view().buildings;
    for (const v of cv) {
      const b = buildings[v];
      if (b !== undefined && b !== 255 && (b & 0x7f) === seat) bonus++;
    }
    return bonus;
  };
  const seatTargetVp = (seat: number) =>
    g.config.victoryPoints + (g.fishermen && g.view().oldBootOwner === seat ? 1 : 0);
  const myHiddenVp = () => {
    const m = g.view().me;
    return m ? (m.devCards[1] ?? 0) + (m.newDevCards[1] ?? 0) : 0;
  };
  const vpBreakdownTitle = (p: import('../generated/proto').PlayerPublic, isMe: boolean, totalPts: number) => {
    const parts: string[] = [];
    const sCnt = 5 - p.settlementsLeft;
    const cCnt = 4 - p.citiesLeft;
    if (sCnt > 0) parts.push(t(`村庄 ${sCnt}×1`, `Settlements ${sCnt}×1`));
    if (cCnt > 0) parts.push(t(`城市 ${cCnt}×2`, `Cities ${cCnt}×2`));
    if (g.view().longestRoadOwner === p.seat) parts.push(t(g.seafaring ? '最长商路 +2' : '最长道路 +2', 'Longest Route +2'));
    if (g.view().largestArmyOwner === p.seat) parts.push(t('最大骑士 +2', 'Largest Army +2'));
    const isl = islandCount(p.islands);
    if (isl > 0) parts.push(t(`新岛开拓 +${2 * isl}`, `New Islands +${2 * isl}`));
    const metros = metrosOf(p.seat).length;
    if (metros > 0) parts.push(t(`大都会 +${2 * metros}`, `Metropolis +${2 * metros}`));
    if (p.defenderPoints > 0) parts.push(t(`卫城勋章 +${p.defenderPoints}`, `Defender +${p.defenderPoints}`));
    const camel = camelBonusOf(p.seat);
    if (camel > 0) parts.push(t(`驼道途经 +${camel}`, `Caravan +${camel}`));
    if (g.view().wealthiestOwner === p.seat) parts.push(t('富甲一方 +2', 'Wealthiest +2'));
    if (g.caravans && g.view().wealthiestOwner !== null && p.coins === 0) parts.push(t('赤贫 −1', 'Poverty −1'));
    if (g.explorers) {
      const mSteps = p.explorerMissions.reduce((a, b) => a + b, 0);
      if (mSteps > 0) parts.push(t(`远洋任务 +${mSteps}`, `Missions +${mSteps}`));
      const crowns = g.view().explorerChampions.filter((c) => c === p.seat).length;
      if (crowns > 0) parts.push(t(`任务王冠 +${crowns}`, `Crowns +${crowns}`));
    }
    if (isMe && myHiddenVp() > 0) parts.push(t(`隐藏胜利点卡 +${myHiddenVp()}`, `Hidden VP Cards +${myHiddenVp()}`));
    const target = seatTargetVp(p.seat);
    const detail = parts.length > 0 ? `（${parts.join('，')}）` : '';
    return t(`当前 ${totalPts} 分 / 目标 ${target} 分获胜${detail}`, `${totalPts} / ${target} VP to win${detail}`);
  };

  return (
    <aside class="panel players-panel" classList={{ many: g.view().players.length > 4 }} data-inset>
      <For each={g.view().players}>
        {(p) => {
          const isMe = () => p.seat === g.me;
          const points = () => (isMe() ? (g.view().me?.victoryPoints ?? p.publicVictoryPoints) : p.publicVictoryPoints);
          return (
            <div
              class="seat"
              id={`seat-${p.seat}`}
              classList={{
                current: g.view().current === p.seat,
                building:
                  (g.view().phase.type === 'SpecialBuild' || g.view().phase.type === 'PairedTurn') &&
                  g.view().toMove === p.seat,
                me: isMe(),
                winner: g.view().winner === p.seat,
              }}
            >
              <div class="seat-head">
                <SeatDot seat={p.seat} />
                <span class="seat-name">{g.name(p.seat)}</span>
                <Show when={g.online && g.seat(p.seat).registered}>
                  <Verified />
                </Show>
                <Show when={g.replay && g.seat(p.seat).bot}>
                  <span class="presence bot" title={`${botLevelText(g.replay!.players[p.seat]?.bot ?? 'Normal')} AI`}>
                    AI
                  </span>
                </Show>
                <Show when={g.online && p.seat !== g.me}>
                  <Show when={g.seat(p.seat).bot}>
                    <span class="presence bot">AI</span>
                  </Show>
                  <Show when={!g.seat(p.seat).bot && g.seat(p.seat).autopilot}>
                    <span class="presence auto" title={t('掉线期间由 AI 代打', 'Disconnected — AI Autopilot')}>
                      {t('托管', 'Auto')}
                    </span>
                  </Show>
                  <Show when={!g.seat(p.seat).bot && !g.seat(p.seat).connected && !g.seat(p.seat).autopilot}>
                    <span class="presence off" title={t('连接已断开', 'Disconnected')}>
                      {t('离线', 'Off')}
                    </span>
                  </Show>
                </Show>
                <Show when={g.thinking() === p.seat}>
                  <span class="thinking" aria-label={t('思考中', 'Thinking')}>
                    <i />
                    <i />
                    <i />
                  </span>
                </Show>
                <span class="vp" title={vpBreakdownTitle(p, isMe(), points())}>
                  {points()}
                  <small>
                    /{seatTargetVp(p.seat)}
                    {t('分', 'VP')}
                  </small>
                </span>
              </div>
              <div class="seat-stats muted">
                <span title={t('基础资源手牌', 'Resource hand cards')}>
                  {t('牌', 'Res')} {p.resourceCount}
                </span>
                <Show when={g.citadels}>
                  <span title={t('商品手牌（纸/布/币）', 'Commodities (Paper/Cloth/Coin)')}>
                    {t('货', 'Com')} {p.commodityCount}
                  </span>
                </Show>
                <span title={t('未打出的发展卡（含暗分卡）', 'Unplayed Development Cards')}>
                  {t('卡', 'Dev')} {p.devCardCount}
                </span>
                <Show when={!g.citadels}>
                  <span title={t('已出骑士数（≥3 争最大骑士 +2 分）', 'Knights played (3+ for Largest Army)')}>
                    {t('骑', 'Kni')} {p.playedDevCards[0]}
                  </span>
                </Show>
                <Show when={g.citadels}>
                  <span title={t('已激活铁卫总战力', 'Active Knight strength')}>
                    {t('卫', 'Def')} {activeStrength(p.seat)}
                  </span>
                  <span title={t('商贸/军政/学术等级', 'Trade / Politics / Science levels')}>
                    {t('科', 'Tech')} {p.cityProgress.join('/')}
                  </span>
                </Show>
                <Show when={g.fishermen}>
                  <span title={t('海鱼筹码（上限 7 条，可在鱼市兑换奇策）', 'Fish tokens (max 7)')}>
                    {t('鱼', 'Fish')} {p.fishCount}
                  </span>
                </Show>
                <Show when={g.caravans}>
                  <span title={t('黄金河金币（满 2 枚可兑资源，≥4 枚争富甲一方 +2 分）', 'Gold coins (2 -> 1 resource; >=4 races Wealthiest +2 VP)')}>
                    {t('币', 'Gold')} {p.coins}
                  </span>
                  <span title={t(`跨河石拱桥（还能造 ${p.bridgesLeft} 座）`, `Bridges built (${p.bridgesLeft} left)`)}>
                    {t('桥', 'Br')} {3 - p.bridgesLeft}
                  </span>
                </Show>
                <Show when={g.explorers}>
                  <span title={t('轮空与任务金币（每 2 枚可向银行购任意资源）', 'Gold coins (2 -> 1 resource)')}>
                    {t('币', 'Gold')} {p.coins}
                  </span>
                  <span title={t('三系远洋任务进度：海盗 / 渔运 / 香料（每阶 +1 分）', 'Mission tracks: Lair / Shoal / Spice (+1 VP/step)')}>
                    {t('任', 'Mis')} {p.explorerMissions.join('/')}
                  </span>
                </Show>
                <span title={g.seafaring ? t('最长连续商路（道路和船）', 'Longest Trade Route') : t('最长连续道路', 'Longest Road')}>
                  {t('路', 'Rd')} {p.longestRoad}
                </span>
                <Show when={g.seafaring}>
                  <span title={t(`海上的船（还能造 ${p.shipsLeft} 艘）`, `Ships on board (${p.shipsLeft} left)`)}>
                    {t('船', 'Sh')} {15 - p.shipsLeft}
                  </span>
                </Show>
              </div>
              <Show
                when={
                  g.view().longestRoadOwner === p.seat ||
                  g.view().largestArmyOwner === p.seat ||
                  islandCount(p.islands) > 0 ||
                  p.defenderPoints > 0 ||
                  metrosOf(p.seat).length > 0 ||
                  g.view().oldBootOwner === p.seat ||
                  (g.caravans && camelBonusOf(p.seat) > 0) ||
                  g.view().wealthiestOwner === p.seat ||
                  (g.caravans && g.view().wealthiestOwner !== null && p.coins === 0) ||
                  (g.explorers && g.view().explorerChampions.includes(p.seat)) ||
                  (isMe() && myHiddenVp() > 0)
                }
              >
                <div class="badges">
                  <Show when={isMe() && myHiddenVp() > 0}>
                    <span class="badge" title={t('仅自己可见的发展卡胜利点（无需打出，直接计分）', 'Hidden VP dev cards (count immediately without playing)')}>
                      {t('暗分卡', 'VP Card')} +{myHiddenVp()}
                    </span>
                  </Show>
                  <Show when={g.view().longestRoadOwner === p.seat}>
                    <span class="badge">{g.seafaring ? t('最长商路', 'Longest Route') : t('最长道路', 'Longest Road')} +2</span>
                  </Show>
                  <Show when={g.view().largestArmyOwner === p.seat}>
                    <span class="badge">{t('最大骑士', 'Largest Army')} +2</span>
                  </Show>
                  <Show when={islandCount(p.islands) > 0}>
                    <span class="badge" title={t('首次在新岛屿建村庄的奖励', 'Bonus for first settlement on each new island')}>
                      {t('新岛', 'Islands')} +{2 * islandCount(p.islands)}
                    </span>
                  </Show>
                  <For each={metrosOf(p.seat)}>
                    {(tr) => (
                      <span class="badge" title={t(`${trackText(tr)}大都会（免疫黑帆舰队）`, `${trackText(tr)} Metropolis (raid-immune)`)}>
                        {t(`${trackText(tr)}都`, `${trackText(tr)} Metro`)} +2
                      </span>
                    )}
                  </For>
                  <Show when={p.defenderPoints > 0}>
                    <span class="badge" title={t('击退黑帆舰队独得首功', 'Sole top defender against Black Sail raiders')}>
                      {t('卫城', 'Defender')} +{p.defenderPoints}
                    </span>
                  </Show>
                  <Show when={g.view().oldBootOwner === p.seat}>
                    <span class="badge boot-badge" title={t('破旧皮靴：获胜目标 +1 分，可在鱼市转送给分不低于你的玩家', 'Old Boot: +1 VP needed to win; passable in Fish Market to a player with >= your public VP')}>
                      {t('皮靴（需+1分）', 'Old Boot (+1 VP req)')}
                    </span>
                  </Show>
                  <Show when={g.caravans && camelBonusOf(p.seat) > 0}>
                    <span class="badge" title={t('毗邻骆驼商队的每座村庄或城市额外 +1 分', '+1 VP for each settlement or city adjacent to a camel caravan')}>
                      {t('驼道', 'Caravan')} +{camelBonusOf(p.seat)}
                    </span>
                  </Show>
                  <Show when={g.view().wealthiestOwner === p.seat}>
                    <span class="badge" title={t('全场金币最多（≥4 币），奖励 +2 分', 'Most Gold coins (>=4), +2 VP')}>
                      {t('富甲一方 +2', 'Wealthiest +2')}
                    </span>
                  </Show>
                  <Show when={g.caravans && g.view().wealthiestOwner !== null && p.coins === 0}>
                    <span class="badge boot-badge" title={t('已有首富产生，身无分文（0 币）扣 1 分', 'Wealthiest claimed — holding 0 Gold deducts 1 VP')}>
                      {t('赤贫 −1', 'Poverty −1')}
                    </span>
                  </Show>
                  <Show when={g.explorers}>
                    <For
                      each={[
                        { zh: '海盗王冠', en: 'Pirate Crown' },
                        { zh: '渔运王冠', en: 'Fishery Crown' },
                        { zh: '香料王冠', en: 'Spice Crown' },
                      ]}
                    >
                      {(item, idx) => (
                        <Show when={g.view().explorerChampions[idx()] === p.seat}>
                          <span class="badge">{t(item.zh, item.en)} +1</span>
                        </Show>
                      )}
                    </For>
                  </Show>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
      <Show when={g.view().citadels}>
        {(cit) => (
          <div
            class="barbarian-bar"
            classList={{ danger: totalDefense() < totalVulnCities() }}
            title={t(
              '每次掷骰 50% 前进 1 格；满 7 格攻城，比较全岛激活铁卫战力与非大都会城市总数',
              '50% advance per roll; raids at 7/7 comparing total active Knight strength vs non-Metropolis cities',
            )}
          >
            <span>
              {t('黑帆', 'Raiders')} {cit().barbarianPos}/{cit().barbarianSteps}
            </span>
            <span class="barbarian-steps">
              <For each={[...Array(cit().barbarianSteps).keys()]}>
                {(i) => <i classList={{ on: i < cit().barbarianPos, danger: cit().barbarianPos >= cit().barbarianSteps - 1 && i < cit().barbarianPos }} />}
              </For>
            </span>
            <span class="muted">
              {t('铁卫', 'Def')} {totalDefense()} / {t('城池', 'Cities')} {totalVulnCities()}
            </span>
          </div>
        )}
      </Show>
      <div class="bank muted">
        <span>{t('银行', 'Bank')}</span>
        <For each={RESOURCES}>
          {(_, i) => (
            <span class="bank-item">
              <ResIcon r={i()} />
              {g.view().bank[i()]}
            </span>
          )}
        </For>
        <Show when={g.view().citadels}>
          {(cit) => (
            <For each={COMMODITIES}>
              {(_, i) => (
                <span class="bank-item">
                  <CommIcon c={i()} />
                  {cit().commodityBank[i()]}
                </span>
              )}
            </For>
          )}
        </Show>
        <span class="bank-item">
          {t('发展卡', 'Dev')} {g.view().devDeckLen}
        </span>
        <Show when={g.view().diceDeckLeft !== null}>
          <span class="bank-item" title={t('均衡点数牌组剩余张数（剩 5 张时重洗）', 'Cards left in 36-card dice deck (reshuffles at 5)')}>
            {t('点数牌', 'Deck')} {g.view().diceDeckLeft}
          </span>
        </Show>
      </div>
    </aside>
  );
}

export function DiceView(props: { game: Game }) {
  return (
    <Show when={props.game.dice()} keyed>
      {(d) => (
        <div class="dice" classList={{ seven: d.values[0] + d.values[1] === 7 }}>
          <Die value={d.values[0]} />
          <Die value={d.values[1]} />
          <span class="dice-sum">{d.values[0] + d.values[1]}</span>
        </div>
      )}
    </Show>
  );
}

/** Game log with chat. On phones it is an overlay that leaves the board layout alone. */
export function GameLog(props: { game: Game; open: boolean; onToggle: () => void }) {
  const open = () => props.open;
  const setOpen = (_: boolean) => props.onToggle();
  let list!: HTMLOListElement;
  const entries = createMemo(() => {
    const l = props.game.log();
    queueMicrotask(() => list && (list.scrollTop = list.scrollHeight));
    return l;
  });
  return (
    <section class="panel log" classList={{ collapsed: !open() }} data-inset={window.innerWidth > 720 ? '' : undefined}>
      <header>
        <h3>{t('对局记录', 'Game Log')}</h3>
        <button class="icon" onClick={() => setOpen(!open())} aria-label={open() ? t('收起', 'Collapse') : t('展开', 'Expand')}>
          {open() ? '−' : '+'}
        </button>
      </header>
      <ol ref={list}>
        <For each={entries()}>
          {(e) => (
            <li classList={{ chat: !!e.chat }}>
              {e.seat !== null ? <SeatDot seat={e.seat} /> : <span class="dot blank" />}
              <span>
                {e.chat ? <b>{e.chat.name}{t('：', ': ')}</b> : null}
                {e.text}
              </span>
            </li>
          )}
        </For>
      </ol>
      <Show when={props.game.chat}>
        {(send) => {
          const [text, setText] = createSignal('');
          return (
            <form
              class="chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (text().trim()) send()(text());
                setText('');
              }}
            >
              <input
                value={text()}
                maxLength={200}
                placeholder={t('聊天，比如谈谈交易条件…', 'Chat or negotiate trades…')}
                onInput={(e) => setText(e.currentTarget.value)}
                aria-label={t('聊天消息', 'Chat message')}
              />
              <button type="submit">{t('发送', 'Send')}</button>
            </form>
          );
        }}
      </Show>
    </section>
  );
}

const MODE_PROMPT: Record<Exclude<BuildMode, null>, { zh: string; en: string }> = {
  road: { zh: '选择位置建造道路（再点一次按钮取消）', en: 'Click a highlighted edge to build a Road (click button again to cancel)' },
  settlement: { zh: '选择位置建造村庄（再点一次按钮取消）', en: 'Click a highlighted intersection to build a Settlement (click again to cancel)' },
  city: { zh: '选择位置建造城市（再点一次按钮取消）', en: 'Click one of your Settlements to upgrade to a City (click again to cancel)' },
  ship: { zh: '选择临海的边造船（再点一次按钮取消）', en: 'Click a highlighted sea edge to build a Ship (click again to cancel)' },
  move: { zh: '先点一艘可以移动的船，再点它要去的位置（再点一次按钮取消）', en: 'Click an open-end Ship to move, then click its destination' },
  knight: { zh: '选择道路相连的空交叉点招募初阶铁卫（再点一次取消）', en: 'Click a connected empty intersection to recruit a Basic Knight' },
  activate: { zh: '点选一名未激活的铁卫消耗 1 麦激活（再点一次取消）', en: 'Click an inactive Knight to activate with 1 Grain' },
  promote: { zh: '点选一名铁卫消耗 1 羊 1 矿晋升阶位（再点一次取消）', en: 'Click a Knight to promote with 1 Wool + 1 Ore' },
  knightMove: { zh: '先点一名已激活铁卫，再点调遣目标或更低阶对手铁卫（再点一次取消）', en: 'Click an active Knight, then click a connected target intersection' },
  chase: { zh: '先点强盗旁已激活的铁卫，再点强盗要去的地块（再点一次取消）', en: 'Click an active Knight next to the Robber/Pirate, then pick a destination hex' },
  fishRoad: { zh: '消耗 5 条海鱼：点选发光位置免费铺筑道路（再点一次取消）', en: 'Spend 5 Fish: click a highlighted edge to build a free Road' },
  bridge: { zh: '消耗 2 砖 + 1 木：点选发光黄金河段架设石拱桥（立得 +2 金币）', en: 'Spend 2 Brick + 1 Wood: click a Golden River edge to build a Stone Bridge (+2 Gold)' },
  raidLair: { zh: '围剿海盗巢穴（1羊+1矿）：点选发光的海盗巢海域执行任务', en: 'Raid Pirate Lair (1 Wool + 1 Ore): click a highlighted Pirate Lair sea hex' },
  haulFish: { zh: '远洋渔运归港（1木+1麦）：点选发光的远洋渔场执行任务', en: 'Haul Fish Shoal (1 Wood + 1 Grain): click a highlighted Deep Shoal hex' },
  tradeSpice: { zh: '香料外岛盟约（1羊+1麦）：点选发光的香料外岛执行任务', en: 'Spice Pact (1 Wool + 1 Grain): click a highlighted Spice Village hex' },
};

function modePrompt(g: Game): string {
  const m = g.mode();
  if (m === 'move' && g.moveFrom() !== null) return t('点这艘船要去的位置（再点一次按钮取消）', 'Click the destination sea edge for this Ship');
  if (m === 'knightMove' && g.knightFrom() !== null) return t('点选铁卫要移往的目标交叉点（再点一次取消）', 'Click the destination intersection for this Knight');
  if (m === 'chase' && g.knightFrom() !== null) return t('点选要把强盗/海盗赶往的目标格（再点一次取消）', 'Click the hex to drive the Robber/Pirate onto');
  return m ? t(MODE_PROMPT[m].zh, MODE_PROMPT[m].en) : '';
}

/** What the human should do now. */
function prompt(g: Game): string {
  const v = g.view();
  if (v.winner !== null) return t(`${g.name(v.winner)}获胜`, `${g.name(v.winner)} won!`);
  if (g.replay) {
    const sub =
      v.phase.type === 'SpecialBuild'
        ? t(`，${g.name(v.phase.value.builder)} 特殊建造中`, ` · ${g.name(v.phase.value.builder)} Special Build`)
        : v.phase.type === 'PairedTurn'
          ? t(`，${g.name(v.phase.value.partner)} 搭档副回合`, ` · ${g.name(v.phase.value.partner)} Paired Turn`)
          : '';
    return t(`回放 · ${g.name(v.current)}的回合${sub}`, `Replay · ${g.name(v.current)}’s turn${sub}`);
  }
  if (v.phase.type === 'SpecialBuild') {
    const builder = v.phase.value.builder;
    if (builder === g.me) {
      if (g.mode()) return modePrompt(g);
      return t('特殊建造：可以建造或买发展卡（不能交易），或者跳过', 'Special Build: build or buy Dev Cards (no trading), or Pass');
    }
    return t(`${g.name(builder)} 特殊建造中…`, `${g.name(builder)} is in Special Build…`);
  }
  if (v.phase.type === 'PairedTurn') {
    const partner = v.phase.value.partner;
    if (partner === g.me) {
      if (g.mode()) return modePrompt(g);
      return t('搭档副回合：可以建造、与银行/港口贸易、打发展卡，或结束副回合', 'Paired Turn: build, trade with bank/harbors, play a Dev Card, or End Paired Turn');
    }
    return t(`${g.name(partner)} 正在进行搭档副回合…`, `${g.name(partner)} is taking a Paired Turn…`);
  }
  if (g.me === null) return t(`观战中 · ${g.name(v.current)}的回合`, `Spectating · ${g.name(v.current)}’s turn`);
  const myTurn = v.toMove === g.me || v.current === g.me;
  switch (v.phase.type) {
    case 'SetupSettlement': {
      const second = g.citadels && v.players[g.me].settlementsLeft === 4;
      if (v.current !== g.me) return t(`${g.name(v.current)} 正在选择开局位置…`, `${g.name(v.current)} is placing a starting building…`);
      const nth = v.players[g.me].settlementsLeft === 5 ? 1 : 2;
      return second
        ? t('放置你的起始城市（点击发光的交叉点，将获得周围起始资源）', 'Place your starting City (click a glowing intersection to collect starting cards)')
        : t(`放置你的第 ${nth} 个村庄（点击发光的交叉点）`, `Place your #${nth} Settlement (click a glowing intersection)`);
    }
    case 'SetupRoad':
      if (g.seafaring) {
        return myTurn
          ? t('放置一条与村庄相连的道路或船（临海的边可以造船）', 'Place a free Road or Ship touching your building')
          : t(`${g.name(v.current)} 正在放置道路或船…`, `${g.name(v.current)} is placing a Road or Ship…`);
      }
      return myTurn
        ? t('放置一条与村庄相连的道路', 'Place a free Road touching your building')
        : t(`${g.name(v.current)} 正在放置道路…`, `${g.name(v.current)} is placing a Road…`);
    case 'Gold': {
      const owed = v.pendingGold[g.me] ?? 0;
      if (g.citadels) {
        return owed > 0
          ? t(`水渠特权：免费任选 ${owed} 张资源`, `Aqueduct: Pick ${owed} free resource`)
          : t('等待其他玩家水渠选牌…', 'Waiting for Aqueduct picks…');
      }
      return owed > 0
        ? t(`金矿产出：任选 ${owed} 张资源`, `Gold Field: Pick ${owed} resource(s)`)
        : t('等待其他玩家选择金矿资源…', 'Waiting for Gold resource picks…');
    }
    case 'PreRoll':
      return myTurn
        ? t('掷骰子（也可以先打一张发展卡）', 'Roll Dice (or play a Dev Card first)')
        : t(`${g.name(v.current)} 的回合`, `${g.name(v.current)}’s turn`);
    case 'Discard':
      return v.pendingDiscard[g.me] > 0
        ? t(`掷出 7：请弃掉 ${v.pendingDiscard[g.me]} 张牌`, `Rolled 7: Discard ${v.pendingDiscard[g.me]} cards`)
        : t('等待其他玩家弃牌…', 'Waiting for other players to discard…');
    case 'MoveRobber':
      if (g.seafaring) {
        return myTurn
          ? t('移动强盗（点陆地）或海盗（点海面）', 'Move the Robber (click land) or Pirate (click sea)')
          : t(`${g.name(v.current)} 正在移动强盗或海盗…`, `${g.name(v.current)} is moving the Robber/Pirate…`);
      }
      return myTurn
        ? t('把强盗移到另一个地块（点击发光的地块）', 'Move the Robber to another hex (click a glowing tile)')
        : t(`${g.name(v.current)} 正在移动强盗…`, `${g.name(v.current)} is moving the Robber…`);
    case 'RoadBuilding':
      if (g.seafaring) {
        return myTurn
          ? t(`免费放置道路或船（还剩 ${v.phase.value.remaining}）`, `Place free Road or Ship (${v.phase.value.remaining} left)`)
          : t(`${g.name(v.current)} 正在修路造船…`, `${g.name(v.current)} is placing free routes…`);
      }
      if (g.caravans) {
        return myTurn
          ? t(`免费放置道路或石桥（还剩 ${v.phase.value.remaining}）`, `Place free Road or Stone Bridge (${v.phase.value.remaining} left)`)
          : t(`${g.name(v.current)} 正在修路架桥…`, `${g.name(v.current)} is placing free routes…`);
      }
      return myTurn
        ? t(`免费放置道路（还剩 ${v.phase.value.remaining} 条）`, `Place free Road (${v.phase.value.remaining} left)`)
        : t(`${g.name(v.current)} 正在修路…`, `${g.name(v.current)} is placing free roads…`);
    case 'PlaceCamel':
      return myTurn
        ? t('引导骆驼商队：点击绿洲或商道末端发光边放置 1 头骆驼（穿村+1分、重合道路路长翻倍）', 'Place Camel: click a glowing edge from the Oasis or caravan ends (+1 VP/building & 2× road count)')
        : t(`${g.name(v.toMove ?? v.current)} 正在引导骆驼商队…`, `${g.name(v.toMove ?? v.current)} is placing a Camel…`);
    case 'Main':
      if (!myTurn) return t(`${g.name(v.current)} 的回合`, `${g.name(v.current)}’s turn`);
      if (v.trade) {
        const responses = v.trade.responses.slice(0, v.players.length).filter((_, i) => i !== g.me);
        if (responses.includes('Pending')) return t('等待其他玩家回应你的交易…', 'Waiting for trade responses…');
        return responses.includes('Accepted')
          ? t('选择一位接受的玩家成交，或撤回报价', 'Confirm trade with an accepting player, or withdraw offer')
          : t('没有人接受，请撤回报价', 'Everyone declined — withdraw your offer');
      }
      if (g.mode()) return modePrompt(g);
      return t('交易、建造、打发展卡，或结束回合', 'Trade, build, play a Dev Card, or End Turn');
    case 'GameOver':
      return t('游戏结束', 'Game Over');
  }
  return '';
}

export function HandBar(props: {
  game: Game;
  onTrade: () => void;
  onCitadel?: () => void;
  onFishMarket?: () => void;
  onCoinMarket?: () => void;
  onExplorers?: () => void;
  onDevCard: (card: DevCard) => void;
}) {
  const g = props.game;
  const me = () => g.view().me;
  const playable = (card: DevCard) => {
    const type = { Knight: 'PlayKnight', RoadBuilding: 'PlayRoadBuilding', YearOfPlenty: 'PlayYearOfPlenty', Monopoly: 'PlayMonopoly' }[
      card as Exclude<DevCard, 'VictoryPoint'>
    ];
    return type !== undefined && g.has(type as never);
  };
  const isMain = () => !g.replay && g.view().phase.type === 'Main' && g.view().current === g.me;
  const isPaired = () => !g.replay && g.view().phase.type === 'PairedTurn' && g.view().toMove === g.me;
  const isSpecialBuild = () => !g.replay && g.view().phase.type === 'SpecialBuild' && g.view().toMove === g.me;
  const canActMain = () => isMain() || isPaired();

  return (
    <div class="handbar-wrap" data-inset>
      <Show when={g.replay}>{(r) => <ReplayBar game={g} replay={r()} />}</Show>
      <div
        class="prompt"
        classList={{
          'my-turn':
            !g.replay &&
            g.me !== null &&
            g.view().winner === null &&
            (g.view().toMove === g.me || g.view().current === g.me),
        }}
      >
        {prompt(g)}
      </div>
      <Show when={me()}>
        {(m) => (
          <div class="panel handbar">
            <div class="hand" aria-label={t('手牌', 'Hand')}>
              <For each={RESOURCES}>
                {(r, i) => (
                  <div
                    class="card"
                    id={`hand-${i()}`}
                    classList={{ empty: m().hand[i()] === 0 }}
                    style={{ '--c': RESOURCE_CSS[i()] }}
                    title={resourceLabel(r)}
                  >
                    <span class="card-name">{resourceShortLabel(r)}</span>
                    <span class="card-count">{m().hand[i()]}</span>
                  </div>
                )}
              </For>
              <Show when={g.citadels}>
                <For each={COMMODITIES}>
                  {(c, i) => (
                    <div
                      class="card comm-card"
                      classList={{ empty: m().commodities[i()] === 0 }}
                      style={{ '--c': COMMODITY_CSS[i()] }}
                      title={t('商品卡（用于升级城邦科技与商馆交易）', `${commodityLabel(c)} Commodity (upgrade city tracks or trade)`)}
                    >
                      <span class="card-name">{commodityShortLabel(c)}</span>
                      <span class="card-count">{m().commodities[i()]}</span>
                    </div>
                  )}
                </For>
              </Show>
            </div>

            <Show when={g.view().players[m().seat]}>
              {(pub) => (
                <div class="piece-reserve" aria-label={t('剩余棋子备件', 'Remaining Pieces')}>
                  <span
                    class="reserve-chip"
                    classList={{ empty: pub().roadsLeft === 0 }}
                    title={t(`剩余可修道路棋子：${pub().roadsLeft} / 15`, `Roads left: ${pub().roadsLeft} / 15`)}
                  >
                    {t('路', 'Rd')} <b>{pub().roadsLeft}</b>
                  </span>
                  <span
                    class="reserve-chip"
                    classList={{ empty: pub().settlementsLeft === 0 }}
                    title={t(
                      `剩余可建村庄棋子：${pub().settlementsLeft} / 5（升级城市后会归还村庄棋子）`,
                      `Settlements left: ${pub().settlementsLeft} / 5 (upgrading to a City returns the Settlement piece)`,
                    )}
                  >
                    {t('村', 'St')} <b>{pub().settlementsLeft}</b>
                  </span>
                  <span
                    class="reserve-chip"
                    classList={{ empty: pub().citiesLeft === 0 }}
                    title={t(`剩余可升城市棋子：${pub().citiesLeft} / 4`, `Cities left: ${pub().citiesLeft} / 4`)}
                  >
                    {t('城', 'Ct')} <b>{pub().citiesLeft}</b>
                  </span>
                  <Show when={g.seafaring}>
                    <span
                      class="reserve-chip"
                      classList={{ empty: pub().shipsLeft === 0 }}
                      title={t(`剩余可造帆船棋子：${pub().shipsLeft} / 15`, `Ships left: ${pub().shipsLeft} / 15`)}
                    >
                      {t('船', 'Sh')} <b>{pub().shipsLeft}</b>
                    </span>
                  </Show>
                  <Show when={g.caravans}>
                    <span
                      class="reserve-chip"
                      classList={{ empty: pub().bridgesLeft === 0 }}
                      title={t(`剩余可架石桥棋子：${pub().bridgesLeft} / 3`, `Bridges left: ${pub().bridgesLeft} / 3`)}
                    >
                      {t('桥', 'Br')} <b>{pub().bridgesLeft}</b>
                    </span>
                  </Show>
                  <Show when={g.citadels}>
                    <span
                      class="reserve-chip"
                      classList={{
                        empty:
                          pub().knightsLeft[0] === 0 &&
                          pub().knightsLeft[1] === 0 &&
                          pub().knightsLeft[2] === 0,
                      }}
                      title={t(
                        `剩余铁卫棋子库存（初阶/精锐/重装各上限 2 名）：${pub().knightsLeft.join('/')}`,
                        `Knights left in reserve (Basic/Strong/Mighty, max 2 each): ${pub().knightsLeft.join('/')}`,
                      )}
                    >
                      {t('卫', 'Kn')} <b>{pub().knightsLeft.join('/')}</b>
                    </span>
                  </Show>
                </div>
              )}
            </Show>

            <div class="devcards" aria-label={t('发展卡', 'Development Cards')}>
              <For each={DEV_CARDS.filter((c) => m().devCards[DEV_CARDS.indexOf(c)] + m().newDevCards[DEV_CARDS.indexOf(c)] > 0)}>
                {(card) => {
                  const i = DEV_CARDS.indexOf(card);
                  const ready = () => m().devCards[i];
                  const fresh = () => m().newDevCards[i];
                  return (
                    <button
                      class="devcard"
                      disabled={card === 'VictoryPoint' || !playable(card)}
                      title={`${devHelpText(card)}${fresh() ? t(`（${fresh()} 张本回合新买，下回合可用）`, ` (${fresh()} bought this turn — playable next turn)`) : ''}`}
                      onClick={() => props.onDevCard(card)}
                    >
                      {devNameText(card)}
                      <b>×{ready() + fresh()}</b>
                    </button>
                  );
                }}
              </For>
            </div>

            <div class="actions">
              <Show when={g.has('RollDice')}>
                <button class="primary roll-cta" onClick={() => g.act((a) => a.type === 'RollDice')}>
                  {t('掷骰子', 'Roll Dice')}
                </button>
              </Show>
              <Show when={canActMain() || isSpecialBuild()}>
                <For each={[['road', '道路', 'Road', 'BuildRoad', 0], ['settlement', '村庄', 'Settlement', 'BuildSettlement', 1], ['city', '城市', 'City', 'BuildCity', 2]] as const}>
                  {([mode, labelZh, labelEn, type, costIndex]) => (
                    <button
                      class="build"
                      classList={{ on: g.mode() === mode }}
                      disabled={!g.has(type)}
                      onClick={() => g.setMode(mode)}
                      title={`${t(labelZh, labelEn)}: ${t(COSTS[costIndex].points, COSTS[costIndex].pointsEn)}`}
                    >
                      {t(labelZh, labelEn)}
                      <SetView set={COSTS[costIndex].cost} />
                    </button>
                  )}
                </For>
                <Show when={g.seafaring}>
                  <button
                    class="build"
                    classList={{ on: g.mode() === 'ship' }}
                    disabled={!g.has('BuildShip')}
                    onClick={() => g.setMode('ship')}
                    title={t('船：沿海岸和海面延伸，登上新岛屿', 'Ship: extend sea lanes to settle outer islands')}
                  >
                    {t('船', 'Ship')}
                    <SetView set={COSTS[4].cost} />
                  </button>
                  <Show when={canActMain()}>
                    <button
                      class="build"
                      classList={{ on: g.mode() === 'move' }}
                      disabled={!g.has('MoveShip')}
                      onClick={() => g.setMode('move')}
                      title={t('每回合可以把一艘航线末端的船移到别处（本回合造的船除外）', 'Move 1 open-end Ship once per turn (except ships built this turn)')}
                    >
                      {t('移船', 'Move Ship')}
                    </button>
                  </Show>
                </Show>
                <Show when={g.citadels && canActMain()}>
                  <button
                    class="build"
                    classList={{ on: g.mode() === 'knight' }}
                    disabled={!g.has('RecruitKnight')}
                    onClick={() => g.setMode('knight')}
                    title={t('招募初阶铁卫（1 羊 + 1 矿）', 'Recruit Basic Knight (1 Wool + 1 Ore)')}
                  >
                    {t('铁卫', 'Knight')}
                    <SetView set={[0, 0, 1, 0, 1]} />
                  </button>
                  <button
                    class="build"
                    classList={{ on: g.mode() === 'activate' }}
                    disabled={!g.has('ActivateKnight')}
                    onClick={() => g.setMode('activate')}
                    title={t('激活铁卫（1 麦），抵御黑帆舰队', 'Activate Knight (1 Grain) to defend cities')}
                  >
                    {t('激活', 'Activate')}
                    <SetView set={[0, 0, 0, 1, 0]} />
                  </button>
                  <button
                    class="build"
                    classList={{ on: g.mode() === 'promote' }}
                    disabled={!g.has('PromoteKnight')}
                    onClick={() => g.setMode('promote')}
                    title={t('晋升铁卫阶位（1 羊 + 1 矿）', 'Promote Knight rank (1 Wool + 1 Ore)')}
                  >
                    {t('晋升', 'Promote')}
                  </button>
                  <Show when={g.has('MoveKnight')}>
                    <button
                      class="build"
                      classList={{ on: g.mode() === 'knightMove' }}
                      onClick={() => g.setMode('knightMove')}
                      title={t('调遣已激活铁卫沿道路移动或驱逐对手低阶铁卫', 'Move an active Knight along your roads or displace a weaker rival Knight')}
                    >
                      {t('调遣', 'Move')}
                    </button>
                  </Show>
                  <Show when={g.has('ChaseRobber')}>
                    <button
                      class="build"
                      classList={{ on: g.mode() === 'chase' }}
                      onClick={() => g.setMode('chase')}
                      title={t('使用相邻激活铁卫驱赶强盗', 'Drive off the adjacent Robber/Pirate with an active Knight')}
                    >
                      {t('驱匪', 'Chase')}
                    </button>
                  </Show>
                  <button
                    class="build"
                    classList={{ primary: g.has('UpgradeCity') }}
                    onClick={() => props.onCitadel?.()}
                    title={t('查看并升级商贸/军政/学术城邦科技与大都会', 'Upgrade Trade / Politics / Science tracks & Metropolises')}
                  >
                    {t('城邦科技', 'City Tech')}
                  </button>
                </Show>
                <Show when={g.fishermen && canActMain()}>
                  <button
                    class="build"
                    classList={{
                      on: g.mode() === 'fishRoad',
                      primary:
                        (g.me !== null && (g.view().players[g.me]?.fishCount ?? 0) >= 2) ||
                        g.has('PassOldBoot'),
                    }}
                    onClick={() => props.onFishMarket?.()}
                    title={t('消耗海鱼兑换奇策，或转送破旧皮靴', 'Spend Fish tokens or pass the Old Boot')}
                  >
                    {t('鱼市', 'Fish')} ({g.me !== null ? g.view().players[g.me]?.fishCount ?? 0 : 0})
                  </button>
                </Show>
                <Show when={g.caravans}>
                  <button
                    class="build"
                    classList={{ on: g.mode() === 'bridge' }}
                    disabled={!g.has('BuildBridge')}
                    onClick={() => g.setMode('bridge')}
                    title={t('跨黄金河架设石拱桥（2砖 + 1木，奖励 +2 金币）', 'Build Stone Bridge across Golden River (2 Brick + 1 Wood, +2 Gold)')}
                  >
                    {t('石桥', 'Bridge')}
                    <SetView set={[2, 1, 0, 0, 0]} />
                  </button>
                  <Show when={canActMain()}>
                    <button
                      class="build"
                      classList={{ primary: g.has('SpendCoinsResource') }}
                      disabled={!g.has('SpendCoinsResource')}
                      onClick={() => props.onCoinMarket?.()}
                      title={t('每 2 枚金币可从银行购买任意 1 张资源', 'Spend 2 Gold coins to buy any 1 bank resource')}
                    >
                      {t('金币兑物', 'Gold Shop')} ({g.me !== null ? g.view().players[g.me]?.coins ?? 0 : 0})
                    </button>
                  </Show>
                </Show>
                <Show when={g.explorers && canActMain()}>
                  <button
                    class="build"
                    classList={{
                      primary: g.has('RaidPirateLair') || g.has('HaulFishShoal') || g.has('TradeSpice'),
                    }}
                    onClick={() => props.onExplorers?.()}
                    title={t('推进围剿海盗、远洋渔运与香料盟约三大任务链（每阶 +1 分）', 'Advance Pirate, Fishery & Spice missions (+1 VP/step)')}
                  >
                    {t('远洋任务', 'Missions')}
                  </button>
                  <button
                    class="build"
                    classList={{ primary: g.has('SpendCoinsResource') }}
                    disabled={!g.has('SpendCoinsResource')}
                    onClick={() => props.onCoinMarket?.()}
                    title={t('每 2 枚金币可从银行购买任意 1 张资源', 'Spend 2 Gold coins to buy any 1 bank resource')}
                  >
                    {t('金币兑物', 'Gold Shop')} ({g.me !== null ? g.view().players[g.me]?.coins ?? 0 : 0})
                  </button>
                </Show>
                <button class="build" disabled={!g.has('BuyDevCard')} onClick={() => g.act((a) => a.type === 'BuyDevCard')}>
                  {t('发展卡', 'Dev Card')}
                  <SetView set={COSTS[3].cost} />
                </button>
                <span class="action-sep" aria-hidden="true" />
                <Show
                  when={canActMain()}
                  fallback={
                    <button class="primary" disabled={!g.has('EndTurn')} onClick={() => g.act((a) => a.type === 'EndTurn')}>
                      {t('跳过', 'Pass')}
                    </button>
                  }
                >
                  <button class="trade-btn" onClick={props.onTrade}>
                    {t('交易', 'Trade')}
                  </button>
                  <button class="primary end-btn" disabled={!g.has('EndTurn')} onClick={() => g.act((a) => a.type === 'EndTurn')}>
                    {isPaired() ? t('结束副回合', 'End Paired Turn') : t('结束回合', 'End Turn')}
                  </button>
                </Show>
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}

/** Resource chips flying from tiles to the receiving seat. */
export function Flights(props: { game: Game }) {
  return (
    <div class="flights" aria-hidden="true">
      <For each={props.game.flights()}>
        {(f) => {
          let el!: HTMLSpanElement;
          queueMicrotask(() => {
            const target =
              f.seat === props.game.me ? document.getElementById(`hand-${f.resource}`) : document.getElementById(`seat-${f.seat}`);
            if (!el || !target) return;
            const box = target.getBoundingClientRect();
            const dx = box.left + box.width / 2 - f.from.x;
            const dy = box.top + box.height / 2 - f.from.y;
            el.animate(
              [
                { transform: 'translate(-50%, -50%) scale(0.6)', opacity: 0 },
                { transform: 'translate(-50%, -80%) scale(1.15)', opacity: 1, offset: 0.25 },
                { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.8)`, opacity: 0.9 },
              ],
              { duration: 900, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' },
            );
          });
          return (
            <span ref={el} class="flight" style={{ left: `${f.from.x}px`, top: `${f.from.y}px` }}>
              <ResIcon r={f.resource} size="md" />
            </span>
          );
        }}
      </For>
    </div>
  );
}

const SPEEDS = [0.5, 1, 2, 4];

/** Replay transport: play/pause, scrubbing, speed and perspective. */
export function ReplayBar(props: { game: Game; replay: ReplayControls }) {
  const r = props.replay;
  const g = props.game;
  const [copied, setCopied] = createSignal(false);
  const link = () => g.replayLink?.() ?? null;
  return (
    <div class="panel replay-bar" role="group" aria-label={t('回放控制', 'Replay Controls')}>
      <div class="replay-row">
        <button
          class="icon"
          onClick={() => r.step(-1)}
          disabled={r.position() === 0}
          aria-label={t('后退一步', 'Step Back')}
          title={t('后退一步', 'Step Back')}
        >
          ‹
        </button>
        <button
          class="primary replay-play"
          onClick={() => r.toggle()}
          aria-label={r.playing() ? t('暂停', 'Pause') : t('播放', 'Play')}
        >
          {r.playing() ? t('暂停', 'Pause') : r.position() >= r.length ? t('重播', 'Replay') : t('播放', 'Play')}
        </button>
        <button
          class="icon"
          onClick={() => r.step(1)}
          disabled={r.position() >= r.length}
          aria-label={t('前进一步', 'Step Forward')}
          title={t('前进一步', 'Step Forward')}
        >
          ›
        </button>
        <input
          class="replay-seek grow"
          type="range"
          min={0}
          max={r.length}
          value={r.position()}
          onInput={(e) => r.seek(Number(e.currentTarget.value))}
          aria-label={t('进度', 'Timeline')}
        />
        <span class="replay-pos muted">
          {r.position()}/{r.length}
        </span>
      </div>
      <div class="replay-row">
        <div class="seg small">
          <For each={SPEEDS}>
            {(x) => (
              <button classList={{ on: r.speed() === x }} onClick={() => r.setSpeed(x)}>
                {x}×
              </button>
            )}
          </For>
        </div>
        <select
          value={r.viewer() ?? -1}
          onChange={(e) => r.setViewer(Number(e.currentTarget.value) < 0 ? null : Number(e.currentTarget.value))}
          aria-label={t('视角', 'Perspective')}
        >
          <option value={-1}>{t('公开视角', 'Public View')}</option>
          <For each={r.players}>{(_, i) => <option value={i()}>{t(`${g.name(i())} 的手牌`, `${g.name(i())}’s Hand`)}</option>}</For>
        </select>
        <Show when={link()}>
          {(url) => (
            <button
              onClick={() => {
                void navigator.clipboard?.writeText(url()).then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied() ? t('已复制', 'Copied') : t('复制链接', 'Copy Link')}
            </button>
          )}
        </Show>
        <Show when={!EMBEDDED}>
          <button onClick={() => downloadReplay(r.record)}>{t('下载', 'Download')}</button>
        </Show>
      </div>
    </div>
  );
}

/** Saves a replay record as a JSON file. */
export function downloadReplay(record: import('../generated/proto').ReplayRecord) {
  const blob = new Blob([JSON.stringify(record)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  a.href = url;
  a.download = `isle-replay-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const THEME_ORDER: BoardTheme[] = ['day', 'sunset', 'night'];
export const THEME_LABEL: Record<BoardTheme, { zh: string; en: string }> = {
  day: { zh: '晴日', en: 'Day' },
  sunset: { zh: '黄昏', en: 'Dusk' },
  night: { zh: '星夜', en: 'Night' },
};

function syncUiThemeAttr(theme: BoardTheme): void {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.uiTheme = theme === 'night' ? 'dark' : 'light';
    }
  } catch {
    // ignore non-DOM environments
  }
}

function initialTheme(): BoardTheme {
  try {
    const v = localStorage.getItem('isle.theme');
    if (v === 'day' || v === 'sunset' || v === 'night') {
      syncUiThemeAttr(v);
      return v;
    }
  } catch {
    // ignore blocked storage
  }
  syncUiThemeAttr('day');
  return 'day';
}

const [boardThemeSignal, setBoardThemeSignal] = createSignal<BoardTheme>(initialTheme());
export const boardTheme = boardThemeSignal;

export function applyBoardTheme(next: BoardTheme, renderer?: BoardRenderer): void {
  setBoardThemeSignal(next);
  syncUiThemeAttr(next);
  try {
    localStorage.setItem('isle.theme', next);
  } catch {
    // ignore blocked storage
  }
  renderer?.setTheme(next);
}

/** Cycles 3D board lighting atmosphere between Day, Sunset, and Tabletop Night. */
export function ThemeToggle(props: { renderer?: BoardRenderer; class?: string }) {
  const cycle = () => {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(boardThemeSignal()) + 1) % THEME_ORDER.length];
    applyBoardTheme(next, props.renderer);
  };
  return (
    <button
      type="button"
      class={props.class ?? 'ghost'}
      title={t(
        '切换 3D 棋盘光影氛围（晴日 / 黄昏暖阳 / 星夜桌灯）',
        'Cycle 3D lighting mood (Day / Sunset / Night)',
      )}
      onClick={cycle}
    >
      {t(THEME_LABEL[boardThemeSignal()].zh, THEME_LABEL[boardThemeSignal()].en)}
    </button>
  );
}

export const BACKDROP_CYCLE: BoardBackdrop[] = ['walnut', 'chart', 'archipelago', 'horizon'];
export const BACKDROP_LABEL: Record<BoardBackdrop, { zh: string; en: string }> = {
  walnut: { zh: '桌案', en: 'Desk' },
  chart: { zh: '海图', en: 'Chart' },
  archipelago: { zh: '群岛', en: 'Isles' },
  horizon: { zh: '远海', en: 'Ocean' },
};

function initialBackdrop(): BoardBackdrop {
  try {
    const v = localStorage.getItem('isle.backdrop');
    if (v === 'walnut' || v === 'chart' || v === 'archipelago' || v === 'horizon') return v;
  } catch {
    // ignore blocked storage
  }
  return 'walnut';
}

const [boardBackdropSignal, setBoardBackdropSignal] = createSignal<BoardBackdrop>(initialBackdrop());
export const boardBackdrop = boardBackdropSignal;

export function applyBoardBackdrop(next: BoardBackdrop, renderer?: BoardRenderer): void {
  setBoardBackdropSignal(next);
  try {
    localStorage.setItem('isle.backdrop', next);
  } catch {
    // ignore blocked storage
  }
  renderer?.setBackdrop(next);
}

/** Cycles the 3D outer environment between Walnut Desk, Portolan Chart, Living Archipelago, and Horizon Ocean. */
export function BackdropToggle(props: { renderer?: BoardRenderer; class?: string }) {
  const cycle = () => {
    const next = BACKDROP_CYCLE[(BACKDROP_CYCLE.indexOf(boardBackdropSignal()) + 1) % BACKDROP_CYCLE.length];
    applyBoardBackdrop(next, props.renderer);
  };
  return (
    <button
      type="button"
      class={props.class ?? 'ghost'}
      title={t(
        '切换 3D 外围场景（胡桃桌案+实体桌游件 / 航海古图 / 生态群岛远景 / 极简远海）',
        'Switch 3D outer scene (Walnut Tabletop / Portolan Chart / Living Archipelago / Horizon Ocean)',
      )}
      onClick={cycle}
    >
      {t(BACKDROP_LABEL[boardBackdropSignal()].zh, BACKDROP_LABEL[boardBackdropSignal()].en)}
    </button>
  );
}

function initialMotion(): boolean {
  try {
    const v = localStorage.getItem('isle.motion');
    if (v === '0' || v === 'off') return false;
  } catch {
    // ignore blocked storage
  }
  return true;
}

const [ecoMotionSignal, setEcoMotionSignal] = createSignal<boolean>(initialMotion());
export const ecoMotion = ecoMotionSignal;

export function applyEcoMotion(next: boolean, renderer?: BoardRenderer): void {
  setEcoMotionSignal(next);
  try {
    localStorage.setItem('isle.motion', next ? '1' : '0');
  } catch {
    // ignore blocked storage
  }
  renderer?.setEcoMotion(next);
}

/** Toggles miniature eco-animations (windmill sails, city flags, chimney smoke, ship swell). */
export function MotionToggle(props: { renderer?: BoardRenderer; class?: string }) {
  const toggle = () => applyEcoMotion(!ecoMotionSignal(), props.renderer);
  return (
    <button
      type="button"
      class={props.class ?? 'ghost'}
      aria-pressed={ecoMotionSignal()}
      title={ecoMotionSignal() ? '微缩生态动效已开启（风车/战旗/炊烟/海浪），空闲自动休眠省电；点击切换静景' : '当前为静景模式，点击开启微缩生态动效'}
      onClick={toggle}
    >
      {ecoMotionSignal() ? t('动效', 'Motion') : t('静景', 'Still')}
    </button>
  );
}

/** Mute / unmute button synced with the procedural Web Audio synthesizer. */
export function SoundToggle(props: { class?: string }) {
  const [muted, setMutedState] = createSignal(isMuted());
  onCleanup(onMuteChange(setMutedState));
  return (
    <button
      type="button"
      class={props.class ?? 'ghost'}
      aria-pressed={!muted()}
      aria-label={muted() ? '已静音，点击开启音效' : '音效开启，点击静音'}
      title={muted() ? '点击开启桌游音效' : '点击静音'}
      onClick={() => setMutedState(toggleMute())}
    >
      {muted() ? t('静音', 'Muted') : t('音效', 'SFX')}
    </button>
  );
}

const TERRAIN_RESOURCE: Partial<Record<import('../generated/proto').Terrain, import('../generated/proto').Resource>> = {
  Hills: 'Brick',
  Forest: 'Lumber',
  Pasture: 'Wool',
  Fields: 'Grain',
  Mountains: 'Ore',
};

/** Floating 3D hex inspection tooltip showing terrain, roll pips and probability. */
export function TileTooltip(props: { game: Game }) {
  const hover = () => props.game.tileHover();
  return (
    <Show when={hover()}>
      {(h) => {
        const res = () => TERRAIN_RESOURCE[h().terrain];
        const pct = () => ((h().pips / 36) * 100).toFixed(1);
        const hot = () => h().number === 6 || h().number === 8;
        return (
          <div
            class="tile-tooltip"
            style={{
              left: `${Math.min(innerWidth - 190, Math.max(12, h().clientX + 14))}px`,
              top: `${Math.max(12, h().clientY - 46)}px`,
            }}
          >
            <div class="tile-tooltip-head">
              <b>{h().isFishLake ? t('丰饶内陆湖', 'Inland Trout Lake') : terrainLabel(h().terrain)}</b>
              <Show when={res()}>{(r) => <span class="muted">{t(`产${resourceLabel(r())}`, `Yields ${resourceLabel(r())}`)}</span>}</Show>
              <Show when={h().terrain === 'Gold'}>
                <span class="muted">{t('产任意资源', 'Any resource')}</span>
              </Show>
              <Show when={h().isFishLake}>
                <span class="muted">{t('产海鱼', 'Yields Fish')}</span>
                <span class="tile-num">{t('2 / 12 点', '2 or 12')}</span>
              </Show>
              <Show when={h().number > 0}>
                <span class="tile-num" classList={{ hot: hot() }}>
                  {h().number} {t('点', '')}
                </span>
              </Show>
            </div>
            <Show when={h().commodity}>
              {(c) => (
                <div class="tile-tooltip-sub muted">
                  <span>{t(`🏰 城市兼产商品：${commodityLabel(c())}`, `🏰 Cities also yield ${commodityLabel(c())}`)}</span>
                </div>
              )}
            </Show>
            <Show when={h().givesCoin}>
              <div class="tile-tooltip-sub muted">
                <span>{t('🪙 产出时每座建筑额外 +1 金币', '🪙 +1 Gold coin per building on payout')}</span>
              </div>
            </Show>
            <Show when={h().explorerSite === 'pirateLair'}>
              <div class="tile-tooltip-sub muted">
                <span>{t('☠ 海盗巢穴：航线抵达花 1羊+1矿 清剿（+1分 +2币）', '☠ Pirate Lair: 1 Wool + 1 Ore (+1 VP, +2 Gold)')}</span>
              </div>
            </Show>
            <Show when={h().explorerSite === 'deepShoal'}>
              <div class="tile-tooltip-sub muted">
                <span>{t('🐟 远洋大渔场：船队抵达花 1木+1麦 捕捞（+1分 +2币）', '🐟 Deep Fish Shoal: 1 Wood + 1 Grain (+1 VP, +2 Gold)')}</span>
              </div>
            </Show>
            <Show when={h().explorerSite === 'spiceIsland'}>
              <div class="tile-tooltip-sub muted">
                <span>{t('🏺 香料村落：抵达花 1羊+1麦 缔约（+1分 + 永久特权）', '🏺 Spice Village: 1 Wool + 1 Grain (+1 VP + perk)')}</span>
              </div>
            </Show>
            <Show when={h().pips > 0}>
              <div class="tile-tooltip-sub muted">
                <span>{'•'.repeat(h().pips)}</span>
                <span>
                  {h().pips}/36 · {pct()}%
                </span>
              </div>
            </Show>
            <Show when={h().hasRobber}>
              <div class="tile-tooltip-warn">{t('强盗封锁中（暂停产出）', 'Blocked by Robber (no yield)')}</div>
            </Show>
            <Show when={h().hasPirate}>
              <div class="tile-tooltip-warn">{t('海盗封锁海域（禁航）', 'Blocked by Pirate (no ships)')}</div>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}

