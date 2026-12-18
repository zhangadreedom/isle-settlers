import { createSignal, For, onCleanup, Show } from 'solid-js';
import type { BoardRenderer } from '../board/BoardRenderer';
import { PLAYER_CSS } from '../board/palette';
import type { BotLevel, BotPersona, ChatLine, SeatView } from '../generated/proto';
import { errorText } from '../game/text';
import { t } from '../i18n';
import { account, accountsEnabled } from '../net/account';
import { inviteLink, savedName, saveName, type Connection } from '../net/connection';
import { AccountPanel, Verified } from './Account';
import { SoundToggle } from './Hud';
import { TierBadge } from './Ranking';

/** Name prompt shown when opening an invite link for the first time. */
export function JoinPrompt(props: { room: string; onJoin: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = createSignal(savedName());
  const submit = (e: Event) => {
    e.preventDefault();
    const signedIn = account();
    if (signedIn) return props.onJoin(signedIn.username);
    const n = name().trim() || '玩家';
    saveName(n);
    props.onJoin(n);
  };
  return (
    <div class="lobby-wrap">
      <div class="lobby-stack" data-lobby-panel>
        <form class="panel lobby" onSubmit={submit}>
          <h1>{t('加入房间', 'Join Room')}</h1>
          <p class="muted">
            {t('房间', 'Room')} <code class="seed">{props.room}</code>
          </p>
          <Show
            when={account()}
            fallback={
              <div class="field">
                <span>{t('昵称', 'Name')}</span>
                <input
                  class="grow"
                  value={name()}
                  maxLength={16}
                  placeholder={t('你的名字', 'Your nickname')}
                  onInput={(e) => setName(e.currentTarget.value)}
                  aria-label={t('昵称', 'Name')}
                  autofocus
                />
              </div>
            }
          >
            {(a) => (
              <p class="muted">
                {t('以账号 ', 'Join as account ')}
                <b>{a().username}</b>
                {t(' 的身份加入。', '.')}
              </p>
            )}
          </Show>
          <div class="row lobby-actions">
            <button class="primary big" type="submit">
              {t('加入', 'Join')}
            </button>
            <button type="button" onClick={props.onCancel}>
              {t('返回', 'Back')}
            </button>
          </div>
        </form>
        <Show when={accountsEnabled()}>
          <div class="panel lobby">
            <AccountPanel />
          </div>
        </Show>
      </div>
    </div>
  );
}

const LEVEL_NAME: Record<BotLevel, { zh: string; en: string }> = {
  Easy: { zh: 'AI · 简单', en: 'AI · Easy' },
  Normal: { zh: 'AI · 普通', en: 'AI · Normal' },
  Hard: { zh: 'AI · 困难', en: 'AI · Hard' },
};
const PERSONA_NAME: Record<BotPersona, { zh: string; en: string }> = {
  Balanced: { zh: '均衡', en: 'Balanced' },
  RoadBuilder: { zh: '修路派', en: 'Road' },
  CityBaron: { zh: '筑城派', en: 'City' },
  Warlord: { zh: '铁卫派', en: 'Warlord' },
  Merchant: { zh: '皇商派', en: 'Merchant' },
};
const PERSONA_LIST: BotPersona[] = ['Balanced', 'RoadBuilder', 'CityBaron', 'Warlord', 'Merchant'];

function seatLabel(s: SeatView): string {
  switch (s.type) {
    case 'Open':
      return t('空位 · 等待加入', 'Open · Waiting');
    case 'Bot': {
      const p =
        s.value.persona && s.value.persona !== 'Balanced' && s.value.level !== 'Easy'
          ? ` · ${t(PERSONA_NAME[s.value.persona].zh, PERSONA_NAME[s.value.persona].en)}`
          : '';
      return `${t(LEVEL_NAME[s.value.level].zh, LEVEL_NAME[s.value.level].en)}${p}`;
    }
    case 'Human':
      return s.value.name;
  }
}

/** Waiting room before the game starts. */
export function RoomLobby(props: {
  conn: Connection;
  renderer?: BoardRenderer;
  onLeave: () => void;
  onOpenRules: () => void;
  onOpenWorkshop: () => void;
  onOpenShortcuts?: () => void;
}) {
  const c = props.conn;
  const [copied, setCopied] = createSignal(false);
  const [swapFrom, setSwapFrom] = createSignal<number | null>(null);
  const [chatLines, setChatLines] = createSignal<ChatLine[]>([]);
  const [chatText, setChatText] = createSignal('');
  const [roomToast, setRoomToast] = createSignal<string | null>(null);
  const isHost = () => c.room() !== null && c.seat() === c.room()!.host;

  onCleanup(
    c.onChat((line) => {
      setChatLines((old) => [...old, line].slice(-40));
    }),
  );
  onCleanup(
    c.onError((code) => {
      setRoomToast(errorText(code));
      window.setTimeout(() => setRoomToast(null), 2400);
    }),
  );

  const copy = async () => {
    const link = inviteLink(c.roomId() ?? '');
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt('复制邀请链接：', link);
    }
  };

  return (
    <div class="lobby-wrap">
      <div class="panel lobby room" data-lobby-panel>
        <Show
          when={c.room()}
          fallback={
            <>
              <h1>{c.fatal() ? '无法加入' : '连接中…'}</h1>
              <Show when={c.fatal()}>
                <p class="muted">{errorText(c.fatal()!)}</p>
              </Show>
              <div class="row lobby-actions">
                <button onClick={props.onLeave}>返回</button>
              </div>
            </>
          }
        >
          {(room) => (
            <>
              <div class="lobby-head">
                <h1>
                  {t('房间', 'Room')} <code class="seed big">{room().id}</code>
                </h1>
                <div class="row lobby-tools">
                  <Show when={isHost()}>
                    <button class="ghost small" onClick={props.onOpenWorkshop}>
                      {t('地图工坊', 'DIY Map')}
                    </button>
                  </Show>
                  <button class="ghost small" onClick={props.onOpenRules}>
                    {t('规则', 'Rules')}
                  </button>
                  <SoundToggle class="ghost small" />
                  <Show when={props.onOpenShortcuts}>
                    {(openSettings) => (
                      <button
                        class="ghost small"
                        onClick={() => openSettings()()}
                        title={t('画面光影、语言、无障碍与快捷键 (?)', 'Visuals, Language, Accessibility & Shortcuts (?)')}
                      >
                        ⚙ {t('设置', 'Settings')}
                      </button>
                    )}
                  </Show>
                </div>
              </div>
              <Show when={roomToast()}>
                {(msg) => <p class="room-notice">{msg()}</p>}
              </Show>
              <div class="invite">
                <input readOnly value={inviteLink(room().id)} aria-label={t('邀请链接', 'Invite Link')} onFocus={(e) => e.currentTarget.select()} />
                <button class="primary" onClick={copy}>
                  {copied() ? t('已复制', 'Copied') : t('复制邀请链接', 'Copy Invite Link')}
                </button>
              </div>

              <div class="room-mode">
                <Show
                  when={isHost()}
                  fallback={
                    <span class="mode-tag" classList={{ ranked: room().ranked }}>
                      {room().ranked ? t('排位赛', 'Ranked') : t('休闲局', 'Casual')}
                    </span>
                  }
                >
                  <div class="seg small">
                    <button classList={{ on: room().ranked }} onClick={() => c.send({ type: 'SetRanked', value: { ranked: true } })}>
                      {t('排位', 'Ranked')}
                    </button>
                    <button classList={{ on: !room().ranked }} onClick={() => c.send({ type: 'SetRanked', value: { ranked: false } })}>
                      {t('休闲', 'Casual')}
                    </button>
                  </div>
                  <div class="seg small">
                    <button
                      classList={{ on: room().isPublic }}
                      onClick={() => c.send({ type: 'SetPublic', value: { is_public: true } })}
                      title={t('显示在大厅公开房间列表', 'Listed in Public Rooms')}
                    >
                      {t('公开', 'Public')}
                    </button>
                    <button
                      classList={{ on: !room().isPublic }}
                      onClick={() => c.send({ type: 'SetPublic', value: { is_public: false } })}
                      title={t('仅凭房间码或邀请链接加入', 'Join via room code or invite link only')}
                    >
                      {t('私密', 'Private')}
                    </button>
                  </div>
                </Show>
                <Show when={!isHost()}>
                  <span class="mode-tag">{room().isPublic ? t('公开房', 'Public') : t('私密房', 'Private')}</span>
                </Show>
                <span class="muted small">
                  {room().ranked
                    ? t('至少两名登录玩家时计入排位分', 'Rated when >=2 players are signed in')
                    : t('不计排位分', 'Unrated')}
                </span>
                <Show when={room().scenario === 'Archipelago'}>
                  <span class="mode-tag sea" title={t('造船出海，登上新岛屿得奖励分，先到 12 分', 'Seafaring Archipelago · 12 VP')}>
                    {t('航海 · 群岛', 'Archipelago')}
                  </span>
                </Show>
                <Show when={room().scenario === 'FogIslands'}>
                  <span class="mode-tag sea" title={t('驶入迷雾翻开未知海域与岛屿，先到 12 分', 'Uncharted Fog Islands · 12 VP')}>
                    {t('航海 · 迷雾', 'Fog Islands')}
                  </span>
                </Show>
                <Show when={room().scenario === 'FourIslands'}>
                  <span class="mode-tag sea" title={t('四座主岛自由开局落子，跨海峡登陆新岛立得 +2 分，先到 13 分', 'Four Islands · 13 VP')}>
                    {t('四岛争霸', 'Four Islands')}
                  </span>
                </Show>
                <Show when={room().scenario === 'Citadels'}>
                  <span class="mode-tag citadel" title={t('商品、三系城邦升级与大都会、实体铁卫抵御黑帆舰队', 'City-States & Ironguard · 13 VP')}>
                    {t('城邦与铁卫', 'City-States')}
                  </span>
                </Show>
                <Show when={room().scenario === 'Fishermen'}>
                  <span class="mode-tag sea" title={t('沿海渔场与荒漠内陆湖产鱼，兑换奇策与转交破旧皮靴', 'Fisheries & Plenty · 10 VP')}>
                    {t('渔场与丰年', 'Fisheries')}
                  </span>
                </Show>
                <Show when={room().scenario === 'Caravans'}>
                  <span class="mode-tag ranked" title={t('绿洲骆驼商队穿村加分与黄金河架桥积攒金币', 'Caravans & Bridges · 12 VP')}>
                    {t('骆驼商队', 'Caravans')}
                  </span>
                </Show>
                <Show when={room().scenario === 'Explorers'}>
                  <span class="mode-tag sea" title={t('推进海盗清剿、远洋渔运与香料盟约三大任务链，轮空补贴金币', 'Far Seas Pacts · 15 VP')}>
                    {t('远洋盟约', 'Far Seas')}
                  </span>
                </Show>
                <Show when={room().rules.victoryPoints !== null}>
                  <span class="mode-tag">{t(`${room().rules.victoryPoints} 分获胜`, `${room().rules.victoryPoints} VP`)}</span>
                </Show>
                <Show when={room().rules.friendlyRobber}>
                  <span class="mode-tag" title={t('强盗不封锁 ≤2 分玩家', 'Protects players with <=2 VP')}>
                    {t('友好强盗', 'Friendly Robber')}
                  </span>
                </Show>
                <Show when={room().rules.eventDeck}>
                  <span class="mode-tag" title={t('使用 36 张理论概率点数牌发点', '36-card balanced dice deck')}>
                    {t('均衡牌组', '36-Card Deck')}
                  </span>
                </Show>
                <Show when={room().seats.length > 4 && room().rules.pairedTurns}>
                  <span class="mode-tag" title={t('隔 3 座位搭档执行副回合', 'Paired partner secondary turns')}>
                    {t('双人搭档', 'Paired Turns')}
                  </span>
                </Show>
                <Show when={room().rules.turnTimerSecs > 0}>
                  <span class="mode-tag" title={t('超时自动代出一步', 'AI acts once on timeout')}>
                    {t(`限时 ${room().rules.turnTimerSecs}s`, `Timer ${room().rules.turnTimerSecs}s`)}
                  </span>
                </Show>
                <Show when={room().rules.customMap}>
                  <span class="mode-tag" title={t('本局使用 DIY 自定义地图', 'Using DIY custom map')}>
                    {t('DIY 地图', 'DIY Map')}
                  </span>
                  <Show when={isHost()}>
                    <button
                      class="ghost small"
                      onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, customMap: null } } })}
                    >
                      {t('恢复随机图', 'Reset Map')}
                    </button>
                  </Show>
                </Show>
              </div>

              <Show when={isHost()}>
                <details class="house-rules">
                  <summary>{t('修改房间房规与限时', 'Edit House Rules & Timer')}</summary>
                  <div class="rules-box">
                    <div class="field">
                      <span>{t('胜利分', 'Target VP')}</span>
                      <div class="seg small">
                        <button
                          classList={{ on: room().rules.victoryPoints === null }}
                          onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, victoryPoints: null } } })}
                        >
                          {t('默认', 'Default')}
                        </button>
                        <For each={[8, 10, 12, 13, 15]}>
                          {(vp) => (
                            <button
                              classList={{ on: room().rules.victoryPoints === vp }}
                              onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, victoryPoints: vp } } })}
                            >
                              {vp} {t('分', 'VP')}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                    <div class="field">
                      <span>{t('友好强盗', 'Friendly Robber')}</span>
                      <div class="seg small">
                        <button
                          classList={{ on: !room().rules.friendlyRobber }}
                          onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, friendlyRobber: false } } })}
                        >
                          {t('标准', 'Standard')}
                        </button>
                        <button
                          classList={{ on: room().rules.friendlyRobber }}
                          onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, friendlyRobber: true } } })}
                        >
                          {t('开启', 'On')}
                        </button>
                      </div>
                    </div>
                    <div class="field">
                      <span>{t('点数产生', 'Dice')}</span>
                      <div class="seg small">
                        <button
                          classList={{ on: !room().rules.eventDeck }}
                          onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, eventDeck: false } } })}
                        >
                          {t('标准双骰', 'Standard 2d6')}
                        </button>
                        <button
                          classList={{ on: room().rules.eventDeck }}
                          onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, eventDeck: true } } })}
                        >
                          {t('36张均衡牌组', '36-Card Deck')}
                        </button>
                      </div>
                    </div>
                    <Show when={room().seats.length > 4}>
                      <div class="field">
                        <span>{t('5–6人规则', '5–6P Rule')}</span>
                        <div class="seg small">
                          <button
                            classList={{ on: !room().rules.pairedTurns }}
                            onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, pairedTurns: false } } })}
                          >
                            {t('特殊建造', 'Special Build')}
                          </button>
                          <button
                            classList={{ on: room().rules.pairedTurns }}
                            onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, pairedTurns: true } } })}
                          >
                            {t('双人搭档', 'Paired Turns')}
                          </button>
                        </div>
                      </div>
                    </Show>
                    <div class="field">
                      <span>{t('每步限时', 'Timer')}</span>
                      <div class="seg small">
                        <For each={[0, 30, 60, 90]}>
                          {(secs) => (
                            <button
                              classList={{ on: room().rules.turnTimerSecs === secs }}
                              onClick={() => c.send({ type: 'SetRules', value: { rules: { ...room().rules, turnTimerSecs: secs } } })}
                            >
                              {secs === 0 ? t('不限', 'Off') : `${secs}s`}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </div>
                </details>
              </Show>

              <ol class="seats">
                <For each={room().seats}>
                  {(s, i) => (
                    <li classList={{ me: i() === c.seat() }}>
                      <span class="dot" style={{ background: PLAYER_CSS[i()] }} />
                      <span class="seat-label">
                        {seatLabel(s)}
                        <Show when={s.type === 'Human' && s.value.registered}>
                          <Verified />
                        </Show>
                        <Show when={s.type === 'Human' && s.value.rating}>
                          {(r) => <TierBadge tier={r().tier} rating={r().rating} />}
                        </Show>
                        {i() === c.seat() ? t('（你）', ' (You)') : ''}
                        {i() === room().host ? t(' · 房主', ' · Host') : ''}
                      </span>
                      <Show when={s.type === 'Human' && !(s as { value: { connected: boolean } }).value.connected}>
                        <span class="presence off">{t('离线', 'Off')}</span>
                      </Show>
                      <Show when={isHost() && s.type !== 'Human'}>
                        <div class="seg small">
                          <button classList={{ on: s.type === 'Open' }} onClick={() => c.send({ type: 'SetSeat', value: { seat: i(), bot: null } })}>
                            {t('空位', 'Open')}
                          </button>
                          <button
                            classList={{ on: s.type === 'Bot' && s.value.level === 'Easy' }}
                            onClick={() => c.send({ type: 'SetSeat', value: { seat: i(), bot: 'Easy' } })}
                          >
                            {t('简单 AI', 'Easy AI')}
                          </button>
                          <button
                            classList={{ on: s.type === 'Bot' && s.value.level === 'Normal' }}
                            onClick={() =>
                              c.send({
                                type: 'SetSeat',
                                value: { seat: i(), bot: 'Normal', persona: s.type === 'Bot' ? s.value.persona : 'Balanced' },
                              })
                            }
                          >
                            {t('普通 AI', 'Normal AI')}
                          </button>
                          <button
                            classList={{ on: s.type === 'Bot' && s.value.level === 'Hard' }}
                            onClick={() =>
                              c.send({
                                type: 'SetSeat',
                                value: { seat: i(), bot: 'Hard', persona: s.type === 'Bot' ? s.value.persona : 'Balanced' },
                              })
                            }
                          >
                            {t('困难 AI', 'Hard AI')}
                          </button>
                        </div>
                        <Show when={s.type === 'Bot' && s.value.level !== 'Easy'}>
                          <select
                            class="small"
                            style={{
                              font: 'inherit',
                              'font-size': '12px',
                              color: 'var(--text)',
                              background: 'var(--button)',
                              border: '1px solid var(--panel-border)',
                              'border-radius': '7px',
                              padding: '3px 6px',
                            }}
                            value={s.type === 'Bot' ? s.value.persona : 'Balanced'}
                            aria-label={t('AI 性格', 'AI Persona')}
                            onChange={(e) => {
                              if (s.type !== 'Bot') return;
                              c.send({
                                type: 'SetSeat',
                                value: { seat: i(), bot: s.value.level, persona: e.currentTarget.value as BotPersona },
                              });
                            }}
                          >
                            <For each={PERSONA_LIST}>
                              {(p) => <option value={p}>{t(PERSONA_NAME[p].zh, PERSONA_NAME[p].en)}</option>}
                            </For>
                          </select>
                        </Show>
                      </Show>
                      <Show when={isHost()}>
                        <div class="row seat-ops">
                          <Show
                            when={swapFrom() !== null}
                            fallback={
                              <button class="ghost small" onClick={() => setSwapFrom(i())} title={t('调整座位先后手顺序', 'Swap seat turn order')}>
                                {t('换座', 'Swap')}
                              </button>
                            }
                          >
                            <Show
                              when={swapFrom() === i()}
                              fallback={
                                <button
                                  class="primary small"
                                  onClick={() => {
                                    const a = swapFrom()!;
                                    setSwapFrom(null);
                                    c.send({ type: 'SwapSeats', value: { a, b: i() } });
                                  }}
                                >
                                  {t('换到此座', 'Move Here')}
                                </button>
                              }
                            >
                              <button class="ghost small" onClick={() => setSwapFrom(null)}>
                                {t('取消', 'Cancel')}
                              </button>
                            </Show>
                          </Show>
                          <Show when={s.type === 'Human' && i() !== room().host}>
                            <button
                              class="ghost small danger-text"
                              onClick={() => c.send({ type: 'KickSeat', value: { seat: i() } })}
                              title={t('将该玩家移为观众并腾出座位', 'Move player to spectators')}
                            >
                              {t('踢出', 'Kick')}
                            </button>
                          </Show>
                        </div>
                      </Show>
                    </li>
                  )}
                </For>
              </ol>
              <Show when={room().spectators > 0}>
                <p class="muted small">{t(`${room().spectators} 名观众`, `${room().spectators} spectator(s)`)}</p>
              </Show>
              <Show when={c.seat() === null}>
                <p class="muted">{t('你当前为观众身份。', 'You are currently spectating.')}</p>
              </Show>

              <div class="room-chat">
                <Show when={chatLines().length > 0}>
                  <ul class="room-chat-list">
                    <For each={chatLines()}>
                      {(line) => (
                        <li>
                          <b>{line.name}{t('：', ': ')}</b>
                          <span>{line.text}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <form
                  class="chat-form room-chat-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (chatText().trim()) {
                      c.send({ type: 'Chat', value: { text: chatText() } });
                      setChatText('');
                    }
                  }}
                >
                  <input
                    class="grow"
                    value={chatText()}
                    maxLength={200}
                    placeholder={t('房间准备聊天…', 'Room lobby chat…')}
                    onInput={(e) => setChatText(e.currentTarget.value)}
                    aria-label={t('房间聊天', 'Room chat')}
                  />
                  <button type="submit">{t('发送', 'Send')}</button>
                </form>
              </div>

              <div class="row lobby-actions">
                <Show
                  when={isHost()}
                  fallback={<p class="muted">{t('等待房主开始游戏…', 'Waiting for host to start…')}</p>}
                >
                  <button class="primary big" onClick={() => c.send({ type: 'Start' })}>
                    {t('开始游戏', 'Start Game')}
                  </button>
                  <Show when={room().seats.some((s) => s.type === 'Open')}>
                    <span class="muted small">{t('空位将由 AI 补上', 'Open seats will be filled by AI')}</span>
                  </Show>
                </Show>
                <button onClick={props.onLeave}>{t('离开', 'Leave')}</button>
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}
