import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import type { BoardRenderer } from '../board/BoardRenderer';
import { layoutFor } from '../diy/custom-map';
import { NO_SERVER } from '../embed';
import type { BotKind, BotPersonaSuffix } from '../engine';
import { getDailyChallenge, getDailyRecord } from '../game/daily';
import { localReplayHistory } from '../game/replay-history';
import type { LocalOptions } from '../game/source';
import type { BotLevel, HouseRules, PublicRoomSummary, Scenario } from '../generated/proto';
import { scenarioTitle, t } from '../i18n';
import { account, accountsEnabled } from '../net/account';
import { fetchPublicRooms, requestQuickMatch, saveName, savedName } from '../net/connection';
import { canInstallPwa, promptInstallPwa } from '../pwa';
import { AccountPanel } from './Account';
import { BackdropToggle, SoundToggle, ThemeToggle } from './Hud';
import { Rankings } from './Ranking';

const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

export interface CreateRoom {
  players: number;
  bots: BotLevel;
  name: string;
  ranked: boolean;
  scenario: Scenario;
  rules: HouseRules;
  isPublic: boolean;
}

const SCENARIO_SHORT: Record<Scenario, string> = {
  Classic: '经典',
  Archipelago: '群岛',
  FogIslands: '迷雾',
  FourIslands: '四岛',
  Citadels: '城邦',
  Fishermen: '渔场',
  Caravans: '商队',
  Explorers: '远洋',
};

interface ScenarioCardSpec {
  id: Scenario;
  icon: string;
  vp: number;
  tagZh: string;
  tagEn: string;
  digestZh: string;
  digestEn: string;
}

const FEATURED_SCENARIOS: readonly ScenarioCardSpec[] = [
  {
    id: 'Classic',
    icon: '🏝️',
    vp: 10,
    tagZh: '新手首选 · 10分',
    tagEn: 'Beginner · 10 VP',
    digestZh: '经典六边形海岛：采集五种资源、港口贸易、修路建城，先到 10 分获胜。',
    digestEn: 'Gather resources, trade at harbors, and build settlements & cities — first to 10 VP wins.',
  },
  {
    id: 'Archipelago',
    icon: '⛵',
    vp: 12,
    tagZh: '跨海探索 · 12分',
    tagEn: 'Seafaring · 12 VP',
    digestZh: '造船跨越海峡登陆东侧富饶外岛（首登 +2 分），金矿可任选所需资源。',
    digestEn: 'Build ships across the strait, earn +2 VP on new islands, and claim any resource from Gold fields.',
  },
  {
    id: 'Citadels',
    icon: '🏰',
    vp: 13,
    tagZh: '深度策略 · 13分',
    tagEn: 'Strategy · 13 VP',
    digestZh: '城市产出纸/布/币升级三系科技争大都会，招募实体铁卫共同抵御黑帆入侵。',
    digestEn: 'Produce commodities to upgrade 3 city tracks toward Metropolises and rally Knights against invaders.',
  },
];

const EXPANSION_SCENARIOS: readonly ScenarioCardSpec[] = [
  {
    id: 'FogIslands',
    icon: '🌫️',
    vp: 12,
    tagZh: '未知翻牌 · 12分',
    tagEn: 'Fog Reveal · 12 VP',
    digestZh: '航线驶入迷雾实时翻开未知海域与矿脉并领发现奖励，新大陆建村 +2 分。',
    digestEn: 'Sail into uncharted fog to reveal hidden tiles for instant rewards and +2 VP island bonuses.',
  },
  {
    id: 'FourIslands',
    icon: '🧭',
    vp: 13,
    tagZh: '十字海疆 · 13分',
    tagEn: '4 Islands · 13 VP',
    digestZh: '四座主岛自由开局落子，跨海峡登陆非起始岛立得 +2 开拓分。',
    digestEn: 'Start on any of four main islands and sail across the cross strait for +2 VP per new island.',
  },
  {
    id: 'Fishermen',
    icon: '🐟',
    vp: 10,
    tagZh: '捕鱼奇策 · 10分',
    tagEn: 'Fishery · 10 VP',
    digestZh: '沿海渔场与丰饶内陆湖产出海鱼，花 2–7 鱼可驱匪、换牌、免费修路或摸卡。',
    digestEn: 'Harvest fish from coastal grounds & the inland lake to drive off the robber, build roads, or draw cards.',
  },
  {
    id: 'Caravans',
    icon: '🐪',
    vp: 12,
    tagZh: '驼队架桥 · 12分',
    tagEn: 'Caravans · 12 VP',
    digestZh: '绿洲延伸骆驼商队（穿村 +1 分、重合路长翻倍），跨黄金河架石桥赚取金币。',
    digestEn: 'Extend camel caravans from the oasis (+1 VP & double road count) and span rivers with stone bridges.',
  },
  {
    id: 'Explorers',
    icon: '🏴‍☠️',
    vp: 15,
    tagZh: '远洋任务 · 15分',
    tagEn: 'Missions · 15 VP',
    digestZh: '远航推进剿灭海盗、远洋渔运与香料盟约三大任务链，掷骰轮空自动补贴 +1 金币。',
    digestEn: 'Complete Pirate, Fishery & Spice missions (+1 VP/step + crowns) with +1 gold on dry rolls.',
  },
];

const ALL_SCENARIOS: readonly ScenarioCardSpec[] = [...FEATURED_SCENARIOS, ...EXPANSION_SCENARIOS];

/** Seats each scenario can be played with. */
const MAX_SEATS: Record<Scenario, number> = {
  Classic: 6,
  Archipelago: 6,
  FogIslands: 6,
  FourIslands: 6,
  Citadels: 6,
  Fishermen: 6,
  Caravans: 6,
  Explorers: 6,
};

const PERSONAS: { suffix: BotPersonaSuffix; zh: string; en: string; tip: string }[] = [
  { suffix: '', zh: '均衡', en: 'Balanced', tip: '全面均衡评估局势' },
  { suffix: '@road', zh: '修路派', en: 'Road', tip: '偏爱铺路造船、跨河修桥与争夺最长商路' },
  { suffix: '@city', zh: '筑城派', en: 'City', tip: '优先控麦矿起城、升级三系科技与大都会' },
  { suffix: '@warlord', zh: '铁卫派', en: 'Warlord', tip: '积极买发展卡、招募激活铁卫与控强盗抢牌' },
  { suffix: '@merchant', zh: '皇商派', en: 'Merchant', tip: '热衷主动发起报价交易、控港口与积攒鱼/金币' },
];

const ONBOARDING_DISMISSED_KEY = 'isle.onboarding.dismissed';

function readOnboardingDismissed(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeOnboardingDismissed(): void {
  try {
    window.localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1');
  } catch {
    // ignore blocked storage
  }
}

export function Lobby(props: {
  ready: boolean;
  renderer?: BoardRenderer;
  seed: number;
  players: number;
  onPlayers: (players: number) => void;
  scenario: Scenario;
  onScenario: (scenario: Scenario) => void;
  customMap: string | null;
  onCustomMap: (code: string | null) => void;
  onSeed: (seed: number) => void;
  onOpenReplay: (json: string) => void;
  onOpenReplayModal: () => void;
  onOpenRules: () => void;
  onOpenWorkshop: () => void;
  onOpenDaily: () => void;
  onOpenShortcuts: () => void;
  onStartTutorial: () => void;
  onStartLocal: (o: LocalOptions) => void;
  onCreateRoom: (o: CreateRoom) => void;
  onJoinRoom: (room: string, directName?: string) => void;
}) {
  const [tab, setTab] = createSignal<'local' | 'online' | 'rank'>('local');
  const [expansionsOpen, setExpansionsOpen] = createSignal(false);
  const [onboardingHidden, setOnboardingHidden] = createSignal(readOnboardingDismissed());

  const players = () => props.players;
  const setPlayers = (n: number) => {
    const prevLayout = layoutFor(scenario(), players());
    props.onPlayers(n);
    if (props.customMap && layoutFor(scenario(), n) !== prevLayout) props.onCustomMap(null);
  };
  const scenario = () => props.scenario;
  const setScenario = (s: Scenario) => {
    const nextPlayers = Math.min(players(), MAX_SEATS[s]);
    const prevLayout = layoutFor(scenario(), players());
    props.onScenario(s);
    if (players() > MAX_SEATS[s]) props.onPlayers(nextPlayers);
    if (props.customMap && layoutFor(s, nextPlayers) !== prevLayout) props.onCustomMap(null);
  };

  const isExpansionSelected = createMemo(() => EXPANSION_SCENARIOS.some((s) => s.id === scenario()));
  const showExpansions = () => expansionsOpen() || isExpansionSelected();
  const currentScenarioSpec = createMemo(
    () => ALL_SCENARIOS.find((s) => s.id === scenario()) ?? FEATURED_SCENARIOS[0],
  );

  const [botBase, setBotBase] = createSignal<'weighted' | 'greedy' | 'mcts'>('greedy');
  const [persona, setPersona] = createSignal<BotPersonaSuffix>('');
  const bot = (): BotKind => (botBase() === 'weighted' ? 'weighted' : (`${botBase()}${persona()}` as BotKind));
  const [seat, setSeat] = createSignal<'random' | number>('random');
  const [fast, setFast] = createSignal(false);
  const [name, setName] = createSignal(savedName());
  const [code, setCode] = createSignal('');
  const [ranked, setRanked] = createSignal(true);
  const [isPublic, setIsPublic] = createSignal(true);
  const [publicRooms, setPublicRooms] = createSignal<PublicRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = createSignal(false);
  const [matching, setMatching] = createSignal(false);
  const [customVp, setCustomVp] = createSignal<number | null>(null);
  const [friendlyRobber, setFriendlyRobber] = createSignal(false);
  const [pairedTurns, setPairedTurns] = createSignal(false);
  const [eventDeck, setEventDeck] = createSignal(false);
  const [turnTimerSecs, setTurnTimerSecs] = createSignal(0);

  const savedReplayCount = createMemo(() => localReplayHistory().length);
  const dailyWonToday = createMemo(() => Boolean(getDailyRecord(getDailyChallenge().dateKey)?.won));
  const showBeginnerBanner = () => tab() === 'local' && !onboardingHidden() && savedReplayCount() === 0;

  const activeCustomTags = createMemo(() => {
    const tags: string[] = [];
    if (tab() === 'local') {
      const s = seat();
      if (s !== 'random') tags.push(s === 0 ? t('先手', '1st') : `${s + 1}${t('号位', '')}`);
      if (fast()) tags.push(t('快速节奏', 'Fast'));
      if (botBase() !== 'weighted' && persona() !== '') {
        const p = PERSONAS.find((item) => item.suffix === persona());
        if (p) tags.push(t(p.zh, p.en));
      }
    }
    if (props.customMap) tags.push(t('DIY地图', 'DIY Map'));
    if (customVp() !== null) tags.push(`${customVp()}${t('分胜', ' VP')}`);
    if (friendlyRobber()) tags.push(t('友好强盗', 'Friendly Robber'));
    if (eventDeck()) tags.push(t('均衡牌组', 'Deck Dice'));
    if (players() > 4 && pairedTurns()) tags.push(t('双人搭档', 'Paired'));
    if (tab() === 'online' && turnTimerSecs() > 0) tags.push(`${turnTimerSecs()}s`);
    return tags;
  });

  const refreshRooms = async () => {
    if (NO_SERVER) return;
    setLoadingRooms(true);
    try {
      setPublicRooms(await fetchPublicRooms());
    } finally {
      setLoadingRooms(false);
    }
  };

  createEffect(() => {
    if (NO_SERVER || tab() !== 'online') return;
    void refreshRooms();
    const id = window.setInterval(() => void refreshRooms(), 6000);
    onCleanup(() => window.clearInterval(id));
  });

  const rules = (): HouseRules => ({
    victoryPoints: customVp(),
    friendlyRobber: friendlyRobber(),
    pairedTurns: pairedTurns(),
    eventDeck: eventDeck(),
    turnTimerSecs: turnTimerSecs(),
    customMap: props.customMap,
  });

  const startLocal = (spectate: boolean) => {
    const n = players();
    const s = seat();
    const humanSeat = spectate ? null : s === 'random' ? Math.floor(Math.random() * n) : Math.min(s, n - 1);
    props.onStartLocal({ players: n, humanSeat, bot: bot(), seed: props.seed, fast: fast(), scenario: scenario(), rules: rules() });
  };

  const createRoom = () => {
    const signedIn = account()?.username;
    const n = signedIn ?? (name().trim() || '玩家');
    if (!signedIn) saveName(n);
    const level: Record<string, BotLevel> = { weighted: 'Easy', greedy: 'Normal', mcts: 'Hard' };
    props.onCreateRoom({
      players: players(),
      bots: level[botBase()] ?? 'Normal',
      name: n,
      ranked: ranked(),
      scenario: scenario(),
      rules: rules(),
      isPublic: isPublic(),
    });
  };

  const quickMatch = async () => {
    if (matching()) return;
    const signedIn = account()?.username;
    const n = signedIn ?? (name().trim() || '玩家');
    if (!signedIn) saveName(n);
    setMatching(true);
    try {
      const res = await requestQuickMatch({
        scenario: scenario(),
        players: players(),
        ranked: ranked(),
      });
      if (res?.roomId) props.onJoinRoom(res.roomId, n);
      else createRoom();
    } finally {
      setMatching(false);
    }
  };
  const roomCode = () => (code().match(/#\/r\/([A-Za-z0-9]+)/)?.[1] ?? code()).trim().toUpperCase();

  return (
    <div class="lobby-wrap">
      <div class="panel lobby" data-lobby-panel>
        <header class="lobby-head">
          <div class="brand-block">
            <h1>Isle Settlers</h1>
            <span class="brand-sub muted">{t('3D 岛屿开拓策略桌游', '3D Hex Island Tabletop Strategy')}</span>
          </div>
          <div class="row lobby-tools">
            <button class="ghost small" onClick={props.onOpenRules}>
              {t('规则', 'Rules')}
            </button>
            <SoundToggle class="ghost small" />
            <button
              class="ghost small"
              onClick={props.onOpenShortcuts}
              title={t('画面光影、语言、无障碍与快捷键设置 (?)', 'Visuals, Language, Accessibility & Shortcuts (?)')}
              aria-label={t('设置与快捷键', 'Settings & Shortcuts')}
            >
              ⚙ {t('设置', 'Settings')}
            </button>
          </div>
        </header>

        <Show when={!NO_SERVER}>
          <div class="tabs lobby-mode-tabs">
            <button classList={{ on: tab() === 'local' }} onClick={() => setTab('local')}>
              {t('单机 · 对战 AI', 'Solo vs AI')}
            </button>
            <button classList={{ on: tab() === 'online' }} onClick={() => setTab('online')}>
              {t('联机对战', 'Online')}
            </button>
            <Show when={accountsEnabled()}>
              <button classList={{ on: tab() === 'rank' }} onClick={() => setTab('rank')}>
                {t('排行榜', 'Rankings')}
              </button>
            </Show>
          </div>
        </Show>

        <Show when={showBeginnerBanner()}>
          <section class="onboarding-card" aria-label={t('新手入门引导', 'Beginner Guide')}>
            <div class="onboarding-top">
              <span class="onboarding-badge">🎓 {t('新手入门 · 3 分钟实战上手', 'New Player · 3-Min Interactive Guide')}</span>
              <button
                type="button"
                class="icon ghost small onboarding-close"
                aria-label={t('收起新手引导卡片', 'Dismiss beginner card')}
                title={t('收起（仍可从底部「新手教程」随时进入）', 'Dismiss (still accessible in the bottom bar)')}
                onClick={() => {
                  writeOnboardingDismissed();
                  setOnboardingHidden(true);
                }}
              >
                ×
              </button>
            </div>
            <p class="onboarding-desc">
              {t(
                '第一次玩岛屿开拓类桌游？跟随 6 步互动引导边玩边学选点建村、港口换牌与冲分技巧。',
                'First time playing? Learn high-yield placement, trading, and winning in a guided 6-step match.',
              )}
            </p>
            <div class="row onboarding-actions">
              <button type="button" class="onboarding-cta small" disabled={!props.ready} onClick={props.onStartTutorial}>
                {t('开始互动教程 →', 'Start Interactive Tutorial →')}
              </button>
              <button type="button" class="ghost small" onClick={props.onOpenRules}>
                {t('图文规则速查', 'Quick Rules')}
              </button>
            </div>
          </section>
        </Show>

        <Show when={tab() === 'rank'}>
          <Rankings />
        </Show>

        <Show when={tab() === 'local'}>
          <div class="scenario-section">
            <div class="section-head">
              <span class="section-label">{t('选择玩法', 'Scenario')}</span>
              <button
                type="button"
                class="ghost small expand-scenarios-btn"
                aria-expanded={showExpansions()}
                onClick={() => setExpansionsOpen(!showExpansions())}
              >
                {showExpansions()
                  ? t('收起扩展剧本 ▴', 'Hide Expansions ▴')
                  : t('更多扩展剧本 (5) ▾', 'More Expansions (5) ▾')}
              </button>
            </div>

            <div class="seg scenario-featured-grid">
              <For each={FEATURED_SCENARIOS}>
                {(sc) => (
                  <button
                    type="button"
                    class="scenario-card"
                    classList={{ on: scenario() === sc.id }}
                    onClick={() => setScenario(sc.id)}
                  >
                    <span class="scenario-card-top">
                      <span class="scenario-icon" aria-hidden="true">
                        {sc.icon}
                      </span>
                      <span class="scenario-name">{scenarioTitle(sc.id)}</span>
                    </span>
                    <span class="scenario-tag">{t(sc.tagZh, sc.tagEn)}</span>
                  </button>
                )}
              </For>
            </div>

            <Show when={showExpansions()}>
              <div class="seg scenario-expansion-grid">
                <For each={EXPANSION_SCENARIOS}>
                  {(sc) => (
                    <button
                      type="button"
                      class="scenario-chip"
                      classList={{ on: scenario() === sc.id }}
                      onClick={() => setScenario(sc.id)}
                    >
                      <span aria-hidden="true">{sc.icon}</span>
                      <span class="scenario-chip-body">
                        <span class="scenario-chip-name">{scenarioTitle(sc.id)}</span>
                        <span class="scenario-chip-tag">{t(sc.tagZh, sc.tagEn)}</span>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <div class="scenario-digest">
              <span class="scenario-digest-text">
                {t(currentScenarioSpec().digestZh, currentScenarioSpec().digestEn)}
              </span>
              <button type="button" class="link small scenario-rules-link" onClick={props.onOpenRules}>
                {t('详情', 'Rules')}
              </button>
            </div>
          </div>

          <div class="core-fields">
            <div class="field">
              <span>{t('人数', 'Players')}</span>
              <div class="seg even-seg">
                <For each={[2, 3, 4, 5, 6]}>
                  {(n) => (
                    <button
                      type="button"
                      classList={{ on: players() === n }}
                      disabled={n > MAX_SEATS[scenario()]}
                      onClick={() => setPlayers(n)}
                    >
                      {n} {t('人', 'P')}
                    </button>
                  )}
                </For>
              </div>
            </div>
            <div class="field">
              <span>{t('AI 难度', 'AI Level')}</span>
              <div class="seg even-seg">
                <button type="button" classList={{ on: botBase() === 'weighted' }} onClick={() => setBotBase('weighted')}>
                  {t('简单', 'Easy')}
                </button>
                <button type="button" classList={{ on: botBase() === 'greedy' }} onClick={() => setBotBase('greedy')}>
                  {t('普通', 'Normal')}
                </button>
                <button
                  type="button"
                  classList={{ on: botBase() === 'mcts' }}
                  onClick={() => setBotBase('mcts')}
                  title={t('搜索型 AI，会推演后续局面', 'MCTS search AI that looks ahead')}
                >
                  {t('困难', 'Hard')}
                </button>
              </div>
            </div>
          </div>

          <details class="house-rules">
            <summary>
              <span class="summary-title">{t('更多对局设置与房规', 'More Settings & House Rules')}</span>
              <span class="summary-badges">
                <Show
                  when={activeCustomTags().length > 0}
                  fallback={<span class="muted small">{t('默认标准', 'Default')}</span>}
                >
                  <For each={activeCustomTags().slice(0, 3)}>
                    {(tag) => <span class="badge">{tag}</span>}
                  </For>
                  <Show when={activeCustomTags().length > 3}>
                    <span class="badge">+{activeCustomTags().length - 3}</span>
                  </Show>
                </Show>
              </span>
            </summary>
            <div class="rules-box">
              <div class="field">
                <span>{t('你的座位', 'Your Seat')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: seat() === 'random' }} onClick={() => setSeat('random')}>
                    {t('随机', 'Random')}
                  </button>
                  <For each={[...Array(players()).keys()]}>
                    {(i) => (
                      <button type="button" classList={{ on: seat() === i }} onClick={() => setSeat(i)}>
                        {i === 0 ? t('先手', '1st') : `${i + 1} ${t('号', '')}`}
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <div class="field">
                <span>{t('节奏', 'Pace')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: !fast() }} onClick={() => setFast(false)}>
                    {t('正常', 'Normal')}
                  </button>
                  <button type="button" classList={{ on: fast() }} onClick={() => setFast(true)}>
                    {t('快速', 'Fast')}
                  </button>
                </div>
              </div>
              <Show when={botBase() !== 'weighted'}>
                <div class="field">
                  <span>{t('AI 性格', 'Persona')}</span>
                  <div class="seg small" style={{ 'flex-wrap': 'wrap' }}>
                    <For each={PERSONAS}>
                      {(p) => (
                        <button
                          type="button"
                          classList={{ on: persona() === p.suffix }}
                          title={p.tip}
                          onClick={() => setPersona(p.suffix)}
                        >
                          {t(p.zh, p.en)}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
              <div class="field">
                <span>{t('地图', 'Board')}</span>
                <div class="row">
                  <Show
                    when={props.customMap}
                    fallback={
                      <>
                        <code class="seed">#{props.seed}</code>
                        <button type="button" class="small" onClick={() => props.onSeed(randomSeed())}>
                          {t('换一张', 'Reroll')}
                        </button>
                        <button type="button" class="small" onClick={props.onOpenWorkshop}>
                          {t('DIY 工坊', 'DIY Map')}
                        </button>
                      </>
                    }
                  >
                    <span class="mode-tag">{t('DIY 自定义地图', 'DIY Map')}</span>
                    <button type="button" class="small" onClick={props.onOpenWorkshop}>
                      {t('编辑', 'Edit')}
                    </button>
                    <button type="button" class="small" onClick={() => props.onCustomMap(null)}>
                      {t('恢复随机', 'Reset')}
                    </button>
                  </Show>
                </div>
              </div>
              <div class="field">
                <span>{t('胜利分', 'Target VP')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: customVp() === null }} onClick={() => setCustomVp(null)}>
                    {t('默认', 'Default')}
                  </button>
                  <For each={[8, 10, 12, 13, 15]}>
                    {(vp) => (
                      <button type="button" classList={{ on: customVp() === vp }} onClick={() => setCustomVp(vp)}>
                        {vp} {t('分', 'VP')}
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <div class="field">
                <span>{t('友好强盗', 'Robber')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: !friendlyRobber() }} onClick={() => setFriendlyRobber(false)}>
                    {t('标准', 'Standard')}
                  </button>
                  <button
                    type="button"
                    classList={{ on: friendlyRobber() }}
                    onClick={() => setFriendlyRobber(true)}
                    title="只要有其他选择，强盗与海盗不能移入公开分 ≤ 2 分玩家的地块"
                  >
                    {t('开启（保护 ≤2 分）', 'Friendly (≤2 VP)')}
                  </button>
                </div>
              </div>
              <div class="field">
                <span>{t('点数产生', 'Dice')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: !eventDeck() }} onClick={() => setEventDeck(false)}>
                    {t('标准双骰', 'Standard 2d6')}
                  </button>
                  <button
                    type="button"
                    classList={{ on: eventDeck() }}
                    onClick={() => setEventDeck(true)}
                    title="使用洗匀的 36 张理论概率点数牌发点（剩 5 张重洗），消除极端脸黑"
                  >
                    {t('36张均衡牌组', '36-Card Deck')}
                  </button>
                </div>
              </div>
              <Show when={players() > 4}>
                <div class="field">
                  <span>{t('5–6人规则', '5–6P Rule')}</span>
                  <div class="seg small">
                    <button type="button" classList={{ on: !pairedTurns() }} onClick={() => setPairedTurns(false)}>
                      {t('传统特殊建造', 'Special Build')}
                    </button>
                    <button
                      type="button"
                      classList={{ on: pairedTurns() }}
                      onClick={() => setPairedTurns(true)}
                      title="6 版规则：仅隔 3 座位的搭档进行副回合，可银行贸易与打卡"
                    >
                      {t('双人搭档回合', 'Paired Turns')}
                    </button>
                  </div>
                </div>
              </Show>
            </div>
          </details>

          <div class="row lobby-actions">
            <button class="primary big hero-play" disabled={!props.ready} onClick={() => startLocal(false)}>
              {t('开始游戏', 'Play')}
            </button>
            <button class="big" disabled={!props.ready} onClick={() => startLocal(true)}>
              {t('观战 AI 对局', 'Watch AI')}
            </button>
          </div>

          <nav class="feature-dock" aria-label={t('特色玩法与工具', 'Modes & Tools')}>
            <button
              type="button"
              class="dock-item"
              disabled={!props.ready}
              onClick={props.onStartTutorial}
              title={t('3 分钟手把手实战新手教学', '3-minute interactive beginner tutorial')}
            >
              <span class="dock-icon" aria-hidden="true">🎓</span>
              <span class="dock-label">{t('新手教程', 'Tutorial')}</span>
            </button>
            <button
              type="button"
              class="dock-item"
              onClick={props.onOpenDaily}
              title={t('全球同种子每日固定剧本挑战与竞速榜', 'Global daily same-seed challenge & speedrun leaderboard')}
            >
              <span class="dock-icon" aria-hidden="true">📅</span>
              <span class="dock-label">
                {t('每日挑战', 'Daily')}
                <Show when={dailyWonToday()}>
                  <span class="dock-dot ok" title={t('今日已通关', 'Completed today')}>✓</span>
                </Show>
              </span>
            </button>
            <button
              type="button"
              class="dock-item"
              classList={{ active: Boolean(props.customMap) }}
              onClick={props.onOpenWorkshop}
              title={t('自定义地形、港口、数字圆片并导出 1:1 激光切割 SVG 与 3D 打印 STL', 'Custom map editor + SVG/STL tabletop export')}
            >
              <span class="dock-icon" aria-hidden="true">🛠️</span>
              <span class="dock-label">{t('地图工坊', 'DIY Map')}</span>
            </button>
            <button
              type="button"
              class="dock-item"
              onClick={props.onOpenReplayModal}
              title={t('查看本机保存的对局回放或导入回放文件', 'Browse saved local replays or import a replay JSON file')}
            >
              <span class="dock-icon" aria-hidden="true">🎬</span>
              <span class="dock-label">
                {t('本机回放', 'Replays')}
                <Show when={savedReplayCount() > 0}>
                  <span class="dock-count">{savedReplayCount()}</span>
                </Show>
              </span>
            </button>
          </nav>

          <Show when={canInstallPwa()}>
            <button
              type="button"
              class="ghost small install-pwa-bar"
              onClick={() => void promptInstallPwa()}
              title={t('安装为桌面或手机离线应用', 'Install as desktop/mobile offline app')}
            >
              📲 {t('安装为桌面/手机应用（支持离线畅玩）', 'Install App for Offline Play')}
            </button>
          </Show>

          <label class="file-link" style={{ display: 'none' }} aria-hidden="true">
            <input
              type="file"
              accept=".json,application/json"
              disabled={!props.ready}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) props.onOpenReplay(await file.text());
              }}
            />
          </label>
        </Show>

        <Show when={tab() === 'online'}>
          <AccountPanel />
          <Show when={!account()}>
            <div class="field">
              <span>{t('昵称', 'Name')}</span>
              <input
                class="grow"
                value={name()}
                maxLength={16}
                placeholder={t('你的名字', 'Your nickname')}
                onInput={(e) => setName(e.currentTarget.value)}
                aria-label="昵称"
              />
            </div>
          </Show>

          <details class="house-rules online-config">
            <summary>
              <span class="summary-title">{t('建房与匹配设置', 'Match & Room Config')}</span>
              <span class="summary-badges">
                <span class="badge">
                  {currentScenarioSpec().icon} {SCENARIO_SHORT[scenario()]}
                </span>
                <span class="badge">{players()}{t('人', 'P')}</span>
                <Show when={customVp() !== null}>
                  <span class="badge">{customVp()}{t('分胜', ' VP')}</span>
                </Show>
                <span class="badge">{ranked() ? t('排位', 'Ranked') : t('休闲', 'Casual')}</span>
                <Show when={!isPublic()}>
                  <span class="badge">{t('私密', 'Private')}</span>
                </Show>
              </span>
            </summary>
            <div class="rules-box">
              <div class="field">
                <span>{t('玩法', 'Scenario')}</span>
                <div class="seg small">
                  <For each={ALL_SCENARIOS}>
                    {(sc) => (
                      <button
                        type="button"
                        classList={{ on: scenario() === sc.id }}
                        onClick={() => setScenario(sc.id)}
                      >
                        {scenarioTitle(sc.id)}
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <div class="field">
                <span>{t('人数', 'Players')}</span>
                <div class="seg small">
                  <For each={[2, 3, 4, 5, 6]}>
                    {(n) => (
                      <button
                        type="button"
                        classList={{ on: players() === n }}
                        disabled={n > MAX_SEATS[scenario()]}
                        onClick={() => setPlayers(n)}
                      >
                        {n} {t('人', 'P')}
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <div class="field">
                <span>{t('AI 补位', 'Bot Fill')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: botBase() === 'weighted' }} onClick={() => setBotBase('weighted')}>
                    {t('简单', 'Easy')}
                  </button>
                  <button type="button" classList={{ on: botBase() === 'greedy' }} onClick={() => setBotBase('greedy')}>
                    {t('普通', 'Normal')}
                  </button>
                  <button type="button" classList={{ on: botBase() === 'mcts' }} onClick={() => setBotBase('mcts')}>
                    {t('困难', 'Hard')}
                  </button>
                </div>
              </div>
              <div class="field">
                <span>{t('房间模式', 'Room')}</span>
                <div class="row" style={{ gap: '6px' }}>
                  <div class="seg small">
                    <button type="button" classList={{ on: ranked() }} onClick={() => setRanked(true)}>
                      {t('排位', 'Ranked')}
                    </button>
                    <button type="button" classList={{ on: !ranked() }} onClick={() => setRanked(false)}>
                      {t('休闲', 'Casual')}
                    </button>
                  </div>
                  <div class="seg small">
                    <button type="button" classList={{ on: isPublic() }} onClick={() => setIsPublic(true)}>
                      {t('公开大厅', 'Public')}
                    </button>
                    <button type="button" classList={{ on: !isPublic() }} onClick={() => setIsPublic(false)}>
                      {t('私密邀请', 'Private')}
                    </button>
                  </div>
                </div>
              </div>
              <div class="field">
                <span>{t('胜利分', 'Target VP')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: customVp() === null }} onClick={() => setCustomVp(null)}>
                    {t('默认', 'Default')}
                  </button>
                  <For each={[8, 10, 12, 13, 15]}>
                    {(vp) => (
                      <button type="button" classList={{ on: customVp() === vp }} onClick={() => setCustomVp(vp)}>
                        {vp} {t('分', 'VP')}
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <div class="field">
                <span>{t('每步限时', 'Timer')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: turnTimerSecs() === 0 }} onClick={() => setTurnTimerSecs(0)}>
                    {t('不限时', 'Off')}
                  </button>
                  <For each={[30, 60, 90]}>
                    {(secs) => (
                      <button type="button" classList={{ on: turnTimerSecs() === secs }} onClick={() => setTurnTimerSecs(secs)}>
                        {secs} {t('秒', 's')}
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <div class="field">
                <span>{t('扩展房规', 'Variants')}</span>
                <div class="seg small">
                  <button type="button" classList={{ on: friendlyRobber() }} onClick={() => setFriendlyRobber(!friendlyRobber())}>
                    {t('友好强盗', 'Friendly Robber')}
                  </button>
                  <button type="button" classList={{ on: eventDeck() }} onClick={() => setEventDeck(!eventDeck())}>
                    {t('36张均衡牌组', '36-Card Deck')}
                  </button>
                  <Show when={players() > 4}>
                    <button type="button" classList={{ on: pairedTurns() }} onClick={() => setPairedTurns(!pairedTurns())}>
                      {t('双人搭档回合', 'Paired Turns')}
                    </button>
                  </Show>
                </div>
              </div>
            </div>
          </details>

          <Show when={props.customMap}>
            <div class="row small">
              <span class="mode-tag">{t('已加载 DIY 地图', 'DIY Map Active')}</span>
              <button type="button" class="small" onClick={props.onOpenWorkshop}>
                {t('编辑', 'Edit')}
              </button>
              <button type="button" class="small" onClick={() => props.onCustomMap(null)}>
                {t('清除', 'Clear')}
              </button>
            </div>
          </Show>

          <div class="row lobby-actions">
            <button class="primary big hero-play" disabled={!props.ready || matching()} onClick={() => void quickMatch()}>
              {matching() ? t('匹配中…', 'Matching…') : t('⚡ 快速匹配', '⚡ Quick Match')}
            </button>
            <button class="big" disabled={!props.ready} onClick={createRoom}>
              {t('创建房间', 'Create Room')}
            </button>
          </div>

          <div class="public-rooms">
            <form
              class="row join-code-bar"
              onSubmit={(e) => {
                e.preventDefault();
                if (roomCode()) props.onJoinRoom(roomCode());
              }}
            >
              <input
                class="grow"
                value={code()}
                placeholder={t('输入好友房间码或邀请链接直连…', 'Enter room code or invite link…')}
                onInput={(e) => setCode(e.currentTarget.value)}
                aria-label="房间码"
              />
              <button type="submit" disabled={!props.ready || !roomCode()}>
                {t('加入', 'Join')}
              </button>
            </form>

            <div class="public-rooms-head">
              <span class="muted small">
                {t('公开房间大厅', 'Public Rooms')}（{publicRooms().length}）
              </span>
              <button type="button" class="ghost small" disabled={loadingRooms()} onClick={() => void refreshRooms()}>
                {loadingRooms() ? t('刷新中…', 'Refreshing…') : t('刷新', 'Refresh')}
              </button>
            </div>
            <Show
              when={publicRooms().length > 0}
              fallback={<p class="muted small empty-rooms">{t('暂无公开房间，可一键快速匹配或创建新房间。', 'No open public rooms — hit Quick Match or Create Room.')}</p>}
            >
              <ul class="room-list">
                <For each={publicRooms()}>
                  {(r) => (
                    <li class="room-item">
                      <div class="room-item-info">
                        <code class="seed">{r.id}</code>
                        <b>{r.hostName}</b>
                        <span class="mode-tag">{SCENARIO_SHORT[r.scenario]}</span>
                        <Show when={r.ranked}>
                          <span class="mode-tag ranked">{t('排位', 'Ranked')}</span>
                        </Show>
                        <Show when={r.hasCustomMap}>
                          <span class="mode-tag">DIY图</span>
                        </Show>
                        <span class="muted small">
                          {r.humans}/{r.maxPlayers}人{r.started ? ' · 进行中' : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        class={r.started ? '' : 'primary'}
                        disabled={!props.ready}
                        onClick={() => props.onJoinRoom(r.id)}
                      >
                        {r.started ? t('观战', 'Watch') : t('加入', 'Join')}
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>
      </div>

      <aside class="panel stage-preview-pill" aria-label={t('3D 岛屿预览控制', '3D Island Preview Controls')}>
        <span class="stage-preview-label">
          <span>{currentScenarioSpec().icon}</span>
          <b>{scenarioTitle(scenario())}</b>
          <span class="muted">· {players()}{t('人岛屿', 'P')}</span>
          <Show when={!props.customMap} fallback={<span class="badge">{t('DIY 地图', 'DIY')}</span>}>
            <code class="seed">#{props.seed}</code>
          </Show>
        </span>
        <div class="row stage-preview-actions">
          <Show
            when={props.customMap}
            fallback={
              <button
                type="button"
                class="ghost small"
                onClick={() => props.onSeed(randomSeed())}
                title={t('随机更换预览海岛地形分布', 'Reroll 3D island terrain')}
              >
                🎲 {t('换张海岛', 'Reroll')}
              </button>
            }
          >
            <button type="button" class="ghost small" onClick={props.onOpenWorkshop}>
              {t('编辑 DIY 图', 'Edit DIY')}
            </button>
          </Show>
          <ThemeToggle renderer={props.renderer} class="ghost small" />
          <BackdropToggle renderer={props.renderer} class="ghost small" />
        </div>
      </aside>
    </div>
  );
}

export { randomSeed };
