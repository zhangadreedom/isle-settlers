import { createEffect, createSignal, For, Show } from 'solid-js';
import type { Game } from '../game/controller';
import type { CityTrack, CommoditySet, ReplayRecord, ResourceSet, RoomInfo, TradeGood, TradeResponse } from '../generated/proto';
import { refreshMyProfile } from '../net/ranking';
import { RatingResult } from './Ranking';
import {
  CITY_TRACKS,
  COMMODITIES,
  RESOURCES,
  TRACK_COMMODITY,
  trackPerkText,
  trackText,
  setTotal,
} from '../game/text';
import { commodityLabel, resourceLabel, t } from '../i18n';
import { CommIcon, Modal, ResIcon, SeatDot, SetView, Stepper } from './bits';
import { EMBEDDED } from '../embed';
import type { Connection } from '../net/connection';
import { downloadReplay } from './Hud';
import { PostGameStats } from './PostGameStats';

const empty = (): ResourceSet => [0, 0, 0, 0, 0];
const emptyComm = (): CommoditySet => [0, 0, 0];
const withCount = (s: ResourceSet, i: number, v: number): ResourceSet => s.map((x, j) => (j === i ? v : x)) as ResourceSet;
const withCommCount = (s: CommoditySet, i: number, v: number): CommoditySet => s.map((x, j) => (j === i ? v : x)) as CommoditySet;

export function DiscardModal(props: { game: Game }) {
  const g = props.game;
  const need = () => (g.me === null ? 0 : g.view().pendingDiscard[g.me]);
  const hand = () => g.view().me?.hand ?? empty();
  const comm = () => g.view().me?.commodities ?? emptyComm();
  const [pick, setPick] = createSignal<ResourceSet>(empty());
  const [pickComm, setPickComm] = createSignal<CommoditySet>(emptyComm());
  const total = () => setTotal(pick()) + setTotal(pickComm());
  const submit = () => {
    const ok = g.citadels ? g.actDiscardCitadel(pick(), pickComm()) : g.actSet('Discard', pick());
    if (ok) {
      setPick(empty());
      setPickComm(emptyComm());
    }
  };
  return (
    <Modal title={t(`弃掉 ${need()} 张牌`, `Discard ${need()} Cards`)}>
      <p class="muted">
        {t(
          '掷出了 7，你的手牌超过 7 张，需要弃掉一半（向下取整）。',
          'A 7 was rolled and your hand exceeds 7 cards — discard half (rounded down).',
        )}
      </p>
      <div class="pickers">
        <For each={RESOURCES}>
          {(_, i) => (
            <Stepper
              label={<ResIcon r={i()} size="md" />}
              value={pick()[i()]}
              max={Math.min(hand()[i()], pick()[i()] + need() - total())}
              onChange={(v) => setPick(withCount(pick(), i(), v))}
            />
          )}
        </For>
        <Show when={g.citadels}>
          <For each={COMMODITIES}>
            {(_, i) => (
              <Stepper
                label={<CommIcon c={i()} size="md" />}
                value={pickComm()[i()]}
                max={Math.min(comm()[i()], pickComm()[i()] + need() - total())}
                onChange={(v) => setPickComm(withCommCount(pickComm(), i(), v))}
              />
            )}
          </For>
        </Show>
      </div>
      <footer>
        <span class="muted">
          {t(`已选 ${total()} / ${need()}`, `Selected ${total()} / ${need()}`)}
        </span>
        <button class="primary" disabled={total() !== need()} onClick={submit}>
          {t('确认弃牌', 'Confirm Discard')}
        </button>
      </footer>
    </Modal>
  );
}

export function VictimModal(props: { game: Game }) {
  const g = props.game;
  return (
    <Show when={g.victimChoice()}>
      {(c) => (
        <Modal title={t('抢谁的牌？', 'Steal From Whom?')} onClose={g.clearVictimChoice}>
          <div class="choices">
            <For each={c().victims}>
              {(q) => {
                const cnt = () => g.view().players[q].resourceCount + g.view().players[q].commodityCount;
                return (
                  <button
                    class="choice"
                    onClick={() => {
                      const kv = c().knightVertex;
                      if (kv !== undefined) {
                        g.act((a) => a.type === 'ChaseRobber' && a.value.vertex === kv && a.value.tile === c().tile && a.value.victim === q);
                      } else {
                        g.act((a) => a.type === 'MoveRobber' && a.value.tile === c().tile && a.value.victim === q);
                      }
                      g.clearVictimChoice();
                    }}
                  >
                    <SeatDot seat={q} /> {g.name(q)}
                    <span class="muted">{t(`${cnt()} 张牌`, `${cnt()} cards`)}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Modal>
      )}
    </Show>
  );
}

export function YearOfPlentyModal(props: { game: Game; onClose: () => void }) {
  const g = props.game;
  const [pick, setPick] = createSignal<ResourceSet>(empty());
  const want = () => Math.min(2, setTotal(g.view().bank));
  return (
    <Modal title={t('丰收：从银行拿 2 张资源', 'Year of Plenty: Take 2 Resources')} onClose={props.onClose}>
      <div class="pickers">
        <For each={RESOURCES}>
          {(_, i) => (
            <Stepper
              label={<ResIcon r={i()} size="md" />}
              value={pick()[i()]}
              max={Math.min(g.view().bank[i()], pick()[i()] + want() - setTotal(pick()))}
              onChange={(v) => setPick(withCount(pick(), i(), v))}
            />
          )}
        </For>
      </div>
      <footer>
        <button
          class="primary"
          disabled={setTotal(pick()) !== want()}
          onClick={() => g.actSet('PlayYearOfPlenty', pick()) && props.onClose()}
        >
          {t('拿取', 'Take')}
        </button>
      </footer>
    </Modal>
  );
}

/** Seafaring Gold field / Fog discovery / Citadels Science Lv.3 Aqueduct pick. */
export function GoldModal(props: { game: Game }) {
  const g = props.game;
  const owed = () => (g.me === null ? 0 : (g.view().pendingGold[g.me] ?? 0));
  const want = () => Math.min(owed(), setTotal(g.view().bank));
  const [pick, setPick] = createSignal<ResourceSet>(empty());
  const modalTitle = () =>
    g.citadels
      ? t(`学术水渠：免费任选 ${want()} 张资源`, `Aqueduct (Science Lv.3): Pick ${want()} Resource`)
      : t(`金矿：任选 ${want()} 张资源`, `Gold Field: Pick ${want()} Resource(s)`);
  const modalDesc = () =>
    g.citadels
      ? t(
          '你的学术科技已达 Lv.3【水渠】：本次掷骰你没有任何产出，可免费从银行任选 1 张基础资源。',
          'Your Science Lv.3 Aqueduct triggered on a dry roll — pick 1 free basic resource from the bank.',
        )
      : t(
          '你的村庄/城市毗邻产出的金矿（或刚探索翻出金矿），可从银行任选基础资源（库存不足时有多少拿多少）。',
          'Your building borders an active Gold field (or revealed Gold in the fog) — pick any available resources from the bank.',
        );
  return (
    <Modal title={modalTitle()}>
      <p class="muted">{modalDesc()}</p>
      <div class="pickers">
        <For each={RESOURCES}>
          {(_, i) => (
            <Stepper
              label={<ResIcon r={i()} size="md" />}
              value={pick()[i()]}
              max={Math.min(g.view().bank[i()], pick()[i()] + want() - setTotal(pick()))}
              onChange={(v) => setPick(withCount(pick(), i(), v))}
            />
          )}
        </For>
      </div>
      <footer>
        <span class="muted">
          {t(`已选 ${setTotal(pick())} / ${want()}`, `Selected ${setTotal(pick())} / ${want()}`)}
        </span>
        <button class="primary" disabled={setTotal(pick()) !== want()} onClick={() => g.actSet('ChooseGold', pick()) && setPick(empty())}>
          {t('拿取', 'Take')}
        </button>
      </footer>
    </Modal>
  );
}

/** Seafaring: a coastal edge takes a road or a ship. */
export function RouteChoiceModal(props: { game: Game }) {
  const g = props.game;
  return (
    <Show when={g.routeChoice() !== null}>
      <Modal title={t('修路还是造船？', 'Build Road or Ship?')} onClose={g.clearRouteChoice}>
        <p class="muted">
          {t(
            '这条边在海岸上：道路连向陆地，船可以继续驶向海上。',
            'This coastal edge accepts either a land Road or a sea-going Ship.',
          )}
        </p>
        <div class="choices row">
          <button
            class="choice"
            onClick={() => {
              const e = g.routeChoice();
              g.clearRouteChoice();
              g.act((a) => a.type === 'BuildRoad' && a.value === e);
            }}
          >
            {t('道路', 'Road')}
          </button>
          <button
            class="choice"
            onClick={() => {
              const e = g.routeChoice();
              g.clearRouteChoice();
              g.act((a) => a.type === 'BuildShip' && a.value === e);
            }}
          >
            {t('船', 'Ship')}
          </button>
        </div>
      </Modal>
    </Show>
  );
}

export function MonopolyModal(props: { game: Game; onClose: () => void }) {
  const g = props.game;
  return (
    <Modal title={t('垄断：选择一种资源', 'Monopoly: Choose a Resource')} onClose={props.onClose}>
      <p class="muted">{t('所有对手都要交出手中全部这种资源。', 'Every opponent must hand over all cards of this resource.')}</p>
      <div class="choices row">
        <For each={RESOURCES}>
          {(r, i) => (
            <button class="choice" onClick={() => g.act((a) => a.type === 'PlayMonopoly' && a.value === r) && props.onClose()}>
              <ResIcon r={i()} size="md" /> {resourceLabel(r)}
            </button>
          )}
        </For>
      </div>
    </Modal>
  );
}

const RESPONSE_TEXT: Record<TradeResponse, { zh: string; en: string }> = {
  Pending: { zh: '考虑中…', en: 'Thinking…' },
  Accepted: { zh: '接受', en: 'Accepted' },
  Rejected: { zh: '拒绝', en: 'Declined' },
};

export function TradeModal(props: { game: Game; onClose: () => void }) {
  const g = props.game;
  const isPaired = () => g.view().phase.type === 'PairedTurn';
  const [tab, setTab] = createSignal<'bank' | 'players'>(g.view().trade && !isPaired() ? 'players' : 'bank');
  const [give, setGive] = createSignal<ResourceSet>(empty());
  const [get, setGet] = createSignal<ResourceSet>(empty());
  const [bankGive, setBankGive] = createSignal<TradeGood | null>(null);
  const me = () => g.view().me!;
  const offer = () => g.view().trade;

  const sameGood = (a: TradeGood, b: TradeGood) => a.type === b.type && a.value === b.value;
  const canGetGood = (want: TradeGood) => {
    const giveGood = bankGive();
    if (!giveGood) return false;
    if (giveGood.type === 'Resource' && want.type === 'Resource') {
      return g.legal().actions.some((a) => a.type === 'MaritimeTrade' && a.value.give === giveGood.value && a.value.get === want.value);
    }
    return g
      .legal()
      .actions.some((a) => a.type === 'MaritimeTradeGood' && sameGood(a.value.give, giveGood) && sameGood(a.value.get, want));
  };
  const doBankTrade = (want: TradeGood) => {
    const giveGood = bankGive();
    if (!giveGood) return;
    if (giveGood.type === 'Resource' && want.type === 'Resource') {
      g.act((a) => a.type === 'MaritimeTrade' && a.value.give === giveGood.value && a.value.get === want.value);
      const ri = RESOURCES.indexOf(giveGood.value);
      if (me().hand[ri] < me().tradeRatios[ri]) setBankGive(null);
    } else {
      g.act((a) => a.type === 'MaritimeTradeGood' && sameGood(a.value.give, giveGood) && sameGood(a.value.get, want));
      if (giveGood.type === 'Resource') {
        const ri = RESOURCES.indexOf(giveGood.value);
        if (me().hand[ri] < me().tradeRatios[ri]) setBankGive(null);
      } else {
        const ci = COMMODITIES.indexOf(giveGood.value);
        if (me().commodities[ci] < me().commodityTradeRatio) setBankGive(null);
      }
    }
  };

  return (
    <Modal title={t('交易', 'Trade')} onClose={props.onClose} wide>
      <div class="tabs">
        <button classList={{ on: tab() === 'bank' }} onClick={() => setTab('bank')}>
          {t('与银行', 'With Bank')}
        </button>
        <Show when={!isPaired()}>
          <button classList={{ on: tab() === 'players' }} onClick={() => setTab('players')}>
            {t('与玩家', 'With Players')}
          </button>
        </Show>
      </div>

      <Show when={tab() === 'bank'}>
        <p class="muted">
          {t(
            `选择要给出的资源${g.citadels ? '或商品' : ''}（自动使用最优港口/商馆比例），再选择目标。`,
            `Select what to give${g.citadels ? ' (resource or commodity)' : ''} at your best harbor ratio, then pick what to receive.`,
          )}
        </p>
        <div class="bank-grid">
          <For each={RESOURCES}>
            {(r, i) => {
              const ratio = () => me().tradeRatios[i()];
              const can = () => me().hand[i()] >= ratio();
              const item: TradeGood = { type: 'Resource', value: r };
              return (
                <button
                  class="choice"
                  classList={{ on: bankGive() !== null && sameGood(bankGive()!, item) }}
                  disabled={!can()}
                  onClick={() => setBankGive(item)}
                >
                  <ResIcon r={i()} size="md" />
                  <span>
                    {ratio()} {resourceLabel(r)} → 1
                  </span>
                  <span class="muted">{t(`有 ${me().hand[i()]}`, `Have ${me().hand[i()]}`)}</span>
                </button>
              );
            }}
          </For>
          <Show when={g.citadels}>
            <For each={COMMODITIES}>
              {(c, i) => {
                const ratio = () => me().commodityTradeRatio;
                const can = () => me().commodities[i()] >= ratio();
                const item: TradeGood = { type: 'Commodity', value: c };
                return (
                  <button
                    class="choice"
                    classList={{ on: bankGive() !== null && sameGood(bankGive()!, item) }}
                    disabled={!can()}
                    onClick={() => setBankGive(item)}
                  >
                    <CommIcon c={i()} size="md" />
                    <span>
                      {ratio()} {commodityLabel(c)} → 1
                    </span>
                    <span class="muted">{t(`有 ${me().commodities[i()]}`, `Have ${me().commodities[i()]}`)}</span>
                  </button>
                );
              }}
            </For>
          </Show>
        </div>
        <Show when={bankGive() !== null}>
          <p>{t('换成：', 'Receive:')}</p>
          <div class="choices row">
            <For each={RESOURCES}>
              {(r, i) => (
                <button
                  class="choice"
                  disabled={!canGetGood({ type: 'Resource', value: r })}
                  onClick={() => doBankTrade({ type: 'Resource', value: r })}
                >
                  <ResIcon r={i()} size="md" /> {resourceLabel(r)}
                </button>
              )}
            </For>
            <Show when={g.citadels}>
              <For each={COMMODITIES}>
                {(c, i) => (
                  <button
                    class="choice"
                    disabled={!canGetGood({ type: 'Commodity', value: c })}
                    onClick={() => doBankTrade({ type: 'Commodity', value: c })}
                  >
                    <CommIcon c={i()} size="md" /> {commodityLabel(c)}
                  </button>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </Show>

      <Show when={tab() === 'players'}>
        <Show
          when={offer()}
          fallback={
            <>
              <div class="trade-cols">
                <div>
                  <h4>{t('你给出', 'You Give')}</h4>
                  <For each={RESOURCES}>
                    {(_, i) => (
                      <Stepper
                        label={<ResIcon r={i()} size="md" />}
                        value={give()[i()]}
                        max={me().hand[i()]}
                        onChange={(v) => {
                          setGive(withCount(give(), i(), v));
                          if (v > 0) setGet(withCount(get(), i(), 0));
                        }}
                      />
                    )}
                  </For>
                </div>
                <div>
                  <h4>{t('你想要', 'You Want')}</h4>
                  <For each={RESOURCES}>
                    {(_, i) => (
                      <Stepper
                        label={<ResIcon r={i()} size="md" />}
                        value={get()[i()]}
                        max={9}
                        onChange={(v) => {
                          setGet(withCount(get(), i(), v));
                          if (v > 0) setGive(withCount(give(), i(), 0));
                        }}
                      />
                    )}
                  </For>
                </div>
              </div>
              <footer>
                <span class="muted">{t('双方都至少要给出一张牌', 'Both sides must give at least 1 card')}</span>
                <button
                  class="primary"
                  disabled={setTotal(give()) === 0 || setTotal(get()) === 0}
                  onClick={() => g.proposeTrade(give(), get())}
                >
                  {t('发起报价', 'Send Offer')}
                </button>
              </footer>
            </>
          }
        >
          {(o) => (
            <>
              <p class="offer">
                {t('你给出', 'You give')} <SetView set={o().give} />{t('，换取', ' for ')}<SetView set={o().get} />
              </p>
              <div class="choices">
                <For each={g.view().players.filter((p) => p.seat !== g.me)}>
                  {(p) => {
                    const resp = () => o().responses[p.seat];
                    return (
                      <div class="response">
                        <SeatDot seat={p.seat} /> {g.name(p.seat)}
                        <span class={`resp resp-${resp().toLowerCase()}`}>{t(RESPONSE_TEXT[resp()].zh, RESPONSE_TEXT[resp()].en)}</span>
                        <Show when={g.legal().actions.some((a) => a.type === 'ConfirmTrade' && a.value.partner === p.seat)}>
                          <button class="primary" onClick={() => g.act((a) => a.type === 'ConfirmTrade' && a.value.partner === p.seat)}>
                            {t('成交', 'Confirm')}
                          </button>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
              <footer>
                <button onClick={() => g.act((a) => a.type === 'CancelTrade')}>{t('撤回报价', 'Withdraw Offer')}</button>
              </footer>
            </>
          )}
        </Show>
      </Show>
    </Modal>
  );
}

export function GameOverModal(props: {
  game: Game;
  onAgain?: () => void;
  onLobby: () => void;
  onWatchReplay?: (record: ReplayRecord, link: string | null) => void;
  onSeekReplay?: (record: ReplayRecord, actionIndex: number, link: string | null) => void;
  /** Online: the room, for rating changes and same-room rematch. */
  room?: RoomInfo | null;
  conn?: Connection | null;
}) {
  const g = props.game;
  const [statsRecord, setStatsRecord] = createSignal<ReplayRecord | null>(null);
  const [showStats, setShowStats] = createSignal(true);
  const isOnlineHost = () => !!props.conn && !!props.room && props.conn.seat() === props.room.host;

  // Your rating changed: show it in the lobby too.
  createEffect(() => {
    if (props.room?.rating.length) void refreshMyProfile();
  });

  // Load the replay record once finished (or once the server finishes saving it) for post-game charts.
  createEffect(() => {
    const _replayId = props.room?.replay;
    const load = g.exportReplay;
    if (!load || statsRecord()) return;
    void load().then((r) => {
      if (r) setStatsRecord(r);
    });
    void _replayId;
  });

  const ranking = () =>
    g
      .view()
      .players.map((p) => ({ seat: p.seat, points: g.view().finalPoints?.[p.seat] ?? p.publicVictoryPoints }))
      .sort((a, b) => b.points - a.points);
  return (
    <Modal title={g.view().winner === g.me ? t('你赢了！', 'Victory!') : t(`${g.name(g.view().winner!)}获胜`, `${g.name(g.view().winner!)} Won`)} wide>
      <ol class="ranking">
        <For each={ranking()}>
          {(r) => (
            <li classList={{ winner: r.seat === g.view().winner }}>
              <SeatDot seat={r.seat} /> {g.name(r.seat)}
              <b>{t(`${r.points} 分`, `${r.points} VP`)}</b>
            </li>
          )}
        </For>
      </ol>
      <p class="muted">{t(`共 ${g.view().turn} 个回合`, `${g.view().turn} turns`)}</p>
      <Show when={props.room?.ranked && props.room}>{(room) => <RatingResult room={room()} />}</Show>
      <Show when={g.exportReplay}>
        {(load) => {
          const [busy, setBusy] = createSignal(false);
          const withRecord = async (use: (r: ReplayRecord) => void) => {
            if (statsRecord()) {
              use(statsRecord()!);
              return;
            }
            if (busy()) return;
            setBusy(true);
            try {
              const record = await load()();
              if (record) {
                setStatsRecord(record);
                use(record);
              } else g.showToast(t('回放还没准备好，请稍后再试', 'Replay is still saving — try again in a moment'));
            } finally {
              setBusy(false);
            }
          };
          return (
            <>
              <div class="row replay-actions">
                <button
                  classList={{ on: showStats() }}
                  disabled={busy()}
                  onClick={() => {
                    if (!statsRecord()) void withRecord(() => setShowStats(true));
                    else setShowStats(!showStats());
                  }}
                >
                  {showStats() ? t('收起复盘', 'Hide Stats') : t('数据复盘', 'Match Stats')}
                </button>
                <Show when={props.onWatchReplay}>
                  {(watch) => (
                    <button disabled={busy()} onClick={() => void withRecord((r) => watch()(r, g.replayLink?.() ?? null))}>
                      {t('观看回放', 'Watch Replay')}
                    </button>
                  )}
                </Show>
                <Show when={!EMBEDDED}>
                  <button disabled={busy()} onClick={() => void withRecord(downloadReplay)}>
                    {t('下载回放', 'Download Replay')}
                  </button>
                </Show>
              </div>
              <Show when={showStats() && statsRecord()}>
                {(rec) => (
                  <PostGameStats
                    record={rec()}
                    name={(s) => g.name(s)}
                    onSeekReplay={
                      props.onSeekReplay
                        ? (r, step) => props.onSeekReplay!(r, step, g.replayLink?.() ?? null)
                        : undefined
                    }
                  />
                )}
              </Show>
            </>
          );
        }}
      </Show>
      <footer>
        <Show when={props.conn && props.room && !isOnlineHost()}>
          <span class="muted small">{t('等待房主开启下一局…', 'Waiting for host to start rematch…')}</span>
        </Show>
        <button onClick={props.onLobby}>{t('返回大厅', 'Back to Lobby')}</button>
        <Show when={isOnlineHost()}>
          <button onClick={() => props.conn!.send({ type: 'Rematch', value: { immediate: false } })}>
            {t('回房间调设置', 'Room Settings')}
          </button>
          <button class="primary" onClick={() => props.conn!.send({ type: 'Rematch', value: { immediate: true } })}>
            {t('再来一局', 'Play Again')}
          </button>
        </Show>
        <Show when={props.onAgain}>
          {(again) => (
            <button class="primary" onClick={() => again()()}>
              {t('再来一局', 'Play Again')}
            </button>
          )}
        </Show>
      </footer>
    </Modal>
  );
}

/** Citadels: three-track urban improvements and Metropolis crowning. */
export function CityUpgradeModal(props: { game: Game; onClose: () => void }) {
  const g = props.game;
  const [metroTrack, setMetroTrack] = createSignal<CityTrack | null>(null);
  const progress = () => (g.me !== null ? g.view().players[g.me].cityProgress : [0, 0, 0]);
  const comm = () => g.view().me?.commodities ?? emptyComm();

  const upgradeOptions = (track: CityTrack) =>
    g.legal().actions.flatMap((a) => (a.type === 'UpgradeCity' && a.value.track === track ? [a.value.metropolis] : []));

  const clickUpgrade = (track: CityTrack) => {
    const opts = upgradeOptions(track);
    if (!opts.length) return;
    if (opts.length === 1) {
      g.act((a) => a.type === 'UpgradeCity' && a.value.track === track && a.value.metropolis === opts[0]);
    } else {
      setMetroTrack(track);
    }
  };

  return (
    <Modal title={t('城邦科技与大都会', 'City Improvements & Metropolises')} onClose={props.onClose} wide>
      <p class="muted">
        {t(
          '拥有城市即可消耗对应商品升级；Lv3 解锁专属特权，率先达 Lv4 加冕大都会（+2 分且免疫黑帆攻城），他人先达 Lv5 可夺走。',
          'With at least 1 City, spend commodities to advance: Lv.3 unlocks perks; first to Lv.4 crowns a +2 VP Metropolis (raid-immune; stealable at Lv.5).',
        )}
      </p>
      <div class="tracks-grid">
        <For each={CITY_TRACKS}>
          {(track, idx) => {
            const lvl = () => progress()[idx()];
            const ci = () => COMMODITIES.indexOf(TRACK_COMMODITY[track]);
            const owner = () => g.view().citadels?.metropolisOwners[idx()] ?? null;
            const opts = () => upgradeOptions(track);
            return (
              <div class="track-card">
                <h4>
                  <span>{trackText(track)}</span>
                  <span>Lv.{lvl()}/5</span>
                </h4>
                <div class="track-pips">
                  <For each={[1, 2, 3, 4, 5]}>{(k) => <span classList={{ on: lvl() >= k }} />}</For>
                </div>
                <p class="muted small">{trackPerkText(track)}</p>
                <p class="muted small">
                  {t('大都会：', 'Metropolis: ')}{owner() !== null ? g.name(owner()!) : t('尚未加冕', 'Unclaimed')}
                </p>
                <Show
                  when={lvl() < 5}
                  fallback={<span class="muted small">{t('已满级', 'Max Level')}</span>}
                >
                  <button class="primary small" disabled={opts().length === 0} onClick={() => clickUpgrade(track)}>
                    {t(`升至 Lv.${lvl() + 1}（`, `Upgrade to Lv.${lvl() + 1} (`)}{lvl() + 1}×
                    <CommIcon c={ci()} />{t(`，现有 ${comm()[ci()]}）`, `, have ${comm()[ci()]})`)}
                  </button>
                </Show>
              </div>
            );
          }}
        </For>
      </div>
      <Show when={metroTrack()}>
        {(track) => (
          <div class="rules-box">
            <h4>{t(`选择一座普通城市加冕为【${trackText(track())}大都会】：`, `Choose a City to crown as [${trackText(track())} Metropolis]:`)}</h4>
            <div class="choices row">
              <For each={upgradeOptions(track()).filter((v): v is number => v !== null)}>
                {(v, k) => (
                  <button
                    class="choice primary"
                    onClick={() => {
                      g.act((a) => a.type === 'UpgradeCity' && a.value.track === track() && a.value.metropolis === v);
                      setMetroTrack(null);
                    }}
                  >
                    {t(`城市 #${k() + 1}（格点 ${v}）`, `City #${k() + 1} (Vertex ${v})`)}
                  </button>
                )}
              </For>
            </div>
          </div>
        )}
      </Show>
    </Modal>
  );
}

/** An offer from another player, shown to everyone else while it is open. */
export function IncomingTrade(props: { game: Game }) {
  const g = props.game;
  const offer = () => {
    const v = g.view();
    return g.me !== null && v.trade && v.current !== g.me ? v.trade : null;
  };
  const canAccept = () => g.legal().actions.some((a) => a.type === 'RespondTrade' && a.value.accept);
  return (
    <Show when={offer()}>
      {(o) => {
        const response = () => o().responses[g.me!];
        const from = () => g.view().current;
        return (
          <div class="panel incoming" role="dialog" aria-label={t('交易报价', 'Trade Offer')}>
            <p>
              <SeatDot seat={from()} /> <b>{g.name(from())}</b> {t('想和你交易', 'wants to trade')}
            </p>
            <p class="offer">
              {t('你得到', 'You get')} <SetView set={o().give} />{t('，你给出', ' · You give ')}<SetView set={o().get} />
            </p>
            <Show
              when={response() === 'Pending'}
              fallback={
                <div class="row">
                  <span class="muted">
                    {response() === 'Accepted'
                      ? t('你已接受，等待对方确认', 'Accepted — waiting for confirmation')
                      : t('你已拒绝', 'Declined')}
                  </span>
                  <Show when={response() === 'Accepted'}>
                    <button onClick={() => g.act((a) => a.type === 'RespondTrade' && !a.value.accept)}>
                      {t('撤销', 'Cancel')}
                    </button>
                  </Show>
                </div>
              }
            >
              <div class="row">
                <button
                  class="primary"
                  disabled={!canAccept()}
                  title={canAccept() ? '' : t('你没有足够的牌', 'Not enough cards')}
                  onClick={() => g.act((a) => a.type === 'RespondTrade' && a.value.accept)}
                >
                  {t('接受', 'Accept')}
                </button>
                <button onClick={() => g.act((a) => a.type === 'RespondTrade' && !a.value.accept)}>
                  {t('拒绝', 'Decline')}
                </button>
              </div>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}

/** Fishermen expansion: spend 2..7 fish tokens or pass the Old Boot. */
export function FishMarketModal(props: { game: Game; onClose: () => void }) {
  const g = props.game;
  const fish = () => (g.me !== null ? g.view().players[g.me]?.fishCount ?? 0 : 0);
  const bootTargets = () =>
    g.legal().actions.flatMap((a) => (a.type === 'PassOldBoot' ? [a.value] : []));
  const stealTargets = () =>
    g.legal().actions.flatMap((a) => (a.type === 'FishSteal' ? [a.value] : []));
  const takeResources = () =>
    g.legal().actions.flatMap((a) => (a.type === 'FishTakeResource' ? [a.value] : []));

  return (
    <Modal title={t(`海滨鱼市（持有 ${fish()}/7 条海鱼）`, `Fish Market (${fish()}/7 Fish)`)} onClose={props.onClose} wide>
      <p class="muted small">
        {t(
          '沿海渔场（4–10点）与荒漠内陆湖（无强盗时 2/12点）会为相邻聚落与城市产出海鱼筹码。',
          'Coastal fishing grounds (4–10) and the Inland Lake (2 or 12 when unrobbed) yield Fish tokens.',
        )}
      </p>

      <Show when={bootTargets().length > 0}>
        <div class="rules-box">
          <h4>{t('转送【破旧皮靴】（当前令你获胜目标 +1 分）：', 'Pass the [Old Boot] (currently adds +1 VP to your target):')}</h4>
          <div class="choices row">
            <For each={bootTargets()}>
              {(seat) => (
                <button
                  class="choice primary small"
                  onClick={() => {
                    g.act((a) => a.type === 'PassOldBoot' && a.value === seat);
                    props.onClose();
                  }}
                >
                  <SeatDot seat={seat} /> {t(`送给 ${g.name(seat)}（${g.view().players[seat]?.publicVictoryPoints ?? 0} 分）`, `Give to ${g.name(seat)} (${g.view().players[seat]?.publicVictoryPoints ?? 0} VP)`)}
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      <div class="choices">
        <div class="rules-box">
          <div class="row" style={{ 'justify-content': 'space-between' }}>
            <span>
              <b>{t('2 鱼 · 驱逐强盗', '2 Fish · Drive Off Robber')}</b> — {t('将强盗直接赶回荒漠内陆湖', 'Send the Robber back to the Inland Lake')}
            </span>
            <button
              class="primary small"
              disabled={!g.has('FishDriveOffRobber')}
              onClick={() => {
                g.act((a) => a.type === 'FishDriveOffRobber');
                props.onClose();
              }}
            >
              {t('消耗 2 鱼', 'Spend 2 Fish')}
            </button>
          </div>
        </div>

        <div class="rules-box">
          <span>
            <b>{t('3 鱼 · 顺手牵羊', '3 Fish · Steal 1 Card')}</b> — {t('随机抽取一名对手 1 张手牌', 'Steal 1 random card from an opponent')}
          </span>
          <Show
            when={stealTargets().length > 0}
            fallback={<span class="muted small">{t('需至少 3 鱼且有对手持有手牌', 'Requires >=3 Fish and an opponent with cards')}</span>}
          >
            <div class="choices row">
              <For each={stealTargets()}>
                {(seat) => (
                  <button
                    class="choice small"
                    onClick={() => {
                      g.act((a) => a.type === 'FishSteal' && a.value === seat);
                      props.onClose();
                    }}
                  >
                    <SeatDot seat={seat} /> {t(`抽 ${g.name(seat)}（${g.view().players[seat]?.resourceCount ?? 0} 张）`, `Steal from ${g.name(seat)} (${g.view().players[seat]?.resourceCount ?? 0})`)}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div class="rules-box">
          <span>
            <b>{t('4 鱼 · 丰年取物', '4 Fish · Claim Bank Resource')}</b> — {t('从银行任选 1 张基础资源', 'Take any 1 resource card from the bank')}
          </span>
          <div class="choices row">
            <For each={RESOURCES}>
              {(res, idx) => (
                <button
                  class="choice small"
                  disabled={!takeResources().includes(res)}
                  onClick={() => {
                    g.act((a) => a.type === 'FishTakeResource' && a.value === res);
                    props.onClose();
                  }}
                >
                  <ResIcon r={idx()} /> {t(`换${resourceLabel(res)}`, resourceLabel(res))}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="rules-box">
          <div class="row" style={{ 'justify-content': 'space-between' }}>
            <span>
              <b>{t('5 鱼 · 铺筑乡路', '5 Fish · Free Road')}</b> — {t('在棋盘上免费铺设 1 条道路', 'Place 1 free Road on the board')}
            </span>
            <button
              class="primary small"
              disabled={!g.has('FishBuildRoad')}
              onClick={() => {
                g.setMode('fishRoad');
                props.onClose();
              }}
            >
              {t('选位置修路（5 鱼）', 'Place Road (5 Fish)')}
            </button>
          </div>
        </div>

        <div class="rules-box">
          <div class="row" style={{ 'justify-content': 'space-between' }}>
            <span>
              <b>{t('7 鱼 · 礼聘贤才', '7 Fish · Free Dev Card')}</b> — {t('免费摸取 1 张发展卡', 'Draw 1 free Development Card')}
            </span>
            <button
              class="primary small"
              disabled={!g.has('FishBuyDevCard')}
              onClick={() => {
                g.act((a) => a.type === 'FishBuyDevCard');
                props.onClose();
              }}
            >
              {t('消耗 7 鱼摸卡', 'Draw Card (7 Fish)')}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Caravans scenario: spend 2 gold coins to buy any 1 resource from the bank. */
export function CoinMarketModal(props: { game: Game; onClose: () => void }) {
  const g = props.game;
  const coins = () => (g.me !== null ? g.view().players[g.me]?.coins ?? 0 : 0);
  const avail = () =>
    g.legal().actions.flatMap((a) => (a.type === 'SpendCoinsResource' ? [a.value] : []));

  return (
    <Modal title={t(`绿洲钱庄（持有 ${coins()} 枚金币）`, `Gold Exchange (${coins()} Gold Coins)`)} onClose={props.onClose}>
      <p class="muted small">
        {t(
          '每花费 2 枚金币可从银行直接购入任意 1 张资源；商队剧本中独居首富（≥4 币）拥有【富甲一方】+2 分，留神别花光至 0 币！',
          'Spend 2 Gold coins to buy any 1 resource from the bank. In Caravans mode, sole leader (>=4 Gold) holds Wealthiest (+2 VP) and 0 Gold costs −1 VP!',
        )}
      </p>
      <div class="choices row">
        <For each={RESOURCES}>
          {(res, idx) => (
            <button
              class="choice primary"
              disabled={!avail().includes(res)}
              onClick={() => {
                g.act((a) => a.type === 'SpendCoinsResource' && a.value === res);
                if (coins() < 4) props.onClose();
              }}
            >
              <ResIcon r={idx()} /> {t(`购入${resourceLabel(res)}（−2 币）`, `Buy ${resourceLabel(res)} (−2 Gold)`)}
            </button>
          )}
        </For>
      </div>
    </Modal>
  );
}

const EXPLORER_MISSIONS = [
  {
    idx: 0,
    titleZh: '☠ 围剿海盗巢穴',
    titleEn: '☠ Raid Pirate Lair',
    action: 'RaidPirateLair' as const,
    mode: 'raidLair' as const,
    cost: [0, 0, 1, 0, 1] as ResourceSet,
    descZh: '航线抵达海盗巢海域后，消耗 1羊+1矿 清剿：升 1 阶（+1分）并获 +2 金币；率先满 3 阶夺【海盗王冠】(+1分)。',
    descEn: 'Reach a Pirate Lair sea hex and spend 1 Wool + 1 Ore: +1 VP & +2 Gold; first to 3/3 claims the Pirate Crown (+1 VP).',
  },
  {
    idx: 1,
    titleZh: '🐟 远洋渔运归港',
    titleEn: '🐟 Haul Fish Shoal',
    action: 'HaulFishShoal' as const,
    mode: 'haulFish' as const,
    cost: [0, 1, 0, 1, 0] as ResourceSet,
    descZh: '航线抵达远洋渔场后，消耗 1木+1麦 捕捞运回：升 1 阶（+1分）并获 +2 金币；率先满 3 阶夺【渔运王冠】(+1分)。',
    descEn: 'Reach a Deep Shoal sea hex and spend 1 Wood + 1 Grain: +1 VP & +2 Gold; first to 3/3 claims the Fishery Crown (+1 VP).',
  },
  {
    idx: 2,
    titleZh: '🏺 香料外岛盟约',
    titleEn: '🏺 Spice Island Pact',
    action: 'TradeSpice' as const,
    mode: 'tradeSpice' as const,
    cost: [0, 0, 1, 1, 0] as ResourceSet,
    descZh: '航线或聚落毗邻香料外岛后，消耗 1羊+1麦 缔约：Lv1 任务额外+1金币，Lv2 全资源 3:1 海贸，满 3 阶夺【香料王冠】(+1分)。',
    descEn: 'Border a Spice Island and spend 1 Wool + 1 Grain: Lv.1 +1 mission Gold, Lv.2 3:1 maritime trade, 3/3 Spice Crown (+1 VP).',
  },
] as const;

/** Far Seas Pacts (Explorers scenario): three 3-step maritime mission tracks and Champion crowns. */
export function ExplorersModal(props: { game: Game; onClose: () => void }) {
  const g = props.game;
  const progress = () => (g.me !== null ? g.view().players[g.me]?.explorerMissions ?? [0, 0, 0] : [0, 0, 0]);
  const champions = () => g.view().explorerChampions;

  const triggerMission = (m: (typeof EXPLORER_MISSIONS)[number]) => {
    const tiles = g
      .legal()
      .actions.flatMap((a) => (a.type === m.action ? [a.value] : []));
    if (!tiles.length) return;
    if (tiles.length === 1) {
      g.act((a) => a.type === m.action && a.value === tiles[0]);
      props.onClose();
    } else {
      g.setMode(m.mode);
      props.onClose();
    }
  };

  return (
    <Modal title={t('远洋任务总览（远洋盟约）', 'Maritime Missions (Far Seas Pacts)')} onClose={props.onClose} wide>
      <p class="muted small">
        {t(
          '每推进 1 阶任务立即获得 +1 胜利分 与金币奖励；每次非 7 点掷骰轮空自动补贴 +1 金币（满 2 币可在钱庄购任意资源）。',
          'Each mission step grants +1 VP and Gold coins; dry non-7 rolls grant +1 compensation Gold (spend 2 Gold for any bank resource).',
        )}
      </p>
      <div class="tracks-grid">
        <For each={EXPLORER_MISSIONS}>
          {(m) => {
            const lvl = () => progress()[m.idx] ?? 0;
            const champ = () => champions()[m.idx];
            const canDo = () => g.has(m.action);
            return (
              <div class="track-card">
                <h4>
                  <span>{t(m.titleZh, m.titleEn)}</span>
                  <span>{lvl()}/3</span>
                </h4>
                <div class="track-pips">
                  <For each={[1, 2, 3]}>{(k) => <span classList={{ on: lvl() >= k }} />}</For>
                </div>
                <p class="muted small">{t(m.descZh, m.descEn)}</p>
                <p class="muted small">
                  {t('任务王冠：', 'Crown: ')}{champ() !== null && champ() !== undefined ? g.name(champ()!) : t('虚位以待', 'Unclaimed')}
                </p>
                <Show when={lvl() < 3} fallback={<span class="muted small">{t('已完成全部 3 阶', 'Completed 3/3')}</span>}>
                  <button class="primary small" disabled={!canDo()} onClick={() => triggerMission(m)}>
                    {t(`执行第 ${lvl() + 1} 阶（`, `Run Step ${lvl() + 1} (`)}<SetView set={m.cost} />{t('）', ')')}
                  </button>
                </Show>
              </div>
            );
          }}
        </For>
      </div>
    </Modal>
  );
}



