import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import type { HouseRules, Scenario } from '../generated/proto';
import { t } from '../i18n';
import { CommIcon, Modal, ResIcon } from './bits';

export type RulesVariantInfo = Partial<HouseRules> & {
  customMap?: string | boolean | null;
  customBoard?: unknown;
  mapCode?: string | null;
};

interface ScenarioRuleTab {
  id: Scenario;
  labelZh: string;
  labelEn: string;
  vp: number;
  taglineZh: string;
  taglineEn: string;
  bulletsZh: string[];
  bulletsEn: string[];
}

const SCENARIO_TABS: readonly ScenarioRuleTab[] = [
  {
    id: 'Classic',
    labelZh: '经典',
    labelEn: 'Classic',
    vp: 10,
    taglineZh: '基础六边形岛屿开拓 · 默认 10 分获胜（支持 2–6 人）',
    taglineEn: 'Classic Hex Island · Default 10 VP to win (2–6 players)',
    bulletsZh: [
      '蛇形两轮（1→…→N→N→…→1）免费放置起始村庄+道路，第二座村庄立即获得相邻地形各 1 张起始资源牌。',
      '掷出 7 点时手牌超过 7 张的玩家弃一半（向下取整），随后当前玩家移动强盗封锁一块地并盲抽 1 张牌。',
      '海上贸易默认 4:1，通用港口 3:1，专用资源港 2:1；主阶段内交易、建造与出卡顺序不限。',
      '连续 ≥5 条路争【最长道路】(+2分)，打出 ≥3 张骑士争【最大骑士】(+2分)；5–6 人启用扩展大岛与副回合机制。',
    ],
    bulletsEn: [
      'Two snake-order rounds place free starting Settlements + Roads; your 2nd Settlement grants 1 card per adjacent hex.',
      'On a roll of 7, anyone holding >7 cards discards half (rounded down), then the roller moves the Robber and steals 1 card.',
      'Maritime trade is 4:1 with Bank, 3:1 at generic harbors, or 2:1 at specialized harbors; trade, build, and play cards in any order.',
      '5+ continuous roads claim Longest Road (+2 VP); 3+ played Knights claim Largest Army (+2 VP). 5–6P adds out-of-turn building.',
    ],
  },
  {
    id: 'Archipelago',
    labelZh: '航海 · 群岛',
    labelEn: 'Archipelago',
    vp: 12,
    taglineZh: '跨海造船与金矿外岛 · 默认 12 分获胜（支持 2–6 人）',
    taglineEn: 'Seafaring & Outer Gold Isles · Default 12 VP to win (2–6 players)',
    bulletsZh: [
      '开局两座村庄均建在西侧主岛，沿海边可自由选择修筑陆路或建造帆船出海。',
      '首次在开局主岛以外的每座外岛建立村庄，立即获得 +2 分登岛奖励（公开分）。',
      '外岛金矿掷出对应点数且无强盗时，相邻每座村庄任选 1 张、每座城市任选 2 张银行资源。',
      '掷出 7 或打骑士可改移海盗封锁海域（禁造船/移船）并抢沿岸船主 1 张牌；路与船仅能在自家聚落处换乘。',
    ],
    bulletsEn: [
      'Both starting settlements begin on the western main island; coastal edges accept either a Road or a Ship.',
      'Earn +2 public bonus VP the first time you build a Settlement on each outer island.',
      'Unblocked Gold fields let each adjacent Settlement pick 1 arbitrary bank resource (2 per City).',
      'On a 7 or Knight, you may move the Pirate to block a sea hex and steal from adjacent ship owners; roads & ships connect only via your own buildings.',
    ],
  },
  {
    id: 'FogIslands',
    labelZh: '航海 · 迷雾',
    labelEn: 'Fog Islands',
    vp: 12,
    taglineZh: '未知海域探索翻牌 · 默认 12 分获胜（支持 2–6 人）',
    taglineEn: 'Uncharted Fog Exploration · Default 12 VP to win (2–6 players)',
    bulletsZh: [
      '从西侧月牙主岛扬帆驶向未知迷雾，修路、造船或移船只要端点触及迷雾格即立刻翻开地形。',
      '翻出常规产资源陆地立得 1 张对应资源，翻出金矿立即免费任选 1 张银行资源，翻出海面即可继续通航。',
      '首次在迷雾区翻出的新大陆上建立村庄，获得 +2 分新大陆开拓奖励。',
      '强盗与海盗不可移入尚未翻开的迷雾格；翻开后分别遵循常规陆地强盗与海域海盗规则。',
    ],
    bulletsEn: [
      'Any Road or Ship built or moved whose endpoint touches a Fog hex immediately reveals that hidden tile.',
      'Revealing regular land grants 1 matching resource card; revealing Gold grants 1 free resource of choice; revealing Sea opens navigation.',
      'Earn +2 bonus VP the first time you settle newly discovered land in the fog.',
      'Neither Robber nor Pirate can enter unrevealed Fog tiles.',
    ],
  },
  {
    id: 'FourIslands',
    labelZh: '四岛争霸',
    labelEn: 'Four Islands',
    vp: 13,
    taglineZh: '四岛十字海疆与跨岛拓荒 · 默认 13 分获胜（支持 2–6 人）',
    taglineEn: 'Four Main Islands Across a Cross Strait · Default 13 VP to win (2–6 players)',
    bulletsZh: [
      '版图由十字海峡分隔为 NW / NE / SW / SE 四座均衡主岛（5–6 人模式海峡中央额外矗立双格黄金暗礁岛）。',
      '开局两轮建村可在四座主岛任意合法交叉点自由落子（既可同岛深耕，也可分跨两岛起手）。',
      '对局中每当玩家首次在自己未曾开局落子的其他岛屿建立村庄，立即获得 +2 公开新岛开拓分！',
      '完整启用造船、每回合移船、金矿自选资源、海盗封锁抢牌与最长连续商路（+2分）。',
    ],
    bulletsEn: [
      'Four balanced main islands face off across a cross strait (plus a central 2-hex Gold reef in 5–6P).',
      'Place starting settlements freely on any of the four main islands — focus on one or split across two.',
      'Earn +2 public bonus VP the first time you settle each island you did NOT start on!',
      'Full Seafaring rules apply: Ships, 1 ship move per turn, Gold picks, Pirate blockade, and Longest Trade Route (+2 VP).',
    ],
  },
  {
    id: 'Citadels',
    labelZh: '城邦与铁卫',
    labelEn: 'City-States',
    vp: 13,
    taglineZh: '商品科技、大都会与黑帆入侵 · 默认 13 分获胜（支持 2–6 人）',
    taglineEn: 'Commodities, Metropolises & Black Sail Raids · Default 13 VP to win (2–6 players)',
    bulletsZh: [
      '蛇形第二轮直接放置起始城市+道路并拿起始资源；森林/牧场/山脉城市产出 1 基础资源 + 1 商品（纸/布/币，计入手牌上限）。',
      '消耗对应商品升级商贸/军政/学术三系科技：Lv3 解锁专属特权，率先达 Lv4 加冕 +2 分大都会（共 4 分且免疫黑帆降级），他人先达 Lv5 可夺走。',
      '在己方道路交叉点招募(1羊1矿，每阶库存上限 2 名)并激活(1麦)实体铁卫，可阻断敌路、调遣驱逐低阶敌卫或驱赶相邻强盗。',
      '每次掷骰 50% 推进黑帆舰队，满 7 格触发攻城检定：总激活战力 ≥ 普通城市数则独一首功得 +1 卫城分（并列摸发展卡），失守则出力最少者城市降为村庄（若 5 座村庄已在场则夷为平地）。',
    ],
    bulletsEn: [
      'Place a City directly in setup round 2! Cities on Forest/Pasture/Mountains yield 1 resource + 1 Commodity (Paper/Cloth/Coin, counted toward the 7-card limit).',
      'Spend commodities to advance Trade/Politics/Science tracks: Lv.3 unlocks perks; first to Lv.4 crowns a +2 VP Metropolis (immune to raids; stealable at Lv.5).',
      'Recruit (1 Wool + 1 Ore, max 2 per tier) and Activate (1 Grain) Knights on road intersections to block rival roads, displace weaker knights, or chase the Robber.',
      'Each roll has a 50% chance to advance Black Sail raiders (raid at 7/7): if total active Knight strength >= non-Metropolis cities, sole top defender gets +1 VP (ties draw a Dev Card); otherwise the lowest contributor loses a City.',
    ],
  },
  {
    id: 'Fishermen',
    labelZh: '渔场与丰年',
    labelEn: 'Fisheries',
    vp: 10,
    taglineZh: '沿海渔场、内陆丰饶湖与破旧皮靴 · 默认 10 分获胜（支持 2–6 人）',
    taglineEn: 'Coastal Fisheries, Trout Lake & The Old Boot · Default 10 VP to win (2–6 players)',
    bulletsZh: [
      '沿海分布带数字标识的专属渔场（4–10点），且荒漠化作内陆湖（无强盗时掷出 2 或 12 点产鱼），聚落收获 1 鱼、城市收获 2 鱼（上限 7 条）。',
      '主阶段可消耗海鱼执行奇策：2鱼将强盗赶回荒漠、3鱼盲抽对手1张牌、4鱼从银行任选1张资源、5鱼免费铺筑1条道路、7鱼免费摸1张发展卡。',
      '捕鱼时有小概率捞起【破旧皮靴】！持有皮靴者需要多拿 +1 分（如 11 分）才能获胜，可在主阶段将其转送给公开分不低于自己的任意对手。',
    ],
    bulletsEn: [
      'Coastal fishing grounds (4–10) and the Desert Trout Lake (rolls of 2 or 12 when unrobbed) yield 1 Fish per Settlement and 2 per City (hand cap 7).',
      'Spend Fish on your main turn: 2 Fish drives Robber to Lake, 3 steals 1 card, 4 takes 1 bank resource, 5 builds 1 free Road, 7 draws 1 free Dev Card.',
      'Fishing may hook the Old Boot (+1 extra VP required to win)! Pass it on your turn to any opponent with at least your public VP.',
    ],
  },
  {
    id: 'Caravans',
    labelZh: '骆驼商队',
    labelEn: 'Caravans',
    vp: 12,
    taglineZh: '绿洲骆驼商队与黄金河石桥 · 默认 12 分获胜（支持 2–6 人）',
    taglineEn: 'Oasis Camel Caravans & Golden River Bridges · Default 12 VP to win (2–6 players)',
    bulletsZh: [
      '每次新建村庄或升级城市后，建造者从沙漠绿洲或现有商道末端延伸 1 段骆驼商队：毗邻驼队的每座村/城额外 +1 分，且驼队与己方道路/桥重合段按双倍路长计入最长道路！',
      '岛上贯通天然黄金河道，河边不可修普通路，须花费 2砖+1木 架设石拱桥（每人限 3 座，建成即奖 +2 金币，连通道路并计入路长）。',
      '沿河地块与矿山产出资源时每座相邻建筑额外赠 +1 金币；花 2 金币可向银行购任意基础资源；独居首富（≥4币）获【富甲一方】+2 分，一旦产生首富则 0 币者扣 1 分。',
    ],
    bulletsEn: [
      'Each new Settlement or City lets you extend a Camel segment from the Oasis or caravan ends: adjacent buildings gain +1 VP, and overlapping roads/bridges count double for Longest Road!',
      'Golden River edges require Stone Bridges (2 Brick + 1 Wood, max 3/player, +2 Gold coins on build) instead of ordinary roads.',
      'Riverfront hexes & Mountains pay +1 Gold coin per building; spend 2 coins for any bank resource. Sole richest (>=4 coins) earns Wealthiest (+2 VP), penalizing 0-coin players −1 VP.',
    ],
  },
  {
    id: 'Explorers',
    labelZh: '远洋盟约',
    labelEn: 'Far Seas',
    vp: 15,
    taglineZh: '远洋三线任务链与轮空补偿金币 · 默认 15 分获胜（支持 2–6 人）',
    taglineEn: 'Three Maritime Mission Tracks & Compensation Gold · Default 15 VP to win (2–6 players)',
    bulletsZh: [
      '每次非 7 点掷骰中未获得任何资源的玩家自动获赠 +1 金币；主阶段随时可花 2 金币向银行购买任意 1 张基础资源。',
      '造船驶向海域与外岛，推进【围剿海盗巢穴】(1羊1矿)、【远洋渔运归港】(1木1麦)、【香料外岛盟约】(1羊1麦) 三大任务链，每升 1 阶立得 +1 分（共 9 分）加丰厚金币奖励！',
      '每条任务链率先抵达满阶（3/3）的开拓者加冕【任务王冠】(+1分)；香料盟约解锁任务额外 +1 金币（Lv1）与全资源 3:1 海贸特权（Lv2）。',
    ],
    bulletsEn: [
      'Any non-7 roll that yields you nothing automatically grants +1 Gold coin; spend 2 coins anytime on your main turn to buy any 1 bank resource.',
      'Sail out to advance Pirate Lairs (1 Wool + 1 Ore), Fish Shoals (1 Wood + 1 Grain), and Spice Villages (1 Wool + 1 Grain) — each step grants +1 VP + Gold!',
      'First player to reach 3/3 on each track claims its +1 VP Champion Crown; Spice pacts unlock +1 extra mission Gold (Lv.1) and 3:1 maritime trade on all resources (Lv.2).',
    ],
  },
];

export function RulesModal(props: {
  scenario: Scenario;
  rules?: RulesVariantInfo | null;
  customMap?: string | boolean | null;
  onClose: () => void;
}) {
  const [selectedScenario, setSelectedScenario] = createSignal<Scenario>(props.scenario);
  createEffect(() => {
    setSelectedScenario(props.scenario);
  });

  const currentScenarioInfo = createMemo(
    () => SCENARIO_TABS.find((s) => s.id === selectedScenario()) ?? SCENARIO_TABS[0],
  );
  const isSeafaringTab = () =>
    selectedScenario() === 'Archipelago' ||
    selectedScenario() === 'FogIslands' ||
    selectedScenario() === 'FourIslands' ||
    selectedScenario() === 'Explorers';
  const isCitadelsTab = () => selectedScenario() === 'Citadels';
  const isFishermenTab = () => selectedScenario() === 'Fishermen';
  const isCaravansTab = () => selectedScenario() === 'Caravans';
  const isExplorersTab = () => selectedScenario() === 'Explorers';

  const activeVariants = createMemo(() => {
    const r = props.rules;
    const tags: string[] = [];
    if (r?.victoryPoints !== null && r?.victoryPoints !== undefined && r.victoryPoints > 0) {
      tags.push(t(`目标胜利分 ${r.victoryPoints} 分`, `Target ${r.victoryPoints} VP`));
    }
    if (r?.friendlyRobber) {
      tags.push(t('友好强盗（≤2分免扰）', 'Friendly Robber (≤2 VP safe)'));
    }
    if (r?.eventDeck) {
      tags.push(t('36张均衡点数牌', '36-Card Balanced Dice'));
    }
    if (r?.pairedTurns) {
      tags.push(t('5–6人双人搭档回合', '5–6P Paired Turns'));
    }
    if (r?.turnTimerSecs && r.turnTimerSecs > 0) {
      tags.push(t(`每步限时 ${r.turnTimerSecs}秒`, `Timer ${r.turnTimerSecs}s`));
    }
    if (props.customMap || r?.customMap || r?.customBoard || r?.mapCode) {
      tags.push(t('DIY 自定义地图', 'DIY Custom Map'));
    }
    return tags;
  });

  const highlightStyle = (active: boolean) => ({
    gap: '5px',
    border: active ? '1px solid rgba(201, 131, 18, 0.55)' : '1px solid var(--divider-line)',
    background: active ? 'rgba(234, 176, 52, 0.14)' : 'var(--surface-subtle)',
  });

  return (
    <Modal title={t('规则速查与建造花费', 'Quick Rules & Building Costs')} wide onClose={props.onClose}>
      <Show when={activeVariants().length > 0}>
        <div
          class="rules-active-bar row small"
          data-testid="active-house-rules"
          style={{
            padding: '6px 10px',
            'border-radius': '8px',
            background: 'rgba(240, 180, 41, 0.12)',
            border: '1px solid rgba(240, 180, 41, 0.35)',
            gap: '6px',
          }}
        >
          <b style={{ color: 'var(--accent)' }}>{t('当前对局设置：', 'Active Settings:')}</b>
          <For each={activeVariants()}>{(tag) => <span class="badge">{tag}</span>}</For>
        </div>
      </Show>

      <div class="rules-section">
        <h4>{t('零基础 1 分钟入门（核心规则）', '1-Minute Beginner Guide (Core Rules)')}</h4>
        <div class="rules-box small" style={{ gap: '6px', 'line-height': '1.48' }}>
          <div class="row" style={{ gap: '6px 10px' }}>
            <b>{t('五种地形产出：', '5 Terrain Yields:')}</b>
            <span>
              {t('丘陵→砖', 'Hills→Brick')} <ResIcon r={0} />
            </span>
            <span>
              {t('森林→木', 'Forest→Wood')} <ResIcon r={1} />
            </span>
            <span>
              {t('牧场→羊毛', 'Pasture→Wool')} <ResIcon r={2} />
            </span>
            <span>
              {t('农田→小麦', 'Fields→Grain')} <ResIcon r={3} />
            </span>
            <span>
              {t('山脉→矿石', 'Mountains→Ore')} <ResIcon r={4} />
            </span>
            <span class="muted">{t('（荒漠无产出，停驻强盗）', '(Desert yields nothing & starts with Robber)')}</span>
          </div>
          <div>
            <b>{t('每回合 3 步：', 'Turn Flow (3 Steps): ')}</b>
            {t(
              '① 掷双骰：全桌所有人在等于点数的地块旁，每座村庄拿 1 张牌、城市拿 2 张；② 若掷出 7 点：手牌 >7 张者立刻爆牌弃一半，掷骰者移走强盗堵死一块地并顺走旁人 1 张牌；③ 交易与建造：可银行 4:1（港口 3:1/2:1）或向玩家换牌，再修路建房买卡。',
              '① Roll 2d6: every player with a Settlement (1 card) or City (2 cards) on matching hexes collects resources; ② On a 7: anyone holding >7 cards discards half, and the roller moves the Robber to block a hex & steal 1 card; ③ Trade & Build freely (4:1 Bank, 3:1/2:1 Harbors, or player offers).',
            )}
          </div>
          <div class="muted">
            <b>{t('三大铁律：', '3 Golden Rules: ')}</b>
            {t(
              '① 隔一格距离规则：任意两座房子之间至少相隔 2 条边（紧邻交叉点不可建房）；② 刚买的发展卡需等到下回合才能打出（每回合限打 1 张，暗分卡除外）；③ 对手在你路中间建村会截断你的最长路，且只能在自己的主回合获胜！',
              '① Distance Rule: buildings must be >=2 edges apart; ② Newly bought Dev Cards cannot be played until your next turn (max 1 played/turn; VP cards count immediately); ③ Rival buildings split Longest Road, and you can only win on your own main turn!',
            )}
          </div>
        </div>
      </div>

      <div class="rules-section">
        <h4>{t('八大剧本玩法详解', '8 Scenarios Overview')}</h4>
        <div
          class="tabs seg small"
          role="tablist"
          aria-label={t('剧本规则切换', 'Scenario rules tabs')}
          style={{ 'margin-bottom': '8px', 'flex-wrap': 'wrap' }}
        >
          <For each={SCENARIO_TABS}>
            {(sc) => (
              <button
                type="button"
                role="tab"
                data-scenario={sc.id}
                aria-selected={selectedScenario() === sc.id}
                classList={{ on: selectedScenario() === sc.id }}
                onClick={() => setSelectedScenario(sc.id)}
              >
                {t(sc.labelZh, sc.labelEn)}
              </button>
            )}
          </For>
        </div>
        <div class="rules-box" style={{ gap: '6px' }}>
          <div class="row small" style={{ 'justify-content': 'space-between' }}>
            <b>{t(currentScenarioInfo().taglineZh, currentScenarioInfo().taglineEn)}</b>
            <Show when={selectedScenario() === props.scenario}>
              <span class="badge">{t('当前所选', 'Current')}</span>
            </Show>
          </div>
          <ul
            class="small"
            style={{
              margin: '0',
              'padding-left': '18px',
              display: 'flex',
              'flex-direction': 'column',
              gap: '4px',
              color: 'var(--text)',
            }}
          >
            <For each={t('zh', 'en') === 'en' ? currentScenarioInfo().bulletsEn : currentScenarioInfo().bulletsZh}>
              {(line) => <li>{line}</li>}
            </For>
          </ul>
        </div>
      </div>

      <div class="rules-section">
        <h4>{t('建造与行动花费速查表', 'Building & Action Costs')}</h4>
        <div class="rules-box" style={{ gap: '6px' }}>
          <div
            class="row small"
            style={{ 'justify-content': 'space-between', 'border-bottom': '1px solid var(--divider-line)', 'padding-bottom': '5px' }}
          >
            <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '5px', 'min-width': '135px' }}>
              <b>{t('道路（上限15）', 'Road (max 15)')}</b>
              <ResIcon r={0} />
              <ResIcon r={1} />
            </span>
            <span class="muted" style={{ flex: '1', 'text-align': 'right' }}>
              {t('连通陆路，连续 5+ 争最长道路 (+2分)', 'Connects land network; 5+ claims Longest Road (+2 VP)')}
            </span>
          </div>

          <div
            class="row small"
            style={{
              'justify-content': 'space-between',
              'border-bottom': '1px solid var(--divider-line)',
              padding: isSeafaringTab() ? '4px 6px' : '0 0 5px',
              'border-radius': isSeafaringTab() ? '6px' : '0',
              background: isSeafaringTab() ? 'rgba(32, 142, 176, 0.14)' : 'transparent',
            }}
          >
            <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '5px', 'min-width': '135px' }}>
              <b>{t('帆船（上限15）', 'Ship (max 15)')}</b>
              <ResIcon r={1} />
              <ResIcon r={2} />
            </span>
            <span class="muted" style={{ flex: '1', 'text-align': 'right' }}>
              {t('航海专属：跨海航线，每回合可移船 1 艘（自家聚落处路船换乘）', 'Seafaring: sea lanes, move 1 open ship/turn (joins roads at own buildings)')}
            </span>
          </div>

          <div
            class="row small"
            style={{ 'justify-content': 'space-between', 'border-bottom': '1px solid var(--divider-line)', 'padding-bottom': '5px' }}
          >
            <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'min-width': '135px' }}>
              <b>{t('村庄（上限5）', 'Settlement (max 5)')}</b>
              <ResIcon r={0} />
              <ResIcon r={1} />
              <ResIcon r={2} />
              <ResIcon r={3} />
            </span>
            <span class="muted" style={{ flex: '1', 'text-align': 'right' }}>
              {t('+1 分，每次产 1 张牌，需遵守隔一格距离规则', '+1 VP, yields 1 card/roll, must obey Distance Rule')}
            </span>
          </div>

          <div
            class="row small"
            style={{ 'justify-content': 'space-between', 'border-bottom': '1px solid var(--divider-line)', 'padding-bottom': '5px' }}
          >
            <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'min-width': '135px' }}>
              <b>{t('城市（上限4）', 'City (max 4)')}</b>
              <span>2×</span>
              <ResIcon r={3} />
              <span>3×</span>
              <ResIcon r={4} />
            </span>
            <span class="muted" style={{ flex: '1', 'text-align': 'right' }}>
              {t('升级村庄（退回村庄棋子，共值 2 分），每次双倍产牌', 'Upgrades Settlement (returns piece, 2 VP total), double yield')}
            </span>
          </div>

          <div class="row small" style={{ 'justify-content': 'space-between' }}>
            <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'min-width': '135px' }}>
              <b>{t('发展卡', 'Dev Card')}</b>
              <ResIcon r={2} />
              <ResIcon r={3} />
              <ResIcon r={4} />
            </span>
            <span class="muted" style={{ flex: '1', 'text-align': 'right' }}>
              {t('骑士(3+争最大骑士+2分) / 修路×2 / 丰收×2 / 垄断 / 暗分+1', 'Knight (3+ Largest Army +2 VP) / Road×2 / Plenty×2 / Monopoly / +1 VP')}
            </span>
          </div>
        </div>
      </div>

      <div class="rules-box small" data-testid="citadels-cost-card" style={highlightStyle(isCitadelsTab())}>
        <div class="row" style={{ 'justify-content': 'space-between' }}>
          <b>🏰 {t('城邦与铁卫专属（铁卫上限每阶 2 名）', 'City-States & Ironguard (Max 2 Knights / Tier)')}</b>
          <Show when={isCitadelsTab()}>
            <span class="badge">{t('当前生效', 'Active')}</span>
          </Show>
        </div>
        <div class="row" style={{ gap: '10px 14px' }}>
          <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
            {t('招募/晋升铁卫：', 'Recruit/Promote Knight:')}
            <ResIcon r={2} />
            <ResIcon r={4} />
          </span>
          <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
            {t('激活铁卫：', 'Activate Knight:')}
            <ResIcon r={3} />
          </span>
        </div>
        <div class="muted" style={{ 'line-height': '1.5' }}>
          {t('三系科技（升至 Lv.N 花 N 张商品：商贸', 'City Tracks (Lv.N costs N commodities: Trade')}{' '}
          <CommIcon c={1} /> / {t('军政', 'Politics')} <CommIcon c={2} /> / {t('学术', 'Science')} <CommIcon c={0} />
          {t(
            '）— Lv3 解锁商馆 2:1 / 帅印 3阶铁卫 / 水渠轮空免费选牌；Lv4/Lv5 争 +2分大都会且免疫黑帆降级。',
            ') — Lv.3: 2:1 Merchant / Lv.3 Mighty Knights / Aqueduct free card on dry rolls; Lv.4/5: +2 VP Metropolis.',
          )}
        </div>
      </div>

      <div class="rules-box small" style={highlightStyle(isFishermenTab() || isCaravansTab() || isExplorersTab())}>
        <div class="row" style={{ 'justify-content': 'space-between' }}>
          <b>🧭 {t('渔场 · 骆驼商队 · 远洋盟约专属花费', 'Fisheries · Caravans · Far Seas Costs')}</b>
          <Show when={isFishermenTab() || isCaravansTab() || isExplorersTab()}>
            <span class="badge">{t('当前生效', 'Active')}</span>
          </Show>
        </div>
        <div class="muted" style={{ 'line-height': '1.55', display: 'flex', 'flex-direction': 'column', gap: '3px' }}>
          <div>
            <b>🐟 {t('渔场奇策（上限7鱼）：', 'Fish Market (cap 7): ')}</b>
            {t(
              '2鱼驱强盗回内陆湖 · 3鱼盲抽对手1牌 · 4鱼银行任选1资源 · 5鱼免费修1路 · 7鱼免费摸1张发展卡（捞到破旧皮靴需+1分获胜）。',
              '2 Fish reset Robber · 3 steal 1 card · 4 pick 1 bank resource · 5 free Road · 7 free Dev Card (Old Boot = +1 VP needed).',
            )}
          </div>
          <div style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'flex-wrap': 'wrap' }}>
            <b>🐪 {t('骆驼商队：', 'Caravans:')}</b>
            <span>{t('跨河石拱桥（限3座，奖+2币）', 'Stone Bridge (max 3, +2 Gold)')}</span>
            <span>2×</span>
            <ResIcon r={0} />
            <ResIcon r={1} />
            <span>{t('· 2枚金币→购任意1资源 · 驼队穿村/城+1分、重合路长×2。', '· 2 Gold → 1 any resource · Caravan +1 VP/building & 2× road count.')}</span>
          </div>
          <div style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'flex-wrap': 'wrap' }}>
            <b>🏴‍☠️ {t('远洋任务（每阶+1分+金币）：', 'Far Seas (+1 VP + Gold/step):')}</b>
            <span>{t('海盗巢', 'Lair')}</span>
            <ResIcon r={2} />
            <ResIcon r={4} />
            <span>· {t('渔运', 'Shoal')}</span>
            <ResIcon r={1} />
            <ResIcon r={3} />
            <span>· {t('香料村', 'Spice')}</span>
            <ResIcon r={2} />
            <ResIcon r={3} />
            <span>{t('· 轮空补贴+1币，2币→购任意1资源。', '· +1 Gold on dry rolls, 2 Gold → 1 resource.')}</span>
          </div>
        </div>
      </div>

      <footer>
        <button type="button" class="primary" onClick={props.onClose}>
          {t('知道了', 'Got It')}
        </button>
      </footer>
    </Modal>
  );
}

export const RulesDrawer = RulesModal;
