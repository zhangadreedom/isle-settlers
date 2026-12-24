// Labels and event descriptions (reactive zh-CN / en).
import type {
  BotLevel,
  CityTrack,
  Commodity,
  CommoditySet,
  DevCard,
  Event,
  Resource,
  ResourceSet,
  RuleError,
  Terrain,
  Tier,
  TradeGood,
} from '../generated/proto';
import {
  commodityLabel,
  commodityShortLabel,
  locale,
  resourceLabel,
  resourceShortLabel,
  t,
  terrainLabel,
} from '../i18n';

export const BOT_LEVEL_NAME: Record<BotLevel, string> = { Easy: '简单', Normal: '普通', Hard: '困难' };
export const BOT_LEVEL_EN: Record<BotLevel, string> = { Easy: 'Easy', Normal: 'Normal', Hard: 'Hard' };
export const botLevelText = (b: BotLevel): string => (locale() === 'en' ? BOT_LEVEL_EN[b] : BOT_LEVEL_NAME[b]);

export const TIER_NAME: Record<Tier, string> = { Bronze: '青铜', Silver: '白银', Gold: '黄金', Platinum: '铂金', Diamond: '钻石', Master: '大师' };
export const TIER_EN: Record<Tier, string> = { Bronze: 'Bronze', Silver: 'Silver', Gold: 'Gold', Platinum: 'Platinum', Diamond: 'Diamond', Master: 'Master' };
export const tierText = (tr: Tier): string => (locale() === 'en' ? TIER_EN[tr] : TIER_NAME[tr]);

export const RESOURCES: Resource[] = ['Brick', 'Lumber', 'Wool', 'Grain', 'Ore'];
export const RESOURCE_NAME: Record<Resource, string> = { Brick: '砖', Lumber: '木', Wool: '羊毛', Grain: '小麦', Ore: '矿石' };
export const RESOURCE_SHORT: Record<Resource, string> = { Brick: '砖', Lumber: '木', Wool: '羊', Grain: '麦', Ore: '矿' };
export const RESOURCE_CSS = ['#bd5630', '#236b3d', '#549c36', '#c68614', '#5c6675'] as const;

export const COMMODITIES: Commodity[] = ['Paper', 'Cloth', 'Coin'];
export const COMMODITY_NAME: Record<Commodity, string> = { Paper: '造纸', Cloth: '织布', Coin: '铸币' };
export const COMMODITY_SHORT: Record<Commodity, string> = { Paper: '纸', Cloth: '布', Coin: '币' };
export const COMMODITY_CSS = ['#b89b67', '#9b59d0', '#d99e1a'] as const;

export const CITY_TRACKS: CityTrack[] = ['Trade', 'Politics', 'Science'];
export const TRACK_NAME: Record<CityTrack, string> = { Trade: '商贸', Politics: '军政', Science: '学术' };
export const TRACK_EN: Record<CityTrack, string> = { Trade: 'Trade', Politics: 'Politics', Science: 'Science' };
export const trackText = (tr: CityTrack): string => (locale() === 'en' ? TRACK_EN[tr] : TRACK_NAME[tr]);
export const TRACK_COMMODITY: Record<CityTrack, Commodity> = { Trade: 'Cloth', Politics: 'Coin', Science: 'Paper' };
export const TRACK_PERK: Record<CityTrack, string> = {
  Trade: 'Lv3 商馆：任意商品 2:1 交易',
  Politics: 'Lv3 帅印：铁卫可晋升至 3 阶',
  Science: 'Lv3 水渠：掷骰轮空任选 1 资源',
};
export const TRACK_PERK_EN: Record<CityTrack, string> = {
  Trade: 'Lv.3 Merchant Guild: trade any Commodity 2:1',
  Politics: 'Lv.3 Fortress: promote Knights to Lv.3 Mighty',
  Science: 'Lv.3 Aqueduct: 1 free resource on dry rolls',
};
export const trackPerkText = (tr: CityTrack): string => (locale() === 'en' ? TRACK_PERK_EN[tr] : TRACK_PERK[tr]);

export const TERRAIN_NAME: Record<Terrain, string> = {
  Hills: '丘陵',
  Forest: '森林',
  Pasture: '牧场',
  Fields: '农田',
  Mountains: '山脉',
  Desert: '沙漠',
  Sea: '海面',
  Gold: '金矿',
  Fog: '迷雾',
};

export const DEV_CARDS: DevCard[] = ['Knight', 'VictoryPoint', 'RoadBuilding', 'YearOfPlenty', 'Monopoly'];
export const DEV_NAME: Record<DevCard, string> = {
  Knight: '骑士',
  VictoryPoint: '胜利点',
  RoadBuilding: '道路建设',
  YearOfPlenty: '丰收',
  Monopoly: '垄断',
};
export const DEV_EN: Record<DevCard, string> = {
  Knight: 'Knight',
  VictoryPoint: 'Victory Point',
  RoadBuilding: 'Road Building',
  YearOfPlenty: 'Year of Plenty',
  Monopoly: 'Monopoly',
};
export const devNameText = (c: DevCard): string => (locale() === 'en' ? DEV_EN[c] : DEV_NAME[c]);

export const DEV_HELP: Record<DevCard, string> = {
  Knight: '移动强盗并抢一张牌，计入最大骑士',
  VictoryPoint: '1 分（对他人隐藏，无需打出）',
  RoadBuilding: '免费建 2 条道路（航海可造船，商队可架桥）',
  YearOfPlenty: '从银行拿 2 张任选资源',
  Monopoly: '所有对手交出指定资源',
};
export const DEV_HELP_EN: Record<DevCard, string> = {
  Knight: 'Move Robber/Pirate, steal 1 card, counts toward Largest Army',
  VictoryPoint: '+1 hidden VP (counts immediately, never played)',
  RoadBuilding: 'Place 2 free Roads (or Ships / Bridges)',
  YearOfPlenty: 'Take any 2 resource cards from the bank',
  Monopoly: 'All opponents hand over every card of 1 chosen resource',
};
export const devHelpText = (c: DevCard): string => (locale() === 'en' ? DEV_HELP_EN[c] : DEV_HELP[c]);

export const COSTS: { label: string; labelEn: string; cost: ResourceSet; points: string; pointsEn: string }[] = [
  { label: '道路', labelEn: 'Road', cost: [1, 1, 0, 0, 0], points: '连通网络', pointsEn: 'Connects routes' },
  { label: '村庄', labelEn: 'Settlement', cost: [1, 1, 1, 1, 0], points: '1 分', pointsEn: '1 VP' },
  { label: '城市', labelEn: 'City', cost: [0, 0, 0, 2, 3], points: '2 分', pointsEn: '2 VP' },
  { label: '发展卡', labelEn: 'Dev Card', cost: [0, 0, 1, 1, 1], points: '技能/暗分', pointsEn: 'Skill / VP' },
  { label: '船', labelEn: 'Ship', cost: [0, 1, 1, 0, 0], points: '跨海航线', pointsEn: 'Sea lane' },
];

const ERRORS: Record<RuleError, { zh: string; en: string }> = {
  GameOver: { zh: '游戏已经结束', en: 'The game is already over' },
  InvalidPlayer: { zh: '没有这名玩家', en: 'Invalid player' },
  NotYourTurn: { zh: '还没轮到你', en: 'Not your turn' },
  WrongPhase: { zh: '现在不能这样做', en: 'Cannot do that in the current phase' },
  InsufficientResources: { zh: '资源不足', en: 'Not enough resources' },
  NoPiecesLeft: { zh: '这种棋子已经用完了', en: 'No pieces of that type left in reserve' },
  InvalidVertex: { zh: '无效的位置', en: 'Invalid intersection' },
  InvalidEdge: { zh: '无效的位置', en: 'Invalid edge' },
  Occupied: { zh: '这里已经有人了', en: 'That spot is already occupied' },
  TooCloseToBuilding: { zh: '离其他建筑太近（需遵守隔一格距离规则）', en: 'Too close to another building (Distance Rule)' },
  NotConnected: { zh: '没有连到你的道路或航线', en: 'Must connect to your road or ship network' },
  NotYourSettlement: { zh: '这里不是你的村庄', en: 'Not your settlement' },
  InvalidTile: { zh: '无效的地块', en: 'Invalid hex tile' },
  RobberMustMove: { zh: '强盗必须移到别的地块', en: 'Must move the Robber/Pirate to a different hex' },
  InvalidVictim: { zh: '不能选择这名玩家', en: 'Invalid target player' },
  NoSuchCard: { zh: '没有可以打出的这种卡', en: 'You do not have a playable card of that type' },
  DevCardAlreadyPlayed: { zh: '每回合只能打一张发展卡', en: 'Only 1 Development Card may be played per turn' },
  NoRoadSpot: { zh: '没有可以修路的位置', en: 'No legal spot to place a road or ship' },
  DeckEmpty: { zh: '发展卡已经卖完了', en: 'The Development Card deck is empty' },
  BankShort: { zh: '银行没有这些资源', en: 'The bank is out of that resource' },
  InvalidTrade: { zh: '无效的交易', en: 'Invalid trade' },
  NoOpenTrade: { zh: '当前没有交易报价', en: 'No active trade offer' },
  PartnerHasNotAccepted: { zh: '对方还没有接受', en: 'That player has not accepted the offer' },
  WrongDiscardAmount: { zh: '必须正好弃掉一半手牌', en: 'Must discard exactly half your hand' },
  NothingToDiscard: { zh: '你不需要弃牌', en: 'You do not owe any discards' },
  WrongGround: { zh: '道路修在陆地边上，船造在临海的边上', en: 'Roads go on land edges; ships go on sea edges' },
  PirateBlocks: { zh: '海盗封锁了那片海域', en: 'Blocked by the Pirate ship' },
  ShipAlreadyMoved: { zh: '每回合只能移动一艘船', en: 'Only 1 ship may be moved per turn' },
  ShipCannotMove: { zh: '这艘船不能移动（刚造的船或航线中段不可移）', en: 'That ship cannot move (newly built or closed route)' },
  NoGoldOwed: { zh: '你没有要选的免费资源', en: 'No free resource pick owed' },
  WrongGoldAmount: { zh: '请选择规定数量的资源', en: 'Select the exact number of resources owed' },
  FriendlyRobber: { zh: '友好强盗：不能针对公开分 ≤ 2 分的玩家', en: 'Friendly Robber: cannot target players with <= 2 public VP' },
  NoCityForUpgrade: { zh: '需要先拥有城市才能升级城邦科技', en: 'You need at least one City to upgrade city tracks' },
  InvalidMetropolis: { zh: '请选择一座尚未加冕的普通城市作为大都会', en: 'Select an uncrowned City for the Metropolis' },
  NotYourKnight: { zh: '这里不是你的铁卫', en: 'Not your Knight' },
  KnightNotActive: { zh: '这名铁卫尚未激活', en: 'That Knight is inactive' },
  KnightCannotAct: { zh: '这名铁卫本回合不能执行此操作', en: 'That Knight cannot act right now' },
};

const SERVER_ERRORS: Record<string, { zh: string; en: string }> = {
  Stale: { zh: '状态已更新，请重试', en: 'Game state updated — please try again' },
  NoSuchAction: { zh: '现在不能这样做', en: 'Action unavailable right now' },
  Offline: { zh: '连接已断开，正在重连…', en: 'Disconnected — reconnecting…' },
  BadMessage: { zh: '请求无效', en: 'Invalid request' },
  RoomNotFound: { zh: '房间不存在或已关闭', en: 'Room not found or closed' },
  TooManyRooms: { zh: '服务器房间已满，请稍后再试', en: 'Server rooms full — try again shortly' },
  TooManyNewRooms: { zh: '你这边新建的房间太多了，请过一会儿再试', en: 'Too many new rooms from your network — try again in a while' },
  NotHost: { zh: '只有房主可以这样做', en: 'Only the room host can do that' },
  AlreadyStarted: { zh: '游戏已经开始', en: 'Match already started' },
  NotStarted: { zh: '游戏还没开始', en: 'Match has not started yet' },
  Spectator: { zh: '观众不能操作', en: 'Spectators cannot perform actions' },
  RateLimited: { zh: '发言太快了', en: 'Sending messages too fast' },
  TooFast: { zh: '操作太快了，请稍等一下', en: 'Too many actions at once — please slow down' },
  AlreadyAnswered: { zh: '你已经回应过这个报价了', en: 'You have already answered this offer' },
  InvalidSeat: { zh: '不能修改这个座位', en: 'Cannot modify that seat' },
  Kicked: { zh: '你已被房主移出座位，现为观众状态', en: 'Removed from seat by host — now spectating' },
  GameNotOver: { zh: '对局尚未结束', en: 'Match is not over yet' },
  DailyMismatch: { zh: '录像与当日挑战种子或规则不匹配', en: 'Replay does not match today’s Daily Challenge spec' },
  BadCustomCode: { zh: '自定义地图短码格式无效', en: 'Invalid DIY map code' },
  MissingDesert: { zh: '自定义地图至少需要 1 格沙漠', en: 'Custom map requires at least 1 Desert hex' },
  MissingSea: { zh: '航海地图至少需要 1 格海面', en: 'Seafaring map requires at least 1 Sea hex' },
  UnexpectedSea: { zh: '当前剧本不支持海面地块', en: 'Sea hexes are not allowed in this scenario' },
  UnexpectedFog: { zh: '当前剧本不支持迷雾地块', en: 'Fog hexes are not allowed in this scenario' },
  TooMuchFog: { zh: '迷雾地块数量超出上限', en: 'Too many Fog hexes' },
  FogTouchesLand: { zh: '迷雾地块需由海面与初始陆地隔开', en: 'Fog hexes must be separated from starting land by Sea' },
  TooLittleLand: { zh: '初始可建村陆地交叉点不足', en: 'Not enough legal starting land intersections' },
  BadReplay: { zh: '不是有效的回放文件', en: 'Invalid replay file' },
  UnsupportedReplay: { zh: '不支持这个版本的回放文件', en: 'Unsupported replay format version' },
  BadReplaySeed: { zh: '回放文件已损坏', en: 'Corrupt replay seed' },
  BadReplayConfig: { zh: '回放文件已损坏', en: 'Corrupt replay config' },
  ReplayNotFound: { zh: '回放不存在或已过期', en: 'Replay not found or expired' },
  MissingCredentials: { zh: '请输入用户名和密码', en: 'Please enter username and password' },
  InvalidUsername: { zh: '用户名只能用字母、数字、_ 和 -，最长 32 位', en: 'Username: letters, digits, _ or - (max 32 chars)' },
  PasswordTooShort: { zh: '密码至少需要 12 个字符', en: 'Password must be at least 12 characters' },
  PasswordTooLong: { zh: '密码太长了', en: 'Password is too long' },
  UsernameTaken: { zh: '这个用户名已经有人用了', en: 'Username is already taken' },
  InvalidCredentials: { zh: '用户名或密码不对', en: 'Incorrect username or password' },
  WrongPassword: { zh: '当前密码不对', en: 'Incorrect current password' },
  PasswordMismatch: { zh: '两次输入的新密码不一样', en: 'The new passwords do not match' },
  AccountBanned: { zh: '这个账号已被管理员停用', en: 'This account has been suspended by the administrator' },
  TooManyAttempts: { zh: '尝试次数太多，请稍后再试', en: 'Too many attempts — please wait' },
  Busy: { zh: '服务器繁忙，请稍后再试', en: 'Server busy — please try again' },
  AccountsDisabled: { zh: '这个服务器没有开启账号功能', en: 'Accounts are disabled on this server' },
  SessionExpired: { zh: '登录已失效，请重新登录后再加入', en: 'Session expired — please sign in again' },
  NotLoggedIn: { zh: '登录已失效，请重新登录', en: 'Not signed in — please sign in again' },
  BadRequest: { zh: '请求无效', en: 'Bad request' },
  Internal: { zh: '服务器出错了，请稍后再试', en: 'Internal server error' },
  ServerError: { zh: '服务器出错了，正在重试…', en: 'Server error — retrying…' },
  NetworkError: { zh: '网络连接失败', en: 'Network connection failed' },
  PlayerNotFound: { zh: '找不到这名玩家', en: 'Player not found' },
};

export function errorText(code: string): string {
  if (code.startsWith('BadReplayAction')) {
    return t('回放文件已损坏（动作无法重放）', 'Corrupt replay file (invalid action sequence)');
  }
  const entry = ERRORS[code as RuleError] ?? SERVER_ERRORS[code];
  return entry ? t(entry.zh, entry.en) : code;
}

export function setText(set: ResourceSet): string {
  const en = locale() === 'en';
  const parts = RESOURCES.flatMap((r, i) =>
    set[i] > 0 ? [`${set[i]} ${en ? resourceLabel(r) : RESOURCE_SHORT[r]}`] : [],
  );
  return parts.length ? parts.join(en ? ', ' : '、') : t('无', 'none');
}

export function commSetText(set: CommoditySet): string {
  const en = locale() === 'en';
  const parts = COMMODITIES.flatMap((c, i) =>
    set[i] > 0 ? [`${set[i]} ${en ? commodityLabel(c) : COMMODITY_SHORT[c]}`] : [],
  );
  return parts.length ? parts.join(en ? ', ' : '、') : t('无', 'none');
}

export function goodName(g: TradeGood): string {
  return g.type === 'Resource' ? resourceShortLabel(g.value) : commodityShortLabel(g.value);
}

export const setTotal = (set: readonly number[]) => set.reduce((a, b) => a + b, 0);

/** Text for one event, or null for events that are not worth a log line. */
export function describe(
  e: Event,
  name: (seat: number) => string,
  opts?: { pillagedRazed?: boolean; citadels?: boolean },
): string | null {
  const en = locale() === 'en';
  switch (e.type) {
    case 'DiceRolled': {
      const [a, b] = e.value.dice;
      return en
        ? `${name(e.value.player)} rolled ${a} + ${b} = ${a + b}`
        : `${name(e.value.player)} 掷出 ${a} + ${b} = ${a + b}`;
    }
    case 'ResourcesProduced':
      return en
        ? `${name(e.value.player)} received ${setText(e.value.resources)}`
        : `${name(e.value.player)} 获得 ${setText(e.value.resources)}`;
    case 'StartingResources':
      return en
        ? `${name(e.value.player)} received starting cards: ${setText(e.value.resources)}`
        : `${name(e.value.player)} 获得起始资源 ${setText(e.value.resources)}`;
    case 'Discarded':
      return en
        ? `${name(e.value.player)} discarded ${setText(e.value.resources)}`
        : `${name(e.value.player)} 弃掉 ${setText(e.value.resources)}`;
    case 'RobberMoved':
      return en
        ? `${name(e.value.player)} moved the Robber`
        : `${name(e.value.player)} 移动了强盗`;
    case 'Stolen': {
      if (en) {
        const what = e.value.resource ? `1 ${resourceLabel(e.value.resource)}` : '1 card';
        return `${name(e.value.thief)} stole ${what} from ${name(e.value.victim)}`;
      }
      const what = e.value.resource ? `1 张${RESOURCE_NAME[e.value.resource]}` : '1 张牌';
      return `${name(e.value.thief)} 从 ${name(e.value.victim)} 手里抢走 ${what}`;
    }
    case 'RoadBuilt':
      return en ? `${name(e.value.player)} built a Road` : `${name(e.value.player)} 修了一条道路`;
    case 'SettlementBuilt':
      return en ? `${name(e.value.player)} built a Settlement` : `${name(e.value.player)} 建立了村庄`;
    case 'CityBuilt':
      return en ? `${name(e.value.player)} upgraded to a City` : `${name(e.value.player)} 把村庄升级为城市`;
    case 'DevCardBought':
      return en
        ? `${name(e.value.player)} bought a Dev Card${e.value.card ? ` (${DEV_EN[e.value.card]})` : ''}`
        : `${name(e.value.player)} 购买了发展卡${e.value.card ? `（${DEV_NAME[e.value.card]}）` : ''}`;
    case 'DevCardPlayed':
      return en
        ? `${name(e.value.player)} played [${DEV_EN[e.value.card]}]`
        : `${name(e.value.player)} 打出【${DEV_NAME[e.value.card]}】`;
    case 'YearOfPlentyTaken':
      return en
        ? `${name(e.value.player)} took ${setText(e.value.resources)} from the bank`
        : `${name(e.value.player)} 从银行拿取 ${setText(e.value.resources)}`;
    case 'MonopolyTaken': {
      const total = e.value.taken.reduce((a, b) => a + b, 0);
      return en
        ? `${name(e.value.player)} monopolized ${resourceLabel(e.value.resource)} (${total} taken)`
        : `${name(e.value.player)} 垄断了${RESOURCE_NAME[e.value.resource]}，共收走 ${total} 张`;
    }
    case 'MaritimeTraded':
      return en
        ? `${name(e.value.player)} traded with bank: ${setText(e.value.give)} → 1 ${resourceLabel(e.value.get)}`
        : `${name(e.value.player)} 与银行交易：${setText(e.value.give)} → 1 ${RESOURCE_SHORT[e.value.get]}`;
    case 'TradeProposed':
      return en
        ? `${name(e.value.player)} offered ${setText(e.value.give)} for ${setText(e.value.get)}`
        : `${name(e.value.player)} 发起交易：给 ${setText(e.value.give)}，换 ${setText(e.value.get)}`;
    case 'TradeResponded':
      return en
        ? `${name(e.value.player)} ${e.value.accept ? 'accepted' : 'declined'} the trade`
        : `${name(e.value.player)} ${e.value.accept ? '接受' : '拒绝'}了交易`;
    case 'TradeExecuted':
      return en
        ? `${name(e.value.player)} traded with ${name(e.value.partner)}`
        : `${name(e.value.player)} 与 ${name(e.value.partner)} 完成交易`;
    case 'TradeCancelled':
      return null;
    case 'LongestRoadChanged':
      if (en) {
        return e.value.owner === null ? 'Longest Road is now unclaimed' : `${name(e.value.owner)} claimed [Longest Road]`;
      }
      return e.value.owner === null ? '最长道路暂时无人持有' : `${name(e.value.owner)} 获得【最长道路】`;
    case 'LargestArmyChanged':
      if (en) {
        return e.value.owner === null ? 'Largest Army is now unclaimed' : `${name(e.value.owner)} claimed [Largest Army]`;
      }
      return e.value.owner === null ? '最大骑士暂时无人持有' : `${name(e.value.owner)} 获得【最大骑士】`;
    case 'ShipBuilt':
      return en ? `${name(e.value.player)} built a Ship` : `${name(e.value.player)} 造了一艘船`;
    case 'ShipMoved':
      return en ? `${name(e.value.player)} moved a Ship` : `${name(e.value.player)} 移动了一艘船`;
    case 'PirateMoved':
      return en ? `${name(e.value.player)} moved the Pirate` : `${name(e.value.player)} 移动了海盗`;
    case 'GoldChosen':
      if (opts?.citadels) {
        return en
          ? `${name(e.value.player)} claimed ${setText(e.value.resources)} via Aqueduct`
          : `${name(e.value.player)} 通过【水渠】免费选取 ${setText(e.value.resources)}`;
      }
      return en
        ? `${name(e.value.player)} picked ${setText(e.value.resources)} from Gold`
        : `${name(e.value.player)} 从金矿选取 ${setText(e.value.resources)}`;
    case 'IslandSettled':
      return en
        ? `${name(e.value.player)} settled a new island (+${e.value.points} VP)`
        : `${name(e.value.player)} 登上新的岛屿，奖励 ${e.value.points} 分`;
    case 'TileRevealed': {
      if (en) {
        const what = terrainLabel(e.value.terrain);
        const num = e.value.number ? ` (${e.value.number})` : '';
        const got = e.value.reward ? `, +1 ${resourceLabel(e.value.reward)}` : '';
        return `${name(e.value.player)} revealed ${what}${num}${got}`;
      }
      const what = TERRAIN_NAME[e.value.terrain];
      const num = e.value.number ? `（${e.value.number}）` : '';
      const got = e.value.reward ? `，奖励 1 ${RESOURCE_SHORT[e.value.reward]}` : '';
      return `${name(e.value.player)} 拨开迷雾，发现${what}${num}${got}`;
    }
    case 'CommoditiesProduced':
      return en
        ? `${name(e.value.player)} received commodities: ${commSetText(e.value.commodities)}`
        : `${name(e.value.player)} 获得商品 ${commSetText(e.value.commodities)}`;
    case 'CommoditiesDiscarded':
      return en
        ? `${name(e.value.player)} discarded commodities: ${commSetText(e.value.commodities)}`
        : `${name(e.value.player)} 弃掉商品 ${commSetText(e.value.commodities)}`;
    case 'CommodityStolen': {
      if (en) {
        const what = e.value.commodity ? `1 ${commodityLabel(e.value.commodity)}` : '1 card';
        return `${name(e.value.thief)} stole ${what} from ${name(e.value.victim)}`;
      }
      const what = e.value.commodity ? `1 张${COMMODITY_NAME[e.value.commodity]}` : '1 张牌';
      return `${name(e.value.thief)} 从 ${name(e.value.victim)} 手里抢走 ${what}`;
    }
    case 'GoodTraded':
      return en
        ? `${name(e.value.player)} traded with bank: ${e.value.ratio} ${goodName(e.value.give)} → 1 ${goodName(e.value.get)}`
        : `${name(e.value.player)} 与银行交易：${e.value.ratio} ${goodName(e.value.give)} → 1 ${goodName(e.value.get)}`;
    case 'CityUpgraded': {
      if (en) {
        const metro = e.value.metropolis !== null ? `, crowning the [${TRACK_EN[e.value.track]} Metropolis]!` : '';
        return `${name(e.value.player)} upgraded [${TRACK_EN[e.value.track]}] to Lv.${e.value.level}${metro}`;
      }
      const metro = e.value.metropolis !== null ? `，加冕【${TRACK_NAME[e.value.track]}大都会】！` : '';
      return `${name(e.value.player)} 将【${TRACK_NAME[e.value.track]}】升至 Lv.${e.value.level}${metro}`;
    }
    case 'KnightRecruited':
      return en ? `${name(e.value.player)} recruited a Basic Knight` : `${name(e.value.player)} 招募了一名初阶铁卫`;
    case 'KnightActivated':
      return en ? `${name(e.value.player)} activated a Knight` : `${name(e.value.player)} 激活了铁卫`;
    case 'KnightPromoted':
      return en
        ? `${name(e.value.player)} promoted a Knight to Lv.${e.value.level}`
        : `${name(e.value.player)} 将铁卫晋升至 ${e.value.level} 阶`;
    case 'KnightMoved': {
      if (en) {
        const disp = e.value.displaced
          ? `, displacing ${name(e.value.displaced[0])}’s Knight${e.value.displaced[1] === null ? ' (returned to reserve)' : ''}`
          : '';
        return `${name(e.value.player)} moved a Knight${disp}`;
      }
      const disp = e.value.displaced
        ? `，驱逐了 ${name(e.value.displaced[0])} 的铁卫${e.value.displaced[1] === null ? '（撤回库存）' : ''}`
        : '';
      return `${name(e.value.player)} 调遣了铁卫${disp}`;
    }
    case 'BarbarianAdvanced':
      if (e.value.pos !== 6) return null;
      return en
        ? 'Black Sail fleet at 6/7 — next advance triggers a raid!'
        : '黑帆舰队逼近（6/7），下一次前进即将攻城！';
    case 'BarbariansRepelled':
      if (en) {
        return e.value.sole_defender !== null
          ? `Repelled Black Sail fleet (${e.value.defense}/${e.value.cities})! ${name(e.value.sole_defender)} earned +1 Defender VP`
          : `Repelled Black Sail fleet (${e.value.defense}/${e.value.cities}) — top defenders each drew 1 Dev Card`;
      }
      return e.value.sole_defender !== null
        ? `击退黑帆舰队（战力 ${e.value.defense}/${e.value.cities}）！${name(e.value.sole_defender)} 独得 1 点卫城勋章`
        : `击退黑帆舰队（战力 ${e.value.defense}/${e.value.cities}），并列首功者各获 1 张发展卡`;
    case 'CityPillaged':
      if (opts?.pillagedRazed) {
        return en
          ? `Black Sail raiders breached defenses — ${name(e.value.player)}’s City was razed (all 5 Settlements already on board)!`
          : `黑帆舰队攻破防线，${name(e.value.player)} 的一座城市因无剩余村庄棋子被彻底夷平！`;
      }
      return en
        ? `Black Sail raiders breached defenses — ${name(e.value.player)}’s City was downgraded to a Settlement!`
        : `黑帆舰队攻破防线，${name(e.value.player)} 的一座城市沦陷降为村庄！`;
    case 'FishCaught':
      return en
        ? `${name(e.value.player)} caught ${e.value.count} Fish`
        : `${name(e.value.player)} 捕得 ${e.value.count} 条海鱼`;
    case 'OldBootDrawn':
      return en
        ? `${name(e.value.player)} hooked the [Old Boot] (+1 VP needed to win)!`
        : `${name(e.value.player)} 捞到了【破旧皮靴】（获胜目标 +1 分）！`;
    case 'OldBootPassed':
      return en
        ? `${name(e.value.from)} passed the [Old Boot] to ${name(e.value.to)}!`
        : `${name(e.value.from)} 将【破旧皮靴】转送给 ${name(e.value.to)}！`;
    case 'FishSpent':
      return en
        ? `${name(e.value.player)} spent ${e.value.cost} Fish at the Fish Market`
        : `${name(e.value.player)} 消耗 ${e.value.cost} 条海鱼兑换奇策`;
    case 'FishResourceTaken':
      return en
        ? `${name(e.value.player)} traded Fish for 1 ${resourceLabel(e.value.resource)}`
        : `${name(e.value.player)} 用海鱼从银行选取 1 ${RESOURCE_SHORT[e.value.resource]}`;
    case 'CamelPlaced':
      return en
        ? `${name(e.value.player)} extended the Camel Caravan`
        : `${name(e.value.player)} 引导骆驼商队延伸至新商道`;
    case 'BridgeBuilt':
      return en
        ? `${name(e.value.player)} built a Stone Bridge across the Golden River (+2 Gold)`
        : `${name(e.value.player)} 在黄金河上建成石拱桥（+2 金币）`;
    case 'CoinsGained':
      return en
        ? `${name(e.value.player)} gained ${e.value.amount} Gold coin(s)`
        : `${name(e.value.player)} 获得 ${e.value.amount} 枚金币`;
    case 'CoinsSpent':
      return en
        ? `${name(e.value.player)} spent ${e.value.cost} Gold for 1 ${resourceLabel(e.value.resource)}`
        : `${name(e.value.player)} 花费 ${e.value.cost} 枚金币购入 1 ${RESOURCE_SHORT[e.value.resource]}`;
    case 'ExplorerMission': {
      if (en) {
        const mName = ['Pirate Lair Raid', 'Deep Shoal Haul', 'Spice Pact'][e.value.mission] ?? 'Mission';
        const crown = e.value.champion_claimed ? ', claiming the [Champion Crown] (+1 VP)!' : '';
        return `${name(e.value.player)} completed [${mName}] Step ${e.value.step}/3 (+1 VP)${crown}`;
      }
      const mName = ['围剿海盗巢穴', '远洋渔运归港', '香料外岛盟约'][e.value.mission] ?? '远洋任务';
      const crown = e.value.champion_claimed ? '，夺得该系【任务王冠】(+1分)！' : '';
      return `${name(e.value.player)} 完成【${mName}】第 ${e.value.step}/3 阶（+1分）${crown}`;
    }
    case 'TurnEnded':
    case 'SpecialBuildPassed':
    case 'PairedTurnEnded':
    case 'GoldOwed':
      return null;
    case 'GameWon':
      return en
        ? `${name(e.value.player)} won with ${e.value.points} VP!`
        : `${name(e.value.player)} 以 ${e.value.points} 分获胜！`;
  }
}
